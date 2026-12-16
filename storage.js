const dbName='oche-voorbeelden-v1';
let opening;
function database(){
  if(!opening)opening=new Promise((resolve,reject)=>{
    const req=indexedDB.open(dbName,1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('beelden',{keyPath:'id'});req.result.createObjectStore('correcties',{keyPath:'id'});};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>{opening=null;reject(req.error);};
  });
  return opening;
}
async function access(table,action,args=[]){
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(table,['get','getAll','count'].includes(action)?'readonly':'readwrite');
    const req=tx.objectStore(table)[action](...args);
    tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });
}
function photo(frame,w,h){
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d'),img=ctx.createImageData(w,h);
  for(let i=0;i<frame.length;i++){
    const j=i*4;img.data[j]=img.data[j+1]=img.data[j+2]=frame[i];img.data[j+3]=255;
  }
  ctx.putImageData(img,0,0);return canvas.toDataURL('image/jpeg',.77);
}
export function stash(id,pair,w,h,cal){
  if(!pair?.before||!pair?.after)return Promise.resolve();
  return access('beelden','put',[{id,voor:photo(pair.before,w,h),na:photo(pair.after,w,h),voorspelling:pair.options||[],punt:pair.tip||null,kalibratie:cal,breedte:w,hoogte:h}]);
}
export async function example(id,outcome,action,old){
  const pair=await access('beelden','get',[id]);
  if(!pair)return false;
  await access('correcties','put',[{...pair,id:crypto.randomUUID(),worpId:id,vorigVak:old,juistVak:outcome,actie:action,tijd:new Date().toISOString()}]);return true;
}
export const sampleCount=()=>access('correcties','count');
export const discardTemporary=()=>access('beelden','clear');
export const eraseExamples=()=>Promise.all([discardTemporary(),access('correcties','clear')]);
export async function exportExamples(){
  const examples=await access('correcties','getAll');
  const blob=new Blob([JSON.stringify({versie:1,voorbeelden:examples})],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='oche-correcties.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);
}
