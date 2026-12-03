// 日付で出すカード（2026-12-03）。data-show-from="YYYY-MM-DD" の付いた要素は、
// 日本時間でその日の0:00になるまで隠しておく（CSS の [data-show-from] が先に隠す）。
// 前もって push しても、その日まではお客さんに見えない。
// 見本の確認用：URL に ?preview_date=2026-12-07 を付けると、その日として表示する（marche.js も同じ日付を使う）。
(function () {
  function today() {
    var m = location.search.match(/[?&]preview_date=(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
  }
  window.polToday = today;
  function run() {
    var t = today();
    document.querySelectorAll('[data-show-from]').forEach(function (el) {
      if (t >= el.getAttribute('data-show-from')) el.classList.add('is-shown');
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
