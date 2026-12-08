// The build embeds the static notebook and icons in the Worker.
const publicApp='https://kim30707.github.io/haru-care-notebook/';
const familyRoom='https://haru-care-notebook-xtcv4bm.mr-kim4.chatgpt.site/family';
export default {async fetch(request,env,ctx) {
  const url=new URL(request.url),{pathname,searchParams}=url;
  if (pathname.startsWith('/api/')) return familyAPI(request,env,ctx);
  if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
  const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
  let body;
  if (['/','/family','/family/','/index.html'].includes(pathname)) {
    body=bundle.html.replace('<!-- family-runtime -->','<script src="/family-client.js" data-family-runtime></script>')
      .replaceAll('href="'+familyRoom,'href="/family')
      .replace('id="open-public" href="?view=public"','id="open-public" href="'+publicApp+'?view=public"')
      .replaceAll('href="./manifest.webmanifest"','href="/manifest.webmanifest"').replaceAll('href="./icons/','href="/icons/');
    const view=searchParams.get('view');
    const direct=searchParams.get('home')!=='1' && (view==='parent'||view==='helper'||searchParams.has('media')||
      searchParams.get('notice')==='1'||searchParams.get('edit')==='1'||searchParams.get('app')==='1');
    if (direct) {
      const role=view==='helper'||searchParams.get('notice')==='1'?'helper':'parent';
      try {
        if (!await roomIdentity(request,env,role)) {
          const cfg=roomConfig(env),linked=await linkedRoom(request,cfg,role);
          const numeric=/^\d+$/.test(cfg[role].password);
          const attrs='data-screen="locked" data-room-role="'+role+'" data-room-link="'+(linked?'ready':'required')+'" data-room-numeric="'+(numeric?'yes':'no')+'"';
          body=body.replace('<html lang="ko">','<html lang="ko" '+attrs+'>');
        }
      } catch {
        return new Response('가족방 연결을 준비하고 있어요. 잠시 후 다시 열어 주세요.',{status:503,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
      }
    }
    headers['Content-Type']='text/html; charset=utf-8';
  } else if (pathname==='/family-client.js') {
    body=bundle.client;headers['Content-Type']='text/javascript; charset=utf-8';
  } else if (pathname==='/family-notifications.js') {
    body=bundle.notifications;headers['Content-Type']='text/javascript; charset=utf-8';headers['Service-Worker-Allowed']='/family';
  } else if (pathname==='/manifest.webmanifest') {
    const manifest=JSON.parse(bundle.manifest);
    manifest.start_url='/family?home=1'; manifest.id='/';manifest.scope='/';manifest.name='우리집 돌봄수첩 가족방';
    body=JSON.stringify(manifest);headers['Content-Type']='application/manifest+json';
  } else if (Object.hasOwn(bundle.icons,pathname)) {
    body=Uint8Array.from(atob(bundle.icons[pathname]),x=>x.charCodeAt(0));headers['Content-Type']='image/png';
  } else if (['/guide.pdf','/guide.docx','/guide-audio.m4a'].includes(pathname)) {
    return Response.redirect(publicApp+pathname.slice(1),302);
  } else return new Response(null,{status:404,headers});
  return new Response(request.method==='HEAD'?null:body,{headers});
}};
