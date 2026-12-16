import {mapPoint,scoreAt,polar} from './board.js';
import {boardRadius} from './roi.js';

export function grey(rgba){
  const pixels=new Uint8Array(rgba.length/4);
  for(let i=0,j=0;i<rgba.length;i+=4,j++)pixels[j]=(rgba[i]*77+rgba[i+1]*150+rgba[i+2]*29)>>8;
  return pixels;
}
// Estimate how auto-exposure changed each brightness band. Darts cover too
// little of the crop to move the median; interpolation avoids edges at band boundaries.
function medianBin(bins,n){
  let total=0;
  for(let i=0;i<bins.length;i++){total+=bins[i];if(total>=n/2)return i;}
  return 0;
}
function exposureMap(before,after){
  const bands=Array.from({length:16},()=>new Uint32Array(511)),all=new Uint32Array(511),sizes=new Uint32Array(16);
  let count=0;
  for(let i=0;i<before.length;i+=67){
    const j=before[i]>>4,k=255+after[i]-before[i];bands[j][k]++;all[k]++;sizes[j]++;count++;
  }
  const fallback=medianBin(all,count)-255;
  const measured=Array.from(sizes.keys()).filter(j=>sizes[j]>=18);
  const shifts=measured.map(j=>medianBin(bands[j],sizes[j])-255);
  const lut=new Int16Array(256);
  for(let i=0,k=0;i<256;i++){
    const band=(i-8)/16;
    while(k+1<measured.length&&band>measured[k+1])k++;
    if(!measured.length)lut[i]=fallback;
    else if(k+1===measured.length||band<=measured[k])lut[i]=shifts[k];
    else lut[i]=Math.round(shifts[k]+(shifts[k+1]-shifts[k])*(band-measured[k])/(measured[k+1]-measured[k]));
  }
  return lut;
}
function movement(before,after,w){
  if(before===after)return 0;
  const shift=exposureMap(before,after);let hits=0;
  // Sample small local averages so noise in individual dark pixels does not
  // reset the timer. The offset changes per row to sample thin lines as well.
  for(let y=2;y<after.length/w-2;y+=3){
    for(let x=2+y%3;x<w-2;x+=4){
      const i=y*w+x,a=before[i],b=before[i-1],c=before[i+1],d=before[i-w],e=before[i+w];
      if(Math.abs(after[i]+after[i-1]+after[i+1]+after[i-w]+after[i+w]-a-b-c-d-e-shift[a]-shift[b]-shift[c]-shift[d]-shift[e])>65)hits++;
    }
  }
  return hits*12;
}
function components(before,after,w,h){
  const shift=exposureMap(before,after),residuals=new Uint32Array(256);
  let samples=0;
  for(let i=0;i<before.length;i+=97){residuals[Math.min(255,Math.abs(after[i]-before[i]-shift[before[i]]))]++;samples++;}
  const noise=medianBin(residuals,samples);
  const threshold=Math.max(9,noise*5+4);
  const tile=3,cols=Math.ceil(w/tile),rows=Math.ceil(h/tile);
  const counts=new Uint8Array(cols*rows),mask=new Uint8Array(w*h);
  let changes=0;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x;
    if(Math.abs(after[i]-before[i]-shift[before[i]])>threshold){
      mask[i]=1;counts[(y/3|0)*cols+(x/3|0)]++;changes++;
    }
  }
  if(changes>w*h*.085)return {groups:[],changes,large:true,threshold,shift};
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
  return {groups,changes,large:false,threshold,shift};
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
function fitDart(points,before,after,w,radius,threshold,shift){
  const {x,y,u,v,lo,hi}=axes(points,w),length=hi-lo;
  if(length<Math.max(12,.065*radius)||length>radius*1.45)return null;
  const bins=Array.from({length:10},()=>({min:Infinity,max:-Infinity,n:0}));
  let strongEdges=0;
  for(const p of points){
    const dx=p%w-x,dy=Math.floor(p/w)-y,t=dx*u+dy*v,s=-dx*v+dy*u;
    const bin=bins[Math.min(9,Math.floor((t-lo)/length*10))];
    bin.min=Math.min(bin.min,s);bin.max=Math.max(bin.max,s);bin.n++;
    const gradient=Math.abs(after[p-1]-after[p+1])+Math.abs(after[p-w]-after[p+w]);
    const predicted=q=>before[q]+shift[before[q]];
    const old=Math.abs(predicted(p-1)-predicted(p+1))+Math.abs(predicted(p-w)-predicted(p+w));
    if(gradient>old+Math.max(6,threshold*.65))strongEdges++;
  }
  const widths=bins.map(b=>b.n?1+b.max-b.min:0);
  const maxWidth=Math.max(...widths);
  if(widths.filter(n=>n>0).length<8||maxWidth>length*.52||points.length/length>radius*.16||strongEdges<Math.max(7,length*.23))return null;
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
  const narrow=Math.min(left,right),wide=Math.max(left,right);
  return {tip:end(reverse),other:end(!reverse),ambiguous:wide<narrow*1.5+1.6,
    error:Math.max(2.5,radius*.014,narrow*.6),points};
}
function mergeFragments(groups,w,radius){
  const sorted=groups.sort((a,b)=>b.length-a.length),merged=[];
  for(const part of sorted){
    const b=axes(part,w);
    const target=merged.find(group=>{
      const a=group.axis,dx=b.x-a.x,dy=b.y-a.y,along=dx*a.u+dy*a.v;
      const direction=a.u*b.u+a.v*b.v;
      const lo=direction>0?b.lo:-b.hi,hi=direction>0?b.hi:-b.lo;
      const gap=Math.max(a.lo-along-hi,along+lo-a.hi);
      return Math.abs(-dx*a.v+dy*a.u)<Math.max(3,radius*.025)&&gap<radius*.07&&Math.abs(direction)>.88;
    });
    if(target){target.points=target.points.concat(part);target.axis=axes(target.points,w);}
    else merged.push({points:part,axis:b});
  }
  return merged.map(g=>g.points);
}
function nearCropEdge(p,w,h){
  return p.x<4||p.y<4||p.x>w-5||p.y>h-5;
}

export function identify(before,after,empty,w,h,cal,radius=boardRadius(cal.forward)){
  const {groups,changes,large,threshold,shift}=components(before,after,w,h);
  if(large)return {kind:'blocked'};
  if(!groups.length||changes<16)return {kind:'none'};
  const significant=mergeFragments(groups.filter(g=>g.length>=Math.max(8,radius*.04)),w,radius);
  if(significant.some(g=>g.length>radius*radius*.055)||significant.length>14)return {kind:'blocked'};
  if(!significant.length)return {kind:'none'};
  const oldShift=exposureMap(empty,before),newShift=exposureMap(empty,after);
  const classify=p=>scoreAt(mapPoint(cal.inverse,p));
  const darts=[];
  for(const group of significant){
    let added=0,removed=0;
    for(const i of group){
      const a=empty[i],old=Math.abs(before[i]-a-oldShift[a]),now=Math.abs(after[i]-a-newShift[a]);
      if(now>old+threshold*.65)added++;
      if(old>now+threshold*.65)removed++;
    }
    // A hand taking out or moving darts can create perfectly dart-shaped
    // differences. Compare every component with the known empty image.
    if(removed>=Math.max(10,added*.55,group.length*.23))return {kind:'removal'};
    if(added<Math.max(10,group.length*.35))continue;
    const fit=fitDart(group,before,after,w,radius,threshold,shift);
    if(!fit){
      const shape=axes(group,w);
      // Large solid regions usually correspond to occlusion or local shadows.
      if(group.length>radius*1.6&&group.length/(shape.hi-shape.lo+1)>radius*.065)return {kind:'blocked'};
      if(group.length>=Math.max(22,radius*.15))darts.push({tip:null,options:[],certain:false});
      continue;
    }
    const tip=fit.tip,location=mapPoint(cal.inverse,tip);
    const otherLocation=mapPoint(cal.inverse,fit.other);
    if(Math.hypot(location.x,location.y)>210&&Math.hypot(otherLocation.x,otherLocation.y)>210)continue;
    const options=new Set([classify(tip)]);
    for(let i=0;i<16;i++){
      const p=polar(fit.error,i*22.5);
      options.add(classify({x:tip.x+p.x,y:tip.y+p.y}));
    }
    if(fit.ambiguous)options.add(classify(fit.other));
    const certain=!fit.ambiguous&&options.size===1&&!nearCropEdge(tip,w,h)&&options.values().next().value!=='M';
    darts.push({tip,options:[...options].slice(0,5),certain});
  }
  if(!darts.length)return {kind:'none'};
  if(darts.length>3)return {kind:'blocked'};
  if(darts.length>1)for(const dart of darts)dart.certain=false;
  return {kind:'change',darts};
}

export function looksEmpty(empty,frame,w,h,radius){
  const {groups,changes,large}=components(empty,frame,w,h);
  return !large&&changes<Math.max(65,w*h*.004)&&!groups.some(g=>g.length>=Math.max(10,radius*.09));
}

function sameChange(a,b,radius){
  if(a.darts.length!==b.darts.length)return false;
  return a.darts.every((dart,i)=>{
    const other=b.darts[i];
    if(!dart.tip||!other.tip)return dart.tip===other.tip;
    return Math.hypot(dart.tip.x-other.tip.x,dart.tip.y-other.tip.y)<Math.max(3,radius*.025)&&
      dart.options[0]===other.options[0];
  });
}

function boardSamples(cal,w,h){
  const indices=[];
  for(const r of [45,80,127,148])for(let a=0;a<360;a+=12){
    const p=mapPoint(cal.forward,polar(r,a)),x=Math.round(p.x),y=Math.round(p.y);
    if(x>=0&&x<w&&y>=0&&y<h)indices.push(y*w+x);
  }
  return indices;
}

export class Detector{
  constructor(w,h,cal){
    this.w=w;this.h=h;this.cal=cal;
    this.radius=boardRadius(cal.forward);this.samples=boardSamples(cal,w,h);
    this.mode='arming';this.anchor=null;this.last=null;this.since=0;
    this.nextAnalysis=0;this.candidate=null;this.occupied=false;this.emptySince=null;
  }
  resetMotion(){
    this.anchor=null;this.last=null;this.candidate=null;this.emptySince=null;this.nextAnalysis=0;
  }
  waitEmpty(){
    this.mode=this.empty?'clear':'arming';
    this.resetMotion();
  }
  arm(frame,kind){
    this.empty=frame;this.base=frame;this.occupied=false;
    this.mode='live';this.emptySince=null;this.candidate=null;
    return {kind};
  }
  step(frame,now){
    const brightness=this.samples.map(i=>frame[i]).sort((a,b)=>a-b);
    const darkest=brightness[Math.floor(brightness.length*.10)],lightest=brightness[Math.floor(brightness.length*.90)];
    if(lightest<19||lightest-darkest<16){
      this.resetMotion();
      return {kind:'lowContrast'};
    }
    const limit=Math.max(55,this.radius*.34,this.w*this.h*.00045);
    if(!this.anchor||movement(this.last,frame,this.w)>limit||movement(this.anchor,frame,this.w)>limit){
      this.anchor=frame;this.since=now;this.candidate=null;this.emptySince=null;
    }
    this.last=frame;
    const still=now-this.since;
    if(this.mode==='arming')return still>=475?this.arm(frame,'armed'):null;
    if(still<(this.mode==='clear'?260:75)||now<this.nextAnalysis)return null;
    this.nextAnalysis=now+62;
    if(this.mode==='clear'){
      if(looksEmpty(this.empty,frame,this.w,this.h,this.radius))return this.arm(frame,'clear');
      return null;
    }
    if(this.occupied&&looksEmpty(this.empty,frame,this.w,this.h,this.radius)){
      this.candidate=null;this.emptySince??=now;
      return now-this.emptySince>=240?this.arm(frame,'empty'):null;
    }
    this.emptySince=null;
    const result=identify(this.base,frame,this.empty,this.w,this.h,this.cal,this.radius);
    if(result.kind!=='change'){
      this.candidate=null;
      if(result.kind==='blocked')return result;
      return result.kind==='none'?{kind:'unchanged'}:null;
    }
    if(!this.candidate||!sameChange(this.candidate,result,this.radius)){
      this.candidate={...result,at:now};
      return null;
    }
    const wait=result.darts.some(d=>!d.tip)?220:60;
    if(now-this.candidate.at<wait)return null;
    const before=this.base;
    this.base=frame;this.occupied=true;this.candidate=null;
    return {...result,before,after:frame};
  }
}
