'use strict';

self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

self.addEventListener('push',event=>{
  event.waitUntil(self.registration.showNotification('부모님이 새 부탁을 남겼어요',{
    body:'이모님 방을 열어 내용을 확인해 주세요.',
    icon:'/icons/notebook-192.png',tag:'haru-parent-requests'
  }));
});

self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const target='/family?view=helper&notice=1';
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const helper=windows.find(client=>{
      const url=new URL(client.url);
      return url.origin===self.location.origin && url.pathname==='/family' && url.searchParams.get('view')==='helper';
    });
    if (helper) {
      await helper.focus();
      helper.postMessage({type:'open-parent-request'});
    } else await self.clients.openWindow(target);
  })());
});
