function setupCaregiverAlerts({api,openDay,shortDay,pull,state}) {
  const byId=id=>document.getElementById(id);
  const popup=byId('parent-alert'),list=byId('unread-list');
  const markerKey='haru.parent-requests.'+state().alertUser;
  let listed='',newestTime=0,atNewest=new Set(),popupId=null;
  try {
    const saved=JSON.parse(localStorage.getItem(markerKey));
    if (Number.isSafeInteger(saved?.time)&&Array.isArray(saved.ids)) { newestTime=saved.time;atNewest=new Set(saved.ids); }
  } catch { /* Device storage is optional for in-room alerts. */ }
  function openRequest(id) {
    const request=state().unread?.find(item=>item.id===id);
    popup.hidden=true;
    if (request) openDay(request.day);
  }
  byId('parent-alert-open').onclick=()=>openRequest(popupId);
  byId('parent-alert-close').onclick=()=>{popup.hidden=true;};
  list.onclick=event=>{
    const button=event.target.closest('button[data-request]');
    if (button) openRequest(button.dataset.request);
  };
  navigator.serviceWorker?.addEventListener('message',async event=>{
    if (event.data?.type!=='open-parent-request') return;
    await pull().catch(()=>{});
    const first=state().unread?.[0];
    if (first) openRequest(first.id);
  });
  return {render(snapshot) {
    const unread=snapshot.unread||[],first=unread[0],count=snapshot.unreadCount||0;
    const key=JSON.stringify([unread,count]);
    if (listed===key) return;
    listed=key;
    byId('unread-box').hidden=!count;
    byId('unread-label').textContent='확인할 부모님 말씀 '+count+'개';
    list.replaceChildren();
    for (const request of unread) {
      const row=document.createElement('li'),button=document.createElement('button'),day=document.createElement('small');
      button.type='button';button.className='small-button';button.dataset.request=request.id;
      day.textContent=shortDay(request.day)+' 부탁';button.append(day,document.createTextNode(request.text));row.append(button);list.append(row);
    }
    if (count>unread.length) {
      const more=document.createElement('li');more.textContent='최근 '+unread.length+'개를 표시해요. 이전 부탁은 해당 날짜에서 볼 수 있어요.';list.append(more);
    }
    if (!unread.some(item=>item.id===popupId)) popup.hidden=true;
    if (first) {
      const fresh=unread.find(item=>item.created>newestTime || (item.created===newestTime&&!atNewest.has(item.id)));
      if (fresh) {
        popupId=fresh.id;popup.hidden=false;byId('parent-alert-text').textContent=shortDay(fresh.day)+' · '+fresh.text;
      }
      if (first.created>newestTime) { newestTime=first.created;atNewest=new Set(); }
      for (const item of unread) if (item.created===newestTime) atNewest.add(item.id);
      if (fresh) try {localStorage.setItem(markerKey,JSON.stringify({time:newestTime,ids:[...atNewest]}));} catch {}
    }
  }};
}

function setupDeviceAlerts(api,person) {
  const isParent=person.role==='parent',preview=person.owner&&!isParent;
  const prefix=isParent?'parent-notify':'notify',room=isParent?'부모님 가족방':'이모님 방';
  const label=isParent?'사진·영상 알림':'휴대폰 알림';
  const status=document.getElementById(prefix+'-status'),button=document.getElementById(prefix+'-toggle');
  if (isParent) document.getElementById('parent-notify').hidden=false;
  if (preview) { status.textContent='미리보기에서도 새 부탁은 화면에 떠요. 휴대폰 알림은 초대받은 이모님 계정으로 켜 주세요.';return; }
  const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  if (ios&&!matchMedia('(display-mode: standalone)').matches&&!navigator.standalone) {
    status.textContent='아이폰에서는 Safari로 '+room+'을 열고 홈 화면에 추가한 뒤, 그 아이콘에서 알림을 켜 주세요.';return;
  }
  if (!isSecureContext||!('Notification' in window)||!('PushManager' in window)||!('serviceWorker' in navigator)) {
    status.textContent=room+'을 열어 두면 새 소식이 표시돼요. 휴대폰 알림은 지원하는 브라우저에서 켜 주세요.';return;
  }
  let registration,applicationKey,subscription=null,working=false;
  const change=(method,data)=>api('/api/device-alerts',{method,headers:{'X-Haru-Action':'family','Content-Type':'application/json'},body:JSON.stringify(data)});
  async function prepare() {
    const [reg,config]=await Promise.all([
      navigator.serviceWorker.register('/family-notifications.js',{scope:'/family',updateViaCache:'none'}),
      api('/api/device-alerts')
    ]);
    if (reg.active?.state!=='activated') await new Promise((resolve,reject)=>{
      const worker=reg.installing||reg.waiting||reg.active;
      if (!worker) { reject(Error('알림 기능을 다시 열어 주세요.'));return; }
      const done=()=>{
        if (!['activated','redundant'].includes(worker.state)) return;
        clearTimeout(timer);worker.removeEventListener('statechange',done);
        if (worker.state==='activated') resolve(); else reject(Error('알림 기능을 다시 열어 주세요.'));
      };
      const timer=setTimeout(()=>{worker.removeEventListener('statechange',done);reject(Error('알림 연결을 다시 시도해 주세요.'));},12000);
      worker.addEventListener('statechange',done);done();
    });
    applicationKey=Uint8Array.from(atob(config.value.key.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0));
    registration=reg;
  }
  function show(message) {
    const denied=Notification.permission==='denied';
    button.hidden=denied;button.disabled=working;
    button.textContent=label+(subscription?' 끄기':' 켜기');
    status.textContent=message||(denied?'브라우저의 이 사이트 알림 권한을 허용한 뒤 다시 열어 주세요.':subscription?(isParent?'사진이나 영상이 도착하면 이 기기에 알림이 떠요.':'이 기기로 새 부탁 알림을 받아요.'):
      isParent?'가족방을 닫아도 알림을 받고, 누르면 이모님이 보낸 파일이 바로 열려요.':'알림을 켜면 이모님 방을 닫아도 부모님의 새 부탁을 받을 수 있어요.');
  }
  button.onclick=async()=>{
    if (working) return;
    working=true;show();
    let message='';
    try {
      if (subscription) {
        const old=subscription;
        await change('DELETE',{endpoint:old.endpoint});subscription=null;
        await old.unsubscribe();
      } else {
        const allowed=Notification.permission==='granted'?'granted':await Notification.requestPermission();
        if (allowed!=='granted') { message='휴대폰 알림은 기기에서 권한을 허용하면 켤 수 있어요.';return; }
        if (!registration) await prepare();
        const sub=await registration.pushManager.getSubscription()||await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:applicationKey});
        await change('POST',sub.toJSON());subscription=sub;
      }
    } catch { message='휴대폰 알림 연결을 확인하지 못했어요. 인터넷과 브라우저 권한을 확인하고 다시 눌러 주세요.'; }
    finally {working=false;show(message);}
  };
  status.textContent='이 기기의 알림 설정을 확인하고 있어요.';
  prepare().then(async()=>{
    const existing=await registration.pushManager.getSubscription();
    if (existing&&Notification.permission==='granted') {
      const registered=await change('POST',{endpoint:existing.endpoint,check:true});
      if (registered.value.subscribed) subscription=existing;
    }
    show();
  }).catch(()=>show('이 기기의 알림 연결을 다시 시도할 수 있어요.'));
}
