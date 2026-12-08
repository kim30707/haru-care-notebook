'use strict';

self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

function mediaNotice(data) {
  return data?.kind==='parent-media' && typeof data.id==='string' && /^[a-zA-Z0-9_-]{1,90}$/.test(data.id) &&
    (data.type==='photo'||data.type==='video');
}
self.addEventListener('push',event=>{
  let data;
  try { data=event.data?.json(); } catch { /* Older request alerts have no payload. */ }
  if (mediaNotice(data)) {
    const title=data.type==='video'?'이모님이 영상을 보냈어요':'이모님이 사진을 보냈어요';
    event.waitUntil(self.registration.showNotification(title,{
      body:'눌러서 가족방에서 확인하세요.',icon:'/icons/notebook-192.png',tag:'haru-media-'+data.id,
      data:{kind:'parent-media',id:data.id,type:data.type}
    }));
  } else {
    event.waitUntil(self.registration.showNotification('부모님이 새 부탁을 남겼어요',{
      body:'이모님 방을 열어 내용을 확인해 주세요.',icon:'/icons/notebook-192.png',tag:'haru-parent-requests'
    }));
  }
});

async function openParentFile(windows,id) {
  const target='/family?media='+encodeURIComponent(id);
  const parent=windows.find(client=>{
    const url=new URL(client.url);
    return url.origin===self.location.origin && ['/','/family','/family/'].includes(url.pathname) &&
      !url.searchParams.has('home') && url.searchParams.get('view')!=='helper' && !url.hash;
  });
  if (parent) {
    try {
      await parent.focus();
      // Older open versions or tabs still signing in can follow the same persistent link.
      const handled=await new Promise(resolve=>{
        const channel=new MessageChannel();
        const finish=value=>{clearTimeout(timer);channel.port1.close();resolve(value);};
        const timer=setTimeout(()=>finish(false),800);
        channel.port1.onmessage=event=>finish(event.data===id);
        parent.postMessage({type:'open-care-media',id},[channel.port2]);
      });
      if (handled) return;
      const opened=await parent.navigate(target);
      if (opened) { await opened.focus();return; }
    } catch { /* The tab may have closed since matchAll. */ }
  }
  await self.clients.openWindow(target);
}
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const data=event.notification.data;
    if (mediaNotice(data)) { await openParentFile(windows,data.id);return; }
    const helper=windows.find(client=>{
      const url=new URL(client.url);
      return url.origin===self.location.origin && url.pathname==='/family' && url.searchParams.get('view')==='helper';
    });
    if (helper) {
      await helper.focus();helper.postMessage({type:'open-parent-request'});
    } else await self.clients.openWindow('/family?view=helper&notice=1');
  })());
});
