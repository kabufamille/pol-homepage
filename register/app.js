/* polレジ（Web版）
 * 旧 ~/dev/POLRegister（SwiftUI）の仕様を引き継ぐ。
 * 税なし（合計＝小計の単純合算−値引き）。撮る→確認→お会計 の3手。認識は提案で、確定は人。
 * 保存：商品・設定・送信待ち＝localStorage／見本写真・取引・入出金＝IndexedDB。
 * http（MacのLAN）で開いた時は service worker・画面スリープ止めを使わない。カメラは input capture。
 */
'use strict';

// ===== 定数 =====
const SHOP = 'pol';
const CATS = [
  { id: 'bread', label: 'パン', sym: '🥖' },
  { id: 'yaki', label: '焼き菓子', sym: '🍪' },
  { id: 'cake', label: 'ケーキ', sym: '🍰' },
];
const CAT = Object.fromEntries(CATS.map(c => [c.id, c]));
const METHODS = { cash: '現金', card: 'カード', qr: 'QR・電子マネー' };
const LS = { products: 'pol.products', settings: 'pol.settings', queue: 'pol.sendQueue', staff: 'pol.currentStaff', sort: 'pol.sort', seq: 'pol.seq', cart: 'pol.cart', trial: 'pol.trialQueue', moved: 'pol.trialMoved', trialIds: 'pol.trialIds', live: 'pol.live', seedPhotos: 'pol.seedPhotos' };
const DENOMS = [10000, 5000, 1000, 500, 100, 50, 10, 5, 1];
const SEED_URL = 'data/products.seed.json';
// 受け口（GAS）のURLは秘密ではない（合言葉が合わないと何も受け付けない）
const GAS_ID = 'AKfycbyyDeRb_m6ndLzvEbk1Dfn8YnPODL3KRmy-5YRpsKfqXUkm0jUknFFRllUsjBRbBedMLg';
const GAS_URL = `https://script.google.com/macros/s/${GAS_ID}/exec`;
const SHARED_TOKEN_KEY = 'polcam_token';   // ポルアプリの入口とポルカメラが使う合言葉
const BAD_TOKEN = '合言葉がちがいます';

// ===== 小道具 =====
const $ = s => document.querySelector(s);
const yen = n => (n < 0 ? '−¥' : '¥') + Math.abs(Math.round(n)).toLocaleString('ja-JP');
function uid() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }
let toastTimer;
function toast(msg, ms = 2500) {
  const t = $('#toast'); t.textContent = msg; show(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => hide(t), ms);
}
// 消えると困る失敗は、押して閉じるまで上の帯に出したままにする
function showFail(msg) { $('#failText').textContent = msg; show($('#failBar')); }
// 失敗の文に英語を出さない。元の文はコンソールに残す
function failText(e, other = '電波がとどきません') {
  console.warn(e);
  return e && /[ぁ-んァ-ヶ一-龠]/.test(e.message) ? e.message : e && e.refused ? '受け口でエラーが出ました' : other;
}
function loadJSON(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } }
function saveJSON(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
const pad2 = n => String(n).padStart(2, '0');
function dayOf(d) { d = new Date(d); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function timeOf(d) { d = new Date(d); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
function dtText(d) { d = new Date(d); return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${timeOf(d)}`; }
function shiftDay(day, n) { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return dayOf(d); }
const today = () => dayOf(new Date());

// 量り売りの単位「100g」→ { base:100, suffix:'g' }
function parseUnit(u) {
  const m = String(u || '').trim().match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  return m ? { base: parseFloat(m[1]), suffix: m[2] || '' } : { base: 1, suffix: String(u || '') };
}
// 固定で値段0＝価格未設定。レジではその場で金額を入れる
const unpriced = p => p.priceType === 'fixed' && !(p.price > 0);
const ptype = p => unpriced(p) ? 'open' : p.priceType;
function priceText(p) {
  if (unpriced(p)) return '価格未設定';
  if (p.priceType === 'fixed') return yen(p.price);
  if (p.priceType === 'perUnit') return `${yen(p.price)}/${p.perUnit || '1'}`;
  return '金額入力';
}
// 値引き {type:'yen'|'pct', value} → 引く金額
function discAmount(base, d) {
  if (!d || !d.value) return 0;
  const a = d.type === 'pct' ? Math.round(base * d.value / 100) : d.value;
  return Math.max(0, Math.min(base, a));
}
const discText = d => d.type === 'pct' ? `${d.value}%引き` : `${yen(d.value)}引き`;

// ===== IndexedDB =====
const idb = {
  conn: null,   // 開いた接続（Promise）。同時に呼ばれても1本だけ開く
  open() {
    if (this.conn) return this.conn;
    const conn = new Promise((res, rej) => {
      const r = indexedDB.open('pol-register', 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos');
        if (!db.objectStoreNames.contains('sales')) db.createObjectStore('sales', { keyPath: 'id' }).createIndex('day', 'day');
        if (!db.objectStoreNames.contains('cash')) db.createObjectStore('cash', { keyPath: 'id' }).createIndex('day', 'day');
      };
      r.onsuccess = () => { r.result.onclose = () => this.forget(conn); res(r.result); };
      r.onerror = () => rej(r.error);
    });
    this.conn = conn;
    return conn;
  },
  // 切れた接続を手放す。ほかの処理が先に開き直した新しい接続は残す
  forget(conn) {
    if (this.conn === conn) this.conn = null;
    conn.then(db => db.close()).catch(() => { /* 開けていない・もう閉じている */ });
  },
  async once(conn, store, mode, fn) {
    const db = await conn;
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode); const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req ? req.result : undefined);
      // 失敗も途中の取り消しも、最後は必ず onabort に来る。返さないと会計のボタンが固まる
      t.onabort = () => rej(t.error || new Error('保存が途中で止まりました'));
    });
  },
  // iPhone・iPad はアプリを裏に回すと接続を切ることがある。失敗したら開き直して1回だけやり直す
  // （どれも同じIDへの読み書きなので、2回やっても記録は増えない）
  async run(store, mode, fn) {
    const conn = this.open();
    try { return await this.once(conn, store, mode, fn); }
    catch (e) {
      if (e && e.name === 'QuotaExceededError') throw e;
      this.forget(conn);
      const again = this.open();
      try { return await this.once(again, store, mode, fn); }
      catch (e2) { this.forget(again); throw e2; }
    }
  },
  get(store, key) { return this.run(store, 'readonly', st => st.get(key)); },
  put(store, v, key) { return this.run(store, 'readwrite', st => key === undefined ? st.put(v) : st.put(v, key)); },
  del(store, key) { return this.run(store, 'readwrite', st => st.delete(key)); },
  clear(store) { return this.run(store, 'readwrite', st => st.clear()); },
  all(store) { return this.run(store, 'readonly', st => st.getAll()); },
  byDay(store, day) { return this.run(store, 'readonly', st => st.index('day').getAll(day)); },
};
const photoCache = new Map();
async function getPhoto(id) {
  if (photoCache.has(id)) return photoCache.get(id);
  const v = await idb.get('photos', id).catch(() => null);
  if (v) photoCache.set(id, v);
  return v;
}

// ===== 画像を縮める =====
function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('画像を開けませんでした'));
    img.src = src;
  });
}
function imgToDataURL(img, maxSide, quality) {
  const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', quality);
}
async function shrink(file, maxSide, quality = 0.8) {
  const url = URL.createObjectURL(file);
  try { return imgToDataURL(await loadImage(url), maxSide, quality); } finally { URL.revokeObjectURL(url); }
}
const b64of = dataUrl => dataUrl.slice(dataUrl.indexOf(',') + 1);

// ===== 状態 =====
let products = loadJSON(LS.products, null);
let settings = Object.assign({ url: '', token: '', big: false, sendSamples: true, staff: [], footer: 'またのお越しをお待ちしております' }, loadJSON(LS.settings, {}));
let cart = [];          // {id, productId, qty, enteredQty, enteredAmount, options, confidence, recognized, discount}
let orderDiscount = null;
let undoStack = [];
let currentCat = 'bread';
let lastAddedId = null;
let sortMode = loadJSON(LS.sort, 'reg');   // reg=登録順 / pop=よく売れる順
let soldMode = false;
let labelMode = false;  // 材料を見る：押してもカートに入れない
let soldCounts = null;  // productId → 売れた数（全期間・取消を除く）。「よく売れる順」を使うまで数えない（売上がたまるほど開くのが遅くなるため）

const gasUrl = () => settings.url.trim() || GAS_URL;
// 試す合言葉の順。共通の合言葉は決まった受け口にだけ送る。切り替えの途中はレジに前に入れた物でも通す
let goodToken = '';
function gasTokens() {
  const shared = gasUrl().includes(`/${GAS_ID}/`) ? localStorage.getItem(SHARED_TOKEN_KEY) || '' : '';
  const list = [...new Set([shared, settings.token].filter(Boolean))];
  return list.includes(goodToken) ? [goodToken, ...list.filter(t => t !== goodToken)] : list;
}
// お試し＝合言葉もURLも一度も持ったことがない端末。一度でも持てば印を残し、消えても未送信にためる
function isTrial() {
  if (localStorage.getItem(LS.live)) return false;
  if (!localStorage.getItem(SHARED_TOKEN_KEY) && !settings.token && !settings.url.trim()) return true;
  localStorage.setItem(LS.live, '1');
  return false;
}
// お試しで作った会計は、後で取消・返品しても本物の売上に送らない
const isTrialSale = s => !!s.trial || loadJSON(LS.trialIds, []).includes(s.id);
function rememberTrial(ids) { if (ids.length) saveJSON(LS.trialIds, [...new Set(loadJSON(LS.trialIds, []).concat(ids))]); }
// お試しで作った記録は、あとで合言葉を入れても本物の売上に送らない（端末には残す）
function moveTrialQueue() {
  if (localStorage.getItem(LS.moved)) return;
  if (!settings.url.trim()) {
    const q = getQueue();
    rememberTrial(q.filter(x => x.type === 'sale').map(x => x.data.id));
    if (q.length) { saveJSON(LS.trial, loadJSON(LS.trial, []).concat(q)); saveJSON(LS.queue, []); }
  }
  localStorage.setItem(LS.moved, '1');
}
const prodById = id => products.find(p => p.id === id);
function saveProducts() { saveJSON(LS.products, products); }
const currentStaff = () => loadJSON(LS.staff, '');

// ===== 最初の商品（HPから拾った data/products.seed.json） =====
async function loadSeed() {
  const r = await fetch(SEED_URL, { cache: 'no-store' });
  if (!r.ok) throw new Error('最初の商品ファイルを読めませんでした');
  const data = await r.json();
  stopSeedPhotos();
  await idb.clear('photos').catch(() => {}); photoCache.clear();
  // 商品は先に出し、見本写真は後から裏で入れる。まだ入っていない写真は端末に覚えておき、途中で閉じても次に開いた時に続ける
  saveJSON(LS.seedPhotos, Object.fromEntries(data.products.filter(p => (p.photos || []).length).map(p => [p.id, p.photos.slice(0, 2)])));
  return data.products.map(p => normalizeProduct(Object.assign({}, p, { photoIds: [] })));
}
let seedRun = 0, seedJob = null;   // seedJob＝見本写真を入れている間の Promise
function stopSeedPhotos() { seedRun++; seedJob = null; localStorage.removeItem(LS.seedPhotos); }
function fillSeedPhotos() {
  const left = Object.entries(loadJSON(LS.seedPhotos, {}));
  if (!left.length) return;
  const run = ++seedRun, live = () => run === seedRun;   // 商品を入れ替えたら、前の分はやめる
  const one = async ([pid, srcs]) => {
    const ids = [];
    try {
      for (const src of srcs) {
        const res = await fetch(src);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const file = await res.blob();
        // assets/s/ の写真は、認識の見本用の大きさ（長辺384px）に縮めてある。大きい物が来た時だけここで縮める
        const v = file.type === 'image/jpeg' && file.size < 60000 ? await readAsDataURL(file) : await shrink(file, 384, 0.75);
        if (!live()) return;
        const id = uid(); await idb.put('photos', v, id); photoCache.set(id, v); ids.push(id);
      }
    } catch (e) { console.warn('見本写真を読めません（次に開いた時にもう一度）', srcs, e); return; }
    if (!live()) return;
    const p = prodById(pid);
    if (!p) for (const id of ids) { await idb.del('photos', id).catch(() => {}); photoCache.delete(id); }   // 途中で消された商品
    else {
      p.photoIds = p.photoIds.concat(ids).slice(0, 2); saveProducts();
      if (editing && editing.id === pid) { editing.photoIds = editing.photoIds.concat(ids).slice(0, 2); renderEditPhotos(); }   // 直している途中の商品
      for (const b of document.querySelectorAll('#grid .pbtn')) {   // 出ている商品の絵だけ入れ替える（並びは動かさない）
        const sym = b.dataset.id === pid && b.querySelector('.sym');
        if (sym) { const img = new Image(); img.alt = ''; img.src = photoCache.get(ids[0]); sym.replaceWith(img); }
      }
    }
    const rest = loadJSON(LS.seedPhotos, {}); delete rest[pid]; saveJSON(LS.seedPhotos, rest);
  };
  const next = async () => { while (live() && left.length) await one(left.shift()); };
  const job = Promise.all(Array.from({ length: 6 }, next)).then(() => { if (seedJob === job) seedJob = null; });
  seedJob = job;
}
const readAsDataURL = file => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(file);
});
function normalizeProduct(p) {
  return {
    id: p.id || uid(), name: String(p.name), category: CAT[p.category] ? p.category : 'yaki',
    priceType: ['fixed', 'perUnit', 'open'].includes(p.priceType) ? p.priceType : 'fixed',
    price: Number(p.price) || 0, priceSource: p.priceSource || '', unit: p.unit || '個', perUnit: p.perUnit || '',
    desc: p.desc || '', options: Array.isArray(p.options) ? p.options : [], hidden: !!p.hidden, soldOut: !!p.soldOut,
    photoIds: Array.isArray(p.photoIds) ? p.photoIds.slice(0, 2) : [],
  };
}

// ===== カートの計算 =====
function lineBase(l) {
  const p = prodById(l.productId); if (!p) return 0;
  const t = ptype(p);
  if (t === 'fixed') return p.price * l.qty;
  if (t === 'perUnit') return l.enteredQty == null ? 0 : Math.round(p.price * l.enteredQty / parseUnit(p.perUnit).base);
  return l.enteredAmount ?? 0;
}
const lineDisc = l => discAmount(lineBase(l), l.discount);
const lineSubtotal = l => lineBase(l) - lineDisc(l);
function needsInput(l) {
  const p = prodById(l.productId); if (!p) return false;
  const t = ptype(p);
  return (t === 'perUnit' && l.enteredQty == null) || (t === 'open' && l.enteredAmount == null);
}
const cartSubtotal = () => cart.reduce((s, l) => s + lineSubtotal(l), 0);
const orderDiscAmt = () => discAmount(cartSubtotal(), orderDiscount);
const cartTotal = () => cartSubtotal() - orderDiscAmt();
const cartCount = () => cart.reduce((s, l) => s + l.qty, 0);

function snapshot() { undoStack.push(JSON.stringify({ cart, orderDiscount })); if (undoStack.length > 30) undoStack.shift(); }
function undo() { if (!undoStack.length) return; const s = JSON.parse(undoStack.pop()); cart = s.cart; orderDiscount = s.orderDiscount; renderCart(); }
// 登録から消えた商品の行は、名前も値段も出せないので外す
function dropMissing() { cart = cart.filter(l => prodById(l.productId)); }

function addProduct(p, { confidence = 1, recognized = false, qty = 1 } = {}) {
  if (ptype(p) === 'fixed') {
    const same = cart.find(l => l.productId === p.id && !l.options.length && !l.discount);
    if (same) { same.qty += qty; lastAddedId = same.id; return same; }
  }
  const l = { id: uid(), productId: p.id, qty: ptype(p) === 'fixed' ? qty : 1, enteredQty: null, enteredAmount: null, options: [], confidence, recognized, discount: null };
  cart.push(l); lastAddedId = l.id; return l;
}

// ===== 描画：カテゴリとグリッド =====
function renderTabs() {
  const q = $('#search').value.trim();
  $('#catTabs').innerHTML = CATS.map(c =>
    `<button class="tab ${c.id === currentCat && !q ? 'on' : ''}" data-cat="${c.id}">${c.sym} ${c.label}</button>`).join('');
}
function productButton(p, { counts = false } = {}) {
  const n = (soldCounts && soldCounts[p.id]) || 0;
  return `<button class="pbtn ${p.category} ${p.soldOut ? 'soldout' : ''}" data-id="${esc(p.id)}">
    ${p.soldOut ? '<span class="soldtag">品切れ</span>' : ''}
    ${counts && n ? `<span class="cnt">${n}</span>` : ''}
    ${p.photoIds && p.photoIds[0] ? `<img data-photo="${esc(p.photoIds[0])}" alt="">` : `<span class="sym">${CAT[p.category]?.sym || ''}</span>`}
    <span class="nm">${esc(p.name)}</span>${labelMode && labels ? `<span class="lbltag ${labelFor(p) ? '' : 'none'}">${labelFor(p) ? '材料あり' : '材料なし'}</span>` : ''}<span class="pr ${unpriced(p) ? 'unset' : ''}">${esc(priceText(p))}</span></button>`;
}
async function fillPhotos(root) {
  for (const img of root.querySelectorAll('img[data-photo]')) {
    const v = await getPhoto(img.dataset.photo); if (v) img.src = v; else img.remove();
  }
}
const norm = s => String(s || '').normalize('NFKC').replace(/\s/g, '').toLowerCase();
function gridProducts() {
  const q = norm($('#search').value);
  let list = products.filter(p => !p.hidden && (q ? norm(p.name).includes(q) || norm(p.desc).includes(q) : p.category === currentCat));
  if (sortMode === 'pop' && soldCounts) list = list.slice().sort((a, b) => (soldCounts[b.id] || 0) - (soldCounts[a.id] || 0));
  return list;
}
let countJob = null, countAgain = false;
function countSold() {
  if (soldCounts || countJob) return countJob;
  countJob = (async () => {
    let c;
    do {   // 数えている間に会計・取消があったら、数え直す
      countAgain = false; c = {};
      for (const s of await idb.all('sales')) if (s.status === 'ok' && s.kind === 'sale') for (const it of s.items) c[it.productId] = (c[it.productId] || 0) + it.qty;
    } while (countAgain);
    soldCounts = c;
  })().catch(e => console.warn('売れた数を数えられません', e)).finally(() => { countJob = null; });
  return countJob;
}
function addSold(items, sign) {
  if (countJob) countAgain = true;
  if (soldCounts) for (const it of items) soldCounts[it.productId] = Math.max(0, (soldCounts[it.productId] || 0) + sign * it.qty);
}
function renderGrid() {
  renderTabs();
  const list = gridProducts();
  $('#grid').innerHTML = list.length ? list.map(p => productButton(p, { counts: sortMode === 'pop' })).join('')
    : `<div class="empty">${$('#search').value.trim() ? '見つかりません。' : 'このカテゴリの商品はまだありません。「商品」から足せます。'}</div>`;
  $('#btnSort').textContent = sortMode === 'pop' ? 'よく売れる順' : '登録順';
  fillPhotos($('#grid'));
}

// ===== おかいものを端末に残す（画面を移っても消えないように） =====
let cartId = null;   // 会計の番号にも使う。同じおかいものを2回会計しないため
function persistCart() {
  try {
    if (!cart.length) { cartId = null; localStorage.removeItem(LS.cart); return; }
    if (!cartId) cartId = uid();
    saveJSON(LS.cart, { id: cartId, day: today(), cart, orderDiscount });
  } catch (e) { console.warn('おかいものを残せません', e); }
}
// 会計まで済んでいたら戻さない。送信待ちに入る前に閉じた分は入れ直す（GASは同じ会計IDを二重に書かない）
async function alreadyPaid(id) {
  const s = await idb.get('sales', id).catch(() => null);
  if (!s) return false;
  if (s.status === 'ok' && !getQueue().some(q => q.type === 'sale' && q.data.id === id)) enqueue('sale', s, isTrialSale(s));
  return true;
}
async function restoreCart() {
  const saved = loadJSON(LS.cart, null);
  if (!saved || !Array.isArray(saved.cart)) return;
  const lines = saved.cart.filter(l => prodById(l.productId));
  if (!lines.length || await alreadyPaid(saved.id)) return;
  if (saved.day !== today() && !(await ask('前の日のおかいもの', `${saved.day} のおかいものが会計されずに残っています。続けますか？`, { yes: '続ける', no: '消す' }))) return;
  cart = lines; orderDiscount = saved.orderDiscount || null; cartId = saved.id;
  toast('前のおかいものを戻しました', 3500);
}

// ===== 描画：カート =====
function renderCart() {
  const ul = $('#cart');
  dropMissing();
  if (!cart.length) {
    ul.innerHTML = '<li class="empty">まだ何もありません。<br>写真を撮るか、商品を押してください。</li>';
    orderDiscount = null;
  } else {
    ul.innerHTML = cart.map(l => {
      const p = prodById(l.productId); if (!p) return '';
      const t = ptype(p);
      let detail = '';
      if (t === 'fixed') detail = `${yen(p.price)} × ${l.qty}`;
      else if (t === 'perUnit') detail = l.enteredQty == null ? '<span class="need">量を入れてください</span>' : `${l.enteredQty}${esc(parseUnit(p.perUnit).suffix)}（${esc(priceText(p))}）`;
      else detail = l.enteredAmount == null ? `<span class="need">${unpriced(p) ? '価格未設定：' : ''}金額を入れてください</span>` : (unpriced(p) ? '価格未設定・金額入力' : '金額入力');
      if (l.discount) detail += ` <span class="disc">${discText(l.discount)}（−${yen(lineDisc(l)).slice(1)}）</span>`;
      const opts = (p.options || []).map(o => `<button class="opt ${l.options.includes(o) ? 'on' : ''}" data-act="opt" data-opt="${esc(o)}">${esc(o)}</button>`).join('');
      const ctrls = t === 'fixed'
        ? `<button class="qbtn" data-act="dec" aria-label="ひとつ減らす">−</button><span class="qty">${l.qty}</span><button class="qbtn" data-act="inc" aria-label="ひとつ増やす">＋</button>`
        : `<button class="qbtn del plain" data-act="input">${t === 'perUnit' ? '量を入れる' : '金額を入れる'}</button>`;
      return `<li data-id="${l.id}" class="${l.id === lastAddedId ? 'new' : ''}">
        <div class="nm">${CAT[p.category]?.sym || ''} ${esc(p.name)}<small>${detail}</small></div>
        <div class="sub">${needsInput(l) ? '—' : yen(lineSubtotal(l))}</div>
        <div class="ctrls">${ctrls}<span class="spacer"></span>${opts}<button class="qbtn del good" data-act="disc">値引き</button><button class="qbtn del" data-act="del">削除</button></div></li>`;
    }).join('');
    const nl = ul.querySelector('li.new'); if (nl && !matchMedia('(max-width: 600px)').matches) nl.scrollIntoView({ block: 'nearest' });
  }
  lastAddedId = null;
  persistCart();
  $('#sumRows').innerHTML = orderDiscount && cart.length
    ? `<div><span>小計</span><span>${yen(cartSubtotal())}</span></div><div class="disc"><span>全体の値引き（${discText(orderDiscount)}）</span><span>−${yen(orderDiscAmt()).slice(1)}</span></div>` : '';
  $('#total').textContent = yen(cartTotal());
  $('#count').textContent = cart.length ? `${cartCount()}点` : '';
  $('#btnPay').disabled = !cart.length || cart.some(needsInput);
  $('#btnPay').textContent = cart.some(needsInput) ? '量・金額を入れてください' : 'お会計へ';
  $('#btnUndo').disabled = !undoStack.length;
  $('#btnOrderDisc').disabled = !cart.length;
  setStep(cart.length ? 3 : 1);
}
function setStep(n) { [1, 2, 3].forEach(i => $('#step' + i).classList.toggle('on', i === n)); }

// ===== 数字入力（量り売り・金額・値引き・預かり・入出金） =====
let padResolve = null, padStr = '', padMode = null, padZero = false, padFresh = false;   // padFresh＝前の数字が出ていて、まだ何も押していない
function askNumber(title, hint, initial, { discount = false, allowClear = false, zero = false } = {}) {
  padZero = zero;   // 0円も入れてよい所
  padStr = initial ? String(initial) : ''; padFresh = true;
  padMode = discount ? (discount.type || 'yen') : null;
  $('#padTitle').textContent = title; $('#padHint').textContent = hint;
  $('#padModes').classList.toggle('hidden', !discount);
  document.querySelectorAll('#padModes .seg').forEach(b => b.classList.toggle('on', b.dataset.mode === padMode));
  $('#padClear').classList.toggle('hidden', !allowClear);
  renderPad(); show($('#padModal'));
  return new Promise(r => { padResolve = r; });
}
function renderPad() { $('#padValue').textContent = padMode === 'pct' ? `${padStr || '0'} %` : (padStr || '0'); }
function closePad(v) { hide($('#padModal')); const r = padResolve; padResolve = null; if (r) r(v); }
function buildKeypad() {
  const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', '消す'];
  $('#keypad').innerHTML = keys.map(k => `<button data-k="${k}">${k}</button>`).join('');
  $('#keypad').addEventListener('click', e => {
    const k = e.target.dataset.k; if (!k) return;
    // 開いて最初に押した数字は、前の数字と置き換える（300→「450」が 300450 にならないように）
    if (padFresh && k !== '消す') padStr = '';
    padFresh = false;
    if (k === '消す') padStr = padStr.slice(0, -1);
    else if (padStr.length < 7) padStr = (padStr + k).replace(/^0+(?=\d)/, '');
    renderPad();
  });
  $('#padModes').addEventListener('click', e => {
    const b = e.target.closest('.seg'); if (!b) return; padMode = b.dataset.mode;
    document.querySelectorAll('#padModes .seg').forEach(x => x.classList.toggle('on', x === b)); renderPad();
  });
  $('#padCancel').onclick = () => closePad(undefined);
  $('#padClear').onclick = () => closePad(null);
  $('#padOk').onclick = async () => {
    const n = parseInt(padStr || '0', 10);
    if (padMode) {
      if (padMode === 'pct' && n > 100) { toast('100%までです'); return; }
      closePad(n > 0 ? { type: padMode, value: n } : null);
    } else if (n > 0) closePad(n);
    else if (!padZero) toast('0より大きい数を入れてください');
    else if (await ask('0円です', '0円のまま入れますか？', { yes: '0円で入れる', no: '直す' })) closePad(0);
  };
}

// ===== たずねる（自前の確認画面：大きな文字・iPadのホーム画面でも同じ見た目） =====
let askResolve = null, askReason = null;
function ask(title, text, { yes = 'はい', no = 'やめる', reasons = null } = {}) {
  $('#askTitle').textContent = title; $('#askText').textContent = text || '';
  $('#askYes').textContent = yes;
  $('#askNo').textContent = no;
  askReason = null;
  const box = $('#askReasons');
  if (reasons) {
    box.innerHTML = reasons.map(r => `<button data-r="${esc(r)}">${esc(r)}</button>`).join(''); show(box);
    $('#askYes').disabled = true;
  } else { hide(box); $('#askYes').disabled = false; }
  show($('#askModal'));
  return new Promise(r => { askResolve = r; });
}
function closeAsk(v) { hide($('#askModal')); const r = askResolve; askResolve = null; if (r) r(v); }

async function inputForLine(l) {
  const p = prodById(l.productId); if (!p) return;
  const t = ptype(p);
  if (t === 'perUnit') {
    const u = parseUnit(p.perUnit);
    const v = await askNumber(p.name, `量を入れてください（${u.suffix || '数'}）。${priceText(p)}`, l.enteredQty);
    if (v != null) { snapshot(); l.enteredQty = v; }
  } else if (t === 'open') {
    const v = await askNumber(p.name, unpriced(p) ? '価格未設定の商品です。金額を入れてください（円）' : '金額を入れてください（円）', l.enteredAmount, { zero: true });
    if (v != null) { snapshot(); l.enteredAmount = v; }
  }
  renderCart();
}

// ===== グリッドを押した =====
async function onProductTap(p, btn) {
  if (labelMode) { openLabel(p); return; }
  if (soldMode) {
    p.soldOut = !p.soldOut; saveProducts(); renderGrid();
    toast(p.soldOut ? `「${p.name}」を品切れにしました` : `「${p.name}」をありにもどしました`);
    return;
  }
  if (p.soldOut && !(await ask('品切れの商品です', `「${p.name}」は品切れになっています。カートに入れますか？`, { yes: '入れる' }))) return;
  snapshot();
  const l = addProduct(p);
  if (btn) { btn.classList.remove('flash'); void btn.offsetWidth; btn.classList.add('flash'); }
  renderCart();
  if (ptype(p) !== 'fixed') await inputForLine(l);
}

// ===== 材料・アレルギー（data/labels.json は食品表示ラベルのtxtから作った写し） =====
let labels = null, labelsMade = '';
async function loadLabels() {
  try {
    const r = await fetch('data/labels.json');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    labels = new Map(data.items.flatMap(i => i.names.map(n => [norm(n), i])));
    labelsMade = data.made;
  } catch (e) { console.warn('材料の表示を読めません', e); }
}
// 名前がぴったり同じ時だけ出す（似た名前の別の商品の材料を見せない）
const labelFor = p => (labels && labels.get(norm(p.name))) || null;
async function openLabel(p) {
  if (!labels) await loadLabels();
  const l = labelFor(p);
  $('#lbName').textContent = p.name;
  $('#lbBody').innerHTML = l
    ? `<h3>アレルギー（ふくむもの）</h3><p class="allergens">${l.allergens.map(a => `<span>${esc(a)}</span>`).join('')}</p>
       <h3>原材料名</h3><p class="ing">${esc(l.ingredients)}</p><p class="hint">食品表示ラベルの写し（${esc(labelsMade)}）。商品のラベルとちがう時はラベルが正しいです。</p>`
    : `<p class="nolabel">${labels ? 'この商品の表示は、レジに入っていません。' : '表示を読めませんでした。'}<br><b>「アレルギーなし」ではありません。</b>商品のラベルで確かめてください。</p>`;
  show($('#labelModal'));
}
function setLabelMode(on) {
  labelMode = on;
  if (on) { soldMode = false; hide($('#soldModeBar')); }
  $('#labelModeBar').classList.toggle('hidden', !on);
  renderGrid();
}

// ===== お会計 =====
let received = null, payMethod = 'cash', lastSale = null;
// 合計より多い「キリのよい額」を小さい順に。50・100・500・1000・5000・10000円単位の切り上げ（多くて6つ）
function presetsFor(total) { return [...new Set([50, 100, 500, 1000, 5000, 10000].map(u => (Math.floor(total / u) + 1) * u))]; }
function openPay() {
  if (!cart.length || cart.some(needsInput)) return;
  const total = cartTotal();
  received = null; payMethod = 'cash';
  $('#payTotal').textContent = yen(total);
  $('#presets').innerHTML = `<button class="preset" data-v="${total}">ちょうど<small>${yen(total)}</small></button>` +
    presetsFor(total).map(v => `<button class="preset" data-v="${v}">${yen(v)}</button>`).join('') +
    `<button class="preset" data-v="other">ほかの金額</button>`;
  setMethod('cash');
  show($('#payView')); hide($('#doneView')); show($('#payModal'));
}
function setMethod(m) {
  payMethod = m;
  document.querySelectorAll('.method').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  const cash = m === 'cash';
  $('#cashArea').classList.toggle('hidden', !cash);
  $('#cashlessHint').classList.toggle('hidden', cash);
  if (!cash) received = cartTotal(); else received = null;
  document.querySelectorAll('.preset').forEach(b => b.classList.remove('on'));
  hide($('#changePreview'));
  $('#payOk').disabled = cash;
}
async function choosePreset(btn) {
  let v = btn.dataset.v;
  if (v === 'other') {
    const n = await askNumber('おあずかり', 'お客さまから受け取った金額（円）');
    if (n == null) return;
    if (n < cartTotal()) { toast('合計より少ない金額です'); return; }
    v = n;
  }
  received = Number(v);
  document.querySelectorAll('.preset').forEach(b => b.classList.toggle('on', b === btn));
  $('#changeValue').textContent = yen(received - cartTotal());
  show($('#changePreview')); $('#payOk').disabled = false;
}
function nextSeq(day) {
  const s = loadJSON(LS.seq, {}); s[day] = (s[day] || 0) + 1;
  for (const k of Object.keys(s)) if (k < shiftDay(day, -7)) delete s[k];
  saveJSON(LS.seq, s); return s[day];
}
function saleItemsFromCart() {
  return cart.map(l => {
    const p = prodById(l.productId);
    return {
      productId: p.id, name: p.name, category: CAT[p.category]?.label || p.category, priceType: ptype(p),
      qty: l.qty, unitPrice: ptype(p) === 'fixed' ? p.price : null,
      enteredQty: l.enteredQty, perUnit: p.perUnit || '', base: lineBase(l),
      discount: l.discount, discountAmt: lineDisc(l), amount: lineSubtotal(l),
      options: l.options, source: l.recognized ? '写真' : '手',
    };
  });
}
async function confirmPay() {
  if (received == null) return;
  $('#payOk').disabled = true;
  persistCart();
  if (cartId && await alreadyPaid(cartId)) {   // 別の画面で会計済み
    cart = []; orderDiscount = null; undoStack = []; renderCart(); hide($('#payModal'));
    toast('このおかいものは会計済みです。「履歴」で確かめてください。', 5000); return;
  }
  const now = new Date(), day = dayOf(now), total = cartTotal();
  const sale = {
    id: cartId || uid(), kind: 'sale', no: nextSeq(day), day, datetime: now.toISOString(),
    staff: currentStaff(), payMethod, items: saleItemsFromCart(),
    subtotal: cartSubtotal(), orderDiscount, orderDiscountAmt: orderDiscAmt(), total,
    received, change: received - total, count: cartCount(), status: 'ok',
  };
  if (isTrial()) sale.trial = true;
  try { await idb.put('sales', sale); } catch (e) { console.warn('会計を保存できません', e); toast('保存できません。アプリを開き直してください（おかいものは残っています）', 8000); $('#payOk').disabled = false; return; }
  enqueue('sale', sale, sale.trial);
  addSold(sale.items, 1);
  lastSale = sale;
  $('#doneLabel').textContent = payMethod === 'cash' ? 'おつり' : METHODS[payMethod];
  $('#doneChange').textContent = payMethod === 'cash' ? yen(sale.change) : yen(total);
  $('#doneSub').textContent = `No.${sale.no} ・ お買い上げ ${sale.count}点 ・ ${yen(total)}`;
  hide($('#payView')); show($('#doneView'));
  cart = []; orderDiscount = null; undoStack = []; renderCart();
  if (sortMode === 'pop') renderGrid();
  flushQueue();
}

// ===== レシート =====
function receiptHTML(s, { reprint = false } = {}) {
  const lines = s.items.map(it => {
    const qtyText = it.priceType === 'perUnit' ? `${it.enteredQty}${parseUnit(it.perUnit).suffix}` : (it.unitPrice != null ? `${yen(it.unitPrice)} × ${Math.abs(it.qty)}` : '');
    return `<div class="l"><span>${esc(it.name)}</span><span>${yen(it.base)}</span></div>` +
      (qtyText ? `<div class="sm">${esc(qtyText)}</div>` : '') +
      (it.options && it.options.length ? `<div class="sm">${esc(it.options.join('・'))}</div>` : '') +
      (it.discountAmt ? `<div class="l sm"><span>${esc(discText(it.discount))}</span><span>−${yen(Math.abs(it.discountAmt)).slice(1)}</span></div>` : '');
  }).join('');
  const isRefund = s.kind === 'refund';
  return `<h1>${SHOP}</h1>
    <div class="c">${isRefund ? '返品' : 'お買い上げ明細'}</div>
    ${s.status === 'void' ? '<div class="stamp">取消</div>' : ''}${s.status === 'refunded' ? '<div class="stamp">返品済み</div>' : ''}
    ${reprint ? '<div class="c sm">（再発行）</div>' : ''}
    <div class="l"><span>${dtText(s.datetime)}</span><span>No.${s.no}</span></div>
    ${s.staff ? `<div>担当：${esc(s.staff)}</div>` : ''}
    <hr>${lines}<hr>
    ${s.orderDiscountAmt ? `<div class="l"><span>小計</span><span>${yen(s.subtotal)}</span></div><div class="l"><span>${esc(discText(s.orderDiscount))}</span><span>−${yen(Math.abs(s.orderDiscountAmt)).slice(1)}</span></div>` : ''}
    <div class="l big"><span>合計</span><span>${yen(s.total)}</span></div>
    <div class="l"><span>点数</span><span>${Math.abs(s.count)}点</span></div>
    <div class="l"><span>${esc(METHODS[s.payMethod] || s.payMethod)}${isRefund ? 'で返金' : ''}</span><span>${yen(isRefund ? -s.total : s.received)}</span></div>
    ${s.payMethod === 'cash' && !isRefund ? `<div class="l"><span>おつり</span><span>${yen(s.change)}</span></div>` : ''}
    ${isRefund && s.reason ? `<div>理由：${esc(s.reason)}</div>` : ''}
    <hr><div class="c">${esc(settings.footer || '')}</div>`;
}
function openReceipt(s, opts) { $('#receipt').innerHTML = receiptHTML(s, opts); show($('#receiptModal')); }
function printHTML(html) {
  $('#printArea').innerHTML = `<div class="receipt">${html}</div>`;
  setTimeout(() => window.print(), 50);
}

// ===== 送信（GAS）：オフラインや失敗は溜めて後で送る =====
function getQueue() { return loadJSON(LS.queue, []); }
function enqueue(type, data, trial = false) { enqueueAll([{ type, data }], trial); }
// 組になる記録（返品と、元の会計の印）は1回で書く。片方だけ残らないように
function enqueueAll(items, trial = false) {
  const key = trial || isTrial() ? LS.trial : LS.queue, at = Date.now();
  try {
    if (key === LS.trial) rememberTrial(items.filter(x => x.type === 'sale').map(x => x.data.id));
    const q = loadJSON(key, []).concat(items.map(x => ({ type: x.type, data: x.data, at })));
    saveJSON(key, key === LS.trial ? q.slice(-200) : q);
  } catch (e) {
    console.warn('送信待ちに入れられません', e);
    showFail('この記録は端末に残りましたが、売上シートへ送る準備ができませんでした。けんじに知らせてください。');
  }
  renderQueueBadge();
}
// 送れた1件だけを消す。別の画面が先に消していることがあるので、先頭ではなく、送った物そのものをさがす
// （取消は会計と同じIDなので種類も見る）
const sameItem = (x, it) => x.type === it.type && x.data.id === it.data.id && x.at === it.at;
function dequeue(it) {
  const q = getQueue(), i = q.findIndex(x => sameItem(x, it));
  if (i >= 0) { q.splice(i, 1); saveJSON(LS.queue, q); }
}
// 受け口に断られた1件は、消さずに同じ並びのまま印（held）を付けて脇に置き、後ろを先に送る
const HELD_WAIT = 10 * 60 * 1000;   // 脇に置いた物を自動で送り直す間隔
const REFUSE_STOP = 3;              // 続けて断られたら受け口全体の不調とみて、その回はやめる
function markHeld(it, why) {
  const q = getQueue(), x = q.find(y => sameItem(y, it));
  if (x) { x.held = { at: Date.now(), why }; saveJSON(LS.queue, q); }
}
// 同じ会計の記録か（会計・取消・返品・返品済みの印は、会計IDか元の会計IDでつながる）
const saleIds = it => [it.data.id, it.data.refundOf].filter(Boolean);
// 同じ会計の、先に送る記録がまだ残っているか。取消だけ先に送ると、受け口に会計が無くて取消が消えるため待たせる
const waitsEarlier = (q, i) => { const ids = saleIds(q[i]); return q.slice(0, i).some(x => saleIds(x).some(id => ids.includes(id))); };
// 次に送る1件。新しい物が先、脇に置いた物は時間がたった時か、手で「いま送る」を押した時
function nextToSend(tried, manual) {
  const q = getQueue(), ok = q.filter((it, i) => !tried.some(t => sameItem(it, t)) && !waitsEarlier(q, i));
  return ok.find(it => !it.held) || ok.find(it => manual || Date.now() - it.held.at >= HELD_WAIT) || null;
}
// 断られて止まっている物と、それを待っている物
function stuckItems() {
  const q = getQueue(), ids = new Set(), out = [];
  for (const it of q) if (it.held || saleIds(it).some(id => ids.has(id))) { out.push(it); saleIds(it).forEach(id => ids.add(id)); }
  return out;
}
function itemText(it) {
  const d = it.data, when = d.datetime || d.at;
  const what = it.type === 'sale' ? `${d.kind === 'refund' ? '返品' : '会計'} No.${d.no} ${yen(d.total)}`
    : it.type === 'void' ? (d.status === 'void' ? '会計の取消' : '「返品済み」の印')
    : `${{ float: '釣り銭準備金', in: '入金', out: '出金', close: 'レジ締め' }[d.type] || '入出金'} ${yen(d.amount || 0)}`;
  return `${when ? dtText(when) + ' ' : ''}${what}：${it.held ? it.held.why : '上の記録が送れるのを待っています'}`;
}
// ホーム画面のポルアプリのアイコンに、レジとカメラの未送信の合計を出す（使えない端末では何もしない）
function setIconBadge(n) {
  if (!navigator.setAppBadge) return;
  const t = loadJSON('pol.tsushin', {});
  const total = n + (Number(localStorage.getItem('polcam.pending')) || 0) + (t.wait || 0) + (t.photo || 0);
  (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
}
function renderQueueBadge() {
  const n = getQueue().length, stuck = isTrial() ? [] : stuckItems(), b = $('#queueBadge');
  setIconBadge(isTrial() ? 0 : n);
  if (n && !isTrial()) { b.textContent = `未送信 ${n}件` + (stuck.length ? `（うち${stuck.length}件は止まっています）` : ''); show(b); } else hide(b);
  $('#setQueue').textContent = isTrial()
    ? 'お試しモードのため、GASには送りません（記録は端末に残ります）。'
    : (n ? `まだ送れていない記録が ${n}件 あります。` : '記録はすべて送れています。');
  $('#setHeld').innerHTML = stuck.length ? `<b>送れずに止まっている記録 ${stuck.length}件</b>（消えていません。10分おきに自動で送り直します。続く時はけんじに知らせてください）<br>${stuck.map(it => esc(itemText(it))).join('<br>')}` : '';
}
async function postGAS(payload, timeoutMs = 30000, stop = null) {
  const tokens = gasTokens();
  if (!tokens.length) throw Object.assign(new Error('合言葉がありません。ポルアプリの下で入れてください'), { token: true });
  for (let i = 0; ; i++) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
    const onStop = () => ctl.abort(); if (stop) stop.addEventListener('abort', onStop);
    try {
      if (stop && stop.aborted) throw new Error('やめました');
      // text/plain にして事前確認（CORS preflight）を起こさない
      const r = await fetch(gasUrl(), {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ token: tokens[i] }, payload)), signal: ctl.signal, redirect: 'follow',
      });
      const j = await r.json().catch(e => { throw e && e.name === 'AbortError' ? e : new Error('受け口から正しい返事がありません'); });
      if (j.ok) { goodToken = tokens[i]; return j; }
      // 合言葉で断られた分は受け口で何もしていないので、次の合言葉で送り直してよい
      if (j.error === BAD_TOKEN && i + 1 < tokens.length) continue;
      throw Object.assign(new Error(j.error || 'GASがエラーを返しました'), { code: j.code, token: j.error === BAD_TOKEN, refused: j.error !== BAD_TOKEN });
    } finally { clearTimeout(t); if (stop) stop.removeEventListener('abort', onStop); }
  }
}
let flushing = false, tokenWarned = false;
async function flushQueue({ manual = false } = {}) {
  if (flushing || isTrial()) { renderQueueBadge(); return; }
  if (!navigator.onLine) { renderQueueBadge(); if (manual) toast('いまはネットにつながっていません'); return; }
  flushing = true;
  try {
    const tried = []; let it, bad = 0;
    while (bad < REFUSE_STOP && (it = nextToSend(tried, manual))) {
      try { await postGAS({ action: it.type, [it.type === 'sale' ? 'sale' : 'data']: it.data }); }
      catch (e) {
        // 電波・合言葉のせいなら全部待つ。この1件だけ断られたのなら脇に置いて次へ
        if (!e.refused) throw e;
        tried.push(it); bad++; markHeld(it, failText(e)); renderQueueBadge(); continue;
      }
      dequeue(it); bad = 0;
    }
    if (manual) { const n = getQueue().length; toast(n ? `${n}件 送れませんでした。記録は残しています` : '送りました', n ? 5000 : 2500); }
  } catch (e) {
    if (manual) toast('送れませんでした：' + failText(e), 4000);
    else if (e.token && !tokenWarned) { tokenWarned = true; toast('売上を送れていません：' + e.message + (e.message === BAD_TOKEN ? '（ポルアプリの下の「合言葉」を確かめてください）' : ''), 8000); }
  } finally { flushing = false; renderQueueBadge(); }
}

// ===== 写真→認識 =====
const BUSY_MAX = 30000;   // これより長くは待たせない（お客さまの前で止まらないように）
let busyStop = null;
async function onPhotoChosen(file) {
  if (!file) return;
  setStep(2);
  const ctl = new AbortController();
  const stopped = new Promise((_, rej) => { busyStop = why => { rej(Object.assign(new Error(why), { stopped: why })); ctl.abort(); }; });
  const timer = setTimeout(() => busyStop('late'), BUSY_MAX);
  $('#busyText').textContent = isTrial() ? 'お試し中：写真は見ずに選んでいます…' : '見ています…'; show($('#busyModal'));
  let dataUrl, items;
  try {
    // やめた後に届いた返事は使わない
    [dataUrl, items] = await Promise.race([stopped, (async () => {
      const photo = shrink(file, 1024, 0.8);
      photo.catch(() => {});   // 開けない写真の失敗は、下の await で受ける
      const found = isTrial() ? await mockRecognize() : await gasRecognize(photo, ctl.signal);
      return [await photo, found];
    })()]);
  } catch (e) {
    hide($('#busyModal'));
    if (e.code === 'limit') toast(e.message, 8000); // 読み取りの回数の上限：手で押して会計を続ける
    else if (e.stopped === 'late') toast('時間がかかっています。商品を手で押してください。', 5000);
    else if (e.stopped) toast('やめました。商品を手で押してください。');
    else toast(failText(e).replace(/。$/, '') + '。商品を手で押してください。', 5000);
    setStep(cart.length ? 3 : 1);
    return;
  } finally { clearTimeout(timer); busyStop = null; }
  hide($('#busyModal'));
  openRec(dataUrl, items);
}
async function mockRecognize() {
  await new Promise(r => setTimeout(r, 700));
  const pool = products.filter(p => !p.hidden && ptype(p) === 'fixed');
  const picked = pool.sort(() => Math.random() - 0.5).slice(0, Math.min(3, pool.length));
  const confs = [0.95, 0.7, 0.4];
  const out = picked.map((p, i) => ({ name: p.name, qty: i === 0 ? 2 : 1, confidence: confs[i] }));
  out.push({ name: 'お試しのわからない商品', qty: 1, confidence: 0.3 });
  return out;
}
// 見本写真（約0.5MB）は、受け口が「預かった」と答えたら次からは印（中身のハッシュ）だけを送る。
// 預かれない古い受け口・期限切れ・中身が変わった時は、全部を送る
let keptSamples = '';
async function sampleKey(samples) {
  if (!samples.length || !(window.crypto && crypto.subtle)) return '';
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(samples)));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function gasRecognize(photo, stop) {   // photo＝撮った写真を縮めている Promise。その間に見本をそろえる
  const visible = products.filter(p => !p.hidden);
  const samples = settings.sendSamples ? (await Promise.all(visible.flatMap(p => (p.photoIds || []).slice(0, 2).map(async pid => {
    const v = await getPhoto(pid); return v && { name: p.name, image: b64of(v) };
  })))).filter(Boolean) : [];
  const key = await sampleKey(samples).catch(() => '');
  const body = {
    action: 'recognize', image: b64of(await photo), names: visible.map(p => p.name),
    descs: Object.fromEntries(visible.filter(p => p.desc).map(p => [p.name, p.desc])),
  };
  const full = Object.assign(key ? { sampleKey: key } : {}, body, { samples });
  let j;
  if (key && keptSamples === key) {
    keptSamples = '';
    try { j = await postGAS(Object.assign({ sampleKey: key }, body), 60000, stop); }
    catch (e) { if (e.code !== 'samples') throw e; j = await postGAS(full, 60000, stop); }   // 預かりが切れていた（受け口は数えていない）
  } else j = await postGAS(full, 60000, stop);
  if (key && j.sampleKey === key) keptSamples = key;
  return Array.isArray(j.items) ? j.items : [];
}
function matchProduct(name) {
  const n = norm(name);
  const vis = products.filter(p => !p.hidden);
  const same = vis.find(p => norm(p.name) === n);
  // 名前が一部だけ合う商品は、似た別の商品かもしれない（fuzzy）。候補には出すが「あやしい」にする
  return { p: same || vis.find(p => n && (norm(p.name).includes(n) || n.includes(norm(p.name)))) || null, fuzzy: !same };
}
// 信頼度の段階（ケーキは基準を高めに）
function confLevel(c, category) {
  const [hi, mid] = category === 'cake' ? [0.92, 0.75] : [0.85, 0.6];
  return c >= hi ? 'high' : c >= mid ? 'mid' : 'low';
}
let recRows = [];
function openRec(dataUrl, items) {
  $('#recPhoto').src = dataUrl;
  recRows = items.map(it => {
    const { p, fuzzy } = matchProduct(it.name);
    return { fuzzy, id: uid(), productId: p ? p.id : null, rawName: it.name, qty: Math.max(1, parseInt(it.qty, 10) || 1), confidence: Number(it.confidence ?? 0.5), trial: isTrial() };
  });
  // お試しモードは写真を見ていないので、帯を出して自信の目安を隠す
  $('#recTrialBanner').classList.toggle('hidden', !isTrial());
  $('#recLegend').classList.toggle('hidden', isTrial());
  renderRec(); show($('#recModal'));
}
function renderRec() {
  const box = $('#recList');
  if (!recRows.length) { box.innerHTML = '<div class="empty">見つかりませんでした。「＋ 商品をたす」か、商品を手で押してください。</div>'; return; }
  box.innerHTML = recRows.map(r => {
    const p = r.productId ? prodById(r.productId) : null;
    // お試しの候補は自信の％を出さない（数字があると本物に見えるため）
    const lv = r.trial ? 'trial' : p && !r.fuzzy ? confLevel(r.confidence, p.category) : 'low';
    const mark = { high: '●', mid: '▲', low: '✕', trial: '試' }[lv];
    const pct = Math.round(r.confidence * 100);
    const name = (r.trial ? '<span class="trialtag">お試し</span>' : '') + (p ? `${CAT[p.category]?.sym || ''} ${esc(p.name)}` : '？ わからない商品');
    const conf = r.trial ? '' : r.fuzzy ? ` ・ 写真の答えは「${esc(r.rawName)}」。名前がちがいます` : ` ・ 自信 ${pct}%`;
    const sub = p ? `${esc(priceText(p))}${conf}${p.soldOut ? ' ・ 品切れ中' : ''}` : `「${esc(r.rawName)}」は登録にありません。えらび直してください`;
    return `<div class="reccard ${lv}" data-id="${r.id}">
      <span class="mark">${mark}</span><div class="nm">${name}<small>${sub}</small></div>
      <button class="btn ghost small" data-act="pick">えらび直す</button>
      <div class="ctrls">
        <button class="qbtn" data-act="dec">−</button><span class="qty">${r.qty}</span><button class="qbtn" data-act="inc">＋</button>
        <span class="spacer"></span><button class="qbtn del" data-act="del">外す</button>
      </div></div>`;
  }).join('');
}
let pickResolve = null;
function pickProduct() {
  $('#pickGrid').innerHTML = CATS.map(c => {
    const list = products.filter(p => p.category === c.id && !p.hidden);
    return list.length ? `<div class="admhead">${c.sym} ${c.label}</div>` + list.map(p => productButton(p)).join('') : '';
  }).join('');
  fillPhotos($('#pickGrid'));
  show($('#pickModal'));
  return new Promise(r => { pickResolve = r; });
}
function closePick(v) { hide($('#pickModal')); const r = pickResolve; pickResolve = null; if (r) r(v); }
async function recToCart() {
  const ok = recRows.filter(r => r.productId);
  const skipped = recRows.length - ok.length;
  snapshot();
  const needs = [];
  for (const r of ok) {
    const p = prodById(r.productId);
    if (ptype(p) === 'fixed') addProduct(p, { confidence: r.confidence, recognized: true, qty: r.qty });
    else for (let i = 0; i < r.qty; i++) needs.push(addProduct(p, { confidence: r.confidence, recognized: true }));
  }
  hide($('#recModal')); renderCart();
  if (skipped) toast(`わからない商品 ${skipped}件 は入れていません。手で押してください。`, 4000);
  for (const l of needs) await inputForLine(l);
}

// ===== 取引の履歴 =====
let hsDay = today(), txOpen = null;
async function renderHistory() {
  $('#hsDay').textContent = hsDay;
  const list = (await idb.byDay('sales', hsDay)).sort((a, b) => b.datetime.localeCompare(a.datetime));
  $('#hsList').innerHTML = list.length ? list.map(s => `<li data-id="${s.id}">
      <span>${timeOf(s.datetime)}</span><span>No.${s.no}</span>
      <span>${esc(s.items.map(i => i.name).slice(0, 2).join('、'))}${s.items.length > 2 ? ' ほか' : ''}
        ${s.kind === 'refund' ? '<span class="tag refund">返品</span>' : ''}${s.status === 'void' ? '<span class="tag void">取消</span>' : ''}${s.status === 'refunded' ? '<span class="tag refund">返品済み</span>' : ''}
        <span class="tag">${esc(METHODS[s.payMethod] || '')}</span>${s.staff ? `<span class="tag">${esc(s.staff)}</span>` : ''}</span>
      <span class="amt ${s.status === 'void' ? 'voided' : ''}">${yen(s.total)}</span></li>`).join('')
    : '<li class="empty">この日の取引はありません。</li>';
}
async function openTx(id) {
  const s = await idb.get('sales', id); if (!s) return;
  txOpen = s;
  const rows = s.items.map(it => `<tr><td>${esc(it.name)}${it.options?.length ? `<br><small>${esc(it.options.join('・'))}</small>` : ''}</td>
    <td class="n">${it.priceType === 'perUnit' ? esc(it.enteredQty + parseUnit(it.perUnit).suffix) : it.qty}</td>
    <td class="n">${it.discountAmt ? `<small>${esc(discText(it.discount))}</small><br>` : ''}${yen(it.amount)}</td><td>${esc(it.source || '')}</td></tr>`).join('');
  $('#txBody').innerHTML = `<h2>No.${s.no} ${s.kind === 'refund' ? '<span class="tag refund">返品</span>' : ''}${s.status === 'void' ? '<span class="tag void">取消</span>' : ''}${s.status === 'refunded' ? '<span class="tag refund">返品済み</span>' : ''}</h2>
    <p>${dtText(s.datetime)} ・ ${esc(METHODS[s.payMethod] || s.payMethod)}${s.staff ? ` ・ 担当 ${esc(s.staff)}` : ''}</p>
    <table class="t"><tr><th>商品</th><th class="n">数</th><th class="n">金額</th><th>入れ方</th></tr>${rows}</table>
    ${s.orderDiscountAmt ? `<p>全体の値引き（${esc(discText(s.orderDiscount))}）：−${yen(Math.abs(s.orderDiscountAmt)).slice(1)}</p>` : ''}
    <p class="totalline"><b>合計 ${yen(s.total)}</b>${s.payMethod === 'cash' && s.kind === 'sale' ? ` ・ 預かり ${yen(s.received)} ・ おつり ${yen(s.change)}` : ''}</p>
    ${s.reason ? `<p>理由：${esc(s.reason)}${s.voidAt ? `（${dtText(s.voidAt)}）` : ''}</p>` : ''}
    ${s.refundOf ? `<p>元の取引：No.${esc(s.refundOfNo)}（${esc(s.refundOfDay)}）</p>` : ''}
    ${s.refundId ? `<p>返品の取引：No.${esc(s.refundNo)}</p>` : ''}`;
  const canAct = s.kind === 'sale' && s.status === 'ok';
  // 前の日の会計を取り消すと、締めた日の売上が後から変わる。返品なら今日の日付で記録される
  const canVoid = canAct && s.day === today();
  if (canAct && !canVoid) $('#txBody').insertAdjacentHTML('beforeend', '<p class="hint">前の日の会計なので「取消」はできません。お金を返す時は「返品」を押してください（今日の日付で記録します）。</p>');
  $('#txVoid').classList.toggle('hidden', !canVoid);
  $('#txRefund').classList.toggle('hidden', !canAct);
  show($('#txModal'));
}
const VOID_REASONS = ['打ち間違い', 'お客さまの都合', '会計のやり直し', 'その他'];
const REFUND_REASONS = ['商品の不良', 'お客さまの都合', '品ちがい', 'その他'];
// 書く直前に読み直す。別の画面で先に取消・返品されていたら二重にしない
async function freshTx(id) {
  const s = await idb.get('sales', id);
  if (s && s.kind === 'sale' && s.status === 'ok') return s;
  toast('この会計は、もう取消か返品になっています', 4000); hide($('#txModal')); renderHistory();
  return null;
}
async function voidTx() {
  let s = txOpen;
  if (s.day !== today()) { toast('前の日の会計は取り消せません。「返品」にしてください', 4000); openTx(s.id); return; }
  const reason = await ask('取引の取消', `No.${s.no}（${yen(s.total)}）を取り消します。売上から外れます。理由をえらんでください。`, { yes: '取り消す', reasons: VOID_REASONS });
  if (!reason) return;
  try {
    s = await freshTx(s.id); if (!s) return;
    s.status = 'void'; s.reason = reason; s.voidAt = new Date().toISOString(); s.voidStaff = currentStaff();
    await idb.put('sales', s);
  } catch (e) {
    console.warn('取消を保存できません', e);
    showFail(`No.${txOpen.no} の取消を記録できませんでした（まだ取り消されていません）。アプリを開き直して、もう一度「取消」を押してください。`);
    return;
  }
  addSold(s.items, -1);
  enqueue('void', { id: s.id, status: 'void', reason, at: s.voidAt }, isTrialSale(s));
  hide($('#txModal')); renderHistory(); flushQueue();
  toast(`No.${s.no} を取り消しました`);
}
async function refundTx() {
  let s = txOpen;
  const reason = await ask('返品', `No.${s.no} を全部返品にします。${yen(s.total)} を${METHODS[s.payMethod]}で返してください。理由をえらんでください。`, { yes: '返品にする', reasons: REFUND_REASONS });
  if (!reason) return;
  const failed = e => {
    console.warn('返品を保存できません', e);
    showFail(`No.${txOpen.no} の返品を記録できませんでした（まだ返品になっていません）。アプリを開き直して、もう一度「返品」を押してください。`);
  };
  try { s = await freshTx(s.id); } catch (e) { failed(e); return; }
  if (!s) return;
  const now = new Date(), day = dayOf(now);
  const neg = v => v ? -v : 0;
  const r = {
    id: uid(), kind: 'refund', no: nextSeq(day), day, datetime: now.toISOString(), staff: currentStaff(),
    payMethod: s.payMethod, reason, refundOf: s.id, refundOfNo: s.no, refundOfDay: s.day,
    items: s.items.map(it => Object.assign({}, it, { qty: -it.qty, base: neg(it.base), discountAmt: neg(it.discountAmt), amount: neg(it.amount) })),
    subtotal: -s.subtotal, orderDiscount: s.orderDiscount, orderDiscountAmt: neg(s.orderDiscountAmt), total: -s.total,
    received: 0, change: 0, count: -s.count, status: 'ok',
  };
  const trial = isTrialSale(s);
  if (trial) r.trial = true;
  s.status = 'refunded'; s.reason = reason; s.voidAt = r.datetime; s.refundId = r.id; s.refundNo = r.no;
  // 返品の取引と元の会計の印は、1回の保存にまとめる（片方だけ残さない）
  try { await idb.run('sales', 'readwrite', st => { st.put(r); return st.put(s); }); } catch (e) { failed(e); return; }
  addSold(s.items, -1);
  enqueueAll([{ type: 'sale', data: r }, { type: 'void', data: { id: s.id, status: 'refunded', reason, at: r.datetime } }], trial);
  hide($('#txModal')); renderHistory(); flushQueue();
  toast(`返品にしました（返品 No.${r.no}）`);
}

// ===== 点検・精算 =====
let rpDay = today(), denomCounts = {};
async function dayData(day) {
  const sales = await idb.byDay('sales', day);
  const cash = await idb.byDay('cash', day);
  return { sales, cash };
}
function summarize(sales, cash) {
  const live = sales.filter(s => s.status !== 'void');           // 取消は売上から外す（返品は元の取引＋マイナスの返品取引で相殺）
  const sum = { gross: 0, count: 0, items: 0, disc: 0, byMethod: { cash: 0, card: 0, qr: 0 }, voidAmt: 0, voidCount: 0, refundAmt: 0, refundCount: 0, byProduct: {}, byStaff: {} };
  for (const s of sales) if (s.status === 'void') { sum.voidAmt += s.total; sum.voidCount++; }
  for (const s of live) {
    sum.gross += s.total;
    sum.byMethod[s.payMethod] = (sum.byMethod[s.payMethod] || 0) + s.total;
    if (s.kind === 'refund') { sum.refundAmt += -s.total; sum.refundCount++; } else sum.count++;
    sum.items += s.count;
    sum.disc += (s.orderDiscountAmt || 0) + s.items.reduce((a, i) => a + (i.discountAmt || 0), 0);
    const st = s.staff || '（なし）'; sum.byStaff[st] = (sum.byStaff[st] || 0) + s.total;
    for (const it of s.items) {
      const b = sum.byProduct[it.name] || (sum.byProduct[it.name] = { qty: 0, amount: 0 });
      b.qty += it.qty; b.amount += it.amount;
    }
  }
  const floatRec = cash.filter(c => c.type === 'float').sort((a, b) => b.at.localeCompare(a.at))[0];
  sum.float = floatRec ? floatRec.amount : 0;
  sum.cashIn = cash.filter(c => c.type === 'in').reduce((a, c) => a + c.amount, 0);
  sum.cashOut = cash.filter(c => c.type === 'out').reduce((a, c) => a + c.amount, 0);
  sum.expectedCash = sum.float + (sum.byMethod.cash || 0) + sum.cashIn - sum.cashOut;
  sum.closes = cash.filter(c => c.type === 'close').sort((a, b) => a.at.localeCompare(b.at));
  sum.moves = cash.filter(c => c.type !== 'close').sort((a, b) => a.at.localeCompare(b.at));
  return sum;
}
function reportHTML(day, sum) {
  const rank = Object.entries(sum.byProduct).filter(([, v]) => v.qty > 0).sort((a, b) => b[1].qty - a[1].qty || b[1].amount - a[1].amount);
  return `<div class="kpis">
      <div class="kpi"><span>売上合計</span><b>${yen(sum.gross)}</b></div>
      <div class="kpi"><span>会計の件数</span><b>${sum.count}件</b></div>
      <div class="kpi"><span>客単価</span><b>${sum.count ? yen(Math.round(sum.gross / sum.count)) : '—'}</b></div>
      <div class="kpi"><span>売れた点数</span><b>${sum.items}点</b></div>
    </div>
    <table class="t">
      <tr><th>しはらい方</th><th class="n">金額</th></tr>
      ${Object.keys(METHODS).map(m => `<tr><td>${METHODS[m]}</td><td class="n">${yen(sum.byMethod[m] || 0)}</td></tr>`).join('')}
      <tr><td>値引きの合計</td><td class="n">${yen(sum.disc)}</td></tr>
      <tr><td>取消（${sum.voidCount}件）</td><td class="n">${yen(sum.voidAmt)}</td></tr>
      <tr><td>返品（${sum.refundCount}件）</td><td class="n">${yen(sum.refundAmt)}</td></tr>
    </table>
    ${Object.keys(sum.byStaff).length > 1 || !sum.byStaff['（なし）'] ? `<h3>担当者別</h3><table class="t">${Object.entries(sum.byStaff).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${yen(v)}</td></tr>`).join('')}</table>` : ''}
    <h3>よく売れた商品</h3>
    <table class="t"><tr><th>順</th><th>商品</th><th class="n">数</th><th class="n">金額</th></tr>
      ${rank.length ? rank.map(([n, v], i) => `<tr><td>${i + 1}</td><td>${esc(n)}</td><td class="n">${v.qty}</td><td class="n">${yen(v.amount)}</td></tr>`).join('') : '<tr><td colspan="4">まだありません</td></tr>'}
    </table>`;
}
function denomTotal() { return DENOMS.reduce((a, d) => a + d * (parseInt(denomCounts[d], 10) || 0), 0); }
let rpSum = null;
async function renderReport() {
  $('#rpDay').textContent = rpDay;
  const { sales, cash } = await dayData(rpDay);
  rpSum = summarize(sales, cash);
  $('#rpSummary').innerHTML = reportHTML(rpDay, rpSum);
  const TY = { float: '釣り銭準備金', in: '入金', out: '出金' };
  $('#rpCash').innerHTML = `<table class="t">
      <tr><td>釣り銭準備金</td><td class="n">${yen(rpSum.float)}</td></tr>
      <tr><td>現金の売上</td><td class="n">${yen(rpSum.byMethod.cash || 0)}</td></tr>
      <tr><td>入金</td><td class="n">${yen(rpSum.cashIn)}</td></tr>
      <tr><td>出金</td><td class="n">−${yen(rpSum.cashOut).slice(1)}</td></tr>
      <tr><th>レジにあるはずの現金</th><th class="n">${yen(rpSum.expectedCash)}</th></tr>
    </table>
    ${rpSum.moves.length ? `<p class="hint">${rpSum.moves.map(m => `${timeOf(m.at)} ${TY[m.type]} ${yen(m.amount)}${m.memo ? '（' + esc(m.memo) + '）' : ''}`).join('<br>')}</p>` : ''}
    ${rpSum.closes.length ? `<p class="hint">${rpSum.closes.map(c => `${timeOf(c.at)} 締め：実数 ${yen(c.counted)}・差 ${c.diff >= 0 ? '+' : '−'}${yen(Math.abs(c.diff)).slice(1)}`).join('<br>')}</p>` : ''}`;
  $('#rpDenoms').innerHTML = DENOMS.map(d => `<label class="denom"><span>${yen(d)}</span>×<input type="number" inputmode="numeric" min="0" data-d="${d}" value="${denomCounts[d] || ''}"></label>`).join('');
  renderCloseResult();
}
function renderCloseResult() {
  const counted = denomTotal(), diff = counted - rpSum.expectedCash;
  const cls = diff === 0 ? 'zero' : diff > 0 ? 'plus' : 'minus';
  $('#rpCloseResult').innerHTML = `数えた現金 <b>${yen(counted)}</b><br>差額 <span class="diff ${cls}">${diff === 0 ? 'ぴったり ±0' : (diff > 0 ? '多い +' : '足りない −') + yen(Math.abs(diff)).slice(1)}</span>`;
}
async function saveCash(rec, what) {
  try { await idb.put('cash', rec); }
  catch (e) {
    console.warn('入出金を保存できません', e);
    showFail(`${what}を記録できませんでした。アプリを開き直して、もう一度入れてください。`);
    return false;
  }
  enqueue('cash', rec); flushQueue();
  return true;
}
async function addCash(type) {
  const titles = { float: '釣り銭準備金', in: '入金', out: '出金' };
  const amount = await askNumber(titles[type], type === 'float' ? '朝、レジに入れたおつり用のお金（円）' : '金額（円）', null, { zero: true });
  if (amount == null) return;
  let memo = '';
  if (type !== 'float') {
    memo = await ask(titles[type] + 'の理由', '', { yes: '記録する', reasons: type === 'in' ? ['両替', '釣り銭の補充', 'その他'] : ['仕入れ・買い物', '両替', '銀行へ', 'その他'] });
    if (!memo) return;
  }
  const rec = { id: uid(), type, day: rpDay, at: new Date().toISOString(), amount, memo, staff: currentStaff() };
  if (!(await saveCash(rec, `${titles[type]} ${yen(amount)}`))) return;
  renderReport(); toast(`${titles[type]} ${yen(amount)} を記録しました`);
}
async function saveClose() {
  const counted = denomTotal();
  if (!counted && !(await ask('現金が0円です', '数えた現金が0円のまま記録しますか？', { yes: '記録する' }))) return;
  const rec = { id: uid(), type: 'close', day: rpDay, at: new Date().toISOString(), amount: counted, counted, expected: rpSum.expectedCash,
    diff: counted - rpSum.expectedCash, denoms: Object.assign({}, denomCounts), staff: currentStaff(), sales: rpSum.gross, count: rpSum.count };
  if (!(await saveCash(rec, 'レジ締め'))) return;
  renderReport(); toast('レジ締めを記録しました');
}

// ===== CSV =====
// 表計算ソフトで開いた時に数式にならないよう、= + - @ タブ・改行で始まる文字の前に ' を付ける（数値はそのまま）
function csvCell(v) {
  let s = String(v ?? '');
  if (typeof v !== 'number' && /^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function downloadCSV(name, rows) {
  const text = '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function exportCSV(kind) {
  const all = $('#rpCsvAll').checked;
  const sales = (all ? await idb.all('sales') : await idb.byDay('sales', rpDay)).sort((a, b) => a.datetime.localeCompare(b.datetime));
  if (!sales.length) { toast('書き出す取引がありません'); return; }
  const st = s => s.status === 'void' ? '取消' : s.status === 'refunded' ? '返品済み' : (s.kind === 'refund' ? '返品' : '');
  const tag = all ? 'すべて' : rpDay;
  if (kind === 'tx') {
    const rows = [['日時', '日付', 'No', '取引ID', '種類', '状態', '理由', '担当', 'しはらい方', '点数', '小計', '全体の値引き', '合計', '預かり', 'おつり', '元の取引ID']];
    for (const s of sales) rows.push([dtText(s.datetime), s.day, s.no, s.id, s.kind === 'refund' ? '返品' : '販売', st(s), s.reason || '', s.staff || '', METHODS[s.payMethod] || s.payMethod, s.count, s.subtotal, s.orderDiscountAmt || 0, s.total, s.received, s.change, s.refundOf || '']);
    downloadCSV(`polレジ_取引_${tag}.csv`, rows);
  } else {
    const rows = [['日時', '日付', 'No', '取引ID', '状態', '商品名', 'カテゴリ', '数量', '単価', '量（量り売り）', '値引き前', '値引き', '金額', 'オプション', '入れ方', '担当', 'しはらい方']];
    for (const s of sales) for (const it of s.items) rows.push([dtText(s.datetime), s.day, s.no, s.id, st(s), it.name, it.category, it.qty, it.unitPrice ?? '', it.enteredQty != null ? it.enteredQty + parseUnit(it.perUnit).suffix : '', it.base, it.discountAmt || 0, it.amount, (it.options || []).join('・'), it.source, s.staff || '', METHODS[s.payMethod] || s.payMethod]);
    downloadCSV(`polレジ_明細_${tag}.csv`, rows);
  }
  toast('CSVを書き出しました');
}

// ===== 商品マスタ =====
let editing = null;
function renderAdmin() {
  $('#admList').innerHTML = CATS.map(c => {
    const list = products.filter(p => p.category === c.id);
    return `<li class="admhead">${c.sym} ${c.label}（${list.length}）</li>` + list.map(p => `
      <li data-id="${esc(p.id)}">
        ${p.photoIds && p.photoIds[0] ? `<img data-photo="${esc(p.photoIds[0])}" alt="">` : ''}
        <div class="nm">${esc(p.name)}${p.hidden ? '（いまは売らない）' : ''}${p.soldOut ? '<span class="tag void">品切れ</span>' : ''}
          <small><span class="${unpriced(p) ? 'unset' : ''}">${esc(priceText(p))}</span> ・ ${esc(p.unit)}${p.photoIds?.length ? ` ・ 見本写真${p.photoIds.length}枚` : ''}${p.priceSource ? ` ・ 値段の出どころ：${esc(p.priceSource)}` : ''}</small></div>
        <button class="btn ghost small" data-act="edit">なおす</button>
      </li>`).join('');
  }).join('');
  fillPhotos($('#admList'));
}
function openEdit(p) {
  editing = p ? JSON.parse(JSON.stringify(p)) : normalizeProduct({ name: '', category: currentCat, _new: true });
  editing._new = !p; editing._addedPhotos = []; editing._removedPhotos = [];
  const f = $('#editForm');
  f.name.value = editing.name; f.category.value = editing.category; f.priceType.value = editing.priceType;
  f.price.value = editing.price || ''; f.perUnit.value = editing.perUnit || ''; f.unit.value = editing.unit || '個';
  f.desc.value = editing.desc || '';
  f.options.value = (editing.options || []).join('、'); f.hidden.checked = !!editing.hidden; f.soldOut.checked = !!editing.soldOut;
  $('#editTitle').textContent = editing._new ? '新しい商品' : '商品をなおす';
  $('#editDelete').classList.toggle('hidden', !!editing._new);
  syncPriceFields(); renderEditPhotos(); show($('#editModal'));
}
function syncPriceFields() {
  const t = $('#editForm').priceType.value;
  $('#fPrice').classList.toggle('hidden', t === 'open');
  $('#fUnit').classList.toggle('hidden', t !== 'perUnit');
}
async function renderEditPhotos() {
  const row = $('#editPhotos');
  row.innerHTML = editing.photoIds.map(id => `<div class="ph"><img data-photo="${esc(id)}" alt=""><button data-id="${esc(id)}" aria-label="写真を外す">×</button></div>`).join('') || '<span class="hint">写真なし</span>';
  for (const img of row.querySelectorAll('img[data-photo]')) {
    const id = img.dataset.photo;
    const pending = editing._addedPhotos.find(a => a.id === id);
    img.src = pending ? pending.data : (await getPhoto(id)) || '';
  }
  $('label[for=editPhotoFile]').classList.toggle('hidden', editing.photoIds.length >= 2);
}
async function saveEdit() {
  const f = $('#editForm');
  const name = f.name.value.trim();
  if (!name) { toast('名前を入れてください'); return; }
  if (products.some(p => p.id !== editing.id && p.name === name)) { toast('同じ名前の商品があります'); return; }
  const priceType = f.priceType.value;
  const price = parseInt(f.price.value, 10) || 0;
  if (priceType === 'perUnit' && (price <= 0 || !f.perUnit.value.trim())) { toast('量り売りは値段と単位（例：100g）を入れてください', 3500); return; }
  for (const a of editing._addedPhotos) if (editing.photoIds.includes(a.id)) { await idb.put('photos', a.data, a.id); photoCache.set(a.id, a.data); }
  for (const id of editing._removedPhotos) { await idb.del('photos', id).catch(() => {}); photoCache.delete(id); }
  const old = prodById(editing.id);
  const p = normalizeProduct({
    id: editing.id, name, category: f.category.value, priceType, price: priceType === 'open' ? 0 : price,
    priceSource: old && old.price === price ? old.priceSource : (price ? '手入力' : ''),
    unit: f.unit.value, perUnit: priceType === 'perUnit' ? f.perUnit.value.trim() : '', desc: f.desc.value.trim(),
    options: f.options.value.split(/[、,，]/).map(s => s.trim()).filter(Boolean),
    hidden: f.hidden.checked, soldOut: f.soldOut.checked, photoIds: editing.photoIds,
  });
  const i = products.findIndex(x => x.id === p.id);
  if (i >= 0) products[i] = p; else products.push(p);
  saveProducts(); hide($('#editModal')); renderAdmin(); renderGrid(); renderCart();
  toast(priceType === 'fixed' && !price ? '保存しました（価格未設定）' : '保存しました');
}
async function deleteEdit() {
  if (cart.some(l => l.productId === editing.id)) { toast('カートに入っている商品は消せません。先にカートから外してください。', 4000); return; }
  if (!(await ask('商品を消す', `「${editing.name}」を消します。よろしいですか？（取引の記録は残ります）`, { yes: '消す' }))) return;
  for (const id of editing.photoIds) { await idb.del('photos', id).catch(() => {}); photoCache.delete(id); }
  products = products.filter(p => p.id !== editing.id);
  undoStack = [];   // 「ひとつ戻す」で、消した商品が戻らないように
  saveProducts(); hide($('#editModal')); renderAdmin(); renderGrid();
  toast('消しました');
}
async function exportJSON() {
  if (seedJob) await waiting('見本写真を入れています…', () => seedJob);
  const photos = {};
  for (const p of products) for (const id of p.photoIds || []) { const v = await getPhoto(id); if (v) photos[id] = v; }
  const data = { app: 'pol-register', version: 1, exportedAt: new Date().toISOString(), products, photos };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `polレジ_商品_${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('書き出しました');
}
const validProduct = p => p && typeof p.name === 'string' && p.name && CAT[p.category] && ['fixed', 'perUnit', 'open'].includes(p.priceType);
// 読み込むファイルのIDは画面の部品にも使うので、英数字と - _ だけ通す。ほかの字や重なりは新しいIDにする
// （書き出したファイルのIDはそのまま残り、売れた数の数え直しも続く）
const safeId = id => typeof id === 'string' && /^[\w-]{1,64}$/.test(id);
const safePhoto = v => typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v);
function cleanImport(list, photos) {
  const seen = new Set(), kept = {};
  const text = v => typeof v === 'string' ? v : '';
  const products = list.map(p => {
    const id = safeId(p.id) && !seen.has(p.id) ? p.id : uid(); seen.add(id);
    const photoIds = [];
    for (const old of Array.isArray(p.photoIds) ? p.photoIds.slice(0, 2) : []) {
      const v = Object.prototype.hasOwnProperty.call(photos, old) ? photos[old] : null;
      if (!safePhoto(v)) continue;
      const nid = safeId(old) ? old : uid(); kept[nid] = v; photoIds.push(nid);
    }
    return normalizeProduct({
      id, name: p.name, category: p.category, priceType: p.priceType, price: p.price, priceSource: text(p.priceSource),
      unit: text(p.unit), perUnit: text(p.perUnit), desc: text(p.desc), hidden: p.hidden, soldOut: p.soldOut, photoIds,
      options: Array.isArray(p.options) ? p.options.filter(o => typeof o === 'string') : [],
    });
  });
  return { products, photos: kept };
}
async function importJSON(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('JSONを読めませんでした'); return; }
  const list = Array.isArray(data) ? data : data && data.products;
  if (!Array.isArray(list) || !list.length || !list.every(validProduct)) { toast('polレジの商品ファイルではないようです'); return; }
  if (!(await ask('商品の読み込み', `商品 ${list.length}件 を読み込みます。いまの商品は入れ替わります（取引の記録は残ります）。`, { yes: '読み込む' }))) return;
  await replaceProducts(list, data.photos || {});
  toast(`${products.length}件 読み込みました`);
}
async function replaceProducts(list, photoData) {
  cart = []; orderDiscount = null; undoStack = [];
  stopSeedPhotos();
  await idb.clear('photos').catch(() => {}); photoCache.clear();
  const clean = cleanImport(list, photoData), photos = clean.photos;
  products = clean.products;
  for (const p of products) for (const id of p.photoIds) await idb.put('photos', photos[id], id);
  saveProducts(); renderAdmin(); renderGrid(); renderCart();
}

// ===== ドライブの控え（商品・値段・見本写真だけ。合言葉・担当者・売上は入れない） =====
const BACKUP_MAX = 5500000;   // 受け口が受け取れる大きさより少し小さく
const BACKUP_KEYS = ['id', 'name', 'category', 'priceType', 'price', 'priceSource', 'unit', 'perUnit', 'desc', 'options', 'hidden', 'soldOut', 'photoIds'];
const backupText = b => `${dtText(b.at)}（商品${b.count}件・写真${b.photos}枚）`;
async function backupData() {
  const photos = {};
  const list = products.map(p => Object.fromEntries(BACKUP_KEYS.map(k => [k, p[k]])));
  for (const p of list) {
    p.photoIds = (p.photoIds || []).filter(Boolean);
    for (const id of p.photoIds) { const v = await getPhoto(id); if (v) photos[id] = v; }
    p.photoIds = p.photoIds.filter(id => photos[id]);
  }
  return { app: 'pol-register', version: 1, products: list, photos };
}
// 通信の間は画面を押せないようにする
async function waiting(text, fn) {
  $('#waitText').textContent = text; show($('#waitModal'));
  try { return await fn(); } finally { hide($('#waitModal')); }
}
function backupFail(what, e) {
  const old = /知らない action/.test((e && e.message) || '');
  showFail(`${what}できませんでした：${old ? '受け口がまだ控えに対応していません。' : failText(e)}`);
}
async function backupList() { return (await postGAS({ action: 'backupList' }, 60000)).list || []; }
async function saveBackup() {
  if (!products.length) { toast('控える商品がありません'); return; }
  try {
    const old = await waiting('ドライブの控えを調べています…', backupList);
    if (seedJob) await waiting('見本写真を入れています…', () => seedJob);
    const data = await backupData();
    const size = JSON.stringify(data).length;
    if (size > BACKUP_MAX) { showFail('控えが大きすぎます。見本写真を減らしてください。'); return; }
    const now = `この端末：商品${data.products.length}件・写真${Object.keys(data.photos).length}枚`;
    const prev = old.length ? `いちばん新しい控え：${backupText(old[0])}。控えは新しい3回分を残します。` : 'ドライブに控えはまだありません。';
    if (!(await ask('ドライブに控える', `${now}。${prev}`, { yes: '控える' }))) return;
    const r = await waiting('ドライブに控えています…', () => postGAS({ action: 'backup', backup: data }, 120000));
    toast(`控えました：${backupText(r.saved)}`, 5000);
  } catch (e) { backupFail('控え', e); }
}
async function restoreBackup() {
  if (cart.length) { toast('カートを空にしてから行ってください'); return; }
  try {
    const list = await waiting('ドライブの控えを調べています…', backupList);
    if (!list.length) { toast('ドライブに控えがありません', 4000); return; }
    const labelsOf = list.map(backupText);
    const picked = await ask('控えから戻す', `どの控えに戻しますか。この端末の商品${products.length}件と見本写真は、控えの内容に入れ替わります（取引の記録は残ります）。`, { yes: 'この控えに戻す', reasons: labelsOf });
    const b = list[labelsOf.indexOf(picked)];
    if (!b) return;
    const data = (await waiting('控えを取っています…', () => postGAS({ action: 'restore', id: b.id }, 120000))).backup;
    if (!data || !Array.isArray(data.products) || !data.products.length || !data.products.every(validProduct)) throw new Error('控えの中身が読めません');
    if (cart.length) { toast('カートを空にしてから行ってください'); return; }
    await waiting('商品を戻しています…', () => replaceProducts(data.products, data.photos || {}));
    toast(`${dtText(b.at)} の控えに戻しました（${products.length}件）`, 5000);
  } catch (e) { backupFail('控えから戻すことが', e); }
}

// ===== 設定・担当 =====
function renderStaffSel() {
  const cur = currentStaff();
  const list = settings.staff || [];
  const sel = $('#staffSel');
  sel.innerHTML = `<option value="">担当：なし</option>` + list.map(s => `<option value="${esc(s)}" ${s === cur ? 'selected' : ''}>担当：${esc(s)}</option>`).join('');
  sel.classList.toggle('hidden', !list.length);
  if (cur && !list.includes(cur)) saveJSON(LS.staff, '');
}
function openSettings() {
  $('#setUrl').value = settings.url;
  $('#setTokenInfo').textContent = localStorage.getItem(SHARED_TOKEN_KEY) ? '合言葉：ポルアプリで入れた合言葉を使います。'
    : settings.token ? '合言葉：このレジに前に入れた物を使っています。ポルアプリの下で入れると、そちらを使います。'
    : '合言葉：まだ入っていません。ポルアプリの下の「合言葉」で入れてください。';
  $('#setStaff').value = (settings.staff || []).join('、'); $('#setFooter').value = settings.footer || '';
  $('#setBig').checked = settings.big; $('#setSamples').checked = settings.sendSamples;
  $('#setEnv').textContent = window.isSecureContext
    ? 'https で開いています：ネットが切れても画面が動きます。'
    : 'http で開いています（MacのLANなど）：オフライン用のしくみは使っていません。データは端末に保存されます。';
  renderQueueBadge(); show($('#settingsModal'));
}
function saveSettings() {
  const url = $('#setUrl').value.trim();
  if (url && !/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { toast('GASのURL（https://script.google.com/…）を入れてください', 4000); return false; }
  settings = {
    url, token: settings.token, big: $('#setBig').checked, sendSamples: $('#setSamples').checked,
    staff: $('#setStaff').value.split(/[、,，]/).map(s => s.trim()).filter(Boolean), footer: $('#setFooter').value.trim(),
  };
  saveJSON(LS.settings, settings); applySettings(); return true;
}
function applySettings() {
  document.body.classList.toggle('big', settings.big);
  $('#modeBadge').classList.toggle('hidden', !isTrial());
  $('#trialCamNote').classList.toggle('hidden', !isTrial());
  renderStaffSel(); renderQueueBadge();
}

// ===== 画面スリープを止める（https で対応している時だけ） =====
async function keepAwake() {
  try { if (window.isSecureContext && 'wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch { /* 何もしない */ }
}

// ===== イベント =====
function bind() {
  // フォームは送らない（CSPで画面の中の onsubmit は使えないので、ここで止める）
  document.querySelectorAll('form').forEach(f => f.addEventListener('submit', e => e.preventDefault()));
  $('#catTabs').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (!b) return; currentCat = b.dataset.cat; $('#search').value = ''; renderGrid(); });
  $('#grid').addEventListener('click', e => { const b = e.target.closest('.pbtn'); if (!b) return; const p = prodById(b.dataset.id); if (p) onProductTap(p, b); });
  $('#search').addEventListener('input', renderGrid);
  $('#btnSort').onclick = async () => { if (sortMode !== 'pop') await countSold(); sortMode = sortMode === 'pop' ? 'reg' : 'pop'; saveJSON(LS.sort, sortMode); renderGrid(); };
  $('#btnSoldMode').onclick = () => { setLabelMode(false); soldMode = true; show($('#soldModeBar')); };
  $('#btnLabelMode').onclick = () => setLabelMode(!labelMode);
  $('#btnLabelDone').onclick = () => setLabelMode(false);
  $('#lbClose').onclick = () => hide($('#labelModal'));
  $('#btnSoldDone').onclick = () => { soldMode = false; hide($('#soldModeBar')); };
  $('#staffSel').onchange = e => saveJSON(LS.staff, e.target.value);

  $('#cart').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const l = cart.find(x => x.id === b.closest('li').dataset.id); if (!l) return;
    const act = b.dataset.act;
    if (act === 'input') { inputForLine(l); return; }
    if (act === 'disc') {
      const d = await askNumber('この商品の値引き', `${prodById(l.productId).name}（${yen(lineBase(l))}）`, l.discount?.value, { discount: l.discount || { type: 'yen' }, allowClear: !!l.discount });
      if (d === undefined) return;
      if (d && d.type === 'yen' && d.value > lineBase(l)) { toast('金額より大きい値引きはできません'); return; }
      snapshot(); l.discount = d; renderCart(); return;
    }
    snapshot();
    if (act === 'inc') l.qty++;
    else if (act === 'dec') { if (l.qty <= 1) cart = cart.filter(x => x !== l); else l.qty--; }
    else if (act === 'del') cart = cart.filter(x => x !== l);
    else if (act === 'opt') { const o = b.dataset.opt; l.options = l.options.includes(o) ? l.options.filter(x => x !== o) : [...l.options, o]; }
    renderCart();
  });
  $('#btnOrderDisc').onclick = async () => {
    const d = await askNumber('会計全体の値引き', `小計 ${yen(cartSubtotal())}`, orderDiscount?.value, { discount: orderDiscount || { type: 'yen' }, allowClear: !!orderDiscount });
    if (d === undefined) return;
    if (d && d.type === 'yen' && d.value > cartSubtotal()) { toast('小計より大きい値引きはできません'); return; }
    snapshot(); orderDiscount = d; renderCart();
  };
  $('#btnUndo').onclick = undo;
  $('#btnClear').onclick = async () => { if (cart.length && await ask('やり直す', 'おかいものを全部消して、最初からにします。', { yes: '消す' })) { snapshot(); cart = []; orderDiscount = null; renderCart(); } };
  $('#btnPay').onclick = openPay;

  $('#camInput').onchange = e => { onPhotoChosen(e.target.files[0]); e.target.value = ''; };
  $('#libInput').onchange = e => { onPhotoChosen(e.target.files[0]); e.target.value = ''; };

  $('#busyCancel').onclick = () => { if (busyStop) busyStop('cancel'); };
  $('#failClose').onclick = () => hide($('#failBar'));

  $('#recList').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const r = recRows.find(x => x.id === b.closest('.reccard').dataset.id); if (!r) return;
    const act = b.dataset.act;
    if (act === 'inc') r.qty++;
    else if (act === 'dec') r.qty = Math.max(1, r.qty - 1);
    else if (act === 'del') recRows = recRows.filter(x => x !== r);
    else if (act === 'pick') { const p = await pickProduct(); if (p) { r.productId = p.id; r.confidence = 1; r.trial = false; r.fuzzy = false; } }
    renderRec();
  });
  $('#recAdd').onclick = async () => { const p = await pickProduct(); if (p) { recRows.push({ id: uid(), productId: p.id, rawName: p.name, qty: 1, confidence: 1 }); renderRec(); } };
  $('#recCancel').onclick = () => { hide($('#recModal')); setStep(cart.length ? 3 : 1); };
  $('#recOk').onclick = recToCart;
  $('#pickGrid').addEventListener('click', e => { const b = e.target.closest('.pbtn'); if (b) closePick(prodById(b.dataset.id)); });
  $('#pickCancel').onclick = () => closePick(null);

  $('#askReasons').addEventListener('click', e => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    askReason = b.dataset.r;
    document.querySelectorAll('#askReasons button').forEach(x => x.classList.toggle('on', x === b));
    $('#askYes').disabled = false;
  });
  $('#askNo').onclick = () => closeAsk(false);
  $('#askYes').onclick = () => closeAsk(askReason || true);

  $('#methods').addEventListener('click', e => { const b = e.target.closest('.method'); if (b) setMethod(b.dataset.m); });
  $('#presets').addEventListener('click', e => { const b = e.target.closest('.preset'); if (b) choosePreset(b); });
  $('#payBack').onclick = () => hide($('#payModal'));
  $('#payOk').onclick = confirmPay;
  $('#btnNext').onclick = () => hide($('#payModal'));
  $('#btnDoneReceipt').onclick = () => lastSale && openReceipt(lastSale);
  $('#rcClose').onclick = () => hide($('#receiptModal'));
  $('#rcPrint').onclick = () => printHTML($('#receipt').innerHTML);

  $('#btnHistory').onclick = () => { hsDay = today(); renderHistory(); show($('#historyModal')); };
  $('#hsPrev').onclick = () => { hsDay = shiftDay(hsDay, -1); renderHistory(); };
  $('#hsNext').onclick = () => { hsDay = shiftDay(hsDay, 1); renderHistory(); };
  $('#hsClose').onclick = () => hide($('#historyModal'));
  $('#hsList').addEventListener('click', e => { const li = e.target.closest('li[data-id]'); if (li) openTx(li.dataset.id); });
  $('#txClose').onclick = () => hide($('#txModal'));
  $('#txReceipt').onclick = () => openReceipt(txOpen, { reprint: true });
  $('#txVoid').onclick = voidTx;
  $('#txRefund').onclick = refundTx;

  $('#btnReport').onclick = () => { rpDay = today(); denomCounts = {}; renderReport(); show($('#reportModal')); };
  $('#rpPrev').onclick = () => { rpDay = shiftDay(rpDay, -1); denomCounts = {}; renderReport(); };
  $('#rpNext').onclick = () => { rpDay = shiftDay(rpDay, 1); denomCounts = {}; renderReport(); };
  $('#rpClose').onclick = () => hide($('#reportModal'));
  $('#rpFloat').onclick = () => addCash('float');
  $('#rpIn').onclick = () => addCash('in');
  $('#rpOut').onclick = () => addCash('out');
  $('#rpDenoms').addEventListener('input', e => { const d = e.target.dataset.d; if (d) { denomCounts[d] = e.target.value; renderCloseResult(); } });
  $('#rpCloseSave').onclick = saveClose;
  $('#rpPrint').onclick = () => printHTML(`<h1>${SHOP}</h1><div class="c">日報 ${rpDay}</div><hr>${$('#rpSummary').innerHTML}<hr>${$('#rpCash').innerHTML}`);
  $('#rpCsvTx').onclick = () => exportCSV('tx');
  $('#rpCsvItems').onclick = () => exportCSV('items');

  $('#btnAdmin').onclick = () => { renderAdmin(); show($('#adminModal')); };
  $('#admClose').onclick = () => hide($('#adminModal'));
  $('#admNew').onclick = () => openEdit(null);
  $('#admList').addEventListener('click', e => { const b = e.target.closest('[data-act=edit]'); if (b) openEdit(prodById(b.closest('li').dataset.id)); });
  $('#admExport').onclick = exportJSON;
  $('#admBackup').onclick = saveBackup;
  $('#admRestore').onclick = restoreBackup;
  $('#admImportFile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importJSON(f); };
  $('#admReset').onclick = async () => {
    if (cart.length) { toast('カートを空にしてから行ってください'); return; }
    if (!(await ask('最初の商品にもどす', 'いまの商品をすべて消して、HPから拾った最初の商品にもどします（取引の記録は残ります）。', { yes: 'もどす' }))) return;
    try { products = await loadSeed(); undoStack = []; saveProducts(); renderAdmin(); renderGrid(); fillSeedPhotos(); toast('最初の商品にもどしました'); }
    catch (e) { toast(failText(e, '最初の商品ファイルを読めませんでした'), 4000); }
  };
  $('#editForm').priceType.onchange = syncPriceFields;
  $('#editSave').onclick = saveEdit;
  $('#editCancel').onclick = () => hide($('#editModal'));
  $('#editDelete').onclick = deleteEdit;
  $('#editPhotoFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f || editing.photoIds.length >= 2) return;
    try {
      const data = await shrink(f, 384, 0.75); const id = uid();
      editing._addedPhotos.push({ id, data }); editing.photoIds.push(id); renderEditPhotos();
    } catch (err) { toast(failText(err, '写真を足せませんでした')); }
  };
  $('#editPhotos').addEventListener('click', e => {
    const b = e.target.closest('button[data-id]'); if (!b) return;
    editing.photoIds = editing.photoIds.filter(x => x !== b.dataset.id);
    if (!editing._addedPhotos.some(a => a.id === b.dataset.id)) editing._removedPhotos.push(b.dataset.id);
    renderEditPhotos();
  });

  $('#btnSettings').onclick = openSettings;
  $('#setClose').onclick = () => { if (saveSettings()) { hide($('#settingsModal')); flushQueue(); } };
  $('#setFlush').onclick = () => { if (saveSettings()) flushQueue({ manual: true }); };

  // ブラウザの「戻る」で古い画面がそのまま出た時は読み直す（残したおかいものと食い違わないように）
  window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  window.addEventListener('online', () => flushQueue());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { applySettings(); keepAwake(); flushQueue(); } });
  setInterval(() => { if (getQueue().length) flushQueue(); }, 60000);
}

// ===== はじめ =====
async function init() {
  // 売上の記録を端末の都合で消さないよう頼む（断られても動きは同じ）
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  moveTrialQueue(); buildKeypad(); bind(); applySettings();
  if (!Array.isArray(products)) {
    try { products = await loadSeed(); } catch (e) { products = []; toast('最初の商品を読めませんでした。「商品」から登録してください。', 5000); }
    saveProducts();
  }
  if (sortMode === 'pop') await countSold();   // 並びが後から動くと押しまちがえるので、数えてから出す
  renderGrid();
  fillSeedPhotos();
  loadLabels();
  // service worker は https（か localhost）の時だけ。http のLANでは使わない
  if ('serviceWorker' in navigator && window.isSecureContext) {
    // 画面はためた物をすぐ出すので、裏で新しい版が入ったら開き直す。まだ何も触っていない時だけ（会計や撮影の途中では動かさない。次に開いた時に新しくなる）
    if (navigator.serviceWorker.controller) {
      let touched = false;
      for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, () => { touched = true; }, { capture: true, once: true });
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (!touched && !flushing) location.reload(); }, { once: true });
    }
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(err => console.warn('service worker 登録失敗', err));
  }
  await restoreCart();   // renderCart より先（先に描くと残した分が消える）
  renderCart();
  keepAwake(); flushQueue();
}
init();
