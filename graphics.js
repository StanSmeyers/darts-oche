import {sectors,reference} from './board.js';
const paths={
 settings:'<path d="m9 3-.8 2.4-2.1 1-2.4-.5-2 3.4 1.7 1.8v2.2l-1.6 1.8 2 3.5 2.4-.6 2 1 .8 2.5h4l.8-2.4 2.1-1 2.4.5 2-3.4-1.7-1.8v-2.2l1.6-1.8-2-3.5-2.4.6-2-1L13 3z"/><circle cx="11" cy="12" r="3"/>',
 arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',back:'<path d="m14 5-7 7 7 7"/>',
 play:'<path d="m8 5 11 7-11 7z"/>',camera:'<rect x="3" y="6" width="18" height="14" rx="3"/><path d="m7 6 2-3h6l2 3"/><circle cx="12" cy="13" r="3.5"/>',
 focus:'<path d="M8 3H4v5m12-5h4v5M4 16v5h5m7 0h4v-5"/><circle cx="12" cy="12" r="3"/>',
 target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
 edit:'<path d="m4 16-1 5 5-1L20 8l-4-4zM14 6l4 4"/>',check:'<path d="m4 12 5 5L20 6"/>',
 flag:'<path d="M5 21V4m0 1c5-5 9 4 15 0v9c-6 4-10-4-15 0"/>',user:'<circle cx="12" cy="8" r="3"/><path d="M5 20c0-7 14-7 14 0"/>',
 chev:'<path d="m9 5 7 7-7 7"/>',pause:'<path d="M8 5v14m8-14v14"/>',trash:'<path d="M3 6h18M8 6V3h8v3M5 6l1 14h12l1-14"/>',
 book:'<path d="M3 4c4-1 6 0 9 2 3-2 5-3 9-2v15c-4-1-6 0-9 2-3-2-5-3-9-2zM12 6v15"/>'
};
export const icon=(name,size=21)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</svg>';
export function guide(i){
  const pos=(r,a)=>[100+r*Math.sin(a),100-r*Math.cos(a)];
  let s='<svg role="img" aria-label="Voorbeeld met het gevraagde punt in geel" viewBox="0 0 200 200"><circle cx="100" cy="100" r="99" fill="#141d19"/>';
  for(let n=0;n<20;n++){
    const a=(n*18-9)*Math.PI/180,b=a+Math.PI/10;
    for(const [r,color] of [[77,n%2?'#579578':'#b26856'],[72,n%2?'#bcb8a4':'#343e37'],[49,n%2?'#579578':'#b26856'],[45,n%2?'#bcb8a4':'#343e37']]){
      s+='<path d="M100 100 L'+pos(r,a).join(' ')+' A'+r+' '+r+' 0 0 1 '+pos(r,b).join(' ')+' Z" fill="'+color+'" stroke="#929488" stroke-width=".45"/>';
    }
    const [x,y]=pos(87,(a+b)/2);
    s+='<text x="'+x+'" y="'+(y+3)+'" fill="white" text-anchor="middle" font-size="9">'+sectors[n]+'</text>';
  }
  s+='<circle cx="100" cy="100" r="7" fill="#599774"/><circle cx="100" cy="100" r="3" fill="#b26856"/>';
  const p=reference[i]||{x:0,y:0},x=100+p.x*77/170,y=100+p.y*77/170;
  return s+'<circle cx="'+x+'" cy="'+y+'" r="7.5" fill="none" stroke="#151b17" stroke-width="6"/><circle cx="'+x+'" cy="'+y+'" r="7.5" fill="none" stroke="#ffdb59" stroke-width="3"/><circle cx="'+x+'" cy="'+y+'" r="2" fill="#ffdb59"/></svg>';
}
