// お正月の見た目（2027-01-01〜01-05・日本時間）。期間外は何もしない＝自動で通常に戻る。
// 片付けるとき：index.html の newyear.js の1行と、このファイルを消すだけ。
// 見本の確認用：URL に ?preview_date=2027-01-06 を付けると、その日として表示する。
// 案の切り替え：<script data-plan="a">（控えめ）／ data-plan="b"（しっかり）
(function () {
  var START = Date.parse('2027-01-01T00:00:00+09:00');
  var END = Date.parse('2027-01-06T00:00:00+09:00'); // この瞬間から通常
  var script = document.currentScript;
  var plan = (script && script.getAttribute('data-plan')) || 'a';
  var preview = location.search.match(/[?&]preview_date=(\d{4}-\d{2}-\d{2})/);
  var nodes = [], timer = null, on = false;

  function now() { return preview ? Date.parse(preview[1] + 'T12:00:00+09:00') : Date.now(); }

  // 梅の花（自作SVG）
  function plum(fill) {
    var p = '';
    for (var i = 0; i < 5; i++) {
      var r = (i * 72 - 90) * Math.PI / 180;
      p += '<circle cx="' + (20 + 10 * Math.cos(r)).toFixed(1) + '" cy="' + (20 + 10 * Math.sin(r)).toFixed(1) + '" r="8.5" fill="' + fill + '"/>';
    }
    return '<svg viewBox="0 0 40 40" aria-hidden="true">' + p + '<circle cx="20" cy="20" r="4" fill="#E3B84B"/></svg>';
  }
  // 水引（紅白と金の結び・自作SVG）
  var MIZUHIKI = '<svg class="ny-mizuhiki" viewBox="0 0 160 30" aria-hidden="true" fill="none" stroke-width="2" stroke-linecap="round">'
    + '<path d="M4 15H62C76 15 84 3 92 7S90 24 80 22 68 15 80 15" stroke="#C8353B"/>'
    + '<path d="M156 15H98C84 15 76 3 68 7S70 24 80 22 92 15 80 15" stroke="#C9A45C"/></svg>';
  // 初日の出と未（ひつじ）（自作SVG）
  var SCENE = '<svg class="ny-scene" viewBox="0 0 220 96" aria-hidden="true">'
    + '<circle cx="110" cy="70" r="46" fill="#D9423A"/>'
    + '<g stroke="#E3B84B" stroke-width="2" stroke-linecap="round"><path d="M110 4v12M62 22l8 9M158 22l-8 9M38 58l13 3M182 58l-13 3"/></g>'
    + '<path d="M0 96Q40 58 82 80T160 76Q192 66 220 86V96Z" fill="#FFF8EA"/>'
    + '<g transform="translate(84 48)">'
    + '<g stroke="#5B4636" stroke-width="4" stroke-linecap="round"><path d="M14 30v12M24 32v11M36 32v11M44 30v12"/></g>'
    + '<g fill="#fff" stroke="#C9A45C" stroke-width="1.5"><circle cx="16" cy="18" r="11"/><circle cx="28" cy="13" r="12"/><circle cx="41" cy="18" r="11"/><circle cx="36" cy="27" r="11"/><circle cx="21" cy="27" r="11"/></g>'
    + '<circle cx="29" cy="21" r="13" fill="#fff"/>'
    + '<ellipse cx="8" cy="18" rx="9" ry="11" fill="#F1DCC0"/>'
    + '<path d="M9 8C19 2 23 16 13 17" fill="none" stroke="#B08D57" stroke-width="3" stroke-linecap="round"/>'
    + '<circle cx="4.5" cy="17" r="1.6" fill="#3d2f25"/><circle cx="11" cy="17" r="1.6" fill="#3d2f25"/>'
    + '</g></svg>';

  var SEIGAIHA = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='30' fill='none' stroke='%23C9A45C' stroke-opacity='.22'%3E%3Cg%3E%3Ccircle cx='0' cy='30' r='28'/%3E%3Ccircle cx='0' cy='30' r='19'/%3E%3Ccircle cx='0' cy='30' r='10'/%3E%3Ccircle cx='60' cy='30' r='28'/%3E%3Ccircle cx='60' cy='30' r='19'/%3E%3Ccircle cx='60' cy='30' r='10'/%3E%3Ccircle cx='30' cy='15' r='28'/%3E%3Ccircle cx='30' cy='15' r='19'/%3E%3Ccircle cx='30' cy='15' r='10'/%3E%3C/g%3E%3C/svg%3E\")";

  var CSS_COMMON = ''
    + 'html.ny .hero{height:auto;min-height:100vh;padding-top:var(--ny-top,180px);padding-bottom:90px;}'
    + '.ny-panel{position:absolute;left:0;right:0;top:var(--ny-head,80px);z-index:3;pointer-events:none;text-align:center;font-family:"Noto Serif JP",serif;}'
    + '.ny-panel p{margin:0;}.ny-greet{font-weight:700;letter-spacing:.08em;white-space:nowrap;}'
    + '.ny-sub{font-size:.85rem;letter-spacing:.06em;}.ny-mizuhiki{display:block;width:130px;height:24px;margin:0 auto;}';

  var CSS_A = ''
    + '.ny-panel{background:rgba(255,251,242,.95);color:#8F2C2E;padding:10px 12px 12px;border-top:3px solid #C8353B;border-bottom:1px solid #C9A45C;}'
    + '.ny-greet{font-size:clamp(1.05rem,5vw,1.5rem);}';

  var CSS_B = ''
    + 'html.ny{--color-primary:#9B2D30;--color-accent:#C9A45C;}'
    + 'html.ny .header{background:rgba(255,249,237,.95);border-top:4px solid #9B2D30;border-bottom:2px solid #C9A45C;}'
    + 'html.ny .section{background-color:rgba(255,249,237,.95);background-image:' + SEIGAIHA + ';}'
    + 'html.ny .section-subtitle::before,html.ny .section-subtitle::after{content:"\\273F";color:#C9A45C;margin:0 .6em;font-style:normal;}'
    + 'html.ny .footer{background:#7E2326;color:#FFF3DA;border-top:3px solid #C9A45C;}html.ny .footer p{color:#FFF3DA;}'
    + 'html.ny .hero-overlay{background:linear-gradient(rgba(90,12,18,.55),rgba(0,0,0,.28) 60%,rgba(90,12,18,.5));}'
    + 'html.ny .hero .btn-primary{border:2px solid #C9A45C;}html.ny .hero .btn-primary:hover{color:#fff;}'
    + '.ny-panel{top:calc(var(--ny-head,80px) + 14px);left:50%;right:auto;transform:translateX(-50%);width:min(92%,460px);'
    + 'background:linear-gradient(#A8282E,#8A1F25);color:#FFF3DA;border:2px solid #C9A45C;outline:1px solid #C9A45C;outline-offset:4px;border-radius:6px;padding:10px 12px 14px;box-shadow:0 10px 30px rgba(0,0,0,.25);}'
    + '.ny-scene{display:block;width:170px;height:74px;margin:0 auto 6px;}.ny-greet{font-size:clamp(.95rem,4.8vw,1.65rem);}'
    + '.ny-panel>svg.ny-plum{position:absolute;width:38px;height:38px;}.ny-p1{left:8px;top:8px;}.ny-p2{right:8px;top:8px;}'
    + '.ny-petals{position:absolute;inset:0;overflow:hidden;z-index:1;pointer-events:none;}'
    + '.ny-petals span{position:absolute;top:-30px;display:block;opacity:.85;animation:ny-fall linear infinite;}.ny-petals svg{width:100%;height:100%;}'
    + '@keyframes ny-fall{0%{transform:translate(0,0) rotate(0)}100%{transform:translate(40px,110vh) rotate(320deg)}}'
    + '@media (prefers-reduced-motion:reduce){.ny-petals{display:none;}}';

  function add(parent, el) { parent.appendChild(el); nodes.push(el); return el; }
  function el(tag, cls, html) { var e = document.createElement(tag); e.className = cls; if (html) e.innerHTML = html; return e; }

  var panel = null;
  function fit() {
    if (!panel) return;
    var head = document.querySelector('.header');
    var h = head ? head.offsetHeight : 80;
    var root = document.documentElement.style;
    root.setProperty('--ny-head', h + 'px');
    root.setProperty('--ny-top', (h + panel.offsetHeight + (plan === 'b' ? 40 : 20)) + 'px');
  }

  function show() {
    var hero = document.getElementById('hero');
    if (on || !hero) return;
    on = true;
    document.documentElement.classList.add('ny');
    add(document.head, el('style', '', '')).textContent = CSS_COMMON + (plan === 'b' ? CSS_B : CSS_A);
    var text = '<p class="ny-greet">あけましておめでとうございます</p><p class="ny-sub">本年も POL をよろしくお願いいたします</p>';
    panel = add(hero, el('div', 'ny-panel', plan === 'b'
      ? plum('#FFF3DA').replace('<svg ', '<svg class="ny-plum ny-p1" ') + plum('#F2A7B5').replace('<svg ', '<svg class="ny-plum ny-p2" ') + SCENE + text + MIZUHIKI
      : MIZUHIKI + text));
    if (plan === 'b') {
      var petals = add(hero, el('div', 'ny-petals'));
      petals.setAttribute('aria-hidden', 'true');
      for (var i = 0; i < 12; i++) {
        var s = el('span', '', plum(i % 3 ? '#F2A7B5' : '#FFF3DA'));
        var size = 12 + (i * 7) % 13;
        s.style.cssText = 'left:' + ((i * 83 + 5) % 96) + '%;width:' + size + 'px;height:' + size + 'px;animation-duration:' + (9 + i % 5 * 2) + 's;animation-delay:-' + (i * 1.7).toFixed(1) + 's';
        petals.appendChild(s);
      }
    }
    fit();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    window.addEventListener('resize', fit);
  }

  function hide() {
    if (!on) return;
    on = false;
    window.removeEventListener('resize', fit);
    nodes.forEach(function (n) { n.remove(); });
    nodes = []; panel = null;
    var root = document.documentElement;
    root.classList.remove('ny');
    root.style.removeProperty('--ny-head');
    root.style.removeProperty('--ny-top');
  }

  function check() {
    clearTimeout(timer);
    var t = now();
    if (t >= START && t < END) {
      show();
      if (!preview) timer = setTimeout(check, END - t + 500); // 開きっぱなしでも0時に戻る
    } else {
      hide();
    }
  }

  function init() {
    check();
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
