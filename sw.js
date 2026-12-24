// Keeps the app's own files so it opens without a signal. Trip data is never cached.
const CACHE='work-travel-10',FILES=['./','app.js','style.css','manifest.webmanifest','icon-192.png'];
addEventListener('install',e=>{skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)))});
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!=CACHE).map(x=>caches.delete(x)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!='GET'||u.origin!=location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
// Phone notifications. The server sends a short title and line; the trip itself stays in the app.
addEventListener('push',e=>{
  let n={};try{n=e.data.json()}catch{}
  e.waitUntil(registration.showNotification(n.title||'Work travel',{body:n.body||'Open the app for details.',icon:'icon-192.png',data:{go:n.go||''}}));
});
addEventListener('notificationclick',e=>{
  e.notification.close();const go=e.notification.data?.go||'';
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(async all=>{
    const c=all[0];if(!c)return clients.openWindow('./#'+go);
    await c.focus();c.postMessage({go});
  }));
});
