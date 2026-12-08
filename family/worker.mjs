// The hosting gateway authenticates visitors and enforces this family's private allowlist.
const jsonHeaders = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const json = (value, status=200, headers={}) => new Response(JSON.stringify(value),{status,headers:{...jsonHeaders,...headers}});
class Fault extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
function requireValue(value,status,message) { if (!value) throw new Fault(status,message); }
const dayPattern=/^\d{4}-\d{2}-\d{2}$/;
function dateKey(value) {
  requireValue(typeof value==='string' && dayPattern.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value,400,'날짜를 다시 선택해 주세요.');
  return value;
}
const kstDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
const clock=value=>typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const id=value=>typeof value==='string' && /^[a-zA-Z0-9_-]{1,90}$/.test(value);
const str=(value,limit)=>typeof value==='string' && value.length<=limit;
const optionalTime=value=>value==='' || clock(value);
function validSchedule(day) {
  return day && typeof day.off==='boolean' && typeof day.noClass==='boolean' && optionalTime(day.drop) && optionalTime(day.pickup)
    && (day.pickupNote===undefined || str(day.pickupNote,160)) && Array.isArray(day.lessons) && day.lessons.length<=100
    && day.lessons.every(x=>x && str(x.name,70) && optionalTime(x.start) && optionalTime(x.end));
}
function validateBook(book) {
  const unique = list=>new Set(list.map(x=>x.id)).size===list.length;
  const valid=book?.version===1 && id(book.id) && Array.isArray(book.children) && book.children.length>0 && book.children.length<=50 && Array.isArray(book.rules) && book.rules.length<=300
    && book.children.every(c=>c && id(c.id) && str(c.name,30) && c.name.trim() && c.week && typeof c.week==='object' && !Array.isArray(c.week)
      && Object.entries(c.week).every(([k,v])=>/^[0-6]$/.test(k) && validSchedule(v))) && unique(book.children)
    && book.rules.every(r=>r && id(r.id) && str(r.text,350) && r.text.trim() && Number.isSafeInteger(r.revision) && r.revision>0
      && ['morning','drop','pickup','class','bath'].includes(r.stage) && ['all','attendance','weekdays','weekend'].includes(r.period)) && unique(book.rules);
  requireValue(valid,400,'일정이나 규칙 내용을 다시 확인해 주세요.');
}
async function limitedBytes(request,max) {
  requireValue(Number(request.headers.get('Content-Length')||0)<=max,413,'파일 또는 입력 내용이 너무 커요.');
  requireValue(request.body,400,'보낼 내용이 없어요.');
  const reader=request.body.getReader(), parts=[]; let size=0;
  for (;;) {
    const {value,done}=await reader.read();
    if (done) break;
    size+=value.byteLength;
    if (size>max) { await reader.cancel(); throw new Fault(413,'파일 또는 입력 내용이 너무 커요.'); }
    parts.push(value);
  }
  const bytes=new Uint8Array(size); let offset=0;
  for (const part of parts) { bytes.set(part,offset); offset+=part.length; }
  return bytes;
}
async function readJSON(request) {
  requireValue(request.headers.get('Content-Type')?.startsWith('application/json'),415,'입력 형식을 확인해 주세요.');
  const data=await limitedBytes(request,512*1024);
  try { const value=JSON.parse(new TextDecoder().decode(data)); if (value && typeof value==='object' && !Array.isArray(value)) return value; } catch {}
  throw new Fault(400,'입력 내용을 읽지 못했어요.');
}
function detectMedia(b) {
  const ascii=(start,length)=>String.fromCharCode(...b.slice(start,start+length));
  if (b[0]===255 && b[1]===216 && b[2]===255) return 'image/jpeg';
  if (b[0]===137 && ascii(1,3)==='PNG' && b[4]===13 && b[5]===10 && b[6]===26 && b[7]===10) return 'image/png';
  if (['GIF87a','GIF89a'].includes(ascii(0,6))) return 'image/gif';
  if (ascii(0,4)==='RIFF' && ascii(8,4)==='WEBP') return 'image/webp';
  if (ascii(4,4)==='ftyp') {
    const major=ascii(8,4);
    if (major==='qt  ') return 'video/quicktime';
    if (['heic','heix','hevc','hevx','mif1','msf1'].includes(major)) return 'image/heic';
    if (['isom','iso2','iso4','iso5','iso6','mp41','mp42','avc1','M4V ','MSNV','dash'].includes(major)) return 'video/mp4';
  }
  if (b[0]===26 && b[1]===69 && b[2]===223 && b[3]===163 && ascii(0,160).includes('webm')) return 'video/webm';
  throw new Fault(415,'지원하는 사진이나 영상 파일을 선택해 주세요.');
}
const MB=1024*1024;
const mediaQuota=512*MB;
async function identity(request,env) {
  const who=request.headers.get('oai-authenticated-user-id');
  const email=request.headers.get('oai-authenticated-user-email');
  requireValue(who && email,401,'초대받은 계정으로 로그인해 주세요.');
  requireValue(env.HARU_PARENT_EMAIL,503,'가족방 권한을 준비하고 있어요.');
  const owner=email.toLowerCase()===env.HARU_PARENT_EMAIL.trim().toLowerCase();
  if (!owner) requireValue(await env.DB.prepare('SELECT email FROM family_member WHERE email=?').bind(email.trim().toLowerCase()).first(),403,'부모님이 허용한 이모님 이메일로 열어 주세요.');
  return {who,email:email.trim().toLowerCase(),owner,role:owner && request.headers.get('X-Haru-View')!=='helper'?'parent':'helper'};
}
function parent(role) { requireValue(role==='parent',403,'부모님이 변경할 수 있어요.'); }
const bump=db=>db.prepare('INSERT INTO family_change(id,revision) VALUES(1,1) ON CONFLICT(id) DO UPDATE SET revision=revision+1');
async function state(request,db,date,person) {
  const rev=(await db.prepare('SELECT revision FROM family_change WHERE id=1').first())?.revision??0;
  const tag='"'+[date,rev,person.role].join('.')+'"';
  if (request.headers.get('If-None-Match')===tag) return new Response(null,{status:304,headers:{'Cache-Control':'private, no-store',ETag:tag}});
  const queries=[
    db.prepare('SELECT revision FROM family_change WHERE id=1'),
    db.prepare('SELECT revision,content FROM family_book WHERE id=1'),
    db.prepare('SELECT key,value FROM family_fact WHERE day=?').bind(date),
    db.prepare('SELECT id,text,confirmed FROM family_request WHERE day=? ORDER BY created,id').bind(date),
    db.prepare('SELECT id,mime,name,size,author,created FROM family_media WHERE day=? ORDER BY created DESC,id').bind(date)
  ];
  const isParent=person.role==='parent';
  queries.push(isParent?db.prepare('SELECT email FROM family_member ORDER BY email'):
    db.prepare('SELECT id,day,text,created,COUNT(*) OVER () AS total FROM family_request WHERE confirmed=0 ORDER BY created DESC,id DESC LIMIT 25'));
  if (isParent) queries.push(db.prepare('SELECT id,mime,created FROM family_media ORDER BY created DESC,id DESC LIMIT 20'));
  const [version,book,facts,tasks,media,extra,recent]=await db.batch(queries);
  const current=version.results[0]?.revision??0,record=book.results[0];
  return json({day:date,role:person.role,owner:person.owner,book:record?JSON.parse(record.content):null,bookRev:record?.revision??0,
    facts:Object.fromEntries(facts.results.map(f=>[f.key,f.value])),requests:tasks.results,
    recentMedia:recent?.results,
    members:isParent?extra.results.map(m=>m.email):undefined,
    unread:isParent?undefined:extra.results.map(({total,...item})=>item),
    unreadCount:isParent?undefined:(extra.results[0]?.total||0),
    alertUser:isParent?undefined:person.who,
    media:media.results.map(({author,...m})=>({...m,canDelete:isParent||author===person.who}))},200,
    {ETag:'"'+[date,current,person.role].join('.')+'"'});
}
async function saveBook(request,db,role) {
  parent(role); const {book,expected}=await readJSON(request); validateBook(book);
  requireValue(Number.isSafeInteger(expected)&&expected>=0,400,'수첩 버전을 확인해 주세요.');
  const op=expected===0 ? db.prepare('INSERT INTO family_book(id,revision,content) VALUES(1,1,?) ON CONFLICT(id) DO NOTHING').bind(JSON.stringify(book))
    : db.prepare('UPDATE family_book SET content=?,revision=revision+1 WHERE id=1 AND revision=?').bind(JSON.stringify(book),expected);
  const [result]=await db.batch([op,bump(db)]);
  requireValue(result.meta.changes===1,409,'다른 기기에서 수첩이 바뀌었어요. 편집 창을 닫고 최신 내용을 확인해 주세요.');
  return json({saved:true,bookRev:expected+1});
}
async function saveFact(request,db,date) {
  const {key,value,expected}=await readJSON(request);
  const journal=key==='journal',pickup=typeof key==='string' && /^pickup:[a-zA-Z0-9_-]{1,90}$/.test(key);
  const rule=typeof key==='string' && /^rule:[a-zA-Z0-9_-]{1,90}:[1-9][0-9]*$/.test(key);
  requireValue(journal||pickup||rule,400,'기록 항목을 확인해 주세요.');
  requireValue(journal?str(value,600)&&str(expected,600):pickup?(value===''||clock(value)):(value==='1'||value===''),400,'기록 내용을 확인해 주세요.');
  if (pickup) requireValue(date===kstDay(),400,'하원 확인은 오늘 날짜에서 기록해 주세요.');
  // Keep empty entries so that two writers cannot silently overwrite a cleared journal.
  let op;
  if (journal) {
    op=db.prepare('INSERT INTO family_fact(day,key,value) SELECT ?,?,? WHERE COALESCE((SELECT value FROM family_fact WHERE day=? AND key=?),\'\')=? ON CONFLICT(day,key) DO UPDATE SET value=excluded.value').bind(date,key,value,date,key,expected);
  } else op=db.prepare('INSERT INTO family_fact(day,key,value) VALUES(?,?,?) ON CONFLICT(day,key) DO UPDATE SET value=excluded.value').bind(date,key,value);
  const [result]=await db.batch([op,bump(db)]);
  requireValue(!journal || result.meta.changes===1,409,'다른 기기에서 돌봄일지가 바뀌었어요. 내용을 확인한 뒤 다시 저장해 주세요.');
  return json({saved:true});
}
async function changeRequest(request,env,ctx,date,task,person) {
  const db=env.DB;
  const data=await readJSON(request); let op;
  if (request.method==='POST') {
    parent(person.role);requireValue(id(data.id)&&str(data.text,300)&&data.text.trim(),400,'부탁할 내용을 입력해 주세요.');
    op=db.prepare('INSERT INTO family_request(id,day,text,created) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(data.id,date,data.text.trim(),Date.now());
  } else if (request.method==='DELETE') {
    parent(person.role);op=db.prepare('DELETE FROM family_request WHERE id=? AND day=?').bind(task,date);
  } else {
    requireValue(person.role==='helper'&&typeof data.confirmed==='boolean',403,'이모님 화면에서 부탁을 확인할 수 있어요.');
    op=db.prepare('UPDATE family_request SET confirmed=? WHERE id=? AND day=?').bind(data.confirmed?1:0,task,date);
  }
  const [r]=await db.batch([op,bump(db)]);
  requireValue(request.method==='POST'||r.meta.changes===1,404,'이 부탁은 지워졌어요.');
  if (request.method==='POST' && r.meta.changes===1) ctx.waitUntil(pushToHousehold(env).catch(()=>console.warn('Family notification dispatch unavailable')));
  return json({saved:true});
}
async function deviceAlerts(request,env,person) {
  if (request.method==='GET') {
    requireValue(env.HARU_PUSH_VAPID,503,'휴대폰 알림을 준비하고 있어요.');
    return json({key:publicPushKey(JSON.parse(env.HARU_PUSH_VAPID))});
  }
  const isParent=person.role==='parent';
  requireValue(isParent||!person.owner,403,'초대받은 이모님 계정에서 휴대폰 알림을 켜 주세요.');
  const {endpoint,keys,check}=await readJSON(request);
  requireValue(pushEndpoint(endpoint),400,'이 브라우저의 휴대폰 알림 주소를 등록할 수 없어요.');
  const table=isParent?'family_parent_device':'family_push_device';
  if (request.method==='DELETE') {
    await env.DB.prepare('DELETE FROM '+table+' WHERE endpoint=? AND user_id=? AND email=?').bind(endpoint,person.who,person.email).run();
  } else if (check===true) {
    const row=await env.DB.prepare('SELECT 1 AS registered FROM '+table+' WHERE endpoint=? AND user_id=? AND email=?').bind(endpoint,person.who,person.email).first();
    return json({subscribed:!!row});
  } else {
    requireValue(env.HARU_PUSH_VAPID,503,'휴대폰 알림을 준비하고 있어요.');
    if (isParent) requireValue(await validDeviceKeys(keys),400,'기기 알림 연결을 다시 설정해 주세요.');
    const other=isParent?'family_push_device':'family_parent_device';
    const save=isParent?env.DB.prepare('INSERT INTO family_parent_device(endpoint,user_id,email,p256dh,auth) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,email=excluded.email,p256dh=excluded.p256dh,auth=excluded.auth').bind(endpoint,person.who,person.email,keys.p256dh,keys.auth)
      :env.DB.prepare('INSERT INTO family_push_device(endpoint,user_id,email) VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,email=excluded.email').bind(endpoint,person.who,person.email);
    await env.DB.batch([env.DB.prepare('DELETE FROM '+other+' WHERE endpoint=?').bind(endpoint),save]);
  }
  return json({saved:true});
}
async function upload(request,env,date,uploadId,person,ctx) {
  requireValue(person.role==='helper',403,'이모님 화면에서 파일을 올려 주세요.');
  const find=()=>env.DB.prepare('SELECT author,day FROM family_media WHERE id=?').bind(uploadId).first();
  const prior=await find();
  if (prior) { requireValue(prior.author===person.who && prior.day===date,409,'다른 파일 이름으로 다시 시도해 주세요.'); return json({saved:true}); }
  const data=await limitedBytes(request,25*MB),mime=detectMedia(data);
  requireValue(!mime.startsWith('image/') || data.length<=10*MB,413,'사진은 10MB까지 올릴 수 있어요.');
  let name;
  try { name=decodeURIComponent(request.headers.get('X-Haru-Name')||''); } catch { throw new Fault(400,'파일 이름을 읽을 수 없어요.'); }
  name=name.replace(/[\u0000-\u001f\u007f/\\]/g,' ').trim().slice(0,130)||'돌봄 기록';
  const key='family/'+crypto.randomUUID();
  await env.BUCKET.put(key,data,{httpMetadata:{contentType:mime}});
  try {
    const [r]=await env.DB.batch([env.DB.prepare('INSERT INTO family_media(id,day,object_key,mime,name,size,author,created) SELECT ?,?,?,?,?,?,?,? WHERE COALESCE((SELECT SUM(size) FROM family_media),0)+?<=? ON CONFLICT(id) DO NOTHING').bind(uploadId,date,key,mime,name,data.length,person.who,Date.now(),data.length,mediaQuota),bump(env.DB)]);
    if (!r.meta.changes) {
      ctx.waitUntil(env.BUCKET.delete(key));
      const existing=await find();
      requireValue(existing?.author===person.who && existing.day===date,413,'가족방 파일 보관 용량(512MB)을 확인해 주세요.');
    } else {
      const notice={kind:'parent-media',id:uploadId,type:mime.startsWith('video/')?'video':'photo'};
      ctx.waitUntil(pushToHousehold(env,notice).catch(()=>console.warn('Family media notification dispatch unavailable')));
    }
  } catch (e) {
    // Only discard this upload if the DB confirms that it did not commit.
    const row=await env.DB.prepare('SELECT object_key FROM family_media WHERE id=?').bind(uploadId).first();
    if (row?.object_key!==key) ctx.waitUntil(env.BUCKET.delete(key));
    throw e;
  }
  return json({saved:true},201);
}
async function mediaFile(request,env,mediaId,person) {
  const row=await env.DB.prepare('SELECT object_key,mime,size,author FROM family_media WHERE id=?').bind(mediaId).first();
  requireValue(row,404,'파일을 찾을 수 없어요.');
  if (request.method==='DELETE') {
    requireValue(person.role==='parent'||row.author===person.who,403,'이 파일을 삭제할 권한이 없어요.');
    await env.BUCKET.delete(row.object_key);
    await env.DB.batch([env.DB.prepare('DELETE FROM family_media WHERE id=?').bind(mediaId),bump(env.DB)]);
    return json({deleted:true});
  }
  const headers={'Content-Type':row.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'};
  let range;
  const requested=request.headers.get('Range');
  if (requested) {
    const m=/^bytes=(\d*)-(\d*)$/.exec(requested);
    const start=m && (m[1]?Number(m[1]):Math.max(0,row.size-Number(m[2]))),end=m && (m[1]&&m[2]?Math.min(Number(m[2]),row.size-1):row.size-1);
    if (!m || (!m[1]&&!m[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start>end || start>=row.size) return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+row.size}});
    range={offset:start,length:end-start+1}; headers['Content-Range']='bytes '+start+'-'+end+'/'+row.size;
  }
  headers['Content-Length']=String(range?.length??row.size);
  if (request.method==='HEAD') return new Response(null,{status:range?206:200,headers});
  const obj=await env.BUCKET.get(row.object_key,range?{range}:undefined);
  requireValue(obj,404,'파일을 찾을 수 없어요.');
  return new Response(obj.body,{status:range?206:200,headers});
}
export async function familyAPI(request,env,ctx) {
  try {
    const url=new URL(request.url),path=url.pathname,method=request.method;
    const person=await identity(request,env);
    if (!['GET','HEAD'].includes(method)) requireValue(request.headers.get('Origin')===url.origin && request.headers.get('X-Haru-Action')==='family',403,'가족방 화면에서 다시 시도해 주세요.');
    if (path==='/api/state'&&method==='GET') return await state(request,env.DB,dateKey(url.searchParams.get('date')),person);
    if (path==='/api/book'&&method==='PUT') return await saveBook(request,env.DB,person.role);
    if (path==='/api/device-alerts' && ['GET','POST','DELETE'].includes(method)) return await deviceAlerts(request,env,person);
    if (path==='/api/members'&&['POST','DELETE'].includes(method)) {
      parent(person.role);const data=await readJSON(request);
      requireValue(str(data.email,254) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email),400,'이메일 주소를 확인해 주세요.');
      const email=data.email.trim().toLowerCase();
      requireValue(email!==env.HARU_PARENT_EMAIL.trim().toLowerCase(),400,'이모님 계정의 이메일을 입력해 주세요.');
      await env.DB.batch([env.DB.prepare(method==='POST'?'INSERT INTO family_member(email) VALUES(?) ON CONFLICT(email) DO NOTHING':'DELETE FROM family_member WHERE email=?').bind(email),bump(env.DB)]);
      return json({saved:true});
    }
    let m=/^\/api\/day\/([\d-]+)\/(facts|requests|media)(?:\/([A-Za-z0-9_-]{1,90}))?$/.exec(path);
    if (m) {
      const date=dateKey(m[1]),kind=m[2],item=m[3];
      if (kind==='facts'&&!item&&method==='PUT') return await saveFact(request,env.DB,date);
      if (kind==='requests'&&((!item&&method==='POST')||(item&&['PATCH','DELETE'].includes(method)))) return await changeRequest(request,env,ctx,date,item,person);
      if (kind==='media'&&item&&method==='PUT') return await upload(request,env,date,item,person,ctx);
    }
    m=/^\/api\/media\/([A-Za-z0-9_-]{1,90})\/info$/.exec(path);
    if (m && method==='GET') {
      const file=await env.DB.prepare('SELECT id,day,name,mime FROM family_media WHERE id=?').bind(m[1]).first();
      requireValue(file,404,'이 파일은 가족방에서 삭제되었어요.');
      return json(file);
    }
    m=/^\/api\/media\/([A-Za-z0-9_-]{1,90})$/.exec(path);
    if (m && ['GET','HEAD','DELETE'].includes(method)) return await mediaFile(request,env,m[1],person);
    return json({error:'요청을 찾을 수 없어요.'},404);
  } catch(e) { return json({error:e instanceof Fault?e.message:'가족방에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'},e instanceof Fault?e.status:500); }
}
