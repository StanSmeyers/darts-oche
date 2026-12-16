export const sectors = [20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5];
export const radii = [6.35,15.9,99,107,162,170];
export const reference = [9,99,189,279].map(a=>polar(170,a));
export const marks = ['20 en 1','6 en 10','3 en 19','11 en 14','het midden van de bullseye'];
export function polar(r,deg) {
  const a=deg*Math.PI/180;
  return {x:r*Math.sin(a),y:-r*Math.cos(a)};
}
export function scoreAt({x,y}) {
  const r=Math.hypot(x,y);
  if(r>170) return 'M';
  if(r<=6.35) return 'B50';
  if(r<=15.9) return 'B25';
  const i=Math.floor((Math.atan2(x,-y)*180/Math.PI+369)%360/18);
  return (r>=162?'D':r>=99&&r<=107?'T':'S')+sectors[i];
}
export function mapPoint(h,p) {
  const d=h[6]*p.x+h[7]*p.y+1;
  return {x:(h[0]*p.x+h[1]*p.y+h[2])/d,y:(h[3]*p.x+h[4]*p.y+h[5])/d};
}
// Four non-collinear wire crossings determine a planar projective transformation.
export function homography(from,to) {
  const rows=[];
  from.forEach(({x,y},i)=>{
    const {x:u,y:v}=to[i];
    rows.push([x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]);
  });
  for(let col=0;col<8;col++){
    let p=col;
    for(let i=col+1;i<8;i++) if(Math.abs(rows[i][col])>Math.abs(rows[p][col])) p=i;
    [rows[p],rows[col]]=[rows[col],rows[p]];
    const div=rows[col][col];
    if(Math.abs(div)<1e-8) throw Error('De punten liggen te dicht bij elkaar. Tik opnieuw op de aangeduide draden.');
    for(let j=col;j<9;j++) rows[col][j]/=div;
    for(let i=0;i<8;i++) if(i!==col){
      const f=rows[i][col];
      for(let j=col;j<9;j++) rows[i][j]-=f*rows[col][j];
    }
  }
  return rows.map(r=>r[8]);
}
export function calibrate(points,w,h) {
  const p=points.slice(0,4);
  if(p.length!==4||!p.every(q=>Number.isFinite(q.x)&&Number.isFinite(q.y))) throw Error('Duid de vier kruisingen aan.');
  const forward=homography(reference,p),inverse=homography(p,reference);
  // Check winding, scale and coverage independently of the fitted correspondences.
  for(let i=0;i<4;i++){
    const [a,b,c]=[p[i],p[(i+1)%4],p[(i+2)%4]];
    if((b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x)<=0) throw Error('Controleer de volgorde van de draadkruisingen.');
    if(Math.hypot(a.x-b.x,a.y-b.y)<Math.max(40,Math.max(w,h)*.03)) throw Error('Zet de gsm dichterbij. Het bord is te klein in beeld.');
  }
  const bull=points[4]?mapPoint(inverse,points[4]):{x:0,y:0};
  if(!Number.isFinite(bull.x)||!Number.isFinite(bull.y)||Math.hypot(bull.x,bull.y)>6.5) throw Error('De bull past niet op het berekende middelpunt. Duid de kruisingen opnieuw aan.');
  for(let a=0;a<360;a+=5){
    const q=mapPoint(forward,polar(188,a));
    if(!Number.isFinite(q.x)||!Number.isFinite(q.y)||q.x<0||q.y<0||q.x>w||q.y>h) throw Error('Breng ook de cijferring volledig in beeld.');
  }
  return {forward,inverse};
}
export function paintOverlay(ctx,h,hit=null) {
  function stroke(points) {
    ctx.beginPath(); points.forEach((p,i)=>{const q=mapPoint(h,p);ctx[i?'lineTo':'moveTo'](q.x,q.y)});ctx.stroke();
  }
  const u=ctx.unit||1;
  ctx.save();ctx.lineWidth=1.15*u;ctx.strokeStyle='rgba(139,255,194,.86)';
  for(const r of radii) stroke(Array.from({length:121},(_,i)=>polar(r,3*i)));
  for(let a=9;a<360;a+=18) stroke([polar(15.9,a),polar(170,a)]);
  const q=mapPoint(h,polar(185,0));
  ctx.fillStyle='#beff82';ctx.font='bold '+14*u+'px sans-serif';ctx.textAlign='center';ctx.fillText('20',q.x,q.y);
  if(hit){ctx.beginPath();ctx.arc(hit.x,hit.y,6*u,0,2*Math.PI);ctx.strokeStyle='#ffcb59';ctx.lineWidth=2*u;ctx.stroke();}
  ctx.restore();
}
