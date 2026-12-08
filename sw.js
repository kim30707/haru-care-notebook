'use strict';
const base=new URL('./',self.registration.scope);
const cachePrefix='haru-care-shell:'+base.href+':';
const cacheName=cachePrefix+'v10';
const shell=new URL('index.html',base).href;
const resources=['index.html','manifest.webmanifest','icons/notebook-192.png','icons/notebook-512.png','icons/notebook-maskable.png','icons/notebook-touch.png','guide.pdf'].map(path=>new URL(path,base).href);
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(cacheName);
    await cache.addAll(resources.map(url=>new Request(url,{cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys()) if(key.startsWith(cachePrefix)&&key!==cacheName) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET') return;
  const url=new URL(request.url);
  const path=url.origin+url.pathname;
  const start=path===base.href||path===shell;
  if(request.mode==='navigate' && start){
    event.respondWith((async()=>{
      try {
        const response=await fetch(request);
        if(response.ok) return response;
        if(response.status<500) return response;
        return await (await caches.open(cacheName)).match(shell)||response;
      } catch {
        return await (await caches.open(cacheName)).match(shell)||Response.error();
      }
    })());
  } else if(resources.includes(path)){
    event.respondWith((async()=>await (await caches.open(cacheName)).match(path)||fetch(request))());
  }
});
