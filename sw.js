const VERSION='20270102r';
const CACHE='lifehub-'+VERSION;
const SHELL=['./','index.html','assets/css/app.css?v='+VERSION,'assets/js/app.js?v='+VERSION,'assets/js/boot-1.js?v='+VERSION,'assets/js/boot-2.js?v='+VERSION,'assets/js/boot-3.js?v='+VERSION,'assets/js/boot-4.js?v='+VERSION,'assets/js/boot-5.js?v='+VERSION,'assets/js/tasks.js?v='+VERSION,'assets/js/life-modules.js?v='+VERSION,'assets/js/account-link.js?v='+VERSION,'assets/js/loan.js?v='+VERSION,'assets/js/shared-data.js?v='+VERSION,'assets/js/range-utils.js?v='+VERSION,'assets/js/monthly-report.js?v='+VERSION,'assets/js/firebase-init.js?v='+VERSION,'assets/js/weather.js?v='+VERSION,'assets/js/dialog-a11y.js?v='+VERSION,'assets/js/push.js?v='+VERSION,'config/firebase-config.js?v='+VERSION,'config/push-config.js?v='+VERSION,'manifest.webmanifest','icon.svg','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>Promise.allSettled(SHELL.map(u=>c.add(u)))).then(()=>self.skipWaiting()))});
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
  /* 頁面本身：網路優先，開啟就拿新版；離線才用快取 */
  if(e.request.mode==='navigate'||(e.request.headers.get('accept')||'').includes('text/html')){
    e.respondWith(fetch(e.request).then(r=>{
      const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r;
    }).catch(()=>caches.match(e.request,{ignoreSearch:true})));
    return;
  }
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{
    const net=fetch(e.request).then(r=>{
      const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r;
    }).catch(()=>hit);
    return hit||net;
  }));
});
