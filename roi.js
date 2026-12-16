import {homography,mapPoint,polar,reference} from './board.js';

// Effective board radius in pixels: the radius of the circle with the same area as
// the (possibly foreshortened) outer double ring. Robust for steep viewing angles.
export function boardRadius(forward){
  let area=0,prev=mapPoint(forward,polar(170,0));
  for(let a=5;a<=360;a+=5){
    const p=mapPoint(forward,polar(170,a));
    area+=prev.x*p.y-p.x*prev.y;prev=p;
  }
  return Math.sqrt(Math.abs(area)/2/Math.PI);
}

// Detection works on a crop around the board, not on the whole camera frame.
// A board far away still gets all the camera's pixels this way, and the crop is
// rescaled to a fixed board size so the detector always sees a familiar scale.
//   cal     board calibration in analysis-frame pixels
//   w,h     size of the analysis frame
//   target  board radius (px) the detector is tuned for
// Returns the crop rectangle in analysis pixels and the scale analysis -> crop.
export function planRoi(cal,w,h,target=250){
  const radius=boardRadius(cal.forward);
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  // The ring plus room for darts: their flights stick out toward the camera.
  for(let a=0;a<360;a+=6){
    const p=mapPoint(cal.forward,polar(200,a));
    x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y);
  }
  const pad=radius*.45;
  x0=Math.max(0,Math.floor(x0-pad));y0=Math.max(0,Math.floor(y0-pad));
  x1=Math.min(w,Math.ceil(x1+pad));y1=Math.min(h,Math.ceil(y1+pad));
  let scale=Math.min(2,target/radius);               // never blow a tiny board up by more than 2x
  const longest=Math.max(x1-x0,y1-y0)*scale;
  if(longest>1100)scale*=1100/longest;               // keep the work per frame bounded
  const cw=Math.max(32,Math.round((x1-x0)*scale)),ch=Math.max(32,Math.round((y1-y0)*scale));
  return {x:x0,y:y0,w:x1-x0,h:y1-y0,cw,ch,sx:cw/(x1-x0),sy:ch/(y1-y0)};
}

// The same board, expressed in the coordinates of the crop.
export function cropCal(cal,plan){
  const map=p=>({x:(p.x-plan.x)*plan.sx,y:(p.y-plan.y)*plan.sy});
  const points=reference.map(p=>map(mapPoint(cal.forward,p)));
  return {forward:homography(reference,points),inverse:homography(points,reference),points};
}

export function toFrame(plan,p){return {x:p.x/plan.sx+plan.x,y:p.y/plan.sy+plan.y};}
