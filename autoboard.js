import {calibrate,reference,polar,mapPoint} from './board.js';
import {boardRadius} from './roi.js';

const rad=Math.PI/180;
const median=values=>values.length?values.sort((a,b)=>a-b)[values.length>>1]:NaN;
const centre={x:0,y:0};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const maskBuffer={size:0,data:null};
function lightingGains(rgba){
  const red=[],blue=[];
  // Sample low-saturation areas to estimate the colour of the illumination.
  for(let i=0;i<rgba.length;i+=1028){
    const g=rgba[i+1];
    if(g<18||g>230)continue;
    const r=rgba[i]/g,b=rgba[i+2]/g;
    if(r>=.60&&r<=1.72&&b>=.48&&b<=1.55){red.push(r);blue.push(b);}
  }
  if(red.length<32)return null;
  const r=median(red),b=median(blue);
  if(Math.abs(r-1)<.09&&Math.abs(b-1)<.09)return null;
  return {red:1/r,blue:1/b};
}

function colourMask(rgba,w,h,gains){
  if(maskBuffer.size!==w*h){maskBuffer.size=w*h;maskBuffer.data=new Uint8Array(w*h);}
  const mask=maskBuffer.data,red=gains?.red??1,blue=gains?.blue??1;
  for(let i=0;i<mask.length;i++){
    const j=i*4,r=rgba[j]*red,g=rgba[j+1],b=rgba[j+2]*blue;
    if(r-g>Math.max(7,.17*r)&&r-b>8&&g-b<(r-g)*.85)mask[i]=1;
    else if(g-r>Math.max(4,.09*g)&&g-b>Math.max(3,.06*g))mask[i]=2;
    else mask[i]=0;
  }
  return mask;
}
const scratch={size:0,seen:null,stack:null};
function bullCandidates(mask,w,h){
  if(scratch.size!==mask.length){scratch.size=mask.length;scratch.seen=new Uint8Array(mask.length);scratch.stack=new Int32Array(mask.length);}
  else scratch.seen.fill(0);
  const seen=scratch.seen,stack=scratch.stack,candidates=[];
  const maxSize=Math.min(w,h)*.085;
  for(let i=0;i<mask.length;i++){
    const colour=mask[i];if(!colour||seen[i])continue;
    let x0=w,x1=0,y0=h,y1=0,sx=0,sy=0,pos=0,n=0;
    const add=q=>{if(mask[q]===colour&&!seen[q]){stack[n++]=q;seen[q]=1;}};
    add(i);
    while(pos<n){
      const p=stack[pos++],x=p%w,y=(p/w)|0;
      sx+=x;sy+=y;x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);
      if(x>0)add(p-1);
      if(x<w-1)add(p+1);
      if(y>0)add(p-w);
      if(y<h-1)add(p+w);
    }
    const a=x1-x0+1,b=y1-y0+1;
    if(n<6||Math.max(a,b)>maxSize||Math.min(a,b)<2||Math.max(a,b)>Math.min(a,b)*3||n<a*b*.30)continue;
    const x=sx/n,y=sy/n,r=Math.sqrt(n/Math.PI);let green=0;
    for(let k=0;k<24;k++){
      const u=Math.cos(k*Math.PI/12),v=Math.sin(k*Math.PI/12);
      if([1.45,1.85,2.35,2.85].some(scale=>mask[Math.round(y+scale*r*v)*w+Math.round(x+scale*r*u)]===2))green++;
    }
    if(colour===1&&green>=10)candidates.push({x,y,r,green});
    if(colour===2&&Math.min(a,b)>=5&&Math.max(a,b)<2.1*Math.min(a,b)){
      // The centre of the wider green bull survives wear and a washed-out red bullseye.
      let clear=0;
      for(let k=0;k<16;k++){
        const angle=k*Math.PI/8,xx=Math.round(x+Math.cos(angle)*a*.85),yy=Math.round(y+Math.sin(angle)*b*.85);
        if(mask[yy*w+xx]===0)clear++;
      }
      if(clear>=13)candidates.push({x,y,r:Math.sqrt(a*b)*6.35/31.8,green:clear+.4});
    }
  }
  return candidates.sort((a,b)=>b.green-a.green||b.r-a.r).slice(0,5);
}
function ringPair(mask,w,h,bull,angle,expected=0){
  const u=Math.sin(angle*rad),v=-Math.cos(angle*rad);
  const runs=[];
  let active=null;
  for(let r=Math.max(6,Math.floor(bull.r*3.1));;r++){
    const x=Math.round(bull.x+r*u),y=Math.round(bull.y+r*v);
    if(x<0||y<0||x>=w||y>=h)break;
    const c=mask[y*w+x];if(!c)continue;
    if(active&&c===active.c&&r-active.end<=2){active.end=r;active.n++;}
    else{active={c,start:r,end:r,n:1};runs.push(active);}
  }
  let best=null,loss=Infinity;
  for(let j=1;j<runs.length;j++){
    const outer=runs[j],d=(outer.start+outer.end)/2;
    if(expected&&Math.abs(d/expected-1)>.16)continue;
    if(outer.n<2||d<bull.r*9||outer.n>d*.13)continue;
    for(let k=0;k<j;k++){
      const inner=runs[k],t=(inner.start+inner.end)/2,ratio=d/t;
      if(inner.c!==outer.c||inner.n<2||inner.n>t*.17||ratio<1.38||ratio>1.92)continue;
      const err=Math.abs(Math.log(ratio/(166/103)))+(expected?2*Math.abs(Math.log(d/expected)):.19*Math.abs(Math.log(d/(bull.r*26.2))))+
        .06*Math.abs(Math.log((outer.n+1)/(inner.n+1)));
      if(err<loss){loss=err;best={c:outer.c,t,d};}
    }
  }
  return best;
}
function boundaries(rays){
  const labels=rays.map((_,i)=>{
    let red=0,green=0;
    for(let k=-3;k<=3;k++){
      const sample=rays[(i+k+360)%360];if(sample?.c===1)red++;else if(sample?.c===2)green++;
    }
    return Math.max(red,green)>=2&&Math.abs(red-green)>=2?(red>green?1:2):0;
  });
  const first=labels.findIndex(Boolean);if(first<0)return [];
  const edges=[];let last=first;
  for(let i=first+1;i<=first+360;i++){
    const c=labels[i%360];if(!c)continue;
    if(c!==labels[last%360])edges.push({angle:((i+last)/2)%360,following:c});
    last=i;
  }
  return edges.sort((a,b)=>a.angle-b.angle);
}
// A redundant fit uses both scoring rings on all twenty wires. Coordinates are
// scaled before solving to keep the eight-parameter least-squares system stable.
function fit(pairs,bull,scale){
  const normal=Array.from({length:8},()=>new Float64Array(9));
  for(const [board,image] of pairs){
    const x=board.x/170,y=board.y/170,u=(image.x-bull.x)/scale,v=(image.y-bull.y)/scale;
    for(const row of [[x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]]){
      for(let i=0;i<8;i++)for(let j=0;j<9;j++)normal[i][j]+=row[i]*row[j];
    }
  }
  for(let i=0;i<8;i++){
    let p=i;for(let j=i+1;j<8;j++)if(Math.abs(normal[j][i])>Math.abs(normal[p][i]))p=j;
    [normal[i],normal[p]]=[normal[p],normal[i]];
    const d=normal[i][i];if(Math.abs(d)<1e-8)return null;
    for(let j=i;j<9;j++)normal[i][j]/=d;
    for(let j=0;j<8;j++)if(j!==i){
      const k=normal[j][i];for(let z=i;z<9;z++)normal[j][z]-=k*normal[i][z];
    }
  }
  const [a,b,c,d,e,f,g,h]=normal.map(row=>row[8]);
  return [(a*scale+bull.x*g)/170,(b*scale+bull.x*h)/170,c*scale+bull.x,
    (d*scale+bull.y*g)/170,(e*scale+bull.y*h)/170,f*scale+bull.y,g/170,h/170];
}
function singleSectors(rgba,w,h,bull,distances){
  const light=distances.map((d,i)=>{
    if(!d)return NaN;
    const u=Math.sin(i*rad),v=-Math.cos(i*rad);
    return median([.37,.43,.49,.72,.77,.83,.88].map(f=>{
      const x=Math.round(bull.x+u*d*f),y=Math.round(bull.y+v*d*f);
      if(x<0||y<0||x>=w||y>=h)return NaN;
      const j=4*(y*w+x);return .30*rgba[j]+.59*rgba[j+1]+.11*rgba[j+2];
    }).filter(Number.isFinite));
  });
  return light.map((v,i)=>{
    const nearby=[];
    for(let k=-35;k<=35;k+=2){const n=light[(i+k+360)%360];if(Number.isFinite(n))nearby.push(n);}
    if(nearby.length<14||!Number.isFinite(v))return null;
    nearby.sort((a,b)=>a-b);
    const lo=nearby[Math.floor(.17*nearby.length)],hi=nearby[Math.floor(.83*nearby.length)];
    if(hi-lo<Math.max(12,hi*.15)||Math.abs(v-(hi+lo)/2)<(hi-lo)*.09)return null;
    return {c:v<(hi+lo)/2?1:2};
  });
}

// --- grid refinement -------------------------------------------------------
const ringColour=k=>k%2?2:1;
function labelAt(mask,w,h,matrix,r,deg){
  const p=mapPoint(matrix,polar(r,deg)),x=Math.round(p.x),y=Math.round(p.y);
  return x<0||y<0||x>=w||y>=h?0:mask[y*w+x];
}
// Angle (relative to the predicted wire) where the ring colour flips from the
// left wedge colour to the right one.
function wireOffset(mask,w,h,matrix,r,deg,left,right,span,step){
  const n=Math.max(8,Math.round(2*span/step)),lab=new Uint8Array(n);
  for(let i=0;i<n;i++)lab[i]=labelAt(mask,w,h,matrix,r,deg-span+i*2*span/n);
  let rightHits=0;for(let i=0;i<n;i++)if(lab[i]===right)rightHits++;
  let leftHits=0,bestScore=-1,bestAt=0,used=0;
  for(let i=0;i<n;i++)if(lab[i]===left||lab[i]===right)used++;
  if(used<n*.25)return null;
  for(let j=0;j<=n;j++){
    const score=leftHits+rightHits;
    if(score>bestScore){bestScore=score;bestAt=j;}
    if(j<n){if(lab[j]===left)leftHits++;if(lab[j]===right)rightHits--;}
  }
  if(bestScore<used*.8)return null;
  return -span+bestAt*2*span/n;
}
// Radial centre of the ring band along one wedge.
function bandCentre(mask,w,h,matrix,r,deg,colour,half,step){
  const n=Math.max(8,Math.round(2*half/step));
  let best=0,run=0,from=0,bestFrom=0,bestTo=-1;
  for(let i=0;i<n;i++){
    const v=labelAt(mask,w,h,matrix,r-half+i*2*half/n,deg)===colour?1:-1;
    if(run<=0){run=v;from=i;}else run+=v;
    if(run>best){best=run;bestFrom=from;bestTo=i;}
  }
  if(bestTo<0)return null;
  const inner=r-half+bestFrom*2*half/n,outer=r-half+(bestTo+1)*2*half/n,width=outer-inner;
  return width>3.5&&width<19?{centre:(inner+outer)/2,width}:null;
}
function refine(matrix,mask,w,h,bull,scale){
  for(const [span,half] of [[6,12],[3.5,9],[2.2,7],[1.6,6]]){
    const pairs=[];
    for(let k=0;k<20;k++){
      const deg=9+18*k,left=ringColour(k),right=ringColour(k+1);
      for(const r of [103,166]){
        const pxPerDeg=scale*r/166*Math.PI/180,step=Math.max(.04,Math.min(.4,.35/pxPerDeg));
        const da=wireOffset(mask,w,h,matrix,r,deg,left,right,span,step);
        const b1=bandCentre(mask,w,h,matrix,r,deg-9,left,half,.35/(scale/166)),b2=bandCentre(mask,w,h,matrix,r,deg+9,right,half,.35/(scale/166));
        if(da===null||!b1||!b2)continue;
        const dr=(b1.centre+b2.centre)/2-r;
        const q=mapPoint(matrix,polar(r+dr,deg+da));
        pairs.push([polar(r,deg),q]);
      }
    }
    if(pairs.length<28)return null;
    const next=fit([...pairs,[centre,mapPoint(matrix,centre)]],bull,scale);if(!next)return null;
    const miss=([p,q])=>distance(mapPoint(next,p),q);
    const keep=pairs.slice().sort((a,b)=>miss(a)-miss(b)).slice(0,Math.ceil(pairs.length*.85));
    matrix=fit([...keep,[centre,mapPoint(next,centre)]],bull,scale)||next;
  }
  return matrix;
}
// Share of the ring samples whose colour matches what the grid predicts.
function agreement(matrix,mask,w,h){
  let ok=0,n=0;
  for(let k=0;k<20;k++)for(const r of [103,166])for(const d of [-4,0,4]){
    const c=labelAt(mask,w,h,matrix,r,18*k+d);n++;if(c===ringColour(k))ok++;
  }
  return ok/n;
}
function gridAtBull(mask,rgba,w,h,bull){
  const first=Array.from({length:360},(_,i)=>ringPair(mask,w,h,bull,i));
  if(first.filter(Boolean).length<145)return null;
  const distances=first.map((_,i)=>{
    const nearby=[];
    for(let k=-27;k<=27;k+=2){
      const r=first[(i+k+360)%360];if(r)nearby.push(r.d);
    }
    return median(nearby);
  });
  const rays=distances.map((d,i)=>d?ringPair(mask,w,h,bull,i,d):null);
  if(rays.filter(Boolean).length<155)return null;
  const coloured=fitEdges(boundaries(rays),rays,mask,w,h,bull);
  if(coloured)return coloured;
  const edges=boundaries(singleSectors(rgba,w,h,bull,distances));
  if(edges.length!==20)return null;
  // Some boards place the green band in the darker singles. Compare with
  // observed ring colours before using luminance transitions as wires.
  let complementary=0;
  for(let j=0;j<20;j++){
    const edge=edges[j],arc=(edges[(j+1)%20].angle-edge.angle+360)%360;
    const sample=rays[Math.round(edge.angle+arc/2)%360];
    if(sample)complementary+=sample.c===edge.following?-1:1;
  }
  if(complementary>0)for(const edge of edges)edge.following=3-edge.following;
  return fitEdges(edges,rays,mask,w,h,bull);
}

function fitEdges(edges,rays,mask,w,h,bull){
  if(edges.length!==20)return null;
  let start=0,closest=Infinity;
  for(let j=0;j<20;j++){
    const e=edges[j],arc=(edges[(j+1)%20].angle-e.angle+360)%360;
    if(arc<5||arc>43)return null;
    const mid=(e.angle+arc/2)%360,up=Math.min(mid,360-mid);
    if(e.following===1&&up<closest){closest=up;start=j;}
  }
  const pairs=[];
  for(let k=0;k<20;k++){
    const a=edges[(start+k)%20].angle,near=[];
    for(let offset=-11;offset<=11;offset++){
      const sample=rays[(Math.round(a)+offset+360)%360];if(sample)near.push(sample);
    }
    if(near.length<3)continue;
    for(const [r,key] of [[103,'t'],[166,'d']]){
      const ray=polar(median(near.map(v=>v[key])),a);
      pairs.push([polar(r,-9+18*k),{x:bull.x+ray.x,y:bull.y+ray.y}]);
    }
  }
  if(pairs.length<32)return null;
  const scale=median(rays.filter(Boolean).map(r=>r.d));
  let matrix=fit([...pairs,[centre,bull]],bull,scale);if(!matrix)return null;
  const err=([p,q])=>distance(mapPoint(matrix,p),q);
  const best=pairs.slice().sort((a,b)=>err(a)-err(b)).slice(0,Math.ceil(pairs.length*.80));
  matrix=fit([...best,[centre,bull]],bull,scale);if(!matrix)return null;
  // The ray measurements only give a first estimate. Under a steep viewing angle
  // that estimate is a few pixels off, so re-measure every wire crossing through
  // the current grid and refit. This converges in a few passes.
  matrix=refine(matrix,mask,w,h,bull,scale);if(!matrix)return null;
  if(distance(mapPoint(matrix,centre),bull)>Math.max(2.5,scale*.04))return null;
  if(agreement(matrix,mask,w,h)<.8)return null;
  const points=reference.map(p=>mapPoint(matrix,p));
  try{return {points,cal:calibrate(points,w,h)};}catch{return null;}
}
function scanBoard(rgba,w,h,gains){
  const mask=colourMask(rgba,w,h,gains);
  for(const bull of bullCandidates(mask,w,h)){
    const grid=gridAtBull(mask,rgba,w,h,bull);
    if(grid)return grid;
  }
  return null;
}
export function findBoard(rgba,w,h){
  if(!rgba||rgba.length!==w*h*4)return null;
  const grid=scanBoard(rgba,w,h);
  if(grid)return grid;
  const gains=lightingGains(rgba);
  return gains?scanBoard(rgba,w,h,gains):null;
}
export function sameGrid(a,b){
  // Two scans must agree to within a small fraction of the board, however big it is in the frame.
  return Boolean(a&&b&&a.points.every((p,i)=>distance(p,b.points[i])<Math.max(2.5,boardRadius(a.cal.forward)*.025)));
}
export function orientTwenty(cal,tap,w,h){
  const board=mapPoint(cal.inverse,tap);if(Math.hypot(board.x,board.y)<30)return null;
  const sector=Math.round(Math.atan2(board.x,-board.y)/(18*rad));
  const points=[9,99,189,279].map(a=>mapPoint(cal.forward,polar(170,a+18*sector)));
  try{return {points,cal:calibrate(points,w,h)};}catch{return null;}
}
