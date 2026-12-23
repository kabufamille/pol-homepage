// 口コミ（2026-12-02）。アンケート集計のGAS（?type=reviews）から読む。読めない時は reviews.json（控え）。
// トップの「焼き菓子・パン」の各カードの下に「★平均（件数）」と感想を出す。
// ・product がカードの見出し（h4）と同じ回答だけを数える。1商品2件未満なら何も出さない。
// ・感想（text）は掲載の同意があり、シートの「掲載OK」が○の回答だけ返ってくる。感想が無い商品は星だけ（ボタンなし）。
// ・「感想を見る」で開閉。マウスが使える画面では乗せるだけでも開く（CSSの @media (hover:hover)）。
(function () {
  var MIN_COUNT = 2;
  var MAX_TEXTS = 5; // 感想は新しい順に5件まで
  var GAS_URL = 'https://script.google.com/macros/s/AKfycbzeEDn75a4L_JEc9np4zhIBC06kVE1Z1p7SEpLLZCFVWmSgSwtiZoF1EsQqld16kGW6nQ/exec?type=reviews';

  // items が無い返事（GASの更新前・エラー）と、8秒で返らない時は失敗にする
  function load(url) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, 8000);
    return fetch(url, { signal: ctl.signal })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        clearTimeout(timer);
        if (!data || !Array.isArray(data.items)) throw new Error('no items');
        return data;
      });
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function build(list, idx) {
    var sum = 0;
    list.forEach(function (r) { sum += r.stars; });
    var avg = sum / list.length;
    var shown = avg.toFixed(1);

    var box = el('div', 'rv');
    var head = el('div', 'rv-head');
    var stars = el('span', 'rv-stars');
    stars.setAttribute('aria-label', '5点中 ' + shown + '点');
    var fill = el('span', 'rv-stars-fill', '★★★★★');
    fill.style.width = (avg / 5 * 100) + '%';
    stars.appendChild(el('span', 'rv-stars-base', '★★★★★'));
    stars.appendChild(fill);
    head.appendChild(stars);
    head.appendChild(el('span', 'rv-avg', shown));
    head.appendChild(el('span', 'rv-count', '（' + list.length + '件）'));
    box.appendChild(head);

    var texts = list.filter(function (r) { return r.text; })
      .sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); })
      .slice(0, MAX_TEXTS);
    if (!texts.length) return box;

    box.classList.add('has-text');
    var id = 'rv-panel-' + idx;
    var btn = el('button', 'rv-toggle', '感想を見る');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', id);
    head.appendChild(btn);

    var panel = el('div', 'rv-panel');
    panel.id = id;
    var inner = el('div', 'rv-inner');
    var ul = el('ul', 'rv-list');
    texts.forEach(function (r) {
      var li = el('li');
      li.appendChild(el('p', 'rv-text', r.text));
      li.appendChild(el('p', 'rv-name', '— ' + (r.name || 'お客さま')));
      ul.appendChild(li);
    });
    inner.appendChild(ul);
    panel.appendChild(inner);
    box.appendChild(panel);

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      box.classList.add('manual'); // 一度ボタンを押したら、乗せるだけで開く動きは止める（押しても閉じない原因だった）
      var open = box.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.textContent = open ? '閉じる' : '感想を見る';
    });
    return box;
  }

  function init() {
    var cards = document.querySelectorAll('#menu .gallery-item');
    if (!cards.length) return;
    load(GAS_URL)
      .catch(function () { return load('reviews.json?t=' + Date.now()); })
      .then(function (data) {
        if (!data.items.length) return;
        var by = {};
        data.items.forEach(function (r) {
          var s = Number(r && r.stars);
          if (!r || !r.product || !(s >= 1 && s <= 5)) return;
          (by[r.product] = by[r.product] || []).push({ stars: s, text: r.text || '', name: r.name || '', date: r.date || '' });
        });
        cards.forEach(function (card, i) {
          var h = card.querySelector('.gallery-info h4');
          var list = h && by[h.textContent.trim()];
          if (!list || list.length < MIN_COUNT) return;
          card.querySelector('.gallery-info').appendChild(build(list, i));
        });
      })
      .catch(function () { /* 読めなければ何も出さない */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
