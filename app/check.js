// 出店前チェック。端末の中は読むだけ（書かない・消さない・DBの版を上げない）。通信は ping と版の確認だけ。合言葉は画面にもログにも出さない
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const NET_WAIT = 12000, ALL_WAIT = 20000; // 通信1回と、1項目全体で待つ上限（ミリ秒）
  const REG_ID = 'AKfycbyyDeRb_m6ndLzvEbk1Dfn8YnPODL3KRmy-5YRpsKfqXUkm0jUknFFRllUsjBRbBedMLg';
  const APPS = [
    { name: '入口', dir: './', prefix: 'pol-app-' },
    { name: 'polレジ', dir: '../register/', prefix: 'pol-register-', extra: ['data/products.seed.json'] },
    { name: 'ポルカメラ', dir: '../camera/', prefix: 'pol-camera-' },
  ];
  const ok = text => ({ mark: 'ok', text });
  const ng = (text, todo) => ({ mark: 'ng', text, todo });
  const unknown = (text, todo) => ({ mark: 'unknown', text, todo });
  const read = k => { const s = localStorage.getItem(k); return s === null ? null : JSON.parse(s); };
  const abs = u => new URL(u, location.href).href;

  // 本文を読み終わるまでを時間で打ち切る
  async function getText(url, opt) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), NET_WAIT);
    try {
      const res = await fetch(url, Object.assign({ cache: 'no-store', signal: ctl.signal }, opt));
      if (!res.ok) throw new Error('HTTP');
      return await res.text();
    } finally { clearTimeout(timer); }
  }

  // ① レジの未送信
  async function regQueue() {
    const q = read('pol.sendQueue') || [];
    if (!Array.isArray(q)) throw new Error('queue');
    return q.length ? ng('未送信 ' + q.length + '件', '電波のある所でpolレジを開き、「設定」の「未送信をいま送る」を押す')
      : ok('未送信はありません');
  }

  // ② カメラの送り待ち。DBが無い時は作らない（作りかけを取り消す）。版は指定しないので上がらない
  function camList() {
    return new Promise((done, fail) => {
      const r = indexedDB.open('polcam');
      let none = false;
      r.onupgradeneeded = () => { none = true; r.transaction.abort(); };
      r.onerror = e => { e.preventDefault(); none ? done([]) : fail(r.error); };
      r.onsuccess = () => {
        const db = r.result;
        db.onversionchange = () => db.close();
        try {
          const t = db.transaction('meta', 'readonly'), q = t.objectStore('meta').getAll();
          t.oncomplete = () => { db.close(); done(q.result); };
          t.onabort = () => { db.close(); fail(t.error); };
        } catch (e) { db.close(); fail(e); }
      };
    });
  }
  async function camQueue() {
    const list = await camList();
    const wait = list.filter(i => i.state === 'queue' || i.state === 'bad').length;
    const left = list.length - wait; // 撮ったが「送る」を押していないもの（途中の録画を含む）
    if (!list.length) return ok('送り待ちはありません');
    return ng([wait ? '送り待ち ' + wait + '件' : '', left ? '「送る」を押していない物 ' + left + '件' : ''].filter(Boolean).join('・'),
      '電波のある所でポルカメラを開き、' + (left ? '「送る」か「撮り直す」を選んで、' : '') + '送り終わるまで閉じない');
  }

  // ③ 合言葉：レジとカメラの受け口に ping（何も書かない呼び出し）
  async function ping(url, token) {
    const j = JSON.parse(await getText(url, { method: 'POST', body: JSON.stringify({ action: 'ping', token }) }));
    if (j.ok) return 'ok';
    return j.code === 'auth' || j.error === '合言葉がちがいます' ? 'ng' : 'unknown';
  }
  async function tokenBoth() {
    const token = localStorage.getItem('polcam_token');
    if (!token) return ng('合言葉が入っていません', 'この画面の下の「合言葉を入れる・変える」で入れて、もう一度調べる');
    const later = '電波のある所で、もう一度調べる';
    if (!navigator.onLine) return unknown('電波がないので確かめられません', later);
    const custom = String((read('pol.settings') || {}).url || '').trim();
    const reg = async () => custom && !custom.includes('/' + REG_ID + '/') ? 'custom'
      : ping('https://script.google.com/macros/s/' + REG_ID + '/exec', token);
    const cam = async () => {
      const m = /^\s*GAS_URL:\s*'(https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec)'/m.exec(await getText('../camera/config.js'));
      return m ? ping(m[1], token) : 'unknown';
    };
    const [r, c] = await Promise.all([reg(), cam()].map(p => p.catch(() => 'unknown')));
    const word = { ok: '通りました', ng: 'ちがいます', unknown: '返事がありません', custom: '受け口が別の設定です' };
    const text = 'レジ：' + word[r] + '／カメラ：' + word[c];
    if (r === 'ng' || c === 'ng') return ng(text, '入口を閉じて開き直し、下の「合言葉を入れる・変える」で入れ直す（欄が出ない時や、片方だけ違う時はけんじへ）');
    if (r === 'ok' && c === 'ok') return ok(text);
    return unknown(text, r === 'custom' ? 'polレジの「設定」の受け口URLを確かめる' : later);
  }

  // ④ 値段が未設定の商品（レジと同じ数え方：固定の値段で0円。隠した商品は数えない）
  async function prices() {
    const list = read('pol.products');
    if (!Array.isArray(list)) return unknown('この端末にまだ商品の一覧がありません', 'polレジを一度開いてから、もう一度調べる');
    const shown = list.filter(p => p && !p.hidden);
    if (!shown.length) return ng('商品が1つもありません', 'polレジの「商品」で登録する');
    const none = shown.filter(p => p.priceType === 'fixed' && !(p.price > 0));
    return none.length ? ng('未設定 ' + none.length + '件：' + none.map(p => p.name).join('、'), 'polレジの「商品」で値段を入れる（売らない物は隠す）')
      : ok('未設定はありません（' + shown.length + '品）');
  }

  // この端末にためてある版の名前（pol-register-v15 など）
  const versions = async prefix => (await caches.keys()).filter(k => k.startsWith(prefix));

  // ⑤ 電波なしで開けるか：service worker が動いていて、ためた画面が呼ぶ部品が全部そろっているか
  async function ready(app) {
    const dir = abs(app.dir);
    const reg = await navigator.serviceWorker.getRegistration(dir);
    if (!reg || reg.scope !== dir || !reg.active) return false;
    for (const name of await versions(app.prefix)) {
      const cache = await caches.open(name), page = await cache.match(dir + 'index.html');
      if (!page) continue;
      const doc = new DOMParser().parseFromString(await page.text(), 'text/html');
      const need = [...doc.querySelectorAll('link[href], script[src]')]
        .map(el => new URL(el.getAttribute('href') || el.getAttribute('src'), dir).href)
        .filter(u => u.startsWith(dir)).concat(dir, (app.extra || []).map(u => dir + u));
      if ((await Promise.all(need.map(u => cache.match(u)))).every(Boolean)) return true;
    }
    return false;
  }
  async function offline() {
    if (!navigator.serviceWorker || !window.caches) return unknown('このブラウザでは確かめられません', 'ホーム画面のポルアプリから開いて調べる');
    const bad = [];
    for (const app of APPS) if (!await ready(app)) bad.push(app.name);
    return bad.length ? ng('準備ができていません：' + bad.join('、'), '電波のある所で入口を閉じて開き直し、1分ほど置いてもう一度調べる')
      : ok('入口・レジ・カメラの3つとも準備できています');
  }

  // ⑥ 版：公開中の sw.js の版と、ためてある版の名前を比べる
  async function latest() {
    const later = '電波のある所で、もう一度調べる';
    if (!navigator.onLine) return unknown('電波がないので確かめられません', later);
    if (!window.caches) return unknown('このブラウザでは確かめられません', 'ホーム画面のポルアプリから開いて調べる');
    const old = [], lost = [];
    await Promise.all(APPS.map(async app => {
      try {
        const js = await getText(app.dir + 'sw.js');
        const m = /const VERSION = PREFIX \+ '([\w.-]+)'/.exec(js) || /const V = '([\w.-]+)'/.exec(js);
        if (!m) throw new Error('version');
        const have = await versions(app.prefix);
        if (have.length !== 1 || have[0] !== app.prefix + m[1]) old.push(app.name);
      } catch (e) { lost.push(app.name); }
    }));
    if (old.length) return ng('古いか、まだ入っていません：' + old.join('、'), '電波のある所で入口を閉じて開き直し、1分ほど置いてもう一度調べる');
    return lost.length ? unknown('確かめられません：' + lost.join('、'), later) : ok('3つとも最新です');
  }

  const ITEMS = [
    ['レジの未送信', regQueue], ['カメラの送り待ち', camQueue], ['合言葉（レジとカメラ）', tokenBoth],
    ['商品の値段', prices], ['電波なしで開く準備', offline], ['アプリの版', latest],
  ];
  const MARK = { ok: '○', ng: '×', unknown: '？', wait: '…' };
  const LABEL = { ok: 'よい', ng: '直す', unknown: '確認できない', wait: '確かめています' };
  const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
  function paint(li, title, r) {
    li.className = r.mark;
    const mark = el('span', 'mark', MARK[r.mark]);
    mark.setAttribute('role', 'img'); mark.setAttribute('aria-label', LABEL[r.mark]);
    const body = el('div', '', '');
    body.append(el('b', '', title + (r.mark === 'unknown' ? '：確認できない' : '')), el('p', '', r.text));
    if (r.todo) body.append(el('p', 'todo', '→ ' + r.todo));
    li.replaceChildren(mark, body);
  }

  let seq = 0; // 閉じた後に終わった調べは、画面に出さない
  async function run() {
    const mine = ++seq;
    const btn = $('checkRun');
    btn.disabled = true;
    $('checkBox').hidden = false;
    $('checkSum').textContent = '確かめています';
    $('checkList').replaceChildren();
    const results = await Promise.all(ITEMS.map(async ([title, fn]) => {
      const li = document.createElement('li');
      $('checkList').append(li);
      paint(li, title, { mark: 'wait', text: '確かめています' });
      let timer;
      const late = new Promise(done => { timer = setTimeout(done, ALL_WAIT, unknown('時間内に終わりませんでした', 'アプリを開き直して、もう一度調べる')); });
      const r = await Promise.race([fn().catch(() => unknown('読めませんでした', 'アプリを開き直して、もう一度調べる')), late]);
      clearTimeout(timer);
      paint(li, title, r);
      return r.mark;
    }));
    const count = m => results.filter(x => x === m).length;
    if (mine !== seq) return;
    $('checkSum').textContent = count('ok') === results.length ? '全部 ○ です'
      : '○ ' + count('ok') + '・× ' + count('ng') + '・確認できない ' + count('unknown');
    btn.disabled = false;
  }
  $('checkRun').addEventListener('click', run);
  $('checkClose').addEventListener('click', () => {
    seq++;
    $('checkBox').hidden = true;
    $('checkRun').disabled = false;
  });
})();
