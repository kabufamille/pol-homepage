// polレジの画面をキャッシュして、ネットが切れてもレジが動くようにする。
// 画面のファイルを直したら VERSION の数字を上げる（古いキャッシュが消える）。
const VERSION = 'pol-register-v4';
const SHELL = [
  './', './index.html', './style.css', './app.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './data/products.seed.json',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  // GAS など外への通信と POST はキャッシュしない
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // ネット優先・だめならキャッシュ（直した画面がすぐ届くように）
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
