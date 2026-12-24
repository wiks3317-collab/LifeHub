const VERSION='20261224-perf2';
const CACHE='lifehub-'+VERSION;
const SHELL=['./','index.html','assets/css/app.css?v='+VERSION,'assets/js/app.js?v='+VERSION,'assets/js/tasks.js?v='+VERSION,'assets/js/life-modules.js?v='+VERSION,'assets/js/shared-data.js?v='+VERSION,'assets/js/range-utils.js?v='+VERSION,'assets/js/firebase-init.js?v='+VERSION,'assets/js/weather.js?v='+VERSION,'manifest.webmanifest','icon.svg'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('lifehub-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  /* 帶版號的靜態資源：快取優先（版號變了才會抓新的），開啟不必等網路 */
  if(u.searchParams.has('v')){
    e.respondWith(caches.match(e.request).then(hit=>hit||fetch(e.request).then(r=>{
      const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r;
    })));
    return;
  }
  /* 頁面本身：先給快取秒開，背景更新，下次開啟就是新版 */
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{
    const net=fetch(e.request).then(r=>{
      const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r;
    }).catch(()=>hit);
    return hit||net;
  }));
});
