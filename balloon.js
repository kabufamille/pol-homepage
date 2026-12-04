// マルシェの風船ボタン（2026-12-04）。marche.json を読み、トップページの画面の中を風船がゆっくり漂う。
// 押すと「焼き菓子・パン」（./#menu）へ。
// ・date（日本時間）を過ぎたら出さない（marche.js と同じ判定・?preview_date=YYYY-MM-DD で見本確認できる）。
// ・文字は marche.json の balloon.title / balloon.sub（無ければ badge から作る）。balloon.show を false にすると出さない。
// ・×で閉じると、同じタブの間は出さない（sessionStorage）。
// ・メニュー（#menu）が画面の真ん中あたりに見えている間は隠す。
// ・「視差効果を減らす」設定（prefers-reduced-motion）のときは動かさず右下に止める。
(function () {
  var KEY = 'polBalloonClosed';

  function todayJST() {
    if (window.polToday) return window.polToday(); // showfrom.js
    var m = location.search.match(/[?&]preview_date=(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
  }

  function closedBefore(date) {
    try { return sessionStorage.getItem(KEY) === date; } catch (e) { return false; }
  }

  function build(cfg) {
    var b = cfg.balloon || {};
    var md = cfg.date.slice(5).split('-'); // ["12","06"]
    var title = b.title || ((+md[0]) + '/' + (+md[1]) + ' マルシェ');
    var sub = b.sub || 'メニューを見る';
    var label = b.label || ((+md[0]) + '月' + (+md[1]) + '日のマルシェで販売する商品（メニュー）を見る');

    var wrap = document.createElement('div');
    wrap.className = 'pol-balloon';

    var a = document.createElement('a');
    a.className = 'pol-balloon__body';
    a.href = './#menu';
    a.setAttribute('aria-label', label);
    var t = document.createElement('span');
    t.className = 'pol-balloon__title';
    t.textContent = title;
    var s = document.createElement('span');
    s.className = 'pol-balloon__sub';
    s.textContent = sub;
    a.appendChild(t);
    a.appendChild(s);

    var str = document.createElement('span');
    str.className = 'pol-balloon__string';
    str.setAttribute('aria-hidden', 'true');

    var x = document.createElement('button');
    x.type = 'button';
    x.className = 'pol-balloon__close';
    x.setAttribute('aria-label', 'マルシェの風船を閉じる');
    x.textContent = '×';

    wrap.appendChild(a);
    wrap.appendChild(str);
    wrap.appendChild(x);
    return { wrap: wrap, close: x };
  }

  function start(cfg) {
    if (!cfg || !cfg.date) return;
    if (cfg.balloon && cfg.balloon.show === false) return;
    if (todayJST() > cfg.date) return; // 終わったマルシェは出さない
    if (!document.getElementById('menu')) return;
    if (closedBefore(cfg.date)) return;

    var parts = build(cfg);
    var el = parts.wrap;
    document.body.appendChild(el);

    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var running = true;
    var hovering = false;

    parts.close.addEventListener('click', function (e) {
      e.preventDefault();
      running = false;
      try { sessionStorage.setItem(KEY, cfg.date); } catch (err) {}
      el.parentNode && el.parentNode.removeChild(el);
    });
    el.addEventListener('mouseenter', function () { hovering = true; });
    el.addEventListener('mouseleave', function () { hovering = false; });

    // メニューが画面の真ん中に入っている間は隠す
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { el.classList.toggle('is-hidden', en.isIntersecting); });
      }, { rootMargin: '-35% 0px -35% 0px' });
      io.observe(document.getElementById('menu'));
    }

    if (reduce) { el.classList.add('is-still'); return; }

    // 漂う動き：ゆっくり進み（毎秒 25〜45px）、左右にふわっと揺れ、端で向きを変える。
    var W = el.offsetWidth, H = el.offsetHeight;
    function bounds() {
      var head = document.querySelector('.header');
      var top = (head ? head.offsetHeight : 60) + 8;
      return { minX: 6, minY: top, maxX: Math.max(6, window.innerWidth - W - 6), maxY: Math.max(top, window.innerHeight - H - 6) };
    }
    var bd = bounds();
    var px = bd.maxX * (0.6 + Math.random() * 0.3);
    var py = bd.maxY;                                  // 下から昇ってくる
    var speed = 25 + Math.random() * 20;               // px/秒（PC幅1280pxを横切るのに約30秒以上）
    var ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.2; // はじめは上向き
    var vx = Math.cos(ang) * speed, vy = Math.sin(ang) * speed;
    var phase = Math.random() * 6.28;
    var last = 0, turnAt = 0;

    window.addEventListener('resize', function () {
      W = el.offsetWidth; H = el.offsetHeight; bd = bounds();
      px = Math.min(Math.max(px, bd.minX), bd.maxX);
      py = Math.min(Math.max(py, bd.minY), bd.maxY);
    });

    function frame(now) {
      if (!running) return;
      var dt = last ? Math.min((now - last) / 1000, 0.25) : 0;
      last = now;
      var k = hovering ? 0.15 : 1; // マウスを乗せたらほぼ止まる＝押しやすく
      // ときどき少しだけ向きを変える（6〜12秒ごと）
      if (now > turnAt) {
        var a2 = Math.atan2(vy, vx) + (Math.random() - 0.5) * 1.4;
        var sp = 25 + Math.random() * 20;
        vx = Math.cos(a2) * sp; vy = Math.sin(a2) * sp;
        turnAt = now + 6000 + Math.random() * 6000;
      }
      phase += dt * 1.1;
      px += vx * dt * k;
      py += vy * dt * k;
      if (px < bd.minX) { px = bd.minX; vx = Math.abs(vx); }
      if (px > bd.maxX) { px = bd.maxX; vx = -Math.abs(vx); }
      if (py < bd.minY) { py = bd.minY; vy = Math.abs(vy); }
      if (py > bd.maxY) { py = bd.maxY; vy = -Math.abs(vy); }
      var sway = Math.sin(phase) * 14;          // 左右のふわふわ（±14px）
      var bob = Math.sin(phase * 0.7 + 1) * 5;  // 上下のゆらぎ（±5px）
      var tilt = Math.cos(phase) * 5;           // 傾き（±5度）
      var sx = Math.min(Math.max(px + sway, bd.minX), bd.maxX); // 揺れを足した後も画面の中に収める（12/4）
      el.style.transform = 'translate3d(' + sx.toFixed(1) + 'px,' + (py + bob).toFixed(1) + 'px,0) rotate(' + tilt.toFixed(2) + 'deg)';
      requestAnimationFrame(frame);
    }
    el.style.transform = 'translate3d(' + px + 'px,' + py + 'px,0)';
    requestAnimationFrame(frame);
  }

  function run() {
    fetch('marche.json?t=' + Date.now())
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(start)
      .catch(function () { /* 読めなければ風船を出さないだけ */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
