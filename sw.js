const CACHE='my-radio-shell-v5';
const SHELL=['./','./index.html','./manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{const request=event.request;if(request.method!=='GET')return;const url=new URL(request.url);if(url.origin!==self.location.origin)return;event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy))}return response}).catch(()=>caches.match(request).then(cached=>cached||caches.match('./index.html'))))});
self.addEventListener('push',event=>{
 let data={};
 try{data=event.data?event.data.json():{}}catch{data={body:event.data?.text()||'New playlist music is waiting in My Radio.'}}
 const sourceTitle=String(data.title||'');
 const match=sourceTitle.match(/^(\d+)\s+new songs found/i);
 const count=match?Number(match[1]):(/new song found/i.test(sourceTitle)?1:0);
 const title='My Radio — New music found!';
 const details=count?count+' new '+(count===1?'song':'songs')+' found'+(data.body?': '+data.body:''):(data.body||'New playlist songs are waiting for review.');
 const options={body:details,tag:data.tag||'my-radio-new-music',data:{url:self.registration.scope+'#musicInboxPanel'}};
 event.waitUntil(self.registration.showNotification(title,options));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const requested=event.notification.data?.url||self.registration.scope+'#musicInboxPanel';
 let target;
 try{const parsed=new URL(requested,self.registration.scope);target=parsed.origin===self.location.origin?parsed.href:self.registration.scope+'#musicInboxPanel'}catch{target=self.registration.scope+'#musicInboxPanel'}
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const client of windows){
   if(client.url.startsWith(self.registration.scope)&&'focus'in client){
    if('navigate'in client&&client.url!==target){try{await client.navigate(target)}catch{}}
    await client.focus();return;
   }
  }
  if(self.clients.openWindow)await self.clients.openWindow(target);
 })());
});
