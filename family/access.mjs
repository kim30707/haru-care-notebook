// The public shell carries no family records. Every family API operation checks a server-issued room session.
const roomRoles=['parent','helper'];
const roomSeconds=12*60*60;
const roomToken=/^[A-Za-z0-9_-]{43}$/;
function roomConfig(env) {
  let cfg;
  try {cfg=JSON.parse(env.HARU_ROOM_ACCESS);} catch {}
  requireValue(cfg && roomToken.test(cfg.secret) && roomRoles.every(role=>{
    const item=cfg[role];
    return typeof item?.password==='string' && item.password.length>0 && item.password.length<=128 &&
      (item.invite?roomToken.test(item.invite):item.password.length>=14);
  }),503,'가족방의 비밀번호 설정을 준비하고 있어요.');
  const separate=cfg.parent.invite&&cfg.helper.invite?cfg.parent.invite!==cfg.helper.invite:cfg.parent.password!==cfg.helper.password;
  requireValue(separate,503,'각 방의 입장 정보를 준비하고 있어요.');
  return cfg;
}
function roomCookie(request,name) {
  const prefix='__Host-haru-'+name+'=';
  const item=(request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(prefix));
  return item?item.slice(prefix.length):'';
}
function setRoomCookie(name,value,seconds) {
  return '__Host-haru-'+name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+seconds;
}
async function roomDigest(...parts) {
  const data=new TextEncoder().encode(JSON.stringify(parts));
  return pushBase64(new Uint8Array(await crypto.subtle.digest('SHA-256',data)));
}
async function sameSecret(a,b) {
  if (typeof a!=='string'||typeof b!=='string'||a.length>256) return false;
  const [left,right]=await Promise.all([roomDigest(a),roomDigest(b)]);
  let diff=0;
  for(let i=0;i<left.length;i++) diff|=left.charCodeAt(i)^right.charCodeAt(i);
  return diff===0;
}
async function inviteCookieValue(cfg,role) {
  return roomDigest('family-link',role,cfg.secret,cfg[role].invite);
}
async function linkedRoom(request,cfg,role) {
  if (!cfg[role].invite) return true;
  const allowed=role==='helper'?['helper','parent']:['parent'];
  for (const grant of allowed) {
    const value=roomCookie(request,'link-'+grant);
    if (value && cfg[grant].invite && await sameSecret(value,await inviteCookieValue(cfg,grant))) return true;
  }
  return false;
}
function sessionDigest(cfg,role,value) {
  return roomDigest('family-session',cfg.secret,role,cfg[role].password,cfg[role].invite||'',value);
}
async function roomIdentity(request,env,role) {
  const token=roomCookie(request,role);
  if (!roomToken.test(token)) return null;
  const digest=await sessionDigest(roomConfig(env),role,token);
  const row=await env.DB.prepare('SELECT device FROM family_room_session WHERE digest=? AND role=? AND expires>?')
    .bind(digest,role,Date.now()).first();
  return row?{role,who:'room:'+role+':'+row.device,owner:role==='parent'}:null;
}
async function roomInput(request) {
  requireValue(request.headers.get('Content-Type')?.startsWith('application/json'),415,'방 입장 화면에서 다시 시도해 주세요.');
  const bytes=await limitedBytes(request,2048);
  let value;
  try {value=JSON.parse(new TextDecoder().decode(bytes));} catch {}
  requireValue(value&&roomRoles.includes(value.role),400,'들어갈 방을 선택해 주세요.');
  return value;
}
async function countRoomAttempt(request,db,cfg) {
  const now=Date.now(),windowMs=10*60*1000;
  const network=request.headers.get('CF-Connecting-IP')||'default';
  const local=await roomDigest('attempt',cfg.secret,network);
  const bumpKey=key=>db.prepare('INSERT INTO family_room_attempt(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=MIN(count+1,101)').bind(key,now+windowMs);
  const rows=await db.batch([
    db.prepare('DELETE FROM family_room_attempt WHERE expires<=?').bind(now),
    bumpKey(local),bumpKey('all'),
    db.prepare('SELECT key,count,expires FROM family_room_attempt WHERE key IN (?,?)').bind(local,'all')
  ]);
  const blocked=rows[3].results.filter(x=>x.count>(x.key==='all'?100:8));
  if (blocked.length) {
    const seconds=Math.max(1,Math.ceil((Math.max(...blocked.map(x=>x.expires))-now)/1000));
    return json({error:'시도가 많아요. '+Math.ceil(seconds/60)+'분 뒤에 다시 입력해 주세요.'},429,{'Retry-After':String(seconds)});
  }
  return null;
}
async function roomAccess(request,env,path) {
  const input=await roomInput(request),role=input.role,cfg=roomConfig(env);
  if (path==='/api/room-link') {
    requireValue(cfg[role].invite && await sameSecret(input.key,cfg[role].invite),403,'가족용 링크를 확인해 주세요.');
    return json({saved:true},200,{'Set-Cookie':setRoomCookie('link-'+role,await inviteCookieValue(cfg,role),90*86400)});
  }
  if (path==='/api/room-lock') {
    const token=roomCookie(request,role);
    if (roomToken.test(token)) {
      const digest=await sessionDigest(cfg,role,token);
      const row=await env.DB.prepare('SELECT device FROM family_room_session WHERE digest=? AND role=?').bind(digest,role).first();
      if (row) await env.DB.batch([
        env.DB.prepare('DELETE FROM family_room_device WHERE role=? AND user_id=?').bind(role,'room:'+role+':'+row.device),
        env.DB.prepare('DELETE FROM family_room_session WHERE digest=? AND role=?').bind(digest,role)
      ]);
    }
    return json({locked:true},200,{'Set-Cookie':setRoomCookie(role,'',0)});
  }
  requireValue(await linkedRoom(request,cfg,role),403,'이 기기에서 가족에게 받은 전용 링크를 먼저 열어 주세요.');
  const retry=await countRoomAttempt(request,env.DB,cfg);
  if (retry) return retry;
  requireValue(await sameSecret(input.password,cfg[role].password),401,'비밀번호가 맞지 않아요.');
  const previous=roomCookie(request,'device');
  const deviceKey=roomToken.test(previous)?previous:pushBase64(crypto.getRandomValues(new Uint8Array(32)));
  const device=await roomDigest('device',cfg.secret,deviceKey);
  const token=pushBase64(crypto.getRandomValues(new Uint8Array(32)));
  const digest=await sessionDigest(cfg,role,token),now=Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM family_room_session WHERE expires<=? OR (role=? AND device=?)').bind(now,role,device),
    env.DB.prepare('INSERT INTO family_room_session(digest,role,device,expires) VALUES(?,?,?,?)').bind(digest,role,device,now+roomSeconds*1000)
  ]);
  const result=json({opened:true});
  result.headers.append('Set-Cookie',setRoomCookie('device',deviceKey,180*86400));
  result.headers.append('Set-Cookie',setRoomCookie(role,token,roomSeconds));
  return result;
}
