import {replay,newMatch,upgradeMatch,recordThrow,canCommit,commitVisit,checkout,label,routeLabel,value} from './game.js';
import {calibrate,marks,paintOverlay,mapPoint,polar} from './board.js';
import {Detector} from './vision.js';
import {planRoi,cropCal,toFrame} from './roi.js';
import {findBoard,sameGrid,orientTwenty} from './autoboard.js';
import {Camera,cameraMessage} from './camera.js';
import {guide,icon} from './graphics.js';
import {stash,example,sampleCount,discardTemporary,eraseExamples,exportExamples} from './storage.js';

const $=q=>document.querySelector(q),main=$('#main'),sheet=$('#sheet');
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function read(key,fallback){try{return JSON.parse(localStorage.getItem('oche.'+key))??fallback;}catch{return fallback;}}
let storageFault=false;
function write(key,v){try{localStorage.setItem('oche.'+key,JSON.stringify(v));storageFault=false;}catch{storageFault=true;toast('De opslag van je gsm is vol of geblokkeerd. Deze wijziging staat alleen in het geheugen.');}}
let match=read('match',null),demo=read('demo',null),draft=null,game=null,page='',flow='',points=[],cal=null;
let detector=null,gate='live',feedback='',lastTip=null,wake=null,wakeGeneration=0,toastTimer,dialogCleanup=null;
let saveSamples=read('samples',false),sampleJobs=Promise.resolve(),exampleSession=0;
let savedGeometry=read('geometry',null),alignmentNote='',waitingMessage='';
let alignmentMode='search',lastScan=0,lastGrid=null,previousGrid=null,lockedGrid=null,scanGap=150,roiPlan=null,armingTimer=null,armingFrames=0;
let cameraAttempt=0,lastRecovery=-Infinity,hiddenAt=null,waitingForCamera=false,searchStarted=0;
const cam=new Camera(frameTick,cameraLost,cameraResized);
const currentVisit=s=>s.history.at(-1)?.closed?null:s.history.at(-1);
const reviewLabel=d=>d.code===null?'Controleren':label(d.code,true);
const contrastMessage='Te weinig contrast op het bord. Zorg voor gelijkmatig licht en een scherp beeld.';
const action=(text,id,style='sub',glyph='')=>'<button type="button" class="'+style+'" id="'+id+'">'+(glyph?icon(glyph):'')+text+'</button>';
function toast(t){clearTimeout(toastTimer);$('#toast').textContent=t;toastTimer=setTimeout(()=>$('#toast').textContent='',4300);}
function modal(title,body,clean=null){
  $('#sheetbody').onclick=null;$('#sheettitle').textContent=title;$('#sheetbody').innerHTML=body;
  dialogCleanup=clean;if(!sheet.open)sheet.showModal();
}
function dismiss(){if(sheet.open)sheet.close();}
sheet.addEventListener('close',()=>{if(sheet.open)return;const f=dialogCleanup;dialogCleanup=null;f?.();});
$('#close').onclick=dismiss;
const on=(id,fn)=>{const node=document.getElementById(id);if(node)node.onclick=fn;};
function keepAwake(){
  if(wake&&!wake.released)return;
  const gen=++wakeGeneration;
  if('wakeLock'in navigator&&!document.hidden)navigator.wakeLock.request('screen').then(lock=>{
    if(gen!==wakeGeneration||page!=='play')lock.release().catch(()=>{});else wake=lock;
  }).catch(()=>{});
}
function rest(){wakeGeneration++;wake?.release().catch(()=>{});wake=null;}
function persist(){
  game.updated=Date.now();
  if(game.mode==='demo'){demo=game;write('demo',game);}
  else{match=game;write('match',game);}
}
function requestHome(){
  if(page==='home')return;
  if(page==='play'){persist();dismiss();}
  home();
}
on('brand',requestHome);
$('#settings').innerHTML=icon('settings');
on('settings',settings);
window.addEventListener('storage',e=>{
  if(!['oche.match','oche.demo','oche.samples','oche.geometry'].includes(e.key))return;
  if(e.key==='oche.samples'){saveSamples=read('samples',false);return;}
  if(e.key==='oche.geometry'){savedGeometry=read('geometry',null);return;}
  match=read('match',null);demo=read('demo',null);
  if(page==='home'){home();return;}
  if(game&&e.key==='oche.'+(game.mode==='demo'?'demo':'match')){
    dismiss();home();toast('De wedstrijd werd in een ander venster gewijzigd. De actuele stand is beschikbaar.');
  }
});
function home(){
  page='home';flow='';detector=null;gate='live';cameraAttempt++;waitingForCamera=false;lastRecovery=-Infinity;clearTimeout(armingTimer);cam.stop();rest();game=null;
  main.innerHTML=(match?'<button class="tile resume" id="resume"><span class="glyph">'+icon('play')+'</span><span><strong>'+(replay(match).winner===null?'Wedstrijd hervatten':'Wedstrijd bekijken')+'</strong><small>'+esc(match.names.join(' tegen '))+' · leg '+replay(match).leg+'</small></span>'+icon('chev')+'</button>':'')+
  '<section class="hero"><img class="heroart" src="./assets/board.webp" alt=""><div class="herotext"><span class="badge">501 · Dubbel uit</span><h1>Klaar voor<br>de oche?</h1><p>Jij gooit. Je gsm telt mee en toont je checkout.</p><button class="primary" id="new">Nieuwe wedstrijd '+icon('arrow')+'</button></div></section>'+
  '<div class="homelower"><section class="panel"><div class="guidehead"><h2>Zo speel je met camera</h2></div><div class="steps">'+
  [['camera','Richt je gsm','Zet je houder vast.'],['focus','Bord herkennen','Houd de 20 bovenaan.'],['target','Gooi je pijlen','Bekijk je score.']].map(([i,t,s])=>'<div class="step"><span class="glyph">'+icon(i,23)+'</span><strong>'+t+'</strong><small>'+s+'</small></div>').join('')+'</div></section>'+
  '<div class="stack"><button id="demo" class="tile"><span class="glyph">'+icon('play')+'</span><span><strong>Demo spelen</strong><small>Probeer het scorebord zonder camera.</small></span>'+icon('chev',17)+'</button><button id="rules" class="tile"><span class="glyph">'+icon('book')+'</span><span><strong>Spelregels</strong><small>501, bust en dubbel uit.</small></span>'+icon('chev',17)+'</button></div></div>';
  on('new',()=>setup('camera'));on('demo',()=>setup('demo'));on('rules',rules);
  on('resume',()=>resume(match));
}
function rules(){modal('Spelregels','<ol class="rules"><li>Iedere leg begint op 501. Per beurt gooi je maximaal drie pijlen.</li><li>Eindig precies op nul met een dubbel of bullseye (50).</li><li>Onder nul, één over of nul zonder dubbel is bust. Je gaat terug naar de stand aan het begin van de beurt.</li><li>De startspeler wisselt per leg. Best of 3 is eerst twee gewonnen legs, best of 5 eerst drie.</li></ol>');}
function setup(mode,preset){
  page='setup';flow=mode;const previous=preset||(mode==='demo'?demo:match);
  const names=previous?.names||['Stan','Thomas'];
  let best=previous?.best||1,starter=preset?.starter??0;
  main.innerHTML='<div class="formlayout"><button class="startlink" id="back">'+icon('back',16)+'Start</button><h1>'+(mode==='demo'?'Demo spelen':'Nieuwe wedstrijd')+'</h1><p class="muted">501 · Dubbel uit · Twee spelers</p><form class="panel" id="form"><label class="field">Speler 1<input id="name0" value="'+esc(names[0])+'" required maxlength="28" autocomplete="off"></label><label class="field">Speler 2<input id="name1" value="'+esc(names[1])+'" required maxlength="28" autocomplete="off"></label><div class="group"><strong>Wie begint?</strong><div class="seg" id="starters"></div></div><div class="group"><strong>Wedstrijdlengte</strong><div class="seg" id="length"></div></div><button class="primary full" type="submit">'+icon(mode==='demo'?'play':'camera')+(mode==='demo'?'Start demo':'Spelen met camera')+'</button><p class="note" style="margin-top:10px">'+(mode==='demo'?'In de demo kies je zelf de geraakte vakken.':'Zet je gsm op een vaste houder en maak het bord leeg.')+'</p></form></div>';
  function renderSeg(){
    $('#starters').innerHTML=[0,1].map(n=>'<button type="button" data-start="'+n+'" aria-pressed="'+(starter===n)+'" class="'+(starter===n?'on':'')+'">'+esc($('#name'+n).value.trim()||'Speler '+(n+1))+'</button>').join('');
    $('#length').innerHTML=[1,3,5].map(n=>'<button type="button" data-best="'+n+'" aria-pressed="'+(best===n)+'" class="'+(best===n?'on':'')+'">'+(n===1?'Eén leg':'Best of '+n)+'</button>').join('');
    $('#starters').onclick=e=>{if(e.target.dataset.start!=null){starter=+e.target.dataset.start;renderSeg();}};
    $('#length').onclick=e=>{if(e.target.dataset.best){best=+e.target.dataset.best;renderSeg();}};
  }
  $('#name0').oninput=$('#name1').oninput=renderSeg;renderSeg();on('back',home);
  $('#form').onsubmit=e=>{
    e.preventDefault();
    const ns=[0,1].map(i=>$('#name'+i).value.trim());if(ns.some(n=>!n)){toast('Vul beide spelersnamen in.');return;}
    draft=newMatch(ns,best,starter,mode);
    const go=()=>{dismiss();if(mode==='demo'){game=draft;gate='live';feedback='Kies een vak voor je eerste worp.';persist();startPlay();}else prepare(draft,'new');};
    if(previous&&replay(previous).winner===null&&!preset&&previous.visits.length){
      modal('Nieuwe wedstrijd starten?','<p>Je huidige '+(mode==='demo'?'demo':'camerawedstrijd')+' wordt vervangen zodra je de nieuwe wedstrijd start.</p><div class="actions">'+action('Doorgaan','go','primary')+action('Annuleren','cancel')+'</div>');on('go',go);on('cancel',dismiss);
    }else go();
  };
}
function resume(m){
  upgradeMatch(m);
  if(replay(m).winner!==null){game=m;gate='finished';feedback='Wedstrijd afgelopen.';startPlay();return;}
  prepare(m,'resume');
}
function cameraLayout(){
  if($('#viewGrid'))return;
  main.innerHTML='<div id="viewHead"></div><div id="viewGrid"><div id="viewLeft"></div><div id="viewRight"></div><div id="camhost"></div></div><div id="viewFoot"></div>';
  cam.mount($('#camhost'));
}
function prepare(m,purpose,{reuse=true,notice='',geometry=savedGeometry,recover=false}={}){
  upgradeMatch(m);
  game=m;flow=purpose;page='cal';gate='paused';detector=null;cal=null;points=[];alignmentNote='';
  alignmentMode='opening';lastGrid=previousGrid=lockedGrid=null;lastScan=-Infinity;roiPlan=null;
  cam.setRoi(null);cam.minGap=Infinity;clearTimeout(armingTimer);stopGridEdit();
  rest();cameraLayout();
  $('#viewHead').innerHTML='<div class="setuphead"><button id="back" class="startlink">'+icon('back',16)+'Start</button><h1>Richt je camera</h1><p class="muted">Zet je gsm vast. Breng het lege bord volledig in beeld, met het getal 20 bovenaan.</p></div>';
  $('#viewGrid').className='camgrid';
  $('#viewLeft').innerHTML='';
  $('#viewRight').innerHTML='<section class="panel camhelp" id="camhelp"></section>';
  $('#viewFoot').innerHTML='';
  const host=$('#camhost');host.className='';host.hidden=false;host.querySelector('.cameraLabel')?.remove();
  cam.el.classList.remove('calibrate');cam.ink();cam.overlay.onclick=null;on('back',home);
  openCamera({reuse,notice,geometry,recover});
}
function captureGeometry(){
  if(!cal||!cam.width)return savedGeometry;
  return {aspect:cam.width/cam.height,zoom:cam.zoom,points:points.map(p=>({x:p.x/cam.width,y:p.y/cam.height}))};
}
function previousCalibration(geometry){
  if(!geometry||!Array.isArray(geometry.points)||Math.abs(geometry.zoom-cam.zoom)>.05||
    Math.abs(Math.log(geometry.aspect/(cam.width/cam.height)))>.028)return null;
  const ps=geometry.points.slice(0,5).map(p=>({x:p.x*cam.width,y:p.y*cam.height}));
  try{return {cal:calibrate(ps,cam.width,cam.height),points:ps};}catch{return null;}
}
async function openCamera({reuse=false,notice='',geometry=savedGeometry,recover=false}={}){
  const operation=++cameraAttempt;
  alignmentMode='opening';waitingForCamera=false;
  const current=()=>page==='cal'&&operation===cameraAttempt;
  $('#camhelp').innerHTML='<h2>'+(recover?'Camera opnieuw verbinden…':'Camera openen…')+'</h2><p class="muted">'+esc(notice||'Geef toestemming voor de achtercamera van je gsm.')+'</p>';
  try{
    if(!(reuse&&cam.active)){
      if(!await cam.start()||!current())return;
      if(geometry?.zoom&&cam.zoomRange){
        await cam.setZoom(geometry.zoom);
        if(!current())return;
      }
    }
    cam.minGap=Infinity;
    previousGrid=previousCalibration(geometry);
    if(previousGrid)showGrid(previousGrid,recover?'Camera hersteld · controleer je raster':'Vorig raster controleren');
    else searchBoard(notice);
  }catch(err){
    if(!current())return;
    cam.stop();
    cameraRetry(cameraMessage(err),geometry);
  }
}
function cameraRetry(message,geometry){
  alignmentMode='interrupted';
  $('#camhelp').innerHTML='<h2>Camera niet beschikbaar</h2><p class="error">'+esc(message)+'</p>'+action('Camera opnieuw openen','retry','primary','camera');
  if(flow==='resume')$('#camhelp').insertAdjacentHTML('beforeend',action('Verder zonder cameradetectie','manualGame'));
  on('retry',()=>openCamera({geometry}));
  on('manualGame',()=>{gate='paused';waitingMessage=message;startPlay();});
}
function searchBoard(notice=''){
  stopGridEdit();
  alignmentMode='search';points=[];cal=null;lastGrid=lockedGrid=null;lastScan=-Infinity;searchStarted=performance.now();scanGap=150;
  cam.ink();cam.overlay.onclick=null;cam.el.classList.remove('calibrate');cam.setRoi(null);roiPlan=null;cam.minGap=scanGap;
  const levels=cam.zoomRange?[1,1.5,2,3,4].filter(z=>z>=cam.zoomRange.min-.01&&z<=cam.zoomRange.max+.01):[];
  const zoomBar=levels.length>1?'<div class="zoombar"><span class="note">Zoom</span>'+levels.map(z=>action(z+'×','zoom'+String(z).replace('.','_'),Math.abs(cam.zoom-z)<.05?'primary':'sub')).join('')+'</div>':'';
  $('#camhelp').innerHTML='<h2>Bord zoeken…</h2><p>Houd het lege bord stil in beeld. Kies Zelf uitlijnen als je het bord ziet en de app het raster nog niet vindt.</p><div class="signal" id="searchHint" role="status">'+esc(notice||'Zorg dat de cijfers en draden scherp zijn.')+'</div>'+zoomBar+'<div class="actions">'+(previousGrid?action('Gebruik vorige indeling','previous'):'')+action('Zelf uitlijnen','align')+'</div>';
  on('align',alignment);on('previous',()=>showGrid(previousGrid,'Vorige indeling'));
  for(const z of levels)on('zoom'+String(z).replace('.','_'),async()=>{
    const operation=cameraAttempt;
    if(await cam.setZoom(z)&&page==='cal'&&operation===cameraAttempt){previousGrid=null;searchBoard();}
  });
}
function showGrid(grid,title){
  stopGridEdit();
  cam.minGap=Infinity;alignmentMode='check';cal=grid.cal;points=grid.points;lockedGrid=grid;
  cam.overlay.onclick=null;cam.el.classList.remove('calibrate');paintOverlay(cam.ink(),cal.forward);
  $('#camhelp').innerHTML='<h2>'+title+'</h2><p>Ligt het groene raster op de draden en staat de groene 20 bij jouw 20?</p><p class="note">Start met een leeg bord. Gooi zodra je “Klaar om te gooien” ziet.</p><div class="actions">'+action(flow==='new'?'Start wedstrijd':'Hervat wedstrijd','startCam','primary','play')+action('Raster aanpassen','editGrid')+action('20 verplaatsen','turn20')+action('Opnieuw zoeken','scan')+(title==='Indeling controleren'?action('Laatste punt wijzigen','adjust'):'')+'</div>';
  on('startCam',launchCameraGame);on('scan',()=>searchBoard());on('turn20',chooseTwenty);on('editGrid',editGrid);
  on('adjust',()=>{const count=points.length===5?4:3;cal=null;lockedGrid=null;points=points.slice(0,count);alignmentNote='';manualView();});
}
function screenPoint(event){
  const box=cam.overlay.getBoundingClientRect();
  return {x:(event.clientX-box.left)*cam.width/box.width,y:(event.clientY-box.top)*cam.height/box.height};
}
function stopGridEdit(){
  cam.overlay.onpointerdown=null;cam.overlay.onpointermove=null;
  cam.overlay.onpointerup=null;cam.overlay.onpointercancel=null;
}
function editGrid(){
  stopGridEdit();cam.overlay.onclick=null;cam.el.classList.add('calibrate');
  const original=lockedGrid,handles=original.points.slice(0,4).map(p=>({...p}));
  const bull=original.points[4];
  let current=original.cal,drag=-1,valid=true;
  function draw(){
    const ctx=cam.ink(),u=cam.width/cam.overlay.getBoundingClientRect().width;paintOverlay(ctx,current.forward);
    ctx.save();ctx.font='bold '+15*u+'px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    handles.forEach((p,i)=>{ctx.beginPath();ctx.arc(p.x,p.y,11*u,0,2*Math.PI);ctx.fillStyle='#ff982e';ctx.fill();ctx.lineWidth=2*u;ctx.strokeStyle='#fff';ctx.stroke();ctx.fillStyle='#241007';ctx.fillText(String(i+1),p.x,p.y);});ctx.restore();
  }
  function update(){
    try{current=calibrate(bull?[...handles,bull]:handles,cam.width,cam.height);valid=true;$('#gridError').textContent='';}
    catch(err){valid=false;$('#gridError').textContent=err.message;}
    draw();$('#saveGrid').disabled=!valid;
  }
  $('#camhelp').innerHTML='<h2>Raster aanpassen</h2><p>Sleep de vier oranje punten naar de buitenrand van de dubbelring, precies op de aangegeven draden:</p><ol class="rules"><li>Tussen 20 en 1</li><li>Tussen 6 en 10</li><li>Tussen 3 en 19</li><li>Tussen 11 en 14</li></ol><p>Controleer ook of het midden op de bull ligt. Staat de 20 verkeerd, kies daarna 20 verplaatsen.</p><p class="error" id="gridError" role="status"></p><div class="actions">'+action('Raster gebruiken','saveGrid','primary')+action('Opnieuw uitlijnen','alignGrid')+action('Annuleren','cancelGrid')+'</div>';
  cam.overlay.onpointerdown=e=>{
    const p=screenPoint(e),box=cam.overlay.getBoundingClientRect();
    const limit=40*cam.width/box.width;
    let distance=limit;drag=-1;
    handles.forEach((h,i)=>{const d=Math.hypot(p.x-h.x,p.y-h.y);if(d<distance){distance=d;drag=i;}});
    if(drag<0){$('#gridError').textContent='Raak een oranje punt aan en sleep het naar de draad.';return;}
    e.preventDefault();cam.overlay.setPointerCapture(e.pointerId);
  };
  cam.overlay.onpointermove=e=>{if(drag<0)return;e.preventDefault();const p=screenPoint(e);handles[drag]={x:Math.max(0,Math.min(cam.width,p.x)),y:Math.max(0,Math.min(cam.height,p.y))};update();};
  cam.overlay.onpointerup=cam.overlay.onpointercancel=()=>{drag=-1;};
  on('saveGrid',()=>{if(valid)showGrid({cal:current,points:bull?[...handles,bull]:handles},'Indeling controleren');});
  on('alignGrid',alignment);on('cancelGrid',()=>showGrid(original,'Indeling controleren'));draw();
}
function chooseTwenty(){
  stopGridEdit();
  cam.minGap=Infinity;alignmentMode='orientation';cam.el.classList.add('calibrate');
  $('#camhelp').innerHTML='<h2>Tik in vak 20</h2><p>Tik op het livebeeld midden in het vak onder het echte getal 20.</p>'+action('Terug','cancel20');
  on('cancel20',()=>showGrid(lockedGrid,'Indeling controleren'));
  cam.overlay.onclick=e=>{
    const fixed=orientTwenty(cal,screenPoint(e),cam.width,cam.height);
    if(fixed)showGrid(fixed,'Indeling controleren');else toast('Tik verder naar buiten, in vak 20.');
  };
}
function alignment(){
  stopGridEdit();
  cal=null;points=[];lastGrid=lockedGrid=null;alignmentNote='';manualView();
}
function manualView(){
  cam.minGap=Infinity;alignmentMode='manual';cam.el.classList.add('calibrate');
  const ctx=cam.ink(),i=points.length;
  const u=cam.unit;ctx.font='bold '+13*u+'px sans-serif';
  points.forEach((p,k)=>{ctx.beginPath();ctx.arc(p.x,p.y,5*u,0,2*Math.PI);ctx.fillStyle='#ffdc60';ctx.fill();ctx.fillText(String(k+1),p.x+7*u,p.y-4*u);});
  $('#camhelp').innerHTML='<div class="miniGuide">'+guide(i)+'</div><span class="eyebrow">Punt '+(i+1)+' van 5</span><h2>'+(i<4?'Tussen '+marks[i]:'Midden van de bullseye')+'</h2><p>'+(i<4?'Tik waar de draad tussen '+marks[i]+' de <strong>buitenkant van de dubbelring</strong> raakt.':'Tik op het exacte midden van de bullseye om de uitlijning te controleren.')+' Kijk naar het gele rondje op het voorbeeld.</p>'+(alignmentNote?'<p class="error">'+esc(alignmentNote)+'</p>':'')+'<div class="actions">'+(i?action('Vorig punt','undo'):'')+action('Automatisch zoeken','scan')+'</div>';
  on('undo',()=>{points.pop();alignmentNote='';manualView();});on('scan',()=>searchBoard());
  cam.overlay.onclick=e=>{
    points.push(screenPoint(e));alignmentNote='';
    if(points.length===5){
      try{showGrid({cal:calibrate(points,cam.width,cam.height),points},'Indeling controleren');return;}
      catch(err){points.pop();alignmentNote=err.message;}
    }
    manualView();
  };
}
function launchCameraGame(){
  if(!cam.stream||!cal)return;
  savedGeometry=captureGeometry();write('geometry',savedGeometry);
  if(flow==='new')queueSample(()=>discardTemporary());
  detector=makeDetector();lastTip=null;gate='arming';
  feedback='Houd het lege bord even stil.';persist();startPlay();
}
// From here on only a crop around the board is analysed, at the camera's own
// resolution, so a board far away still keeps all its detail.
function makeDetector(){
  roiPlan=planRoi(cal,cam.width,cam.height);
  cam.setRoi(roiPlan);cam.minGap=0;
  return new Detector(roiPlan.cw,roiPlan.ch,cropCal(cal,roiPlan));
}
function startPlay(){
  cameraLayout();page='play';keepAwake();
  $('#viewHead').innerHTML='<div class="between playtop"><h1 id="matchtitle"></h1><span id="status" class="status"></span></div>';
  $('#viewGrid').className='scoregrid';
  $('#viewLeft').innerHTML='<section class="panel scorecard" id="score"></section>';
  $('#viewRight').innerHTML='<section class="panel opponent" id="opponent"></section>';
  $('#viewFoot').innerHTML='<div id="message" aria-live="polite"></div><div id="controls"></div>';
  const host=$('#camhost');
  host.className='compactcam';host.hidden=game.mode!=='camera'||!cam.active;
  host.querySelector('.cameraLabel')?.remove();
  if(!host.hidden){
    host.insertAdjacentHTML('beforeend','<div class="cameraLabel">'+icon('camera',14)+'<button id="recal" class="linkbtn">Bord controleren</button></div>');
    cam.overlay.onclick=null;on('recal',()=>prepare(game,'resume',{geometry:captureGeometry()}));
  }
  renderGame();
  if(gate==='arming')watchArming();
}
function watchArming(){
  clearTimeout(armingTimer);armingFrames=0;
  armingTimer=setTimeout(()=>{
    if(page!=='play'||gate!=='arming')return;
    if(feedback===contrastMessage)return;
    feedback=armingFrames?'Het lege bord is nog niet bevestigd. Haal alle pijlen weg en houd de camera stil. Controleer het raster als het beeld verschoven is.':'Er komen geen camerabeelden aan. Open de camera opnieuw via Bord controleren.';
    renderGame();
  },8000);
}
function renderGame(){
  if(page!=='play')return;
  const s=replay(game),current=currentVisit(s),who=s.winner??s.actor;
  const last=s.boundary,finished=s.winner!==null;
  const avg=i=>s.stats[i].darts?new Intl.NumberFormat('nl-BE',{minimumFractionDigits:1,maximumFractionDigits:1}).format(s.stats[i].points*3/s.stats[i].darts):'—';
  const values=(current?.rows||[]).map(d=>d.code===null?'?':value(d.code));
  const pending=current?.end===null;
  const total=pending?'?':values.reduce((sum,n)=>sum+n,0);
  const formula=values.length?values.join(' + ')+' = '+total:'0';
  $('#matchtitle').textContent=(game.mode==='demo'?'Demo':'Wedstrijd')+' · Leg '+s.leg;
  $('#status').textContent=game.mode==='demo'?'Zonder camera':({
    live:'Camera actief',arming:'Leeg bord meten',cleared:'Bord lijkt leeg',hold:'Camera opnieuw instellen',
    paused:'Camera onderbroken',finished:'Afgelopen'
  }[gate]||'Camera');
  $('#score').innerHTML='<span class="eyebrow">'+(finished?'Matchwinnaar':'Aan de beurt')+'</span><div class="playername">'+esc(game.names[who])+'</div><div class="scorebig"><strong class="num">'+s.scores[who]+'</strong><small>over</small></div><div id="route"></div><div class="darts">'+[0,1,2].map(i=>{
    const row=current?.rows[i];
    return '<span'+(row?.code===null?' class="review-dart"':'')+'><i>'+(i+1)+'</i>'+(row?esc(reviewLabel(row)):'—')+'</span>';
  }).join('')+'</div><div class="visit-score"><p><b>'+formula+'</b> deze beurt</p><p>Beginstand '+(current?.start??s.scores[who])+' · '+(finished?'Eindstand ':'Na bevestiging ')+(current?current.end??'—':s.scores[who])+(current?.outcome==='bust'?' (bust)':'')+'</p></div><p class="note">Gemiddelde per 3 darts · '+avg(who)+'</p>';
  $('#opponent').innerHTML='<span class="eyebrow">Tegenstander</span><div class="between"><strong>'+esc(game.names[1-who])+'</strong><span class="opscore">'+s.scores[1-who]+'</span></div><div class="legline">Legstand <b>'+s.legs[who]+' – '+s.legs[1-who]+'</b> · '+(game.best===1?'Eén leg':'Best of '+game.best)+'</div><p class="note">Gemiddelde per 3 darts · '+avg(1-who)+'</p>';
  const projected=current?.end??s.scores[who];
  const route=finished||pending||current?.outcome?null:checkout(projected,s.remaining);
  $('#route').innerHTML=route?'<div class="checkout"><span class="eyebrow">'+projected+' over · Checkout</span><strong>'+route.map(routeLabel).join(' → ')+'</strong></div>':'';
  let text=feedback||'Klaar om te gooien',hint='';
  if(finished){text=game.names[who]+' wint de wedstrijd!';hint='Eindstand '+s.legs.join(' – ')+'.';}
  else if(gate==='paused'||gate==='hold'){text='Cameradetectie onderbroken';hint=waitingMessage;}
  else if(gate==='arming'){hint='Wacht op “Klaar om te gooien”.';}
  else if(gate==='cleared'){text='Pijlen lijken verwijderd';hint=canCommit(current)?'Controleer je worpen en bevestig het lege bord.':'Voeg ontbrekende pijlen of missers toe als je al klaar bent met gooien.';}
  else if(current?.outcome==='leg'){text='Checkout klaar voor bevestiging';}
  else if(current?.outcome==='bust'){text='Bust klaar voor bevestiging';}
  else if(current?.rows.length===3){text='Drie pijlen geregistreerd';}
  if(game.mode==='camera'&&current&&(current.rows.length===3||current.outcome)&&gate==='live')hint='Controleer je worpen en haal daarna je pijlen uit het bord.';
  if(storageFault)hint+=' Lokale opslag mislukt.';
  const review=current?.rows.find(d=>d.code===null);
  const discussion=review?'<div class="prompt"><h2>Controleer pijl '+review.number+'</h2><p>'+ (review.options?.length?'Kies het geraakte vak.':'De camera kon het raakpunt niet bepalen.')+' Je kunt je andere pijlen intussen gooien als de beurt nog loopt.</p><div class="actions">'+(review.options||[]).map((c,i)=>action(label(c),'choice'+i)).join('')+action('Kies een vak','reviewOther')+action('Geen worp','reviewIgnore')+'</div></div>':'';
  const previous=last&&!current?'<p class="last-visit">'+esc(game.names[last.who])+' · '+last.start+' → '+last.end+' · '+(last.outcome==='bust'?'bust':(last.start-last.end)+' punten'+(last.outcome==='leg'?' · leg gewonnen':''))+'</p>':'';
  $('#message').innerHTML='<div class="feedback"><strong>'+esc(text)+'</strong>'+(hint?'<p>'+esc(hint)+'</p>':'')+previous+'</div>'+discussion;
  if(review){
    (review.options||[]).forEach((code,i)=>on('choice'+i,()=>resolveReview(current.id,review.id,code)));
    on('reviewOther',()=>picker('Geraakt vak kiezen',code=>resolveReview(current.id,review.id,code)));
    on('reviewIgnore',()=>resolveReview(current.id,review.id,null));
  }
  let buttons='';
  if(gate==='paused')buttons+=action('Camera hervatten','resCam','primary','camera');
  if(gate==='hold')buttons+=action('Leeg bord opnieuw meten','resync','sub','camera');
  if(gate==='cleared'&&current&&s.remaining&&!current.outcome)buttons+=action('Verder in deze beurt','continue');
  if(!finished){
    if(s.remaining)buttons+=action(game.mode==='demo'?'Worp invoeren':'Worp toevoegen','addThrow',current?'sub':'primary','target');
    if(current?.rows.length){
      buttons+=action(game.mode==='demo'?'Beurt verwerken':current.outcome==='leg'?'Bord leeg · checkout bevestigen':'Bord leeg · beurt verwerken','end','primary','check');
    }
  }else buttons+=action('Revanche','rematch','primary','play');
  buttons+=action('Corrigeer worp','correct','sub','edit');
  $('#controls').innerHTML='<div class="actions playactions">'+buttons+'</div>';
  if($('#end'))$('#end').disabled=!canCommit(current);
  on('resCam',()=>prepare(game,'resume'));on('resync',()=>resumeIntake(false));
  on('continue',()=>{gate='live';feedback='Klaar om te gooien';renderGame();});
  on('addThrow',()=>insertDart(current&&game.visits.at(-1)));
  on('end',()=>finishTurn(current?.id));
  on('correct',corrections);on('rematch',()=>{const prev=game;cam.stop();rest();setup(prev.mode,prev);});
}
function finishTurn(id){
  const closed=commitVisit(game,id);
  if(!closed)return;
  persist();
  if(replay(game).winner!==null){nextTurn();return;}
  if(game.mode==='camera'&&detector){resumeIntake(true);return;}
  if(game.mode==='demo')nextTurn();
  else renderGame();
}
function resumeIntake(afterTurn){
  const liveCamera=Boolean(detector&&cam.stream);
  if(!liveCamera)return;
  if(afterTurn&&gate!=='hold'&&detector.empty)detector.waitEmpty();
  else detector=makeDetector();
  gate='arming';feedback=(afterTurn?'Beurt verwerkt. ':'')+'Houd het lege bord even stil.';
  watchArming();renderGame();
}
function frameTick(frame,now,rgba){
  if(page==='cal'){
    if(!rgba||alignmentMode!=='search'||sheet.open||now-lastScan<scanGap)return;
    lastScan=now;
    const t0=performance.now(),grid=findBoard(rgba,cam.width,cam.height);
    // Scan as often as the phone can afford: faster phones lock on sooner.
    scanGap=Math.max(120,(performance.now()-t0)*1.3);cam.minGap=scanGap;
    const lastTwenty=lastGrid&&mapPoint(lastGrid.cal.forward,polar(140,0));
    const alignedGrid=grid&&lastTwenty&&orientTwenty(grid.cal,lastTwenty,cam.width,cam.height);
    if(grid&&(sameGrid(grid,lastGrid)||sameGrid(alignedGrid,lastGrid))){
      // Preserve a previously corrected 20 only when its whole grid still coincides.
      if(previousGrid){
        const twenty=mapPoint(previousGrid.cal.forward,polar(140,0));
        const aligned=orientTwenty(grid.cal,twenty,cam.width,cam.height);
        if(sameGrid(aligned,previousGrid)){showGrid(aligned,'Bord gevonden');return;}
      }
      showGrid(grid,'Bord gevonden');return;
    }
    lastGrid=grid;
    const hint=$('#searchHint');if(!hint)return;
    let sum=0,n=0;for(let i=0;i<frame.length;i+=89){sum+=frame[i];n++;}
    hint.textContent=grid?'Bord in beeld. Houd je gsm nog even stil.':now-searchStarted>4000?'Je camera geeft beeld. Het bord is nog niet automatisch gevonden. Kies Zelf uitlijnen als je de draden duidelijk ziet.':sum/n<43?'Weinig licht. Verlicht het bord beter.':sum/n>221?'Vermijd tegenlicht.':'Zorg dat het hele bord in beeld is. Zijn rood en groen duidelijk zichtbaar?';
    return;
  }
  if(page!=='play'||!detector||document.hidden||['paused','finished','hold'].includes(gate))return;
  if(gate==='arming')armingFrames++;
  const result=detector.step(frame,now);if(!result)return;
  if(result.kind==='armed'||result.kind==='clear'){nextTurn();return;}
  if(result.kind==='lowContrast'){
    if(feedback!==contrastMessage){feedback=contrastMessage;renderGame();}
    return;
  }
  if(result.kind==='empty'){
    if(currentVisit(replay(game))){gate='cleared';lastTip=null;paintOverlay(cam.ink(),cal.forward);renderGame();}
    return;
  }
  if(result.kind==='blocked'){
    if(gate==='live'&&feedback!=='Maak het zicht op het bord vrij.'){feedback='Maak het zicht op het bord vrij.';renderGame();}
    return;
  }
  if(result.kind==='unchanged'){
    if(gate==='live'&&['Maak het zicht op het bord vrij.',contrastMessage].includes(feedback)){feedback='Klaar om te gooien';renderGame();}
    return;
  }
  if(result.kind==='change'){
    if(gate!=='live'&&gate!=='cleared')return;
    gate='live';
    let added=0;
    for(const proposal of result.darts){
      const code=proposal.certain?proposal.options[0]:null;
      const dart=recordThrow(game,code,proposal.options);
      if(!dart)break;
      added++;
      capture(dart.id,{...result,options:proposal.options,tip:proposal.tip});
      if(proposal.tip)lastTip=toFrame(roiPlan,proposal.tip);
    }
    if(lastTip)paintOverlay(cam.ink(),cal.forward,lastTip);
    if(added)persist();
    feedback=added?'Worp geregistreerd':'Beurt vol. Controleer de geregistreerde worpen.';
    renderGame();
  }
}
function nextTurn(){
  clearTimeout(armingTimer);
  const s=replay(game);
  gate=s.winner===null?'live':'finished';feedback=game.mode==='camera'?'Klaar om te gooien':'Kies een vak voor je volgende worp.';
  if(s.winner!==null){
    rest();cam.stop();detector=null;
    $('#camhost').hidden=true;
  }
  if(detector&&cal){lastTip=null;paintOverlay(cam.ink(),cal.forward);}
  renderGame();
}
function queueSample(fn){
  sampleJobs=sampleJobs.then(fn).catch(()=>toast('Voorbeeld kon niet lokaal worden opgeslagen of gelezen.'));
  return sampleJobs;
}
function capture(id,pair){
  if(saveSamples&&game.mode==='camera'&&pair?.before&&pair?.after){
    const w=detector?detector.w:cam.width,h=detector?detector.h:cam.height,geometry=detector?detector.cal:cal;queueSample(()=>stash(id,pair,w,h,geometry));
  }
}
function manualPair(){
  if(!detector?.base||!cam.frame)return null;
  return {before:detector.base,after:cam.frame,options:[],tip:null};
}
function resolveReview(visitId,dartId,code){
  const visit=game.visits.at(-1),dart=visit?.darts.find(d=>d.id===dartId);
  if(visit?.id!==visitId||visit.ended||dart?.code!==null)return;
  if(code===null){
    visit.darts.splice(visit.darts.indexOf(dart),1);
    if(!visit.darts.length)game.visits.pop();
    saveCorrection(dart.id,null,'genegeerd',dart.options?.[0]);
  }else{
    dart.code=code;saveCorrection(dart.id,code,'bevestigd',dart.options?.[0]);delete dart.options;
  }
  dismiss();persist();renderGame();
}
function cameraLost(message){
  if(!['play','cal'].includes(page)||game?.mode!=='camera'||gate==='finished')return;
  const purpose=page==='play'?'resume':flow,geometry=captureGeometry();
  dismiss();cam.stop();
  if(!document.hidden&&performance.now()-lastRecovery>15000){
    lastRecovery=performance.now();
    prepare(game,purpose,{reuse:false,notice:message,geometry,recover:true});
    return;
  }
  waitingForCamera=document.hidden;
  if(page==='play'){
    clearTimeout(armingTimer);detector=null;gate='paused';rest();
    waitingMessage=message;
    $('#camhost').hidden=true;renderGame();
  }else cameraRetry(message,geometry);
}
function cameraResized(){
  if(!['play','cal'].includes(page)||game?.mode!=='camera'||alignmentMode==='opening')return;
  dismiss();
  prepare(game,page==='play'?'resume':flow,{notice:'Het camerabeeld heeft een andere verhouding. Lijn het bord in het nieuwe beeld uit.'});
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){hiddenAt=performance.now();return;}
  cam.wake();
  if(waitingForCamera&&['play','cal'].includes(page)){
    waitingForCamera=false;lastRecovery=performance.now();
    prepare(game,page==='play'?'resume':flow,{reuse:false,notice:'De camera was in de achtergrond gestopt.',recover:true});
    return;
  }
  if(page!=='play')return;
  keepAwake();
  if(game.mode==='camera'&&detector&&['live','cleared','arming'].includes(gate)&&hiddenAt!==null&&performance.now()-hiddenAt>1200){
    clearTimeout(armingTimer);gate='hold';
    waitingMessage='Controleer je worpen. Maak het bord leeg voor je de herkenning hervat.';
    renderGame();
  }
});
function picker(title,choose,extras='',initial='S'){
  let mult=['S','D','T'].includes(initial)?initial:'S';
  modal(title,'<div class="seg" id="multipliers"></div><div class="pickergrid" id="numbers"></div><div class="specials">'+action('Mis · 0','pickM')+action('Bull · 25','pick25')+action('Bullseye · 50','pick50')+'</div>'+extras);
  function paint(){
    $('#multipliers').innerHTML=['S','D','T'].map((m,i)=>'<button data-m="'+m+'" aria-pressed="'+(m===mult)+'" class="'+(m===mult?'on':'')+'">'+['Enkel','Dubbel','Triple'][i]+'</button>').join('');
    $('#multipliers').onclick=e=>{if(e.target.dataset.m){mult=e.target.dataset.m;paint();}};
    $('#numbers').innerHTML=Array.from({length:20},(_,i)=>'<button class="pick" data-n="'+(i+1)+'">'+(i+1)+'</button>').join('');
    $('#numbers').onclick=e=>{if(e.target.dataset.n)choose(mult+e.target.dataset.n);};
  }
  paint();on('pickM',()=>choose('M'));on('pick25',()=>choose('B25'));on('pick50',()=>choose('B50'));
}
function corrections(){
  const s=replay(game),current=currentVisit(s);
  let html='<p class="note">Kies een worp om het vak te wijzigen of de worp te verwijderen.</p>';
  if(s.winner===null&&!current){
    html+='<div class="actions">'+action('Worp toevoegen · '+esc(game.names[s.actor]),'addNew','primary')+'</div>';
  }
  const visible=new Map(s.history.map(r=>[r.id,r]));
  for(const visit of [...game.visits].reverse()){
    const record=visible.get(visit.id);
    if(!record)continue;
    html+='<div class="group"><span class="tag">'+esc(game.names[record.who])+' · Leg '+record.leg+(record.closed?'':' · Huidige beurt')+'</span>';
    for(const [i,dart] of visit.darts.entries()){
      html+='<button class="rowbtn" data-dart="'+esc(dart.id)+'"><span>Pijl '+(i+1)+' · <b>'+esc(reviewLabel(dart))+'</b></span>'+icon('edit',16)+'</button>';
      if(!record.closed&&i>0)html+='<button class="linkbtn" data-move="'+esc(dart.id)+'">Pijl '+(i+1)+' één plaats eerder zetten</button>';
    }
    if(visit.darts.length<3)html+='<button class="linkbtn" data-add="'+esc(visit.id)+'">+ Worp toevoegen in deze beurt</button>';
    if(visit.ended&&visit===game.visits.at(-1))html+='<button class="linkbtn" data-reopen="'+esc(visit.id)+'">Laatste beurt heropenen</button>';
    html+='</div>';
  }
  modal('Corrigeer worp',html);
  on('addNew',()=>insertDart(null));
  $('#sheetbody').onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const {dart,add,reopen,move}=button.dataset;
    if(dart)editDart(dart);
    if(add)insertDart(game.visits.find(v=>v.id===add));
    if(reopen){
      const visit=game.visits.at(-1);
      if(visit?.id!==reopen)return;
      applyCorrection(visit,()=>{visit.ended=false;},'Beurt heropend.');
    }
    if(move){
      const visit=game.visits.at(-1),i=visit?.darts.findIndex(d=>d.id===move);
      if(!visit||visit.ended||!(i>0))return;
      applyCorrection(visit,()=>{[visit.darts[i-1],visit.darts[i]]=[visit.darts[i],visit.darts[i-1]];},'Volgorde bijgewerkt.');
    }
  };
}
function saveCorrection(id,code,verb,old){
  if(saveSamples&&game.mode==='camera')queueSample(async()=>{
    const kept=await example(id,code,verb,old);
    if(!kept)toast('Score hersteld. Voor deze worp was geen beeldpaar bewaard.');
  });
}
function editDart(id){
  const visit=game.visits.find(v=>v.darts.some(d=>d.id===id)),dart=visit?.darts.find(d=>d.id===id);
  if(!dart)return;
  picker('Pijl aanpassen · '+reviewLabel(dart),code=>{
    const old=dart.code;
    if(applyCorrection(visit,()=>{dart.code=code;delete dart.options;},'Worp aangepast.'))saveCorrection(id,code,'gewijzigd',old);
  },'<div class="actions">'+action('Worp verwijderen','deleteDart','danger','trash')+'</div>',dart.code?.[0]);
  on('deleteDart',()=>{
    if(applyCorrection(visit,()=>{visit.darts.splice(visit.darts.indexOf(dart),1);},'Worp verwijderd.'))saveCorrection(id,null,'verwijderd',dart.code);
  });
}
function insertDart(visit){
  const snapshot=visit?.darts.map(d=>d.id).join(',')||'',index=visit?.darts.length||0;
  let position=index;
  picker('Worp toevoegen',code=>{
    const current=currentVisit(replay(game));
    if((!visit&&current)||(visit&&(visit.darts.length>=3||visit.darts.map(d=>d.id).join(',')!==snapshot))){
      dismiss();toast('De camera registreerde intussen een worp. Controleer eerst de bijgewerkte beurt.');return;
    }
    if(!visit){
      const dart=recordThrow(game,code);
      if(!dart)return;
      capture(dart.id,manualPair());dismiss();persist();renderGame();
      return;
    }
    const dart={id:crypto.randomUUID(),code};
    if(applyCorrection(visit,()=>{visit.darts.splice(position,0,dart);},'Worp toegevoegd.')){
      if(!visit.ended)capture(dart.id,manualPair());
      saveCorrection(dart.id,code,'toegevoegd',null);
    }
  },index?'<label class="field" style="margin-top:14px">Plaats in de beurt<select id="position">'+Array.from({length:index+1},(_,i)=>'<option value="'+i+'" '+(i===index?'selected':'')+'>Pijl '+(i+1)+'</option>').join('')+'</select></label>':'');
  if($('#position'))$('#position').onchange=e=>position=+e.target.value;
}
function applyCorrection(visit,change,message){
  const index=game.visits.indexOf(visit);
  if(index<0)return false;
  const before=replay(game),original=structuredClone(visit);
  const later=before.history.slice(index+1);
  change();
  if(!visit.ended&&!visit.darts.length)game.visits.splice(index,1);
  const after=replay(game);
  if(later.some(record=>!after.history.some(r=>r.id===record.id&&r.who===record.who&&r.leg===record.leg))){
    if(game.visits.includes(visit))game.visits[index]=original;
    else game.visits.splice(index,0,original);
    dismiss();toast('Deze wijziging zou latere worpen bij een andere speler of leg zetten.');return false;
  }
  dismiss();persist();feedback=message;
  if(after.winner!==null)nextTurn();
  else if(game.mode==='camera'&&!detector){
    gate='paused';waitingMessage='Controleer het lege bord om verder te spelen.';
  }else if(game.mode==='demo')gate='live';
  if(page==='play'&&after.winner===null&&gate!=='paused')keepAwake();
  renderGame();toast(message);return true;
}
async function settings(){
  const instance=++exampleSession;
  modal('Instellingen','<p class="note">Versie 15 · Pijlherkenning</p><label class="setting"><input type="checkbox" id="saveSamples" '+(saveSamples?'checked':'')+'>Bewaar voorbeelden om herkenning te verbeteren</label><p class="note">Oche bewaart dan lokaal de grijsbeelden vóór en na een worp voor mogelijke correcties. Bij een correctie blijven die beelden, de voorspelling en het juiste vak als voorbeeld bewaard. Er worden geen beelden verstuurd.</p><div class="group"><strong id="count">Opgeslagen voorbeelden</strong><div class="actions">'+action('Exporteer JSON','export')+action('Wis beelden','erase','danger')+'</div></div><p class="note">Tijdelijke beelden horen bij de huidige camerawedstrijd. Je kan alle beelden wissen en je wedstrijd behouden.</p><div class="group"><h3>Op je beginscherm</h3><p class="note">iPhone: open in Safari, tik op Deel en dan op Zet op beginscherm. Android: open het Chrome-menu en kies App installeren of Toevoegen aan startscherm.</p></div>');
  $('#saveSamples').onchange=e=>{
    saveSamples=e.target.checked;write('samples',saveSamples);
    if(!saveSamples)queueSample(discardTemporary);
  };
  on('export',()=>queueSample(exportExamples));
  on('erase',()=>{modal('Alle beelden wissen?','<p>Dit verwijdert alle tijdelijke bordbeelden en opgeslagen correctievoorbeelden op deze gsm.</p><div class="actions">'+action('Alle beelden wissen','eraseYes','danger')+action('Annuleren','cancelErase')+'</div>');on('cancelErase',settings);on('eraseYes',()=>queueSample(async()=>{await eraseExamples();toast('Alle beelden gewist.');settings();}));});
  try{await sampleJobs;const count=await sampleCount();if(instance===exampleSession&&$('#count'))$('#count').textContent=count+' opgeslagen voorbeeld'+(count===1?'':'en');}catch{if($('#count'))$('#count').textContent='Beeldopslag niet beschikbaar';}
}
if('serviceWorker'in navigator&&isSecureContext)navigator.serviceWorker.register('./sw.js').catch(()=>toast('Offline openen is in deze browser niet beschikbaar.'));
home();
