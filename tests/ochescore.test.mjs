import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrate,mapPoint,polar,reference,scoreAt} from '../board.js';
import {findBoard,orientTwenty} from '../autoboard.js';
import {cropCal,planRoi,toFrame} from '../roi.js';
import {commitVisit,newMatch,recordThrow,replay,upgradeMatch,value} from '../game.js';
import {Detector,grey,identify} from '../vision.js';

const makeMatch=(best=1)=>newMatch(['Stan','Thomas'],best,0,'camera');
function visit(match,codes){
  for(const code of codes)assert.ok(recordThrow(match,code));
  return commitVisit(match,match.visits.at(-1).id);
}
function getTo40(match){
  for(const codes of [
    ['T20','T20','T20'],['M','M','M'],['T20','T20','T20'],['M','M','M']
  ])visit(match,codes);
  visit(match,['T20','T13','S2']);
  visit(match,['M','M','M']);
  assert.equal(replay(match).scores[0],40);
}

test('drie pijlen blijven voorlopig en een bevestiging telt eenmaal, ook na herladen',()=>{
  let match=makeMatch();
  for(let i=0;i<3;i++){
    recordThrow(match,'S20');
    if(i<2)assert.equal(commitVisit(match,match.visits[0].id),null);
  }
  assert.equal(recordThrow(match,'S5'),null);
  const id=match.visits[0].id;
  assert.equal(replay(match).history[0].end,441);
  assert.deepEqual(replay(match).scores,[501,501]);
  assert.equal(replay(match).actor,0);
  assert.deepEqual(replay(match).stats[0],{points:0,darts:0});
  match=JSON.parse(JSON.stringify(match));
  assert.equal(commitVisit(match,id).end,441);
  assert.equal(commitVisit(JSON.parse(JSON.stringify(match)),id),null);
  assert.equal(replay(match).actor,1);
  assert.equal(recordThrow(match,'S5').code,'S5');
  assert.equal(commitVisit(match,id),null);
  assert.deepEqual(replay(match).stats[0],{points:60,darts:3});
});
test('twijfel kan worden opgeslagen, gewijzigd of verwijderd zonder dubbele darts',()=>{
  const match=makeMatch();
  recordThrow(match,null,['S5','S20']);recordThrow(match,'S20');recordThrow(match,'S5');
  const current=match.visits[0];
  assert.equal(commitVisit(match,current.id),null);
  current.darts[0].code='S20';
  current.darts.pop();
  recordThrow(match,'S20');
  assert.equal(commitVisit(match,current.id).end,441);
  current.darts[0].code='T20';
  assert.deepEqual(replay(match).stats[0],{points:100,darts:3});
});
test('bust, checkout dubbel uit, volgende leg en matchwinst',()=>{
  const match=makeMatch(3);
  getTo40(match);
  const before=replay(match).stats[0];
  assert.equal(visit(match,['S20','S19']).outcome,'bust');
  assert.equal(replay(match).scores[0],40);
  assert.deepEqual(replay(match).stats[0],{points:before.points,darts:before.darts+2});
  visit(match,['M','M','M']);
  assert.equal(visit(match,['T20']).outcome,'bust');
  visit(match,['M','M','M']);
  assert.equal(visit(match,['S11','S11','S18']).outcome,'bust');
  visit(match,['M','M','M']);
  recordThrow(match,'D20');
  assert.equal(replay(match).history.at(-1).outcome,'leg');
  assert.equal(replay(match).legs[0],0);
  const id=match.visits.at(-1).id;
  assert.equal(commitVisit(match,id).outcome,'leg');
  assert.equal(commitVisit(match,id),null);
  assert.deepEqual(replay(match).scores,[501,501]);
  assert.deepEqual(replay(match).legs,[1,0]);
  assert.equal(replay(match).actor,1);
  const one=makeMatch();
  getTo40(one);
  visit(one,['D20']);
  assert.equal(replay(one).winner,0);
  assert.equal(recordThrow(one,'M'),null);
  const bull=makeMatch();
  visit(bull,['T20','T20','T20']);visit(bull,['M','M','M']);
  visit(bull,['T20','T20','T20']);visit(bull,['M','M','M']);
  visit(bull,['T20','S20','S11']);visit(bull,['M','M','M']);
  assert.equal(visit(bull,['B50']).outcome,'leg');
});
test('versie 1 en 2 behouden afgerekende beurten en een open versie 2-beurt',()=>{
  const old=version=>({version,names:['A','B'],mode:'camera',starter:0,best:1,visits:[
    {id:'a',ended:true,darts:[{code:'S20'}]}, {id:'b',darts:[{code:'T20'},{code:'S20'},{code:'M'}]}
  ]});
  for(const version of [undefined,1,2]){
    const match=old(version),before=replay(match);
    upgradeMatch(match);
    assert.deepEqual(replay(match),before);
  }
});

const width=480,height=450;
const forward=[.98,.16,240,.12,.87,233,.00035,-.00015];
const points=reference.map(p=>mapPoint(forward,p));
const cal=calibrate([...points,{x:240,y:233}],width,height);
const projected=(x,y)=>mapPoint(cal.forward,{x,y});
const dart=(x,y,dx,dy)=>({tip:projected(x,y),dx,dy});
const throws=[dart(-5,-68,-41,-13),dart(9,-121,43,-17),dart(14,-147,37,2)];
const palette={red:[157,41,38],green:[36,128,64],light:[183,171,147],dark:[49,45,39],outside:[75,67,61],wire:[177,180,175]};
const colourBoard=new Uint8Array(width*height*4);
const order=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5];
for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const p=mapPoint(cal.inverse,{x,y}),r=Math.hypot(p.x,p.y),code=scoreAt(p),sector=Number(code.slice(1));
  const even=order.indexOf(sector)%2===0;
  let colour=code==='M'?palette.outside:code==='B50'?palette.red:code==='B25'?palette.green:
    ['D','T'].includes(code[0])?(even?palette.red:palette.green):(even?palette.dark:palette.light);
  const angle=(Math.atan2(p.x,-p.y)*180/Math.PI+369)%18;
  if(r<=170.5&&([6.35,15.9,99,107,162,170].some(f=>Math.abs(f-r)<.42)||(r>15.9&&Math.min(angle,18-angle)*r*Math.PI/180<.42)))colour=palette.wire;
  const i=4*(y*width+x);
  colourBoard.set([...colour,255],i);
}

function scene({light=1,noise=0,seed=0,darts=[],cover=false,shadow=false}={}){
  const frame=grey(colourBoard);
  for(const {tip,dx,dy,plain=false,faint=false} of darts){
    const len=Math.hypot(dx,dy),u=dx/len,v=dy/len;
    for(let y=Math.max(2,Math.floor(tip.y-60));y<Math.min(height-2,tip.y+60);y++){
      for(let x=Math.max(2,Math.floor(tip.x-60));x<Math.min(width-2,tip.x+60);x++){
        const a=x-tip.x,b=y-tip.y,t=a*u+b*v,c=Math.abs(-a*v+b*u);
        const half=plain?1.8:t<len*.4?1.3:t<len*.66?2.45:3.5+5*Math.sin(Math.PI*(t/len-.66)/.6);
        if(t>=0&&t<len&&c<half){
          const i=y*width+x;
          frame[i]=faint&&t<len*.27?frame[i]+7:t<len*.4?239:211;
        }
      }
    }
  }
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;
    let v=frame[i];
    if(cover&&x>142&&x<308&&y>65&&y<265)v=130;
    if(shadow&&x>133&&x<333&&y>103&&y<320)v*=.59;
    const random=((Math.imul(i+seed*3571,2654435761)>>>16)%101)/50-1;
    frame[i]=Math.round(v*light+noise*random);
  }
  return frame;
}
function timeline(detector,frames,start,span){
  const events=[];
  for(let t=start;t<start+span;t+=40){
    const event=detector.step(frames[t/40%frames.length|0],t);
    if(event)events.push(event);
  }
  return events;
}

test('projectie en crop behouden de vakken, ook schuin',()=>{
  const plan=planRoi(cal,width,height);
  const crop=cropCal(cal,plan);
  for(const [x,y,code] of [[0,0,'B50'],[0,-103,'T20'],[0,-166,'D20'],[0,-130,'S20'],[25,-130,'S1']]){
    const pixel=mapPoint(crop.forward,{x,y});
    assert.equal(scoreAt(mapPoint(crop.inverse,pixel)),code);
    const original=toFrame(plan,pixel),expected=projected(x,y);
    assert.ok(Math.hypot(original.x-expected.x,original.y-expected.y)<.01);
  }
  assert.throws(()=>calibrate([...points,{x:250,y:248}],width,height),/bull/);
});

test('automatische bordkalibratie vindt het schuine testbord en de 20',()=>{
  for(const light of [1,.47]){
    const rgba=Uint8Array.from(colourBoard,(n,i)=>i%4===3?n:Math.round(n*light));
    const grid=findBoard(rgba,width,height);
    assert.ok(grid,'Lichtfactor '+light);
    const aligned=orientTwenty(grid.cal,projected(0,-140),width,height);
    assert.equal(scoreAt(mapPoint(aligned.cal.inverse,projected(0,-103))),'T20');
  }
});

test('bordherkenning bij een warme kleurzweem en een verbleekte groene ring',()=>{
  const gains=[.82,.59,.46];
  const warmed=new Uint8Array(colourBoard.length);
  for(let i=0;i<colourBoard.length;i+=4){
    const sample=colourBoard.slice(i,i+3);
    const faded=sample[0]===palette.green[0]&&sample[1]===palette.green[1]?[78,110,66]:sample;
    for(let c=0;c<3;c++)warmed[i+c]=Math.round(faded[c]*gains[c]);
    warmed[i+3]=255;
  }
  const grid=findBoard(warmed,width,height);
  assert.ok(grid,'Het bord blijft herkenbaar bij warm, gedimd licht.');
  assert.equal(scoreAt(mapPoint(orientTwenty(grid.cal,projected(0,-140),width,height).cal.inverse,projected(0,-103))),'T20');
  assert.equal(findBoard(new Uint8Array(warmed.length).fill(60),width,height),null);
});

test('drie snelle darts onder twee lichtniveaus, geen dubbels, geen worp bij wegnemen',()=>{
  for(const light of [1,.42]){
    const detector=new Detector(width,height,cal);
    const frames=(count,extra={})=>[0,1,2].map(seed=>scene({darts:throws.slice(0,count),light,noise:3,seed,...extra}));
    assert.ok(timeline(detector,frames(0),0,680).some(e=>e.kind==='armed'));
    const events=[];
    for(let count=1;count<=3;count++)events.push(...timeline(detector,frames(count),680+(count-1)*680,680));
    events.push(...timeline(detector,frames(3),2720,400));
    const hits=events.filter(e=>e.kind==='change').flatMap(e=>e.darts);
    assert.deepEqual(hits.map(d=>[d.options[0],d.certain]),Array(3).fill(['S20',true]),'Lichtfactor '+light);
    assert.equal(hits.reduce((sum,d)=>sum+value(d.options[0]),0),60);
    assert.ok(!timeline(detector,frames(3,{cover:true}),3120,480).some(e=>e.kind==='change'));
    assert.ok(!timeline(detector,frames(2),3600,480).some(e=>e.kind==='change'));
    assert.deepEqual(timeline(detector,frames(0),4080,650).filter(e=>e.kind!=='unchanged').map(e=>e.kind),['empty']);
    detector.waitEmpty();
    assert.ok(timeline(detector,frames(0),4760,600).some(e=>e.kind==='clear'));
    assert.equal(timeline(detector,frames(1),5360,680).filter(e=>e.kind==='change').length,1);
  }
});
test('een brede schaduw en globale exposurewissel leveren geen automatische punten op',()=>{
  const empty=scene();
  for(const after of [scene({light:.52}),scene({shadow:true}),scene({cover:true})]){
    const result=identify(empty,after,empty,width,height,cal);
    assert.ok(!result.darts?.some(d=>d.certain));
  }
});
test('raakpunt op een draad of pijl zonder duidelijke punt vraagt controle',()=>{
  const empty=scene();
  for(const object of [dart(0,-107,40,-9),{...dart(0,-125,45,-8),plain:true}]){
    const result=identify(empty,scene({darts:[object]}),empty,width,height,cal);
    assert.equal(result.kind,'change');
    assert.equal(result.darts[0].certain,false);
    assert.ok(result.darts[0].options.includes('S20'));
  }
});

test('een te donker beeld wordt geen geldige nulmeting',()=>{
  const detector=new Detector(width,height,cal);
  assert.ok(timeline(detector,[scene({light:.04})],0,800).every(e=>e.kind==='lowContrast'));
  assert.ok(timeline(detector,[scene({light:.42})],800,800).some(e=>e.kind==='armed'));
});

test('een zwakke dartpunt bij de triplering gaat niet als single of buurvak door',()=>{
  const empty=scene();
  const faint={...dart(0,-103,35,-34),faint:true};
  const result=identify(empty,scene({darts:[faint]}),empty,width,height,cal);
  assert.equal(result.kind,'change');
  assert.ok(result.darts.some(d=>d.options.includes('T20')),JSON.stringify(result));
  assert.ok(result.darts.every(d=>!d.certain||d.options[0]==='T20'),JSON.stringify(result));
});

test('alleen de nieuwe dart telt als een andere dart tegelijk verdwijnt',()=>{
  const empty=scene(),before=scene({darts:[throws[0]]}),after=scene({darts:[throws[1]]});
  const result=identify(before,after,empty,width,height,cal);
  assert.equal(result.kind,'change');
  assert.equal(result.darts.length,1);
  assert.deepEqual(result.darts[0].options,['S20']);
});

test('een dart mag automatisch tellen als beide uiteinden hetzelfde vak geven',()=>{
  const empty=scene();
  const plain={...dart(0,-153,1,29),plain:true};
  const result=identify(empty,scene({darts:[plain]}),empty,width,height,cal);
  assert.equal(result.kind,'change');
  assert.deepEqual(result.darts[0].options,['S20']);
  assert.equal(result.darts[0].certain,true);
});
