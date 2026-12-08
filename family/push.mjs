// A payloadless Web Push wakes the device. The message itself stays in the signed-in room.
const pushContact='https://github.com/kim30707/haru-care-notebook';
function pushEndpoint(value) {
  if (typeof value!=='string'||value.length>2048) return false;
  let url;
  try { url=new URL(value); } catch { return false; }
  const host=url.hostname;
  return url.protocol==='https:' && !url.username && !url.password && !url.port && !url.hash && url.pathname.length>1
    && (host==='fcm.googleapis.com' || host.endsWith('.push.services.mozilla.com') ||
      host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com'));
}
function pushBase64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
}
function publicPushKey(jwk) {
  const decode=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  return pushBase64(Uint8Array.from([4,...decode(jwk.x),...decode(jwk.y)]));
}
async function pushAuthorization(jwk,key,audience) {
  const encode=value=>pushBase64(new TextEncoder().encode(JSON.stringify(value)));
  const claims={aud:audience,exp:Math.floor(Date.now()/1000)+3600,sub:pushContact};
  const input=encode({alg:'ES256',typ:'JWT'})+'.'+encode(claims);
  const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(input));
  return 'vapid t='+input+'.'+pushBase64(new Uint8Array(sig))+', k='+publicPushKey(jwk);
}
async function pushToHousehold(env) {
  const rows=await env.DB.prepare('SELECT d.endpoint FROM family_push_device d JOIN family_member m ON d.email=m.email').all();
  if (!rows.results.length) return;
  const jwk=JSON.parse(env.HARU_PUSH_VAPID);
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  async function deliver(endpoint) {
    if (!pushEndpoint(endpoint)) return;
    const auth=await pushAuthorization(jwk,key,new URL(endpoint).origin);
    for (let tryNumber=0;tryNumber<2;tryNumber++) {
      try {
        const response=await fetch(endpoint,{method:'POST',redirect:'error',body:new Uint8Array(0),
          signal:AbortSignal.timeout(5500),headers:{Authorization:auth,TTL:'86400',Urgency:'high',Topic:'haru-parent-requests'}});
        await response.body?.cancel();
        if (response.status===404||response.status===410) {
          await env.DB.prepare('DELETE FROM family_push_device WHERE endpoint=?').bind(endpoint).run();
          return;
        }
        if (response.ok || response.status<500) return;
      } catch { /* One retry for a temporary network error. */ }
    }
  }
  await Promise.allSettled(rows.results.map(row=>deliver(row.endpoint)));
}
