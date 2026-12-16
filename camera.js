import {grey} from './vision.js';
export function cameraMessage(err){
  if(!globalThis.isSecureContext)return 'Open de app rechtstreeks via HTTPS in Safari of Chrome. Via het gewone wifi-adres met http kan je gsm de camera blokkeren.';
  if(err.name==='NotAllowedError'||err.name==='SecurityError')return 'Cameratoegang geweigerd. Open de site-instellingen bij de adresbalk en zet Camera op Sta toe. Op iPhone vind je dit ook bij de website-instellingen in Safari. Open de app rechtstreeks als je in een voorbeeldvenster zit.';
  if(err.name==='NotFoundError')return 'Geen camera gevonden. Open de app op je gsm en controleer of de achtercamera beschikbaar is.';
  if(err.name==='NotReadableError')return 'De camera is bezet. Sluit andere camera-apps en probeer opnieuw.';
  return err.message||'Camera openen mislukt. Probeer opnieuw in Safari of Chrome.';
}
export class Camera{
  constructor(onFrame,onStop){
    this.onFrame=onFrame;this.onStop=onStop;this.serial=0;
    this.el=document.querySelector('#cameraTemplate').content.firstElementChild.cloneNode(true);
    this.video=this.el.querySelector('video');this.overlay=this.el.querySelector('canvas');
    this.surface=document.createElement('canvas');this.ctx=this.surface.getContext('2d',{willReadFrequently:true});
    // During play only a crop around the board is analysed, at the camera's own resolution.
    this.roiSurface=document.createElement('canvas');this.roiCtx=this.roiSurface.getContext('2d',{willReadFrequently:true});
    this.roiCtx.imageSmoothingQuality='high';
    this.roi=null;this.minGap=0;this.processed=-Infinity;this.unit=1;this.zoom=1;this.zoomRange=null;
  }
  async start(){
    this.stop();const token=this.serial;
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Deze browser biedt hier geen cameratoegang. Open de HTTPS-link rechtstreeks in Safari of Chrome.');
    const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:24,max:30}}});
    if(token!==this.serial){stream.getTracks().forEach(t=>t.stop());return false;}
    // Create a fresh playback element for every acquisition. Some WebKit versions
    // retain the stopped pipeline on a reused video after a track interruption.
    const fresh=document.createElement('video');fresh.autoplay=true;fresh.muted=true;fresh.playsInline=true;
    fresh.setAttribute('muted','');fresh.setAttribute('playsinline','');
    this.video.replaceWith(fresh);this.video=fresh;this.stream=stream;fresh.srcObject=stream;
    let timeout;
    try{
      await Promise.race([fresh.play(),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('De camera geeft geen beeld. Sluit andere camera-apps en probeer opnieuw.')),7000);})]);
    }catch(err){if(token!==this.serial)return false;throw err;}
    finally{clearTimeout(timeout);}
    if(token!==this.serial)return false;
    const deadline=performance.now()+3500;
    while((!fresh.videoWidth||!fresh.videoHeight||fresh.readyState<2)&&performance.now()<deadline){
      await new Promise(resolve=>setTimeout(resolve,40));if(token!==this.serial)return false;
    }
    if(!fresh.videoWidth||!fresh.videoHeight)throw Error('Het formaat van het camerabeeld is onbekend. Open de camera opnieuw.');
    const track=stream.getVideoTracks()[0];
    track.onended=()=>{if(token===this.serial)this.onStop('De camera is onderbroken.');};
    const v=this.video,ratio=Math.min(1,1920/Math.max(v.videoWidth,v.videoHeight));
    this.roi=null;this.processed=-Infinity;this.minGap=0;
    const caps=track.getCapabilities?track.getCapabilities():{};
    this.zoomRange=caps.zoom&&caps.zoom.max>caps.zoom.min?{min:caps.zoom.min,max:caps.zoom.max}:null;
    this.zoom=(track.getSettings&&track.getSettings().zoom)||1;
    this.width=Math.round(v.videoWidth*ratio);this.height=Math.round(v.videoHeight*ratio);
    this.sourceRatio=v.videoWidth/v.videoHeight;
    this.unit=Math.max(this.width,this.height)/768;   // overlay sizes were designed for a 768 px frame
    this.surface.width=this.overlay.width=this.width;this.surface.height=this.overlay.height=this.height;
    this.el.style.aspectRatio=this.width+'/'+this.height;this.el.style.setProperty('--ratio',this.width/this.height);
    let lastTimestamp=-1,lastArrival=performance.now(),retried=false;
    const frameCallback=typeof v.requestVideoFrameCallback==='function';
    const processFrame=(now,timestamp)=>{
      if(token!==this.serial||timestamp===lastTimestamp)return;
      lastTimestamp=timestamp;lastArrival=now;retried=false;
      if(document.hidden)return;
      try{
        if(Math.abs(v.videoWidth/v.videoHeight-this.sourceRatio)>.025){
          this.onStop('Het cameraformaat is veranderd. Controleer het bord opnieuw.');return;
        }
        if(now-this.processed>=this.minGap){this.processed=now;this.grab(v,now);}
      }catch(err){
        console.error('Camerabeeld verwerken mislukt:',err);
        this.onStop('Het camerabeeld kon niet worden verwerkt. Open de camera opnieuw.');
      }
    };
    const nextFrame=(now,metadata)=>{
      processFrame(now,metadata.mediaTime);
      if(token===this.serial)this.frameRequest=v.requestVideoFrameCallback(nextFrame);
    };
    const watch=()=>{
      if(token!==this.serial)return;
      const now=performance.now();
      if(document.hidden)lastArrival=now;
      else if(now-lastArrival>3500){
        if(retried){this.onStop('De camera levert geen nieuwe beelden meer.');return;}
        retried=true;lastArrival=now;v.play().catch(()=>{});
      }
      if(!frameCallback&&v.readyState>=2)processFrame(now,v.currentTime);
      if(token===this.serial)this.timer=setTimeout(watch,frameCallback?650:28);
    };
    if(frameCallback)this.frameRequest=v.requestVideoFrameCallback(nextFrame);
    this.timer=setTimeout(watch,frameCallback?650:28);
    return true;
  }
  grab(v,now){
    const roi=this.roi;let pixels;
    if(roi){
      const sx=v.videoWidth/this.width,sy=v.videoHeight/this.height;
      this.roiCtx.drawImage(v,roi.x*sx,roi.y*sy,roi.w*sx,roi.h*sy,0,0,roi.cw,roi.ch);
      pixels=this.roiCtx.getImageData(0,0,roi.cw,roi.ch).data;
    }else{
      this.ctx.drawImage(v,0,0,this.width,this.height);
      pixels=this.ctx.getImageData(0,0,this.width,this.height).data;
    }
    this.frame=grey(pixels);
    this.onFrame(this.frame,now,roi?null:pixels);
  }
  setRoi(plan){
    this.roi=plan;this.frame=null;
    if(plan){this.roiSurface.width=plan.cw;this.roiSurface.height=plan.ch;this.roiCtx.imageSmoothingQuality='high';}
  }
  async setZoom(level){
    const track=this.stream&&this.stream.getVideoTracks()[0];
    if(!track||!this.zoomRange)return false;
    const z=Math.max(this.zoomRange.min,Math.min(this.zoomRange.max,level));
    try{
      await track.applyConstraints({advanced:[{zoom:z}]});
      if(track!==this.stream?.getVideoTracks()[0])return false;
      this.zoom=track.getSettings?.().zoom??z;return true;
    }catch{return false;}
  }
  stop(){
    this.serial++;clearTimeout(this.timer);
    if(this.frameRequest!=null)this.video.cancelVideoFrameCallback?.(this.frameRequest);
    this.frameRequest=null;
    if(this.stream)this.stream.getTracks().forEach(t=>{t.onended=t.onmute=t.onunmute=null;t.stop();});
    this.stream=null;this.video.pause();this.video.srcObject=null;this.frame=null;
  }
  mount(node){
    if(this.el.parentNode===node)return;
    if(this.el.isConnected&&node.isConnected&&typeof node.moveBefore==='function')node.moveBefore(this.el,null);
    else node.append(this.el);
    if(this.stream&&this.video.paused)this.video.play().catch(()=>{});
  }
  ink(){const ctx=this.overlay.getContext('2d');ctx.clearRect(0,0,this.overlay.width,this.overlay.height);ctx.unit=this.unit;return ctx;}
}
