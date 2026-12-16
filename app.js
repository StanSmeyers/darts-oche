import {replay,newMatch,recordThrow,activeVisit,checkout,label,routeLabel,value} from './game.js';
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
let detectionQueue=[],detector=null,gate='live',feedback='',lastAlt=null,lastTip=null,wake=null,wakeGeneration=0,toastTimer,dialogCleanup=null;
let saveSamples=read('samples',false),sampleJobs=Promise.resolve(),exampleSession=0;
let savedGeometry=read('geometry',null),alignmentNote='',waitingMessage='';
let alignmentMode='search',lastScan=0,lastGrid=null,previousGrid=null,lockedGrid=null,scanGap=150,roiPlan=null,armingTimer=null,armingFrames=0;
const cam=new Camera(frameTick,message=>suspend(message));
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
  page='home';flow='';detector=null;gate='live';cam.stop();rest();game=null;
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
  if(replay(m).winner!==null){game=m;gate='finished';feedback='Wedstrijd afgelopen.';startPlay();return;}
  prepare(m,'resume');
}
function prepare(m,purpose){
  if(m.version!==2){const old=replay(m);for(const r of old.history){if(r.closed)m.visits.find(v=>v.id===r.id).ended=true;}m.version=2;}
  game=m;flow=purpose;page='cal';gate='paused';detector=null;cal=null;points=[];alignmentNote='';
  alignmentMode='opening';lastGrid=previousGrid=lockedGrid=null;lastScan=-Infinity;roiPlan=null;cam.setRoi(null);cam.minGap=0;
  rest();main.innerHTML='<div class="setuphead"><button id="back" class="startlink">'+icon('back',16)+'Start</button><h1>Richt je camera</h1><p class="muted">Zet je gsm vast. Breng het lege bord volledig in beeld, met het getal 20 bovenaan.</p></div><div class="camgrid"><div id="camhost"></div><section class="panel camhelp" id="camhelp"></section></div>';
  cam.mount($('#camhost'));cam.el.classList.remove('calibrate');cam.ink();cam.overlay.onclick=null;on('back',home);
  openCamera();
}
async function openCamera(){
  $('#camhelp').innerHTML='<h2>Camera openen…</h2><p class="muted">Geef toestemming voor de achtercamera van je gsm.</p>';
  try{
    if(!await cam.start()||page!=='cal')return;
    if(savedGeometry&&savedGeometry.zoom&&cam.zoomRange){await cam.setZoom(savedGeometry.zoom);if(page!=='cal')return;}
    const sameZoom=Math.abs((savedGeometry&&savedGeometry.zoom||1)-cam.zoom)<.05;
    if(savedGeometry&&sameZoom&&Array.isArray(savedGeometry.points)&&Math.abs(savedGeometry.aspect-cam.width/cam.height)<.025){
      const ps=savedGeometry.points.slice(0,4).map(p=>({x:p.x*cam.width,y:p.y*cam.height}));
      try{previousGrid={cal:calibrate(ps,cam.width,cam.height),points:ps};}catch{previousGrid=null;}
    }
    searchBoard();
  }catch(err){
    if(page!=='cal')return;
    cam.stop();$('#camhelp').innerHTML='<h2>Camera niet beschikbaar</h2><p class="error">'+esc(cameraMessage(err))+'</p>'+action('Opnieuw proberen','retry','primary','camera');on('retry',openCamera);
  }
}
function searchBoard(){
  stopGridEdit();
  alignmentMode='search';points=[];cal=null;lastGrid=lockedGrid=null;lastScan=-Infinity;
  cam.ink();cam.overlay.onclick=null;cam.el.classList.remove('calibrate');cam.setRoi(null);roiPlan=null;cam.minGap=scanGap;
  const levels=cam.zoomRange?[1,1.5,2,3,4].filter(z=>z>=cam.zoomRange.min-.01&&z<=cam.zoomRange.max+.01):[];
  const zoomBar=levels.length>1?'<div class="zoombar"><span class="note">Zoom</span>'+levels.map(z=>action(z+'×','zoom'+String(z).replace('.','_'),Math.abs(cam.zoom-z)<.05?'primary':'sub')).join('')+'</div>':'';
  $('#camhelp').innerHTML='<h2>Bord zoeken…</h2><p>Houd het bord stil in beeld. Het mag van ver of schuin zijn, als het hele bord en de cijferring maar zichtbaar zijn.</p><div class="signal" id="searchHint" role="status">Zorg dat de cijfers en draden scherp zijn.</div>'+zoomBar+'<div class="actions">'+(previousGrid?action('Gebruik vorige indeling','previous'):'')+action('Zelf uitlijnen','align')+'</div>';
  on('align',alignment);on('previous',()=>showGrid(previousGrid,'Vorige indeling'));
  for(const z of levels)on('zoom'+String(z).replace('.','_'),async()=>{if(await cam.setZoom(z)){previousGrid=null;lastGrid=null;searchBoard();}});
}
function showGrid(grid,title){
  stopGridEdit();
  cam.minGap=1e9;alignmentMode='check';cal=grid.cal;points=grid.points;lockedGrid=grid;
  cam.overlay.onclick=null;cam.el.classList.remove('calibrate');paintOverlay(cam.ink(),cal.forward);
  $('#camhelp').innerHTML='<h2>'+title+'</h2><p>Ligt het groene raster op de draden en staat de groene 20 bij jouw 20?</p><p class="note">Start met een leeg bord. Gooi zodra je “Klaar om te gooien” ziet.</p><div class="actions">'+action(flow==='new'?'Start wedstrijd':'Hervat wedstrijd','startCam','primary','play')+action('Raster aanpassen','editGrid')+action('20 verplaatsen','turn20')+action('Opnieuw zoeken','scan')+(title==='Indeling controleren'?action('Laatste punt wijzigen','adjust'):'')+'</div>';
  on('startCam',launchCameraGame);on('scan',searchBoard);on('turn20',chooseTwenty);on('editGrid',editGrid);
  on('adjust',()=>{cal=null;lockedGrid=null;points=points.slice(0,3);alignmentNote='';manualView();});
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
  let current=original.cal,drag=-1,valid=true;
  function draw(){
    const ctx=cam.ink(),u=cam.width/cam.overlay.getBoundingClientRect().width;paintOverlay(ctx,current.forward);
    ctx.save();ctx.font='bold '+15*u+'px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    handles.forEach((p,i)=>{ctx.beginPath();ctx.arc(p.x,p.y,11*u,0,2*Math.PI);ctx.fillStyle='#ff982e';ctx.fill();ctx.lineWidth=2*u;ctx.strokeStyle='#fff';ctx.stroke();ctx.fillStyle='#241007';ctx.fillText(String(i+1),p.x,p.y);});ctx.restore();
  }
  function update(){
    try{current=calibrate(handles,cam.width,cam.height);valid=true;$('#gridError').textContent='';}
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
  on('saveGrid',()=>{if(valid)showGrid({cal:current,points:handles.map(p=>({...p}))},'Indeling controleren');});
  on('alignGrid',alignment);on('cancelGrid',()=>showGrid(original,'Indeling controleren'));draw();
}
function chooseTwenty(){
  stopGridEdit();
  cam.minGap=1e9;alignmentMode='orientation';cam.el.classList.add('calibrate');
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
  cam.minGap=1e9;alignmentMode='manual';cam.el.classList.add('calibrate');
  const ctx=cam.ink(),i=points.length;
  const u=cam.unit;ctx.font='bold '+13*u+'px sans-serif';
  points.forEach((p,k)=>{ctx.beginPath();ctx.arc(p.x,p.y,5*u,0,2*Math.PI);ctx.fillStyle='#ffdc60';ctx.fill();ctx.fillText(String(k+1),p.x+7*u,p.y-4*u);});
  $('#camhelp').innerHTML='<div class="miniGuide">'+guide(i)+'</div><span class="eyebrow">Punt '+(i+1)+' van 4</span><h2>Tussen '+marks[i]+'</h2><p>Tik op het livebeeld waar de draad tussen '+marks[i]+' de <strong>buitenkant van de dubbelring</strong> raakt. Kijk naar het gele rondje op het voorbeeld.</p>'+(alignmentNote?'<p class="error">'+esc(alignmentNote)+'</p>':'')+'<div class="actions">'+(i?action('Vorig punt','undo'):'')+action('Automatisch zoeken','scan')+'</div>';
  on('undo',()=>{points.pop();alignmentNote='';manualView();});on('scan',searchBoard);
  cam.overlay.onclick=e=>{
    points.push(screenPoint(e));alignmentNote='';
    if(points.length===4){
      try{showGrid({cal:calibrate(points,cam.width,cam.height),points},'Indeling controleren');return;}
      catch(err){points.pop();alignmentNote=err.message;}
    }
    manualView();
  };
}
function launchCameraGame(){
  if(!cam.stream||!cal)return;
  savedGeometry={aspect:cam.width/cam.height,zoom:cam.zoom,points:points.map(p=>({x:p.x/cam.width,y:p.y/cam.height}))};write('geometry',savedGeometry);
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
  // Keep the live video in the document while replacing the calibration screen.
  // Removing it can interrupt playback in iOS Safari.
  if(game.mode==='camera'&&cam.stream&&cam.el.isConnected)document.body.append(cam.el);
  page='play';keepAwake();
  main.innerHTML='<div class="between playtop"><h1 id="matchtitle"></h1><span id="status" class="status"></span></div><div class="scoregrid"><section class="panel scorecard" id="score"></section><div class="sidepanel"><section class="panel opponent" id="opponent"></section><div id="gamecam"></div></div></div><div id="message" aria-live="polite"></div><div id="controls"></div>';
  if(game.mode==='camera'&&cam.stream){$('#gamecam').className='compactcam';cam.mount($('#gamecam'));$('#gamecam').insertAdjacentHTML('beforeend','<div class="cameraLabel">'+icon('camera',14)+'<button id="recal" class="linkbtn">Bord controleren</button></div>');cam.overlay.onclick=null;on('recal',()=>prepare(game,'resume'));}
  renderGame();
  clearTimeout(armingTimer);armingFrames=0;
  if(gate==='arming')armingTimer=setTimeout(()=>{
    if(page!=='play'||gate!=='arming')return;
    feedback=armingFrames?'Het camerabeeld beweegt te veel om het lege bord te meten. Zet je telefoon vast en zorg voor gelijkmatig licht.':'Er komen geen camerabeelden aan. Open de camera opnieuw via Bord controleren.';
    renderGame();
  },8000);
}
function renderGame(){
  if(page!=='play')return;
  const s=replay(game),b=s.boundary,waiting=gate==='finished'||(gate==='clear'&&(s.winner!==null||b?.outcome==='leg')),who=s.winner??(waiting&&b?b.who:s.actor);
  const current=s.history.at(-1),visit=(!current?.closed||waiting)?current:null;
  const avg=i=>s.stats[i].darts?(s.stats[i].points*3/s.stats[i].darts).toFixed(1):'?';
  $('#matchtitle').textContent=(game.mode==='demo'?'Demo':'Wedstrijd')+' · Leg '+(waiting&&b?b.leg:s.leg);
  $('#status').textContent=game.mode==='demo'?'Zonder camera':({live:'Camera actief',arming:'Leeg bord meten',clear:'Bord vrijmaken',choice:'Bevestiging nodig',rebase:'Bord meten',paused:'Gepauzeerd',finished:'Afgelopen'}[gate]||'Camera');
  $('#score').innerHTML='<span class="eyebrow">'+(s.winner!==null?'Matchwinnaar':waiting&&b?.outcome==='leg'?'Legwinnaar':waiting?'Beurt afgerond':'Aan de beurt')+'</span><div class="playername">'+esc(game.names[who])+'</div><div class="scorebig"><strong class="num">'+(waiting&&b?b.end:s.scores[who])+'</strong><small>over</small></div><div id="route"></div><div class="darts">'+[0,1,2].map(i=>'<span><i>'+(i+1)+'</i>'+(visit?.rows[i]?esc(label(visit.rows[i].code,true)):'—')+'</span>').join('')+'</div><p class="note">3-dart average: '+avg(who)+'</p>'+(visit?'<p class="note">Beginstand: '+visit.start+' - '+(visit.rows.map(d=>value(d.code)).join(' + ')||'0')+' = '+visit.rows.reduce((n,d)=>n+value(d.code),0)+' - Na verwerking: '+visit.end+(visit.outcome==='bust'?' (bust)':'')+'</p>':'');
  $('#opponent').innerHTML='<span class="eyebrow">Tegenstander</span><div class="between"><strong>'+esc(game.names[1-who])+'</strong><span class="opscore">'+(waiting&&b?.outcome==='leg'?opponentBefore(s,b):s.scores[1-who])+'</span></div><div class="legline">Legstand <b>'+s.legs[who]+' – '+s.legs[1-who]+'</b> · '+(game.best===1?'Eén leg':'Best of '+game.best)+'</div><p class="note">3-dart average: '+avg(1-who)+'</p>';
  const route=(gate==='live'||(gate==='clear'&&!waiting))&&s.winner===null?checkout(current&&!current.closed?current.end:s.scores[s.actor],s.remaining):null;
  $('#route').innerHTML=route?'<div class="checkout"><span class="eyebrow">'+s.scores[s.actor]+' over · Checkout</span><strong>'+route.map(routeLabel).join(' → ')+'</strong></div>':'';
  let text=feedback||'Klaar om te gooien',hint='';
  if(s.winner!==null){text=game.names[s.winner]+' wint de wedstrijd!';hint=gate==='clear'?'Haal je pijlen uit het bord.':'Eindstand '+s.legs.join(' – ')+'.';}
  else if(gate==='clear'){
    if(b?.outcome==='leg'){text=game.names[b.who]+' wint de leg!';hint='Haal je pijlen uit het bord.';}
    else{text=b?.outcome==='bust'?'Bust · '+game.names[b.who]+' terug naar '+b.start:game.names[b.who]+' gooide '+(b.start-b.end)+' · nu '+b.end+' over';hint=game.names[s.actor]+' is aan de beurt. Haal eerst de pijlen uit het bord.';}
  }
  else if(gate==='arming'){text=feedback||'Houd het lege bord even stil';hint='Je krijgt een teken zodra je mag gooien.';}
  else if(gate==='rebase'){hint='Wacht tot het bord stabiel is voor de volgende pijl.';}
  else if(gate==='paused'){text='Wedstrijd gepauzeerd';hint=waitingMessage;}
  else if(gate==='live'&&current&&!current.closed&&(current.rows.length>=3||current.outcome)){hint='Haal de pijlen uit het bord; de volgende beurt start automatisch.';}
  else if(gate==='live'&&current?.rows.length){const row=current.rows.at(-1);hint=text===label(row.code)+' · '+row.after+' over'?'Pijl '+row.number+' van 3 · '+game.names[current.who]:'Laatste worp · '+game.names[current.who]+' · '+label(row.code)+' · '+row.after+' over';}
  if(storageFault)hint+=' Lokale opslag mislukt.';
  const alts=lastAlt&&['live','clear'].includes(gate)&&lastAlt.options.length?lastAlt:null;
  const altHtml=alts?'<div class="alts"><span>Of toch:</span>'+alts.options.map((c,i)=>action(label(c,true)||label(c),'alt'+i,'sub')).join('')+'</div>':'';
  const proposal=detector?.pending;
  $('#message').innerHTML=gate==='choice'&&proposal?'<div class="prompt"><h2>Welk vak raakte je?</h2><p>De score wacht. Bevestig de worp voordat je verder gooit.</p><div class="actions">'+proposal.options.map((c,i)=>action(label(c),'choice'+i,'sub')).join('')+action('Ander vak','other')+action('Geen worp','ignore')+'</div></div>':'<div class="feedback"><strong>'+esc(text)+'</strong>'+(hint?'<p>'+esc(hint)+'</p>':'')+altHtml+'</div>';
  if(alts)alts.options.forEach((c,i)=>on('alt'+i,()=>swapDart(alts.id,c)));
  if(proposal&&gate==='choice'){
    proposal.options.forEach((c,i)=>on('choice'+i,()=>confirmThrow(c,proposal)));on('other',()=>picker('Welk vak raakte je?',c=>{dismiss();confirmThrow(c,proposal);}));
    on('ignore',()=>{detector.accept();feedback='Detectie genegeerd.';showDetection();});
  }
  let buttons='';
  if(gate==='paused'){buttons+=action('Camera hervatten','resCam','primary','camera');}
  if(gate==='live'&&s.winner===null){
    const full=current&&!current.closed&&(current.rows.length>=3||current.outcome);
    if(!full){
      if(game.mode==='demo')buttons+=action('Worp invoeren','demoThrow','primary','target');
      buttons+=action('Gemiste pijl - 0','miss');
    }
    if(game.mode==='demo')buttons+=action('Beurt afronden','end','primary');
  }
  if(gate==='clear'&&s.winner===null)buttons+=action(game.mode==='demo'?'Volgende beurt':'Bord is leeg','manualClear');
  if(s.winner!==null)buttons+=action('Revanche','rematch','primary','play');
  buttons+=action('Corrigeer worp','correct','sub','edit');
  $('#controls').innerHTML='<div class="actions playactions">'+buttons+'</div>';
  on('resCam',()=>prepare(game,'resume'));on('demoThrow',()=>picker('Worp invoeren',c=>{dismiss();confirmThrow(c);}));
  on('miss',()=>confirmThrow('M',null,true));on('end',()=>{
    if(gate!=='live')return;
    const last=replay(game).history.at(-1);
    if(!last||last.closed||!last.rows.length){toast('Voeg eerst een pijl toe.');return;}
    const v=game.visits.at(-1);if(!v||v.ended)return;
    v.ended=true;persist();lastAlt=null;detectionQueue=[];
    if(game.mode==='camera'&&detector){detector.rebase();gate='rebase';feedback='Beurt verwerkt. Het lege bord wordt gemeten.';renderGame();}
    else nextTurn();
  });
  on('manualClear',()=>{if(game.mode==='demo')nextTurn();else modalClear();});
  on('correct',corrections);on('rematch',()=>{const prev=game;cam.stop();rest();setup(prev.mode,prev);});
}
function opponentBefore(s,b){return s.history.filter(r=>r.leg===b.leg&&r.who!==b.who).at(-1)?.end??501;}
function modalClear(){
  modal('Is het bord helemaal leeg?','<p>Controleer ook de groene draden. Als het bord of je gsm is verschoven, kalibreer dan opnieuw. Na bevestiging meten we een nieuw stabiel, leeg bord.</p><div class="actions">'+action('Leeg bord bevestigen','clearYes','primary')+action('Opnieuw kalibreren','clearCal')+'</div>');
  on('clearYes',()=>{dismiss();detector=makeDetector();gate='arming';renderGame();});
  on('clearCal',()=>{dismiss();prepare(game,'resume');});
}
function frameTick(frame,now,rgba){
  if(page==='cal'){
    if(!rgba||alignmentMode!=='search'||sheet.open||now-lastScan<scanGap)return;
    lastScan=now;
    const t0=performance.now(),grid=findBoard(rgba,cam.width,cam.height);
    // Scan as often as the phone can afford: faster phones lock on sooner.
    scanGap=Math.max(120,(performance.now()-t0)*1.3);cam.minGap=scanGap;
    if(grid&&sameGrid(grid,lastGrid,cam.width,cam.height)){
      // Preserve a previously corrected 20 only when its whole grid still coincides.
      if(previousGrid){
        const twenty=mapPoint(previousGrid.cal.forward,polar(140,0));
        const aligned=orientTwenty(grid.cal,twenty,cam.width,cam.height);
        if(sameGrid(aligned,previousGrid,cam.width,cam.height)){showGrid(aligned,'Bord gevonden');return;}
      }
      showGrid(grid,'Bord gevonden');return;
    }
    lastGrid=grid;
    const hint=$('#searchHint');if(!hint)return;
    let sum=0,n=0;for(let i=0;i<frame.length;i+=89){sum+=frame[i];n++;}
    hint.textContent=grid?'Bord in beeld. Houd je gsm nog even stil.':sum/n<43?'Weinig licht. Verlicht het bord beter.':sum/n>221?'Vermijd tegenlicht.':'Zorg dat het hele bord in beeld is. Zijn rood en groen duidelijk zichtbaar?';
    return;
  }
  if(page!=='play'||!detector||sheet.open||gate==='paused'||gate==='finished'||gate==='choice')return;
  if(gate==='arming')armingFrames++;
  const result=detector.step(frame,now);if(!result)return;
  if(result.kind==='armed'||result.kind==='ready'||result.kind==='clear'){nextTurn();return;}
  if(result.kind==='removed'){
    const current=replay(game).history.at(-1),v=game.visits.at(-1);
    if(current&&!current.closed&&current.rows.length&&v&&!v.ended){
      v.ended=true;persist();lastAlt=null;detectionQueue=[];feedback='Pijlen verwijderd. Beurt verwerkt.';nextTurn();
    }
    return;
  }
  if(result.kind==='unchanged'&&['Maak het zicht op het bord vrij.','Verandering gezien, maar de pijl is niet zeker herkend.'].includes(feedback)){feedback='Klaar om te gooien';renderGame();return;}
  if(result.kind==='uncertain'){if(gate==='live'&&feedback!=='Verandering gezien, maar de pijl is niet zeker herkend.'){feedback='Verandering gezien, maar de pijl is niet zeker herkend.';renderGame();}return;}
  if(result.kind==='blocked'){if(gate==='live'&&feedback!=='Maak het zicht op het bord vrij.'){feedback='Maak het zicht op het bord vrij.';renderGame();}return;}
  if(result.kind==='hit'){
    lastTip=roiPlan?toFrame(roiPlan,result.tip):result.tip;paintOverlay(cam.ink(),cal.forward,lastTip);
    const current=replay(game).history.at(-1);
    if(current&&!current.closed&&(current.outcome||current.rows.length>=3))return;
    detectionQueue=result.darts.slice(0,replay(game).remaining).map(d=>({...result,options:d.options,tip:d.tip,kind:d.options.length===1?'hit':'choice'}));
    showDetection();
  }

}
function showDetection(){
  const r=replay(game).history.at(-1);
  if(r&&!r.closed&&(r.outcome||r.rows.length>=3))detectionQueue=[];
  if(!detectionQueue.length){gate='live';renderGame();return;}
  const proposal=detectionQueue.shift();
  if(proposal.kind==='hit'){gate='live';confirmThrow(proposal.options[0],proposal);return;}
  detector.pending=proposal;gate='choice';renderGame();
}
function nextTurn(){
  clearTimeout(armingTimer);
  const s=replay(game);
  gate=s.winner===null?'live':'finished';feedback='Klaar om te gooien';
  if(s.winner!==null){
    rest();cam.stop();detector=null;
    const host=$('#gamecam');if(host){host.innerHTML='';host.className='';}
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
function confirmThrow(code,proposal=null,manual=false){
  if(!['live','choice'].includes(gate))return;
  const dart=recordThrow(game,code);if(!dart)return;
  capture(dart.id,proposal||manualPair());
  if(proposal&&(!proposal.options.includes(code)||proposal.kind==='choice')&&saveSamples)queueSample(()=>example(dart.id,code,'bevestigd',proposal.options[0]));
  const s=replay(game);persist();
  const r=s.history.at(-1);
  feedback=label(code)+' · '+r.end+' over';
  lastAlt=proposal&&proposal.options.length>1&&code===proposal.options[0]?{id:dart.id,options:proposal.options.filter(c=>c!==code).slice(0,3)}:null;
  if(proposal)detector.accept();
  if(s.boundary)waitForClear();
  else if(proposal&&detectionQueue.length){showDetection();}
  else{
    gate='live';
    if(manual&&detector){detector.rebase();gate='rebase';}
    renderGame();
  }
}
function swapDart(id,code){
  const d=game.visits.flatMap(v=>v.darts).find(x=>x.id===id);
  if(!d||!['live','clear'].includes(gate))return;
  const before=replay(game),old=d.code;d.code=code;lastAlt=null;saveCorrection(id,code,'gewijzigd',old);
  const after=replay(game);
  // Verandert de beurt of leg door de wijziging, gebruik dan de volledige correctieroute.
  if(gate==='clear'||after.winner!==before.winner||after.boundary?.id!==before.boundary?.id||after.actor!==before.actor){afterCorrection(before,label(code)+' · score herberekend.');return;}
  persist();feedback=label(code)+' · '+after.history.at(-1).end+' over';renderGame();
}
function waitForClear(){gate='clear';detector?.waitEmpty();renderGame();}
function suspend(message){
  if(!['play','cal'].includes(page)||game?.mode!=='camera'||gate==='finished')return;
  dismiss();cam.stop();rest();detector=null;waitingMessage=message+' Maak het bord leeg en controleer de positie voor je verder speelt.';
  if(page==='cal'){
    $('#camhelp').innerHTML='<h2>Camera gepauzeerd</h2><p>'+esc(message)+'</p>'+action('Camera openen','retry','primary');on('retry',()=>prepare(game,flow));return;
  }
  gate=replay(game).winner===null?'paused':'finished';
  $('#gamecam').innerHTML='';$('#gamecam').className='';renderGame();
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend('De app ging naar de achtergrond.');else if(page==='play'&&gate!=='paused')keepAwake();});
window.addEventListener('pagehide',()=>suspend('De app werd gesloten.'));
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
  const s=replay(game);
  let html='<p class="note">Wacht met gooien terwijl je corrigeert. Tik op een worp om het vak te wijzigen of de worp te verwijderen.</p>';
  if(s.winner===null&&(!s.history.length||s.boundary)&&gate!=='clear'){
    html+='<div class="actions">'+action('Gemiste detectie toevoegen · '+esc(game.names[s.actor]),'addNew','primary')+'</div>';
  }
  const visible=new Map(s.history.map(r=>[r.id,r]));
  for(const v of [...game.visits].reverse()){
    const r=visible.get(v.id);
    html+='<div class="group"><span class="tag">'+(r?esc(game.names[r.who])+' · Leg '+r.leg:'Na de match · inactief')+'</span>';
    for(const [i,d] of v.darts.entries()){
      html+='<button class="rowbtn" data-dart="'+esc(d.id)+'"><span>'+(r?esc(game.names[r.who])+' · ':'')+'pijl '+(i+1)+' · <b>'+esc(label(d.code))+'</b>'+(!r?.rows[i]?'<small>Telt momenteel niet mee</small>':'')+'</span>'+icon('edit',16)+'</button>';
    }
    if(v.darts.length<3&&r)html+='<button class="linkbtn" data-add="'+v.id+'">+ Gemiste detectie in deze beurt</button>';
    if(v.ended)html+='<button class="linkbtn" data-reopen="'+v.id+'">Handmatig afronden ongedaan maken</button>';
    html+='</div>';
  }
  modal('Corrigeer worp',html);
  on('addNew',()=>insertDart(null));
  $('#sheetbody').onclick=e=>{
    const d=e.target.closest('[data-dart]'),a=e.target.closest('[data-add]'),u=e.target.closest('[data-reopen]');
    if(d){$('#sheetbody').onclick=null;editDart(d.dataset.dart);}
    if(a){$('#sheetbody').onclick=null;insertDart(game.visits.find(v=>v.id===a.dataset.add));}
    if(u){$('#sheetbody').onclick=null;const before=replay(game);game.visits.find(v=>v.id===u.dataset.reopen).ended=false;afterCorrection(before,'Beurt heropend.');}
  };
}
function saveCorrection(id,code,verb,old){
  if(saveSamples&&game.mode==='camera')queueSample(async()=>{
    const kept=await example(id,code,verb,old);
    if(!kept)toast('Score hersteld. Voor deze worp was geen beeldpaar bewaard.');
  });
}
function editDart(id){
  const v=game.visits.find(v=>v.darts.some(d=>d.id===id)),i=v.darts.findIndex(d=>d.id===id),d=v.darts[i];
  const before=replay(game);
  picker('Herstel '+label(d.code).toLowerCase(),code=>{
    const old=d.code;d.code=code;saveCorrection(id,code,'gewijzigd',old);
    afterCorrection(before,label(code)+' · score herberekend.');
  },'<div class="actions">'+action('Dubbel geteld · verwijder','deleteDart','danger','trash')+'</div>',d.code[0]);
  on('deleteDart',()=>{
    v.darts.splice(i,1);
    if(!v.darts.length&&!v.ended)game.visits.splice(game.visits.indexOf(v),1);
    saveCorrection(id,null,'verwijderd',d.code);afterCorrection(before,'Worp verwijderd · score herberekend.');
  });
}
function insertDart(v){
  const before=replay(game),index=v?.darts.length||0;
  let position=index;
  picker('Gemiste detectie toevoegen',code=>{
    const target=v||activeVisit(game);if(!target||target.darts.length>=3)return;
    const d={id:crypto.randomUUID(),code};target.darts.splice(position,0,d);
    const currentPhysical=(!v||v===game.visits.at(-1))&&position===index&&['live','choice'].includes(gate);
    if(currentPhysical){capture(d.id,detector?.pending||manualPair());if(detector?.pending)detector.accept();}
    saveCorrection(d.id,code,'toegevoegd',null);
    afterCorrection(before,'Worp toegevoegd · score herberekend.');
  },index?'<label class="field" style="margin-top:14px">Plaats in de beurt<select id="position">'+Array.from({length:index+1},(_,i)=>'<option value="'+i+'" '+(i===index?'selected':'')+'>Pijl '+(i+1)+'</option>').join('')+'</select></label>':'');
  if($('#position'))$('#position').onchange=e=>position=+e.target.value;
}
function afterCorrection(before,message){
  dismiss();persist();lastAlt=null;const s=replay(game),was=gate;feedback=message;
  if(s.winner!==null){
    gate=game.mode==='demo'||!detector?'finished':'clear';detector?.waitEmpty();rest();
  }else if(game.mode==='camera'&&!detector){
    gate='paused';waitingMessage='De stand is hersteld. Controleer het lege bord om verder te spelen.';
  }else if(s.boundary&&(was==='clear'||s.boundary.id!==before.boundary?.id||before.winner!==null)){
    waitForClear();
  }else if(was==='choice'&&detector?.pending){gate='choice';}
  else if(detector){gate='rebase';detector.rebase();}
  else gate='live';
  if(page==='play'&&s.winner===null&&gate!=='paused')keepAwake();
  renderGame();toast(message);
}
async function settings(){
  const instance=++exampleSession;
  modal('Instellingen','<label class="setting"><input type="checkbox" id="saveSamples" '+(saveSamples?'checked':'')+'>Bewaar voorbeelden om herkenning te verbeteren</label><p class="note">Oche bewaart dan lokaal de grijsbeelden vóór en na een worp voor mogelijke correcties. Bij een correctie blijven die beelden, de voorspelling en het juiste vak als voorbeeld bewaard. Er worden geen beelden verstuurd.</p><div class="group"><strong id="count">Opgeslagen voorbeelden</strong><div class="actions">'+action('Exporteer JSON','export')+action('Wis beelden','erase','danger')+'</div></div><p class="note">Tijdelijke beelden horen bij de huidige camerawedstrijd. Je kan alle beelden wissen en je wedstrijd behouden.</p><div class="group"><h3>Op je beginscherm</h3><p class="note">iPhone: open in Safari, tik op Deel en dan op Zet op beginscherm. Android: open het Chrome-menu en kies App installeren of Toevoegen aan startscherm.</p></div>');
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
