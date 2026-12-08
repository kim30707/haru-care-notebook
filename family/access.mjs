// Household records are served only to the room selected at password entry.
const roomRoles = ['parent', 'helper'];
const roomSeconds = 12 * 60 * 60;
const roomToken = /^[A-Za-z0-9_-]{43}$/;
const credentialRevisionSQL = 'COALESCE((SELECT revision FROM family_room_password WHERE role=?),0)';

function validRoomPassword(value) {
  return typeof value === 'string' && value.length >= 5 && value.length <= 128 && value.trim().length > 0;
}
function roomConfig(env) {
  let cfg;
  try { cfg = JSON.parse(env.HARU_ROOM_ACCESS); } catch {}
  requireValue(typeof cfg?.secret === 'string' && roomToken.test(cfg.secret) &&
    roomRoles.every(role => validRoomPassword(cfg[role]?.password)) && cfg.parent.password !== cfg.helper.password,
    503, '가족방의 비밀번호 설정을 준비하고 있어요.');
  return cfg;
}
function roomCookie(request, name) {
  const prefix = '__Host-haru-' + name + '=';
  const item = (request.headers.get('Cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(prefix));
  return item ? item.slice(prefix.length) : '';
}
function setRoomCookie(name, value, seconds) {
  return '__Host-haru-' + name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + seconds;
}
async function roomDigest(...parts) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  return pushBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}
async function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length > 256) return false;
  const [left, right] = await Promise.all([roomDigest(a), roomDigest(b)]);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}
function sessionDigest(cfg, role, token) {
  return roomDigest('family-session', cfg.secret, role, cfg[role].password, cfg[role].sessionSalt || '', token);
}
async function roomIdentity(request, env, role) {
  const token = roomCookie(request, role);
  if (!roomToken.test(token)) return null;
  const digest = await sessionDigest(roomConfig(env), role, token);
  const row = await env.DB.prepare('SELECT device FROM family_room_session WHERE digest=? AND role=? AND expires>?')
    .bind(digest, role, Date.now()).first();
  return row ? {role, who:'room:' + role + ':' + row.device, owner:role === 'parent', digest} : null;
}
async function roomCredential(db, cfg, role) {
  const row = await db.prepare('SELECT revision,salt,verifier,numeric FROM family_room_password WHERE role=?').bind(role).first();
  return row || {revision:0, numeric:/^\d+$/.test(cfg[role].password)};
}
async function passwordVerifier(password, salt, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bytes = await crypto.subtle.deriveBits({
    name:'PBKDF2', hash:'SHA-256', iterations:100000,
    salt:encoder.encode(JSON.stringify(['family-password-v1', secret, salt]))
  }, key, 256);
  return pushBase64(new Uint8Array(bytes));
}
async function matchesRoomPassword(input, cfg, role, credential) {
  if (!validRoomPassword(input)) return false;
  if (credential.revision === 0) return sameSecret(input, cfg[role].password);
  return sameSecret(await passwordVerifier(input, credential.salt, cfg.secret), credential.verifier);
}
async function roomInput(request) {
  requireValue(request.headers.get('Content-Type')?.startsWith('application/json'), 415, '방 화면에서 다시 시도해 주세요.');
  const bytes = await limitedBytes(request, 2048);
  let value;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); } catch {}
  requireValue(value && roomRoles.includes(value.role), 400, '방을 선택해 주세요.');
  return value;
}
async function reserveRoomAttempt(request, db, cfg) {
  const now = Date.now(), windowMs = 10 * 60 * 1000;
  const network = request.headers.get('CF-Connecting-IP') || 'default';
  const local = await roomDigest('attempt', cfg.secret, network);
  const bump = key => db.prepare('INSERT INTO family_room_attempt(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=MIN(count+1,101)').bind(key, now + windowMs);
  const rows = await db.batch([
    db.prepare('DELETE FROM family_room_attempt WHERE expires<=?').bind(now),
    bump(local), bump('all'),
    db.prepare('SELECT key,count,expires FROM family_room_attempt WHERE key IN (?,?)').bind(local,'all')
  ]);
  const attempts = rows[3].results;
  const blocked = attempts.filter(x => x.count > (x.key === 'all' ? 100 : 8));
  if (blocked.length) {
    const seconds = Math.max(1,Math.ceil((Math.max(...blocked.map(x => x.expires)) - now)/1000));
    return {retry:json({error:'시도가 많아요. ' + Math.ceil(seconds/60) + '분 뒤에 다시 입력해 주세요.'}, 429, {'Retry-After':String(seconds)})};
  }
  // Reserve before checking so simultaneous guesses share the limit. Refund successful checks in the same time window.
  return {release:attempts.map(x => db.prepare('UPDATE family_room_attempt SET count=MAX(0,count-1) WHERE key=? AND expires=?').bind(x.key,x.expires))};
}
async function roomAccess(request, env, path) {
  const input = await roomInput(request), role = input.role, cfg = roomConfig(env), db = env.DB;
  if (path === '/api/room-lock') {
    const token = roomCookie(request,role);
    if (roomToken.test(token)) {
      const digest = await sessionDigest(cfg,role,token);
      const row = await db.prepare('SELECT device FROM family_room_session WHERE digest=? AND role=?').bind(digest,role).first();
      if (row) await db.batch([
        db.prepare('DELETE FROM family_room_device WHERE role=? AND user_id=?').bind(role,'room:'+role+':'+row.device),
        db.prepare('DELETE FROM family_room_session WHERE digest=? AND role=?').bind(digest,role)
      ]);
    }
    return json({locked:true}, 200, {'Set-Cookie':setRoomCookie(role,'',0)});
  }
  const attempt = await reserveRoomAttempt(request, db, cfg);
  if (attempt.retry) return attempt.retry;
  const credential = await roomCredential(db,cfg,role);
  requireValue(await matchesRoomPassword(input.password,cfg,role,credential), 401, '비밀번호가 맞지 않아요.');
  const previous = roomCookie(request,'device');
  const deviceKey = roomToken.test(previous) ? previous : pushBase64(crypto.getRandomValues(new Uint8Array(32)));
  const device = await roomDigest('device',cfg.secret,deviceKey);
  const token = pushBase64(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await sessionDigest(cfg,role,token), now = Date.now();
  const current = credentialRevisionSQL + '=?';
  // Rotation and session issuance may race. A stale password must never create a usable session.
  const result = await db.batch([
    db.prepare('DELETE FROM family_room_session WHERE expires<=? OR (role=? AND device=? AND '+current+')').bind(now,role,device,role,credential.revision),
    db.prepare('INSERT INTO family_room_session(digest,role,device,expires) SELECT ?,?,?,? WHERE '+current)
      .bind(digest,role,device,now+roomSeconds*1000,role,credential.revision),
    ...attempt.release
  ]);
  requireValue(result[1].meta.changes === 1, 409, '비밀번호가 바뀌었어요. 새 비밀번호를 입력해 주세요.');
  const response = json({opened:true});
  response.headers.append('Set-Cookie',setRoomCookie('device',deviceKey,180*86400));
  response.headers.append('Set-Cookie',setRoomCookie(role,token,roomSeconds));
  return response;
}
async function changeRoomPassword(request, env, person) {
  const input = await roomInput(request), target = input.role, db = env.DB, cfg = roomConfig(env);
  requireValue(person.role === 'parent' || target === person.role, 403, '이모님 방의 비밀번호만 변경할 수 있어요.');
  requireValue(validRoomPassword(input.newPassword), 400, '새 비밀번호는 5자 이상 128자 이하로 입력해 주세요.');
  const attempt = await reserveRoomAttempt(request,db,cfg);
  if (attempt.retry) return attempt.retry;
  const [parentCred, helperCred] = await Promise.all(roomRoles.map(role => roomCredential(db,cfg,role)));
  const credentials = {parent:parentCred,helper:helperCred};
  requireValue(await matchesRoomPassword(input.currentPassword,cfg,person.role,credentials[person.role]), 401, '현재 비밀번호가 맞지 않아요.');
  const same = await matchesRoomPassword(input.newPassword,cfg,target,credentials[target]);
  // The first explicit save persists the chosen password independently of future bootstrap settings.
  if (same && credentials[target].revision > 0) {
    await db.batch(attempt.release);
    return json({changed:false,role:target});
  }
  const other = target === 'parent' ? 'helper' : 'parent';
  requireValue(!await matchesRoomPassword(input.newPassword,cfg,other,credentials[other]), 400, '두 방의 비밀번호는 다르게 정해 주세요.');
  const salt = pushBase64(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = await passwordVerifier(input.newPassword,salt,cfg.secret);
  const stillCurrent = credentialRevisionSQL + '=? AND ' + credentialRevisionSQL + '=?';
  const saved = 'EXISTS (SELECT 1 FROM family_room_password WHERE role=? AND salt=?)';
  const validSession = 'EXISTS (SELECT 1 FROM family_room_session WHERE digest=? AND role=? AND expires>?)';
  const result = await db.batch([
    db.prepare('INSERT INTO family_room_password(role,revision,salt,verifier,numeric) SELECT ?,?,?,?,? WHERE '+stillCurrent+' AND '+validSession+
      ' ON CONFLICT(role) DO UPDATE SET revision=excluded.revision,salt=excluded.salt,verifier=excluded.verifier,numeric=excluded.numeric')
      .bind(target,credentials[target].revision+1,salt,verifier,/^\d+$/.test(input.newPassword)?1:0,
        'parent',parentCred.revision,'helper',helperCred.revision,person.digest,person.role,Date.now()),
    db.prepare('DELETE FROM family_room_session WHERE role=? AND ?=0 AND '+saved).bind(target,same?1:0,target,salt),
    db.prepare('DELETE FROM family_room_device WHERE role=? AND ?=0 AND '+saved).bind(target,same?1:0,target,salt),
    ...attempt.release
  ]);
  requireValue(result[0].meta.changes === 1, 409, '방 설정이 바뀌었어요. 방을 다시 열고 시도해 주세요.');
  return json({changed:!same,role:target}, 200, same ? {} : {'Set-Cookie':setRoomCookie(target,'',0)});
}
