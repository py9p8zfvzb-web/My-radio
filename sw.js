const CACHE='my-radio-shell-v5';
const SHELL=['./','./index.html','./manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{const request=event.request;if(request.method!=='GET')return;const url=new URL(request.url);if(url.origin!==self.location.origin)return;event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy))}return response}).catch(()=>caches.match(request).then(cached=>cached||caches.match('./index.html'))))});
self.addEventListener('push',event=>{
 let data={};
 try{data=event.data?event.data.json():{}}catch{data={body:event.data?.text()||'New playlist music is waiting in My Radio.'}}
 const title=data.title||'New music found in My Radio';
 const options={body:data.body||'A new playlist song is waiting for review.',tag:data.tag||'my-radio-new-music',data:{url:data.url||self.registration.scope}};
 event.waitUntil(self.registration.showNotification(title,options));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const requested=event.notification.data?.url||self.registration.scope;
 let target;
 try{const parsed=new URL(requested,self.registration.scope);target=parsed.origin===self.location.origin?parsed.href:self.registration.scope}catch{target=self.registration.scope}
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const client of windows){
   if(client.url.startsWith(self.registration.scope)&&'focus'in client){await client.focus();return}
  }
  if(self.clients.openWindow)await self.clients.openWindow(target);
 })());
});
