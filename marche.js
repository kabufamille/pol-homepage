// マルシェの販売マーク（2026-12-03）。marche.json を読み、トップの「焼き菓子・パン」で
// 見出し（h4）が items にあるカードの写真の角に印を付ける。
// ・date（日本時間）を過ぎたら何も出さない＝マルシェが終わると自動で消える。
// ・次のマルシェは marche.json の date・badge・note・place（時間・会場）・mapLink・mapEmbed（地図）・items を書き換えるだけ。items を [] にすれば全部外れる。
// ・closed に入れた商品（items にも入れる）は、2つ目の印 closedBadge（予約受付終了）を重ねて出し、案内文に closedNote を足す。
(function () {
  function todayJST() {
    if (window.polToday) return window.polToday(); // showfrom.js（?preview_date= で日付を変えて見本確認できる）
    // sv-SE は YYYY-MM-DD で返る
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
  }

  function apply(cfg) {
    if (!cfg || !cfg.date || !Array.isArray(cfg.items) || !cfg.items.length) return;
    if (todayJST() > cfg.date) return; // 終わったマルシェは出さない
    var names = {};
    cfg.items.forEach(function (n) { names[String(n).trim()] = true; });
    var closed = {};
    (cfg.closed || []).forEach(function (n) { closed[String(n).trim()] = true; });
    var hit = 0, closedHit = 0;
    document.querySelectorAll('#menu .gallery-item').forEach(function (card) {
      var h = card.querySelector('h4');
      if (!h || !names[h.textContent.trim()]) return;
      var wrap = document.createElement('div');
      wrap.className = 'marche-badges';
      var b = document.createElement('span');
      b.className = 'marche-badge';
      b.textContent = cfg.badge || 'マルシェで販売';
      wrap.appendChild(b);
      if (closed[h.textContent.trim()]) {
        var c = document.createElement('span');
        c.className = 'marche-badge marche-badge--closed';
        c.textContent = cfg.closedBadge || 'ご予約受付は終了しました';
        wrap.appendChild(c);
        closedHit++;
      }
      card.classList.add('is-marche');
      card.insertBefore(wrap, card.firstChild);
      hit++;
    });
    if (hit && cfg.note) {
      var head = document.querySelector('#menu .section-header');
      if (head) {
        var p = document.createElement('p');
        p.className = 'marche-note';
        var s = document.createElement('span');
        s.className = 'marche-badge marche-badge--inline';
        s.textContent = cfg.badge || 'マルシェで販売';
        p.appendChild(s);
        p.appendChild(document.createTextNode(cfg.note));
        head.appendChild(p);
        if (cfg.place) {
          var pp = document.createElement('p');
          pp.className = 'marche-note marche-note--place';
          pp.textContent = cfg.place;
          if (cfg.mapLink) {
            var a = document.createElement('a');
            a.href = cfg.mapLink; a.target = '_blank'; a.rel = 'noopener';
            a.className = 'marche-map-link';
            a.textContent = '地図を開く';
            pp.appendChild(document.createTextNode(' '));
            pp.appendChild(a);
          }
          head.appendChild(pp);
          if (cfg.mapEmbed) {
            var box = document.createElement('div');
            box.className = 'marche-map';
            var f = document.createElement('iframe');
            f.src = cfg.mapEmbed; f.loading = 'lazy';
            f.title = 'マルシェ会場の地図';
            f.referrerPolicy = 'no-referrer-when-downgrade';
            box.appendChild(f);
            head.appendChild(box);
          }
        }
        if (closedHit && cfg.closedNote) {
          var p2 = document.createElement('p');
          p2.className = 'marche-note marche-note--closed';
          p2.textContent = cfg.closedNote;
          head.appendChild(p2);
        }
      }
    }
  }

  function run() {
    fetch('marche.json?t=' + Date.now())
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(apply)
      .catch(function () { /* 読めなければ印を出さないだけ */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
