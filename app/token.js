// 合言葉は入口で一度入れる。ポルカメラと同じ場所に置き、polレジもここを読む。値は画面に出さない
// どの合言葉が通ったかの印。合言葉そのものは書かず、短い数にして見くらべるだけに使う
function tokenMark(s) { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) | 0; return String(h); }

(function () {
  'use strict';
  const KEY = 'polcam_token', $ = id => document.getElementById(id);
  // 入れる欄は、受け口で通ったと分かっている時（pol.tokenOk）だけ隠す。
  // 一度通った合言葉は、次に電波が無くても「登録済み」のまま。合言葉が変われば確かめ直す
  let checking = false;
  const draw = () => {
    const token = localStorage.getItem(KEY), bad = token && !!localStorage.getItem('pol.tokenBad');
    const ok = token && !bad && localStorage.getItem('pol.tokenOk') === tokenMark(token);
    $('tokenState').textContent = !token ? 'まだ入っていません' : bad ? 'ちがいます。入れ直してください' : ok ? '登録済み'
      : checking ? '確かめています' : 'まだ確かめていません';
    $('tokenState').className = bad ? 'bad' : '';
    $('tokenBox').hidden = !!(ok || (checking && token && !bad));
  };
  $('tokenForm').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('token').value.trim();
    if (!v) return;
    localStorage.setItem(KEY, v);
    localStorage.removeItem('pol.tokenBad');
    localStorage.removeItem('pol.tokenOk');
    localStorage.setItem('pol.live', '1'); // レジ：合言葉を持った端末は、以後お試し扱いにしない
    $('token').value = '';
    $('tokenBox').open = false;
    draw();
  });
  window.addEventListener('pageshow', draw);
  window.addEventListener('pol.token', e => { checking = !!e.detail; draw(); }); // 下の件数取得で、通った・断られたが分かった時
  draw();
})();

// pol通信を開く時だけ、合言葉と名前を URL の # の後ろに付けて渡す（# の後ろはサーバーへの通信に含まれない。? には付けない）
// 名前は確認画面の側では残らないことがあるので、このアプリが覚える。まだ無い時だけ、その場で1回選んでもらう
(function () {
  'use strict';
  const KEY = 'pol.tsuName', NAMES = { kenji: 'けんじ', okusan: '奥さん', nanaho: '南々帆' };
  const $ = id => document.getElementById(id);
  const a = $('tsuLink'), base = a.getAttribute('href'), dlg = $('tsuPick'), go = $('tsuGo');
  const known = n => Object.prototype.hasOwnProperty.call(NAMES, n);
  const kept = () => { const n = localStorage.getItem(KEY); return known(n) ? n : ''; };
  const url = name => {
    const token = localStorage.getItem('polcam_token'), q = [];
    if (token && !localStorage.getItem('pol.tokenBad')) q.push('t=' + encodeURIComponent(token));
    if (name) q.push('n=' + name);
    return q.length ? base + '#' + q.join('&') : base;
  };
  const reset = () => { a.setAttribute('href', base); go.setAttribute('href', base); };
  const drawName = () => { const n = kept(); $('tsuNameRow').hidden = !n; if (n) $('tsuName').value = n; };
  const step = sure => { $('tsuWho').hidden = sure; $('tsuSure').hidden = !sure; };
  let picked = '';
  a.addEventListener('click', e => {
    const n = kept();
    if (!n && dlg.showModal) { e.preventDefault(); step(false); dlg.showModal(); return; } // 窓が出せない端末は、確認画面の側で聞く
    a.setAttribute('href', url(n));
    setTimeout(reset, 1000); // 画面に合言葉の付いたリンクを残さない
  });
  dlg.querySelectorAll('button[data-n]').forEach(btn => btn.addEventListener('click', () => {
    picked = btn.dataset.n;
    $('tsuSureText').textContent = NAMES[picked] + 'でよいですか';
    go.setAttribute('href', base);
    step(true);
  }));
  go.addEventListener('click', () => {
    if (!known(picked)) return;
    localStorage.setItem(KEY, picked);
    go.setAttribute('href', url(picked));
    drawName();
    setTimeout(() => { reset(); dlg.close(); }, 1000);
  });
  $('tsuBack').addEventListener('click', () => step(false));
  $('tsuCancel').addEventListener('click', () => dlg.close());
  $('tsuName').addEventListener('change', e => { if (known(e.target.value)) localStorage.setItem(KEY, e.target.value); });
  window.addEventListener('pageshow', () => { reset(); drawName(); });
  drawName();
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
    const fixed = Math.min(Number(t.fixed) || 0, t.wait), wait = t.wait - fixed; // wait は「直した文」も含めた合計。fixed を返さない古い受け口なら 0
    const why = [fixed ? '直した文があります ' + fixed + '件' : '', t.photo ? '写真がまだ' : '', wait ? '確認待ち ' + wait + '件' : ''].filter(Boolean).join('・');
    tile('reg', reg, '未送信 ' + reg + '件');
    tile('cam', cam, '未送信 ' + cam + '件');
    tile('tsu', t.wait + t.photo, why);
    const total = reg + cam + t.wait + t.photo;
    // iPhone / iPad は通知の許可がないとアイコンに数字が出ない。許可はボタンを押した時にしか聞けない
    btn.hidden = !(navigator.setAppBadge && window.Notification && Notification.permission === 'default');
    if (navigator.setAppBadge) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
  }
  let asked = 0;
  // pol通信の件数を取り直す。取れない時は前の数のまま
  async function refresh() {
    draw();
    const token = localStorage.getItem('polcam_token');
    if (!token || !navigator.onLine) return;
    const tell = checking => window.dispatchEvent(new CustomEvent('pol.token', { detail: checking }));
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000); // 電波が弱い時に待ち続けない
    const mine = ++asked;
    tell(true);
    try {
      // text/plain にして事前確認（CORS preflight）を起こさない
      const res = await fetch(GAS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, action: 'counts' }), signal: ctl.signal });
      const j = await res.json();
      if (localStorage.getItem('polcam_token') !== token) return; // 待つ間に入れ直された時は、前の返事を使わない
      // 通信失敗やほかのエラーでは、合言葉の状態を変えない
      if (j.ok) { localStorage.removeItem('pol.tokenBad'); localStorage.setItem('pol.tokenOk', tokenMark(token)); }
      else if (j.error === '合言葉がちがいます') localStorage.setItem('pol.tokenBad', '1');
      if (!j.ok || !j.tsushin) return;
      localStorage.setItem('pol.tsushin', JSON.stringify({ wait: Number(j.tsushin.wait) || 0, fixed: Number(j.tsushin.fixed) || 0, photo: Number(j.tsushin.photo) || 0 }));
      draw();
    } catch (err) { console.warn('件数を取れません', err); }
    finally { clearTimeout(timer); if (mine === asked) tell(false); } // 後から始めた確認がある時は、そちらの結果を待つ
  }
  btn.addEventListener('click', () => { Promise.resolve(Notification.requestPermission()).then(draw); });
  document.getElementById('tokenForm').addEventListener('submit', refresh);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('storage', draw);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
