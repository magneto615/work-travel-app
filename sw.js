// Keeps the app's own files so it opens without a signal. Trip data is never cached.
const CACHE='work-travel-4',FILES=['./','app.js','style.css','manifest.webmanifest','icon-192.png'];
addEventListener('install',e=>{skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)))});
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!=CACHE).map(x=>caches.delete(x)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!='GET'||u.origin!=location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
