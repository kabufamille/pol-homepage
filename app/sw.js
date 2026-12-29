// ポルアプリの入口を電波なしでも開けるようにためる。直したら VERSION を上げる。
const PREFIX = 'pol-app-';
const VERSION = PREFIX + 'v13';
const SHELL = [
  './',
  './index.html',
  './style.css?v=20261229b',
  './token.js?v=20261226a',
  './reg.js',
  './check.js?v=20261229b',
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
];
// index.html にこの文字が無ければ、古いか新しすぎる物なので入れない
const MARKS = ['style.css?v=20261229b"', 'token.js?v=20261226a"', 'check.js?v=20261229b"'];

self.addEventListener('install', e => {
  // 全部そろって、index.html がこの版の物と分かった時だけ入る。だめなら失敗させて、前の版を使い続ける
  e.waitUntil((async () => {
    const got = await Promise.all(SHELL.map(async u => {
      const res = await fetch(new Request(u, { cache: 'reload' })); // ブラウザに残った古い版を使わずに取り直す
      if (!res.ok) throw new Error('取れません ' + u);
      return [u, res];
    }));
    for (const [u, res] of got) {
      if (u !== './' && u !== './index.html') continue;
      const html = await res.clone().text();
      if (!MARKS.every(m => html.includes(m))) throw new Error('index.html がこの版ではありません');
    }
    const cache = await caches.open(VERSION);
    await Promise.all(got.map(([u, res]) => cache.put(u, res)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  // 消すのは自分の接頭辞の古いキャッシュだけ（同じ住所のほかのアプリの分は残す）
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const WAIT = 3000; // 電波が弱い時に待つ長さ（ミリ秒）
self.addEventListener('fetch', e => {
  const req = e.request;
  // 自分のフォルダの中の読み込みだけ扱う。GASやドライブへの通信・POST はためない
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  // 通信優先。だめな時と、WAIT までに返事が無い時はためた物。ためた物が無ければ返事を待つ。
  // 画面（index.html）はここでは置き換えない。新しい画面だけがたまると中身がそろわないので、入れ替えは install に任せる
  if (req.cache === 'no-store') return; // 出店前チェックの版の確認は、ためた物を使わず、ためもしない
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    let hit = await cache.match(req.url);
    // ?v= の付いた物は、この版でそろえてためてある。通信すると、ためた画面に新しい部品が混ざることがあるので、ためた物を使う
    if (hit && new URL(req.url).searchParams.has('v')) return hit;
    if (!hit && req.mode === 'navigate') hit = await cache.match(req.url, { ignoreSearch: true }) || await cache.match('./index.html');
    const net = (async () => {
      const res = await fetch(req.url, { cache: 'reload' });
      if (hit) await res.clone().arrayBuffer(); // 途中で止まる通信もあるので、最後まで届いてから使う
      if (res.ok && !res.redirected && req.mode !== 'navigate') cache.put(req.url, res.clone()).catch(() => {});
      return res;
    })();
    if (!hit) return net;
    let timer;
    const late = new Promise(ok => { timer = setTimeout(ok, WAIT, hit); });
    return Promise.race([net.catch(() => hit), late]).finally(() => clearTimeout(timer));
  })());
});
