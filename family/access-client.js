// A family link is sent only to its own host in a POST. The browser address is cleaned before the room opens.
(() => {
  const join=/^#join=(parent|helper)\.([A-Za-z0-9_-]{43})$/.exec(location.hash);
  if (join) {document.documentElement.dataset.screen='locked';history.replaceState(history.state,'',location.pathname+location.search);}
  async function send(path,value) {
    const response=await fetch(path,{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Haru-Action':'family'},body:JSON.stringify(value)});
    if (!(response.headers.get('Content-Type')||'').includes('application/json')) throw Error('가족방 연결을 확인하고 다시 열어 주세요.');
    const data=await response.json();
    if (!response.ok) throw Error(data.error||'방을 열지 못했어요.');
  }
  window.haruRoomAccess={async initialize() {
    const root=document.documentElement,form=document.getElementById('room-password-form'),feedback=document.getElementById('room-access-status');
    if (join) {
      root.dataset.screen='locked';form.hidden=true;
      document.getElementById('room-access-title').textContent='가족용 링크 확인';
      document.getElementById('room-access-hint').textContent='가족이 공유한 방을 열고 있어요.';
      try {await send('/api/room-link',{role:join[1],key:join[2]});location.replace('/?home=1');}
      catch(error){feedback.textContent=error.message;}
      return true;
    }
    if (root.dataset.screen!=='locked') return false;
    const role=root.dataset.roomRole,needsLink=root.dataset.roomLink==='required';
    document.getElementById('room-access-title').textContent=role==='parent'?'부모님 가족방':'이모님 방';
    document.getElementById('room-access-hint').textContent=needsLink?'이 기기에서 가족에게 받은 전용 링크를 먼저 열어 주세요.':'가족이 정한 비밀번호를 입력해 주세요.';
    form.hidden=needsLink;
    const field=document.getElementById('room-password'),button=document.getElementById('room-password-submit');
    if (root.dataset.roomNumeric==='yes') field.inputMode='numeric';
    form.onsubmit=async event=>{
      event.preventDefault();if(button.disabled)return;
      button.disabled=true;feedback.textContent='';
      try {await send('/api/room-open',{role,password:field.value});field.value='';location.reload();}
      catch(error){feedback.textContent=error.message;field.select();button.disabled=false;}
    };
    return true;
  }};
})();
