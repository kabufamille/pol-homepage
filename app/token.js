// 合言葉は入口で一度入れる。ポルカメラと同じ場所に置き、polレジもここを読む。値は画面に出さない
(function () {
  'use strict';
  const KEY = 'polcam_token', $ = id => document.getElementById(id);
  const draw = () => { $('tokenState').textContent = localStorage.getItem(KEY) ? '登録済み' : 'まだ入っていません'; };
  $('tokenForm').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('token').value.trim();
    if (!v) return;
    localStorage.setItem(KEY, v);
    localStorage.setItem('pol.live', '1'); // レジ：合言葉を持った端末は、以後お試し扱いにしない
    $('token').value = '';
    $('tokenBox').open = false;
    draw();
  });
  window.addEventListener('pageshow', draw);
  draw();
})();

// 未送信の件数：タイルの右上と、ホーム画面のアイコンに出す
(function () {
  'use strict';
  const btn = document.getElementById('badgeAllow');
  function count() {
    let reg = 0;
    try { reg = JSON.parse(localStorage.getItem('pol.sendQueue') || '[]').length; } catch {}
    return { reg, cam: Number(localStorage.getItem('polcam.pending')) || 0 };
  }
  function draw() {
    const c = count(), total = c.reg + c.cam;
    for (const [id, n] of [['regCount', c.reg], ['camCount', c.cam]]) {
      const el = document.getElementById(id);
      el.textContent = '未送信 ' + n + '件';
      el.hidden = !n;
    }
    // iPhone / iPad は通知の許可がないとアイコンに数字が出ない。許可はボタンを押した時にしか聞けない
    btn.hidden = !(navigator.setAppBadge && window.Notification && Notification.permission === 'default');
    if (navigator.setAppBadge) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
  }
  btn.addEventListener('click', () => { Promise.resolve(Notification.requestPermission()).then(draw); });
  window.addEventListener('pageshow', draw);
  window.addEventListener('storage', draw);
  document.addEventListener('visibilitychange', draw);
  draw();
})();
