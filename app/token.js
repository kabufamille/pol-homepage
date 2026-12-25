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

// 件数のバッジ：部門ごとの数をタイルに、合計をホーム画面のアイコンに出す
(function () {
  'use strict';
  // レジの受け口（GAS）。URLは秘密ではない（合言葉が合わないと何も返さない）
  const GAS_URL = 'https://script.google.com/macros/s/AKfycbyyDeRb_m6ndLzvEbk1Dfn8YnPODL3KRmy-5YRpsKfqXUkm0jUknFFRllUsjBRbBedMLg/exec';
  const btn = document.getElementById('badgeAllow');
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
  function tile(id, n, text) {
    const num = document.getElementById(id + 'Count'), why = document.getElementById(id + 'Why');
    num.textContent = n; num.hidden = !n;
    why.textContent = text; why.hidden = !n;
  }
  function draw() {
    const reg = load('pol.sendQueue', []).length;
    const cam = Number(localStorage.getItem('polcam.pending')) || 0;
    const t = load('pol.tsushin', { wait: 0, photo: 0 });
    const why = [t.photo ? '写真がまだ' : '', t.wait ? '確認待ち ' + t.wait + '件' : ''].filter(Boolean).join('・');
    tile('reg', reg, '未送信 ' + reg + '件');
    tile('cam', cam, '未送信 ' + cam + '件');
    tile('tsu', t.wait + t.photo, why);
    const total = reg + cam + t.wait + t.photo;
    // iPhone / iPad は通知の許可がないとアイコンに数字が出ない。許可はボタンを押した時にしか聞けない
    btn.hidden = !(navigator.setAppBadge && window.Notification && Notification.permission === 'default');
    if (navigator.setAppBadge) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
  }
  // pol通信の件数を取り直す。取れない時は前の数のまま
  async function refresh() {
    draw();
    const token = localStorage.getItem('polcam_token');
    if (!token || !navigator.onLine) return;
    try {
      // text/plain にして事前確認（CORS preflight）を起こさない
      const res = await fetch(GAS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, action: 'counts' }) });
      const j = await res.json();
      if (!j.ok || !j.tsushin) return;
      localStorage.setItem('pol.tsushin', JSON.stringify({ wait: Number(j.tsushin.wait) || 0, photo: Number(j.tsushin.photo) || 0 }));
      draw();
    } catch (err) { console.warn('件数を取れません', err); }
  }
  btn.addEventListener('click', () => { Promise.resolve(Notification.requestPermission()).then(draw); });
  document.getElementById('tokenForm').addEventListener('submit', refresh);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('storage', draw);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
