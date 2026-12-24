// Keeps the app's own files so it opens without a signal. The trips are kept by app.js, not here.
const CACHE='work-travel-19',FILES=['./','app.js','style.css','manifest.webmanifest','icon-192.png','fonts/montserrat.woff2','fonts/cormorant-garamond-600.woff2'];
addEventListener('install',e=>{skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)))});
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!=CACHE).map(x=>caches.delete(x)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!='GET'||u.origin!=location.origin)return;
  // Newest files first. With a weak signal, the saved copy opens after about a second and the new one is kept for next time.
  const saved=()=>caches.match(e.request,{ignoreSearch:true}),fresh=fetch(e.request);
  e.waitUntil(fresh.then(async r=>{if(r.ok){const c=r.clone();await(await caches.open(CACHE)).put(e.request,c)}}).catch(()=>{}));
  const slow=new Promise(r=>setTimeout(r,1200)).then(saved).then(r=>r||fresh);
  e.respondWith(Promise.race([fresh,slow]).catch(async()=>await saved()||Response.error()));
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
