const VERSION='20261224-perf1';
const CACHE='lifehub-'+VERSION;
const SHELL=['./','index.html','assets/css/app.css?v='+VERSION,'assets/js/app.js?v='+VERSION,'assets/js/tasks.js?v='+VERSION,'assets/js/life-modules.js?v='+VERSION,'assets/js/shared-data.js?v='+VERSION,'assets/js/range-utils.js?v='+VERSION,'assets/js/firebase-init.js?v='+VERSION,'manifest.webmanifest','icon.svg'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('lifehub-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
