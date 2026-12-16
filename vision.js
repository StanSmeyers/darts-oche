import {mapPoint,scoreAt,polar} from './board.js';
import {boardRadius} from './roi.js';

export function grey(rgba){
  const pixels=new Uint8Array(rgba.length/4);
  for(let i=0,j=0;i<rgba.length;i+=4,j++)pixels[j]=(rgba[i]*77+rgba[i+1]*150+rgba[i+2]*29)>>8;
  return pixels;
}
// Estimate exposure by luminance band. Sparse global samples are robust to a new dart.
function medianBin(bins,n){
  let total=0;
  for(let i=0;i<bins.length;i++){total+=bins[i];if(total>=n/2)return i;}
  return 0;
}
function exposureMap(a,b){
  const bands=Array.from({length:8},()=>new Uint32Array(511)),all=new Uint32Array(511),sizes=new Uint32Array(8);
  let count=0;
  for(let i=0;i<a.length;i+=83){
    const j=a[i]>>5,k=255+b[i]-a[i];bands[j][k]++;all[k]++;sizes[j]++;count++;
  }
  const fallback=medianBin(all,count)-255;
  const shift=Int16Array.from(bands,(v,j)=>sizes[j]>=18?medianBin(v,sizes[j])-255:fallback);
  return shift;
}
function movement(a,b,w){
  const gain=exposureMap(a,b);let hits=0;
  // A local mean suppresses uncorrelated sensor noise while preserving a moving shaft.
  for(let i=w+1;i<a.length-w-1;i+=7){
    const before=a[i]+a[i-1]+a[i+1]+a[i-w]+a[i+w]+a[i-w-1]+a[i+w+1];
    const after=b[i]+b[i-1]+b[i+1]+b[i-w]+b[i+w]+b[i-w-1]+b[i+w+1];
    if(Math.abs(after-before-7*gain[(before/7|0)>>5])>7*20)hits++;
  }
  return hits*7;
}
function components(before,after,w,h){
  const exposure=exposureMap(before,after),residuals=new Uint32Array(256);
  let samples=0;
  for(let i=0;i<before.length;i+=97){residuals[Math.min(255,Math.abs(after[i]-before[i]-exposure[before[i]>>5]))]++;samples++;}
  const threshold=Math.max(24,medianBin(residuals,samples)*5.5);
  const tile=3,cols=Math.ceil(w/tile),rows=Math.ceil(h/tile);
  const counts=new Uint8Array(cols*rows),mask=new Uint8Array(w*h);
  let changes=0;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x;
    if(Math.abs(after[i]-before[i]-exposure[before[i]>>5])>threshold){
      mask[i]=1;counts[(y/3|0)*cols+(x/3|0)]++;changes++;
    }
  }
  if(changes>w*h*.085)return {groups:[],changes,large:true};
  const groups=[];
  for(let k=0;k<counts.length;k++){
    if(counts[k]<2)continue;
    const queue=[k],points=[];counts[k]=0;
    for(let head=0;head<queue.length;head++){
      const n=queue[head],tx=n%cols,ty=n/cols|0;
      for(let y=ty*tile;y<Math.min(h,ty*tile+tile);y++)for(let x=tx*tile;x<Math.min(w,tx*tile+tile);x++){
        if(mask[y*w+x])points.push(y*w+x);
      }
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const xx=tx+dx,yy=ty+dy,j=yy*cols+xx;
        if(xx>=0&&xx<cols&&yy>=0&&yy<rows&&counts[j]>=2){counts[j]=0;queue.push(j);}
      }
    }
    if(points.length>=8)groups.push(points);
  }
  return {groups,changes,large:false};
}
function axes(points,w){
  let x=0,y=0;
  for(const p of points){x+=p%w;y+=Math.floor(p/w);}
  x/=points.length;y/=points.length;
  let xx=0,xy=0,yy=0;
  for(const p of points){const a=p%w-x,b=Math.floor(p/w)-y;xx+=a*a;xy+=a*b;yy+=b*b;}
  const theta=.5*Math.atan2(2*xy,xx-yy),u=Math.cos(theta),v=Math.sin(theta);
  let lo=Infinity,hi=-Infinity;
  for(const p of points){const t=(p%w-x)*u+(Math.floor(p/w)-y)*v;lo=Math.min(lo,t);hi=Math.max(hi,t);}
  return {x,y,u,v,lo,hi};
}
function fitDart(points,before,after,w,h,radius){
  const {x,y,u,v,lo,hi}=axes(points,w),length=hi-lo;
  if(length<Math.max(14,.09*radius)||length>radius*1.35)return null;
  const bins=Array.from({length:10},()=>({min:Infinity,max:-Infinity,n:0}));
  let strongEdges=0;
  for(const p of points){
    const dx=p%w-x,dy=Math.floor(p/w)-y,t=dx*u+dy*v,s=-dx*v+dy*u;
    const bin=bins[Math.min(9,Math.floor((t-lo)/length*10))];
    bin.min=Math.min(bin.min,s);bin.max=Math.max(bin.max,s);bin.n++;
    const gradient=Math.abs(after[p-1]-after[p+1])+Math.abs(after[p-w]-after[p+w]);
    const old=Math.abs(before[p-1]-before[p+1])+Math.abs(before[p-w]-before[p+w]);
    if(gradient>old+19)strongEdges++;
  }
  const widths=bins.map(b=>b.n?1+b.max-b.min:0);
  const maxWidth=Math.max(...widths);
  if(widths.filter(n=>n>0).length<8||maxWidth>length*.60||points.length/length>radius*.16||strongEdges<Math.max(6,length*.17))return null;
  const left=(widths[1]+widths[2]+widths[3])/3,right=(widths[6]+widths[7]+widths[8])/3;
  if(Math.min(left,right)>Math.max(5,length*.20))return null;
  // Follow the narrow metal end locally. The centre of mass is pulled toward the flight.
  function end(reverse){
    const slice=points.filter(p=>{
      const t=(p%w-x)*u+(Math.floor(p/w)-y)*v;
      return (reverse?hi-t:t-lo)<Math.max(2,length*.055);
    });
    let sx=0,sy=0;
    for(const p of slice){sx+=p%w;sy+=Math.floor(p/w);}
    const mx=sx/slice.length,my=sy/slice.length;
    const t=(mx-x)*u+(my-y)*v;
    const extend=(reverse?hi+.35:lo-.35)-t;
    return {x:mx+extend*u,y:my+extend*v};
  }
  const reverse=right<left;
  return {tip:end(reverse),other:end(!reverse),ambiguous:Math.max(left,right)<Math.min(left,right)*1.48+1,points};
}
function mergeFragments(groups,w,radius){
  const sorted=groups.sort((a,b)=>b.length-a.length),merged=[];
  for(const part of sorted){
    const b=axes(part,w);
    const target=merged.find(group=>{
      const a=group.axis,dx=b.x-a.x,dy=b.y-a.y,along=dx*a.u+dy*a.v;
      const gap=Math.max(a.lo-along-b.hi,along+b.lo-a.hi);
      return Math.abs(-dx*a.v+dy*a.u)<Math.max(3,radius*.025)&&gap<radius*.09&&Math.abs(a.u*b.u+a.v*b.v)>.83;
    });
    if(target){target.points=target.points.concat(part);target.axis=axes(target.points,w);}
    else merged.push({points:part,axis:b});
  }
  return merged.map(g=>g.points);
}
export function identify(before,after,empty,w,h,cal){
  const radius=boardRadius(cal.forward);
  const {groups,changes,large}=components(before,after,w,h);
  if(large)return {kind:'blocked'};
  if(!groups.length||changes<16)return {kind:'none'};
  const significant=mergeFragments(groups.filter(g=>g.length>=Math.max(8,radius*.045)),w,radius);
  if(significant.some(g=>g.length>radius*radius*.105))return {kind:'blocked'};
  const fits=significant.map(g=>fitDart(g,before,after,w,h,radius)).filter(Boolean);
  // Do not silently discard a persistent change that is too ambiguous to score.
  if(!fits.length)return {kind:significant.length?'uncertain':'none'};
  const fit=fits[0];
  const d0=exposureMap(empty,before),d1=exposureMap(empty,after);
  let added=0,removed=0;
  for(const i of fit.points){
    const old=Math.abs(before[i]-empty[i]-d0[empty[i]>>5]),now=Math.abs(after[i]-empty[i]-d1[empty[i]>>5]);
    if(now>old+15)added++;if(old>now+15)removed++;
  }
  if(added<12||removed>added*.85)return {kind:'removal'};
  // A large second object (e.g. fingers in view) prevents automatic scoring.
  if(significant.some(g=>g!==fit.points&&g.length>fit.points.length*.65&&!fits.some(f=>f.points===g)))return {kind:'blocked'};
  if(fits.length>3)return {kind:'blocked'};
  const classify=p=>scoreAt(mapPoint(cal.inverse,p));
  const error=Math.max(2,radius*.016);
  // Elke gevonden pijl krijgt een beste gok (eerste optie) en alternatieven voor een snelle correctie.
  const darts=fits.map(f=>{
    const candidates=new Set([classify(f.tip)]);
    for(let i=0;i<16;i++){
      const p=polar(error,i*22.5);
      candidates.add(classify({x:f.tip.x+p.x,y:f.tip.y+p.y}));
    }
    if(f.ambiguous)candidates.add(classify(f.other));
    return {options:[...candidates].slice(0,4),tip:f.tip};
  });
  return {kind:'hit',darts,options:darts[0].options,tip:darts[0].tip};
}
export function looksEmpty(empty,frame,w,h,radius){
  const {groups,changes,large}=components(empty,frame,w,h);
  return !large&&changes<Math.max(50,w*h*.004)&&!groups.some(g=>g.length>=Math.max(10,radius*.08));
}
export class Detector{
  constructor(w,h,cal){
    this.w=w;this.h=h;this.cal=cal;
    this.radius=boardRadius(cal.forward);
    this.mode='arming';this.anchor=null;this.last=null;this.done=false;this.since=0;this.pending=null;this.hasDarts=false;this.nextAnalysis=0;
  }
  // Geeft terug hoe lang het beeld al stil staat (ms).
  stable(frame,now){
    // Camera noise and autofocus must not indefinitely prevent arming.
    // Scale tolerance to the analysed image; larger movements still reset the timer.
    const limit=Math.max(120,this.radius*.5,this.w*this.h*.001);
    if(!this.anchor||movement(this.last,frame,this.w)>limit||movement(this.anchor,frame,this.w)>limit){
      this.anchor=frame;this.since=now;this.done=false;
    }
    this.last=frame;return now-this.since;
  }
  // Manual throws, corrections and camera interruptions need an explicit re-arm.
  rebase(){this.mode='rebase';this.anchor=null;this.pending=null;}
  waitEmpty(){this.mode='clear';this.anchor=null;this.pending=null;}
  accept(endTurn=false){
    this.pending=null;this.mode='live';
    if(endTurn)this.waitEmpty();
  }
  step(frame,now){
    const still=this.stable(frame,now);
    // Tijdens het spel tellen we al na een korte rustmoment, zodat snel achter elkaar gooien lukt.
    const need={arming:650,rebase:450,clear:380,live:220}[this.mode]??220;
    if(still<need)return null;
    if(this.mode==='arming'){
      this.empty=frame;this.base=frame;this.hasDarts=false;this.mode='live';this.done=true;return {kind:'armed'};
    }
    if(this.mode==='clear'){
      if(this.done)return null;
      this.done=true;
      if(!looksEmpty(this.empty,frame,this.w,this.h,this.radius))return null;
      this.base=frame;this.empty=frame;this.hasDarts=false;this.mode='live';return {kind:'clear'};
    }
    if(this.mode==='rebase'){
      this.base=frame;this.mode='live';this.done=true;return {kind:'ready'};
    }
    // A stable return to the original empty board confirms physical removal.
    // Check independently of `done`: the empty-board hold is longer than hit detection.
    if(this.hasDarts&&looksEmpty(this.empty,frame,this.w,this.h,this.radius)&&!looksEmpty(this.empty,this.base,this.w,this.h,this.radius)){
      if(still<650)return null;
      this.base=frame;this.empty=frame;this.hasDarts=false;this.done=true;return {kind:'removed'};
    }
    // A small dart can change too few pixels to reset the movement detector.
    // Recheck the stable image periodically against the last accepted board.
    if(this.done&&now<this.nextAnalysis)return null;
    this.done=true;this.nextAnalysis=now+400;
    const proposal=identify(this.base,frame,this.empty,this.w,this.h,this.cal);
    if(proposal.kind==='hit'){
      // Meteen verder: de nieuwe toestand is direct het referentiebeeld voor de volgende pijl.
      const result={...proposal,before:this.base,after:frame};
      this.base=frame;this.hasDarts=true;return result;
    }
    return proposal.kind==='blocked'||proposal.kind==='uncertain'?proposal:proposal.kind==='none'?{kind:'unchanged'}:null;
  }
}
