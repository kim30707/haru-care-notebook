// Password entry stays on the requested page so notification links resume after unlocking.
(() => {
  window.haruRoomAccess = {initialize() {
    const root = document.documentElement;
    if (root.dataset.screen !== 'locked') return false;
    const form = document.getElementById('room-password-form');
    const feedback = document.getElementById('room-access-status');
    const role = root.dataset.roomRole;
    document.getElementById('room-access-title').textContent = role === 'parent' ? '부모님 가족방' : '이모님 방';
    const url = new URL(location.href);
    if (url.searchParams.has('passwordChanged')) {
      feedback.textContent = '비밀번호를 변경했어요. 새 비밀번호로 들어가세요.';
      url.searchParams.delete('passwordChanged');
      history.replaceState(history.state, '', url);
    }
    const field = document.getElementById('room-password');
    const button = document.getElementById('room-password-submit');
    if (root.dataset.roomNumeric === 'yes') field.inputMode = 'numeric';
    form.hidden = false;
    form.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      feedback.textContent = '';
      try {
        const response = await fetch('/api/room-open', {
          method:'POST', credentials:'same-origin', cache:'no-store',
          headers:{'Content-Type':'application/json','X-Haru-Action':'family'},
          body:JSON.stringify({role,password:field.value})
        });
        if (!response.headers.get('Content-Type')?.includes('application/json')) throw Error('가족방 연결을 확인하고 다시 열어 주세요.');
        const data = await response.json();
        if (!response.ok) throw Error(data.error || '방을 열지 못했어요.');
        field.value = '';
        location.reload();
      } catch (error) {
        feedback.textContent = error.message;
        field.select();
        button.disabled = false;
      }
    };
    return true;
  }};
})();
