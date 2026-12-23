// 入口を一度開けば、レジとカメラも電波なしで開けるようにためておく
if ('serviceWorker' in navigator) {
  for (const u of ['sw.js', '../camera/sw.js', '../register/sw.js']) {
    navigator.serviceWorker.register(u, { updateViaCache: 'none' }).catch(e => console.warn('service worker 登録失敗', u, e));
  }
}
