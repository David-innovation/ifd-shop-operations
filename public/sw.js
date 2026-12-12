/* Floor Pilot's background helper: it keeps the app icon and a "no signal" page on the phone. Everything else always
   comes live from the server, so nobody ever sees old jobs, stock or prices. */
const CACHE='floor-pilot-v1',KEEP=['/offline.html','/app-icons/icon-192.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(KEEP)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||r.mode!=='navigate')return;
 e.respondWith(fetch(r).catch(()=>caches.match('/offline.html')));});
