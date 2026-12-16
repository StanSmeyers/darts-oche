import {grey} from './vision.js';
export function cameraMessage(err){
  if(!globalThis.isSecureContext)return 'Open de app rechtstreeks via HTTPS in Safari of Chrome. Via het gewone wifi-adres met http kan je gsm de camera blokkeren.';
  if(err.name==='NotAllowedError'||err.name==='SecurityError')return 'Cameratoegang geweigerd. Open de site-instellingen bij de adresbalk en zet Camera op Sta toe. Op iPhone vind je dit ook bij de website-instellingen in Safari. Open de app rechtstreeks als je in een voorbeeldvenster zit.';
  if(err.name==='NotFoundError')return 'Geen camera gevonden. Open de app op je gsm en controleer of de achtercamera beschikbaar is.';
  if(err.name==='NotReadableError')return 'De camera is bezet. Sluit andere camera-apps en probeer opnieuw.';
  return err.message||'Camera openen mislukt. Probeer opnieuw in Safari of Chrome.';
}
export class Camera{
  constructor(onFrame,onStop,onResize){
    this.onFrame=onFrame;this.onStop=onStop;this.onResize=onResize;this.serial=0;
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
    const video={facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:24}};
    let stream;
    try{stream=await navigator.mediaDevices.getUserMedia({audio:false,video});}
    catch(err){
      if(token!==this.serial)return false;
      if(err.name!=='OverconstrainedError')throw err;
      stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:video.facingMode}});
    }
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
    if(!fresh.videoWidth||!fresh.videoHeight||fresh.readyState<2)throw Error('De camera is geopend, maar geeft geen bruikbaar beeld door.');
    const track=stream.getVideoTracks()[0];
    const fail=message=>{
      if(token===this.serial)this.onStop(message);
    };
    track.onended=()=>fail('De telefoon of browser heeft de camerastream gestopt.');
    if(track.readyState!=='live')throw Error('De camera werd onderbroken tijdens het openen.');
    this.roi=null;this.processed=-Infinity;this.minGap=0;
    const caps=track.getCapabilities?.()??{};
    this.zoomRange=caps.zoom&&caps.zoom.max>caps.zoom.min?{min:caps.zoom.min,max:caps.zoom.max}:null;
    this.zoom=track.getSettings?.().zoom??1;
    this.setImageSize(fresh.videoWidth,fresh.videoHeight);
    this.watchFrames(fresh,track,token,fail);
    return true;
  }
  setImageSize(w,h){
    const ratio=Math.min(1,1920/Math.max(w,h));
    this.width=Math.round(w*ratio);this.height=Math.round(h*ratio);
    this.sourceRatio=w/h;
    this.unit=Math.max(this.width,this.height)/768;
    this.surface.width=this.overlay.width=this.width;this.surface.height=this.overlay.height=this.height;
    this.el.style.aspectRatio=this.width+'/'+this.height;
    this.el.style.setProperty('--ratio',this.width/this.height);
  }
  get active(){return this.stream?.getVideoTracks().some(track=>track.readyState==='live')??false;}
  watchFrames(video,track,token,fail){
    let lastArrival=performance.now(),lastCallback=-Infinity,lastTime=video.currentTime;
    let sizeCandidate=null,playRetried=false,frameFailureSince=null;
    this.resetFrameWatch=()=>{lastArrival=performance.now();playRetried=false;};
    const processFrame=now=>{
      if(document.hidden||track.muted||video.readyState<2||!video.videoWidth||!video.videoHeight)return;
      lastArrival=now;playRetried=false;
      const aspect=video.videoWidth/video.videoHeight;
      if(Math.abs(Math.log(aspect/this.sourceRatio))>.028){
        if(!sizeCandidate||Math.abs(Math.log(aspect/sizeCandidate.aspect))>.01)sizeCandidate={aspect,since:now};
        if(now-sizeCandidate.since<180)return;
        sizeCandidate=null;this.setImageSize(video.videoWidth,video.videoHeight);this.processed=-Infinity;
        this.setRoi(null);
        this.onResize();
        return;
      }
      sizeCandidate=null;
      if(now-this.processed<Math.max(32,this.minGap))return;
      this.processed=now;
      let pixels;
      try{
        pixels=this.grab(video);
        frameFailureSince=null;
      }catch(err){
        frameFailureSince??=now;
        if(now-frameFailureSince>=1800){
          console.error('Camerabeeld uitlezen mislukt:',err);
          fail('De browser levert beeld, maar het uitlezen van de camera loopt vast.');
        }
        return;
      }
      this.onFrame(this.frame,now,pixels);
    };
    const nextFrame=now=>{
      if(token!==this.serial)return;
      lastCallback=now;lastTime=video.currentTime;
      try{processFrame(now);}finally{
        if(token===this.serial)this.frameRequest=video.requestVideoFrameCallback(nextFrame);
      }
    };
    const watch=()=>{
      if(token!==this.serial)return;
      const now=performance.now();
      try{
        if(document.hidden){lastArrival=now;playRetried=false;return;}
        if(track.readyState!=='live'){fail('De telefoon of browser heeft de camerastream gestopt.');return;}
        if(now-lastCallback>230&&!video.paused&&video.currentTime!==lastTime){
          lastTime=video.currentTime;processFrame(now);
        }
        const silence=now-lastArrival;
        if(silence>6500){fail('Er komen geen nieuwe camerabeelden meer binnen.');return;}
        if(silence>2000&&!playRetried){playRetried=true;video.play().catch(()=>{});}
      }finally{
        if(token===this.serial)this.timer=setTimeout(watch,48);
      }
    };
    if(typeof video.requestVideoFrameCallback==='function'){
      try{this.frameRequest=video.requestVideoFrameCallback(nextFrame);}catch{this.frameRequest=null;}
    }
    this.timer=setTimeout(watch,48);
  }
  grab(v){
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
    return roi?null:pixels;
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
  wake(){
    this.resetFrameWatch?.();
    if(this.active&&this.video.paused)this.video.play().catch(()=>{});
  }
  stop(){
    this.resetFrameWatch=null;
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
