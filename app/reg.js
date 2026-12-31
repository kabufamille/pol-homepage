// 画面はためた物をすぐ出すので、裏で新しい版が入ったら開き直す。まだ何も触っていない時だけ（触った後なら、次に開いた時に新しくなる）
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  let touched = false;
  for (const t of ['pointerdown', 'keydown']) addEventListener(t, () => { touched = true; }, { capture: true, once: true });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!touched) location.reload(); }, { once: true });
}
// 入口を一度開けば、レジとカメラも電波なしで開けるようにためておく
if ('serviceWorker' in navigator) {
  for (const u of ['sw.js', '../camera/sw.js', '../register/sw.js']) {
    navigator.serviceWorker.register(u, { updateViaCache: 'none' }).catch(e => console.warn('service worker 登録失敗', u, e));
  }
}
