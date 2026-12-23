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
