/* This script is served only with the authenticated family workspace. */
(() => {
  'use strict';
  if (location.hash.startsWith('#care=')) return;
  const $=id=>document.getElementById(id);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const roomQuery=new URLSearchParams(location.search);
  const helperPreview=roomQuery.get('view')==='helper'||roomQuery.get('notice')==='1';
  const headers=()=>helperPreview?{'X-Haru-View':'helper'}:{};
  const supported=type=>type?.startsWith('image/')||type?.startsWith('video/');
  let snapshot=null,day='',etag='',loadNumber=0,inFlight=false,attached=false,connected=false;
  let visibleDay='',requestsKey='',mediaKey='',pendingUploads=[];
  let alerts=null, sendingFiles=false;
  const drafts=new Map();
  function connection(text) { if ($('family-status')) $('family-status').textContent=text; }
  async function api(path,options={}) {
    let response;
    try {
      response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers:{...headers(),...options.headers}});
    } catch { throw Error('연결이 끊겼어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'); }
    if (response.status===304) return {unchanged:true};
    const type=response.headers.get('Content-Type')||'';
    if (!type.includes('application/json')) throw Error('방을 다시 열어 비밀번호를 입력해 주세요.');
    const value=await response.json();
    if (!response.ok) { const error=Error(value.error||'요청을 저장하지 못했어요.'); error.status=response.status; throw error; }
    return {value,tag:response.headers.get('ETag')};
  }
  async function pull(force=false) {
    const seq=++loadNumber,date=day; inFlight=true;
    try {
      const result=await api('/api/state?date='+encodeURIComponent(date),{headers:!force&&etag?{'If-None-Match':etag}:{}});
      if (seq!==loadNumber || day!==date) return;
      connected=true; connection('연결됨 · 자동 갱신');
      if (!result.unchanged) {
        snapshot=result.value; etag=result.tag||'';
        if (attached) window.dispatchEvent(new Event('family-update'));
      }
    } catch(error) {
      if (seq===loadNumber) {
        connected=false; connection(error.message);
        if (attached&&(error.status===401||error.status===403)) { attached=false; location.reload(); }
      }
      throw error;
    } finally { if (seq===loadNumber) inFlight=false; }
  }
  function updateVisible() { if (!document.hidden && !inFlight) pull().catch(()=>{}); }
  async function mutate(path,method,body,extra={}) {
    const binary=body instanceof Blob;
    try {
      const result=await api(path,{method,headers:{'X-Haru-Action':'family','Content-Type':binary?(body.type||'application/octet-stream'):'application/json',...extra},body:binary?body:JSON.stringify(body)});
      // The write is already committed even if this subsequent read loses connectivity.
      await pull(true).catch(()=>{});
      return result.value;
    } catch(error) {
      if (error.status===409||error.status===404) await pull(true).catch(()=>{});
      throw error;
    }
  }
  const dayPath=(date,part)=>'/api/day/'+date+'/'+part;
  function notice(s,error=false) {
    const line=$('family-message'); line.className=error?'family-error':'family-message'; line.textContent=s;
  }
  function setupRoomPasswords(role) {
    const dialog=$('room-password-dialog'), form=$('change-room-password');
    const target=$('password-target'), feedback=$('room-change-status'), submit=$('save-room-password');
    const current=$('current-room-password'), next=$('new-room-password'), confirm=$('confirm-room-password');
    const isParent=role==='parent';
    $('password-settings').onclick=()=>{
      form.reset();target.value=role;feedback.textContent='';
      $('password-target-field').hidden=!isParent;
      $('current-password-label').textContent=isParent?'현재 부모님 방 비밀번호':'현재 이모님 방 비밀번호';
      dialog.showModal();
    };
    $('close-password-settings').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{form.reset();feedback.textContent='';});
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      feedback.textContent='';
      if (next.value!==confirm.value) {
        feedback.textContent='새 비밀번호를 두 칸에 똑같이 입력해 주세요.';confirm.focus();return;
      }
      const changedRole=isParent?target.value:role;
      submit.disabled=true;
      try {
        const {value}=await api('/api/room-password',{method:'PUT',
          headers:{'Content-Type':'application/json','X-Haru-Action':'family'},
          body:JSON.stringify({role:changedRole,currentPassword:current.value,newPassword:next.value})});
        current.value='';next.value='';confirm.value='';
        if (!value.changed) {feedback.textContent='이미 이 비밀번호를 사용하고 있어요.';return;}
        if (changedRole===role) {
          const url=new URL(location.href);url.searchParams.set('passwordChanged','1');location.replace(url);
        } else feedback.textContent='이모님 방 비밀번호를 변경했어요. 이모님께 새 비밀번호를 알려 주세요.';
      } catch(error) {feedback.textContent=error.message;}
      finally {submit.disabled=false;}
    };
  }
  function setupParentMedia() {
    const dialog=$('media-viewer'),file=$('viewer-file'),original=$('viewer-original'),banner=$('new-media-alert');
    let generation=0,shownId='',bannerId='',previous=null,lastTime=0;
    function clearFile() {
      const video=file.querySelector('video');
      if (video) { video.pause();video.removeAttribute('src');video.load(); }
      file.replaceChildren();original.hidden=true;original.removeAttribute('href');
    }
    function clearLink() {
      const url=new URL(location.href);
      if (!url.searchParams.has('media')) return;
      url.searchParams.delete('media');url.searchParams.set('view','parent');
      history.replaceState(history.state,'',url);
    }
    async function openFile(id) {
      if (!/^[A-Za-z0-9_-]{1,90}$/.test(id)) return;
      const version=++generation;
      shownId=id;
      if (bannerId===id) banner.hidden=true;
      clearFile();$('viewer-title').textContent='돌봄 사진·영상';$('viewer-meta').textContent='';$('viewer-status').textContent='파일을 열고 있어요.';
      const url=new URL(location.href);url.searchParams.set('media',id);history.replaceState(history.state,'',url);
      if (!dialog.open) dialog.showModal();
      try {
        const {value}=await api('/api/media/'+encodeURIComponent(id)+'/info');
        if (version!==generation||!dialog.open) return;
        const video=value.mime.startsWith('video/'),source='/api/media/'+encodeURIComponent(id);
        const item=document.createElement(video?'video':'img');
        $('viewer-title').textContent=video?'이모님이 보낸 영상':'이모님이 보낸 사진';
        $('viewer-meta').textContent=shortDay(value.day)+' · '+value.name;
        if (video) {item.controls=true;item.playsInline=true;item.preload='metadata';item.setAttribute('aria-label',value.name);}
        else item.alt=value.name;
        item.onerror=()=>{if (version===generation) $('viewer-status').textContent='이 기기에서 미리보기를 열 수 없어요. 원본 파일을 열어 주세요.';};
        original.href=source;original.hidden=false;$('viewer-status').textContent='';file.replaceChildren(item);item.src=source;
      } catch (error) { if (version===generation) $('viewer-status').textContent=error.message; }
    }
    $('viewer-close').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{if (!dialog.open) { generation++;shownId='';clearFile();clearLink(); }});
    $('new-media-open').onclick=()=>openFile(bannerId);
    $('new-media-close').onclick=()=>{banner.hidden=true;};
    navigator.serviceWorker?.addEventListener('message',event=>{
      const data=event.data;
      if (data?.type==='open-care-media'&&typeof data.id==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(data.id)) {
        openFile(data.id);event.ports?.[0]?.postMessage(data.id);
      }
    });
    const initial=new URL(location.href).searchParams.get('media');
    if (initial) openFile(initial);
    return {openFile,render(state) {
      const recent=state.recentMedia||[];
      if (previous) {
        const fresh=recent.find(item=>item.created>=lastTime&&!previous.has(item.id)&&item.id!==shownId);
        if (fresh) {
          bannerId=fresh.id;
          $('new-media-text').textContent=fresh.mime.startsWith('video/')?'이모님이 영상을 보냈어요':'이모님이 사진을 보냈어요';
          banner.hidden=false;
        }
        if (!recent.some(item=>item.id===bannerId)) banner.hidden=true;
      }
      previous=new Set(recent.map(item=>item.id));
      lastTime=Math.max(lastTime,recent[0]?.created||0);
    }};
  }
  function initNews() {
    const news=$('family-news');
    $('helper-desk').innerHTML=`<section class="quick-send" aria-labelledby="send-title">
      <div class="news-head"><h3 id="send-title">부모님께 사진·영상 보내기</h3><span id="send-day" class="journal-hint"></span></div>
      <form id="media-form"><div class="file-choices">
        <label class="button file-choice"><span aria-hidden="true">📷</span> 사진 찍기<input id="camera-file" type="file" accept="image/*" capture="environment"></label>
        <label class="button file-choice"><span aria-hidden="true">🖼️</span> 앨범에서 선택<input type="file" id="media-files" multiple accept="image/*,video/*,.heic,.heif,.mov"></label></div>
        <p class="file-summary" id="media-queue" aria-live="polite"></p>
        <button class="button primary" id="media-send" type="submit" disabled>부모님께 보내기</button>
        <button class="button" type="button" id="clear-media" hidden>선택 취소</button>
      </form><p id="upload-status" class="journal-status" role="status"></p></section>
      <details id="unread-box" class="helper-settings" hidden open><summary id="unread-label"></summary><ul id="unread-list" class="unread-list"></ul></details>
      <details id="notify-settings" class="helper-settings"><summary>휴대폰 알림 설정</summary>
      <p class="notify-note" id="notify-status" role="status"></p><button id="notify-toggle" class="button" type="button" hidden>휴대폰 알림 켜기</button></details>`;
    news.innerHTML=`<p id="family-message" class="family-message" role="status"></p>
      <section class="news-card" aria-labelledby="request-title"><div class="news-head"><h3 id="request-title" tabindex="-1">부모님 부탁</h3><span id="request-count" class="next-empty"></span></div>
      <ul id="request-list" class="news-list"></ul><form id="request-form" hidden><label class="field">이 날짜에 부탁할 내용<textarea id="request-text" rows="2" maxlength="300" placeholder="예: 미술 수업 뒤 작품 가방을 챙겨 주세요." required></textarea></label><button class="button primary" id="request-add">부탁 보내기</button></form></section>
      <section class="news-card" aria-labelledby="media-title"><div class="news-head"><h3 id="media-title">돌봄 사진·영상</h3><span id="media-count" class="next-empty"></span></div>
      <div id="media-grid" class="media-grid"></div></section>`;
    $('request-text').addEventListener('input',()=>drafts.set(visibleDay,{text:$('request-text').value,id:crypto.randomUUID()}));
    $('request-form').addEventListener('submit',async event=>{
      event.preventDefault(); const date=visibleDay,field=$('request-text'),draft=drafts.get(date)||{text:field.value,id:crypto.randomUUID()};
      if (!draft.text.trim()) { field.focus(); return; }
      drafts.set(date,draft); const button=$('request-add');button.disabled=true;
      try {
        await mutate(dayPath(date,'requests'),'POST',draft);
        if (drafts.get(date)?.id===draft.id) { drafts.delete(date); if (visibleDay===date) field.value=''; }
        notice('부탁을 보냈어요.');
      } catch(error) { notice(error.message,true); } finally { button.disabled=false; }
    });
    $('request-list').addEventListener('click',async event=>{
      const b=event.target.closest('button'); if (!b) return;
      const date=visibleDay,task=snapshot?.requests.find(r=>r.id===b.dataset.id);
      if (!task) return;
      const remove=b.dataset.action==='remove';
      if (remove&&!confirm('이 부탁을 가족방에서 삭제할까요?')) return;
      b.disabled=true;
      try { await mutate(dayPath(date,'requests/'+task.id),remove?'DELETE':'PATCH',remove?{}:{confirmed:!task.confirmed}); notice(remove?'부탁을 삭제했어요.':'확인 상태를 저장했어요.'); }
      catch(error) { notice(error.message,true); } finally { b.disabled=false; }
    });
    function chooseFiles(event) {
      if (pendingUploads.length && pendingUploads[0].day!==visibleDay) pendingUploads=[];
      for (const file of event.target.files) pendingUploads.push({file,id:crypto.randomUUID(),day:visibleDay});
      event.target.value='';$('upload-status').textContent='';showQueue();
    }
    $('camera-file').addEventListener('change',chooseFiles);
    $('media-files').addEventListener('change',chooseFiles);
    $('clear-media').addEventListener('click',()=>{pendingUploads=[];$('upload-status').textContent='';showQueue();});
    $('media-form').addEventListener('submit',async event=>{
      event.preventDefault();const line=$('upload-status');
      if (sendingFiles||!pendingUploads.length) return;
      const total=pendingUploads.length, sentDay=pendingUploads[0].day;
      sendingFiles=true;showQueue();
      try {
        while (pendingUploads.length) {
          const {file,id,day:date}=pendingUploads[0];
          if (file.size>(file.type.startsWith('image/')?10:25)*1024*1024) throw Error(file.name+' 파일이 너무 커요. 파일을 다시 선택해 주세요.');
          line.textContent=(total-pendingUploads.length+1)+'/'+total+' 전송 중 · '+file.name;
          await mutate(dayPath(date,'media/'+id),'PUT',file,{'X-Haru-Name':encodeURIComponent(file.name)});
          pendingUploads.shift();showQueue();
        }
        line.textContent=shortDay(sentDay)+' 사진·영상 '+total+'개를 부모님 가족방에 보냈어요.';
      } catch(error) { line.textContent=shortDay(sentDay)+' 전송 중 · '+error.message+' 남은 파일 '+pendingUploads.length+'개'; }
      finally {sendingFiles=false;showQueue();}
    });
    $('media-grid').addEventListener('click',async event=>{
      const mediaLink=event.target.closest('a[data-open-media]');
      if (mediaLink&&alerts?.openFile&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey) {
        event.preventDefault();alerts.openFile(mediaLink.dataset.openMedia);return;
      }
      const b=event.target.closest('button[data-media]');if (!b||!confirm('이 파일을 가족방에서 삭제할까요?')) return;
      b.disabled=true;
      try { await mutate('/api/media/'+b.dataset.media,'DELETE',{}); notice('파일을 삭제했어요.'); }
      catch(error) { notice(error.message,true); b.disabled=false; }
    });
  }
  function shortDay(date) { return Number(date.slice(5,7))+'월 '+Number(date.slice(8))+'일'; }
  function showQueue() {
    $('media-queue').textContent=pendingUploads.length?'선택한 파일 '+pendingUploads.length+'개 · '+pendingUploads.map(u=>u.file.name).join(', '):'사진은 10MB, 영상은 25MB까지 보낼 수 있어요.';
    $('media-send').disabled=sendingFiles||!pendingUploads.length;$('clear-media').hidden=!pendingUploads.length;$('clear-media').disabled=sendingFiles;
    $('camera-file').disabled=sendingFiles;$('media-files').disabled=sendingFiles;
  }
  function renderNews(date,show) {
    const news=$('family-news');news.hidden=!show;
    if (!attached || !snapshot) return;
    const current=snapshot.day===date,requests=current?snapshot.requests:[],media=current?snapshot.media:[];
    const isParent=snapshot.role==='parent',pending=requests.filter(t=>!t.confirmed).length;
    const pendingTotal=isParent?pending:(snapshot.unreadCount||0);
    const tab=document.querySelector('[data-scope="news"]');
    if (tab) {
      let badge=tab.querySelector('.tab-badge');
      if (pendingTotal&&!badge) { badge=document.createElement('b');badge.className='tab-badge';badge.setAttribute('aria-hidden','true');tab.append(badge); }
      if (badge) { if (pendingTotal) badge.textContent=pendingTotal>99?'99+':String(pendingTotal); else badge.remove(); }
      tab.setAttribute('aria-label','가족 소식, 미확인 부탁 '+pendingTotal+'개');
    }
    $('helper-desk').hidden=!show||isParent;
    if (alerts) alerts.render(snapshot);
    if (!show) return;
    if (visibleDay!==date) {
      visibleDay=date;$('request-text').value=drafts.get(date)?.text||''; notice('');
      if (!sendingFiles) { pendingUploads=[];$('upload-status').textContent='';showQueue(); }
    }
    $('send-day').textContent=shortDay(date);
    $('request-form').hidden=!isParent||!current; $('media-form').hidden=!current;
    $('request-count').textContent=current?'확인 '+(requests.length-pending)+'/'+requests.length:'불러오는 중';
    $('media-count').textContent=current?media.length+'개':'';
    const rk=JSON.stringify([current,isParent,requests]);
    if (rk!==requestsKey) {
      requestsKey=rk;
      $('request-list').innerHTML=requests.map(t=>{
        const label=t.confirmed?'확인 취소':'✓ 부탁 확인';
        const btnClass=isParent?'small-button danger':'small-button'+(t.confirmed?'':' primary');
        return `<li class="news-row${t.confirmed?' is-done':''}"><div><p>${escape(t.text)}</p><small>${t.confirmed?'✓ 이모님 확인함':'이모님 확인 전'}</small></div><button type="button" class="${btnClass}" data-id="${escape(t.id)}" data-action="${isParent?'remove':'ack'}">${isParent?'삭제':label}</button></li>`;
      }).join('') || `<li class="next-empty">${current?'이 날짜에 보낸 부탁이 없어요.':'부탁을 불러오고 있어요.'}</li>`;
    }
    const mk=JSON.stringify([current,media]);
    if (mk!==mediaKey) {
      mediaKey=mk;
      $('media-grid').innerHTML=media.filter(m=>supported(m.mime)).map(m=>{
        const url='/api/media/'+encodeURIComponent(m.id),name=escape(m.name);
        const visual=m.mime.startsWith('video/')?`<video controls preload="metadata" playsinline aria-label="${name}" src="${url}"></video>`:`<img loading="lazy" src="${url}" alt="${name}">`;
        const link=isParent?`<a href="/family?media=${encodeURIComponent(m.id)}" data-open-media="${escape(m.id)}">${name}</a>`:`<a href="${url}" target="_blank" rel="noopener">${name}</a>`;
        return `<figure class="media-card">${visual}<figcaption>${link} · ${(m.size/1024/1024).toLocaleString('ko-KR',{maximumFractionDigits:1})}MB</figcaption>${m.canDelete?`<button type="button" class="small-button" data-media="${escape(m.id)}">파일 삭제</button>`:''}</figure>`;
      }).join('') || `<p class="next-empty">${current?'아직 첨부한 사진이나 영상이 없어요.':'파일을 불러오고 있어요.'}</p>`;
    }
  }
  window.haruFamily={
    get state(){return snapshot;},
    async start(date) {
      day=date;connection('연결 중');
      try {await pull(true);}
      catch(error){
        if (error.status===401 && !roomQuery.has('view') && !roomQuery.has('media')) {
          const target=new URL(location.href);target.pathname='/family';target.searchParams.delete('home');target.searchParams.set('view',helperPreview?'helper':'parent');location.replace(target);
        }
        throw error;
      }
    },
    attach(openDay) {
      initNews(); attached=true;
      $('family-strip').querySelector('strong').textContent=snapshot.role==='parent'?'부모님 가족방':'이모님 방';
      alerts=snapshot.role==='parent'?setupParentMedia():setupCaregiverAlerts({api,openDay,shortDay,pull:()=>pull(true),state:()=>snapshot});
      setupDeviceAlerts(api,snapshot);
      setupRoomPasswords(snapshot.role);
      $('lock-room').onclick=async()=>{
        const button=$('lock-room');button.disabled=true;
        try { await api('/api/room-lock',{method:'POST',headers:{'Content-Type':'application/json','X-Haru-Action':'family'},body:JSON.stringify({role:snapshot.role})});location.replace('/?home=1'); }
        catch(error){notice(error.message,true);button.disabled=false;}
      };
      window.addEventListener('pagehide',()=>{document.getElementById('book-main').hidden=true;});
      window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
      window.addEventListener('online',updateVisible);
      window.addEventListener('offline',()=>{connected=false;connection('오프라인 · 다시 연결하면 갱신돼요.');});
      document.addEventListener('visibilitychange',updateVisible);setInterval(updateVisible,2500);
    },
    selectDay(date) { if(date===day)return;day=date;etag='';pull(true).catch(()=>{}); },
    renderNews,
    async helperLink(){return (await api('/api/helper-link')).value.url;},
    async saveBook(book) { const result=await mutate('/api/book','PUT',{book,expected:snapshot.bookRev}); if (snapshot.bookRev<result.bookRev) { snapshot={...snapshot,bookRev:result.bookRev,book};window.dispatchEvent(new Event('family-update')); } },
    async saveFact(date,key,value,expected) {
      if (snapshot.day!==date) throw Error('이 날짜의 기록을 불러온 뒤 다시 눌러 주세요.');
      await mutate(dayPath(date,'facts'),'PUT',{key,value,expected});
    },
    get connected(){return connected;}
  };
})();
