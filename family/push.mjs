// Request notifications wake the helper. Media notifications carry an encrypted file identifier.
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
function decodePushKey(value) {
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}
function publicPushKey(jwk) {
  return pushBase64(Uint8Array.from([4,...decodePushKey(jwk.x),...decodePushKey(jwk.y)]));
}
async function validDeviceKeys(keys) {
  if (typeof keys?.p256dh!=='string'||typeof keys.auth!=='string'||
      !/^[A-Za-z0-9_-]{87}$/.test(keys.p256dh)||!/^[A-Za-z0-9_-]{22}$/.test(keys.auth)) return false;
  try {
    const raw=decodePushKey(keys.p256dh);
    if (raw[0]!==4) return false;
    await crypto.subtle.importKey('raw',raw,{name:'ECDH',namedCurve:'P-256'},false,[]);
    return true;
  } catch { return false; }
}
function pushConcat(...arrays) {
  const result=new Uint8Array(arrays.reduce((len,item)=>len+item.length,0));
  let offset=0;
  for (const item of arrays) {result.set(item,offset);offset+=item.length;}
  return result;
}
// RFC 8291 key derivation and the single final record defined by RFC 8188.
async function encryptMediaNotice(device,notice) {
  const text=new TextEncoder(),ecdh={name:'ECDH',namedCurve:'P-256'};
  const receiver=decodePushKey(device.p256dh);
  const receiverKey=await crypto.subtle.importKey('raw',receiver,ecdh,false,[]);
  const sender=await crypto.subtle.generateKey(ecdh,true,['deriveBits']);
  const senderRaw=new Uint8Array(await crypto.subtle.exportKey('raw',sender.publicKey));
  const shared=await crypto.subtle.deriveBits({name:'ECDH',public:receiverKey},sender.privateKey,256);
  async function derive(input,salt,info,bits) {
    const base=await crypto.subtle.importKey('raw',input,'HKDF',false,['deriveBits']);
    return crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},base,bits);
  }
  const ikm=await derive(shared,decodePushKey(device.auth),pushConcat(text.encode('WebPush: info\0'),receiver,senderRaw),256);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const key=await crypto.subtle.importKey('raw',await derive(ikm,salt,text.encode('Content-Encoding: aes128gcm\0'),128),'AES-GCM',false,['encrypt']);
  const iv=await derive(ikm,salt,text.encode('Content-Encoding: nonce\0'),96);
  const plaintext=pushConcat(text.encode(JSON.stringify(notice)),Uint8Array.of(2));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plaintext);
  return pushConcat(salt,Uint8Array.of(0,0,16,0,senderRaw.length),senderRaw,new Uint8Array(encrypted));
}
async function pushAuthorization(jwk,key,audience) {
  const encode=value=>pushBase64(new TextEncoder().encode(JSON.stringify(value)));
  const claims={aud:audience,exp:Math.floor(Date.now()/1000)+3600,sub:pushContact};
  const input=encode({alg:'ES256',typ:'JWT'})+'.'+encode(claims);
  const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(input));
  return 'vapid t='+input+'.'+pushBase64(new Uint8Array(sig))+', k='+publicPushKey(jwk);
}
async function pushToHousehold(env,notice) {
  const table=notice?'family_parent_device':'family_push_device';
  const devices=notice
    ?env.DB.prepare('SELECT endpoint,user_id,p256dh,auth FROM family_parent_device WHERE email=?').bind(env.HARU_PARENT_EMAIL.trim().toLowerCase())
    :env.DB.prepare('SELECT d.endpoint,d.user_id FROM family_push_device d JOIN family_member m ON d.email=m.email');
  const {results}=await devices.all();
  if (!results.length) return;
  const jwk=JSON.parse(env.HARU_PUSH_VAPID);
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  async function deliver(device) {
    const {endpoint}=device;
    if (!pushEndpoint(endpoint)) return;
    const headers={Authorization:await pushAuthorization(jwk,key,new URL(endpoint).origin),TTL:'86400',Urgency:'high'};
    let body=new Uint8Array(0);
    if (notice) {
      body=await encryptMediaNotice(device,notice);
      headers['Content-Type']='application/octet-stream';headers['Content-Encoding']='aes128gcm';
    } else headers.Topic='haru-parent-requests';
    for (let attempt=0;attempt<2;attempt++) {
      try {
        const response=await fetch(endpoint,{method:'POST',redirect:'error',body,headers,signal:AbortSignal.timeout(5500)});
        await response.body?.cancel();
        if (response.status===404||response.status===410) {
          await env.DB.prepare('DELETE FROM '+table+' WHERE endpoint=? AND user_id=?').bind(endpoint,device.user_id).run();
          return;
        }
        if (response.ok||response.status<500) return;
      } catch { /* Retry once for a temporary network error. */ }
    }
  }
  await Promise.allSettled(results.map(deliver));
}
