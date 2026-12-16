const name='oche-offline-v15';
const files=['./','./index.html','./style.css','./app.js','./game.js','./board.js','./autoboard.js','./vision.js','./roi.js','./camera.js','./graphics.js','./storage.js','./manifest.webmanifest','./assets/display.woff','./assets/body.woff','./assets/body-bold.woff','./assets/board.webp','./assets/icon-180.png','./assets/icon-192.png','./assets/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(name).then(c=>c.addAll(files.map(path=>new Request(path,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('oche-offline-')&&k!==name).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(caches.open(name).then(async c=>{
    const cached=await c.match(e.request);
    if(cached)return cached;
    try{return await fetch(e.request);}catch(err){if(e.request.mode==='navigate')return await c.match('./index.html');throw err;}
  }));
});
