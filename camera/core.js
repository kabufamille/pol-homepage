// 端末の中の置き場（IndexedDB）と、送信の手順。画面の部品は触らない。
(function (root) {
  'use strict';

  // ===== 端末の中の置き場。送れたら消す =====
  function connect() {
    return new Promise((ok, ng) => {
      const r = indexedDB.open('polcam', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('meta', { keyPath: 'id' });
        r.result.createObjectStore('blob');
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ng(r.error);
    });
  }

  const drop = (b, id, parts) => { for (let i = 0; i < (parts || 0); i++) b.delete(id + '#' + i); };

  function openStore() {
    let db = null;
    const once = async (mode, fn) => {
      if (!db) {
        db = await connect();
        db.onclose = () => { db = null; };
      }
      const t = db.transaction(['meta', 'blob'], mode);
      return new Promise((ok, ng) => {
        const q = fn(t.objectStore('meta'), t.objectStore('blob'));
        t.oncomplete = () => ok(q && q.result);
        t.onerror = t.onabort = () => ng(t.error || new Error('IndexedDB'));
      });
    };
    // iPhone はアプリを裏に回すと接続を切ることがある。失敗したら開き直して1回だけやり直す
    const run = async (mode, fn) => {
      try { return await once(mode, fn); }
      catch (e) {
        if (e && e.name === 'QuotaExceededError') throw e;
        try { if (db) db.close(); } catch (x) { /* もう閉じている */ }
        db = null;
        return once(mode, fn);
      }
    };
    return {
      // parts＝録画中に置いた1秒ごとのデータの数。まとめた1本を置くのと同時に消す
      add: (item, blob, parts) => run('readwrite', (m, b) => { m.put(item); b.put(blob, item.id); drop(b, item.id, parts); }),
      chunk: (item, data, n) => run('readwrite', (m, b) => { m.put(item); b.put(data, item.id + '#' + n); }),
      part: (id, n) => run('readonly', (m, b) => b.get(id + '#' + n)),
      save: item => run('readwrite', m => { m.put(item); }),
      blob: id => run('readonly', (m, b) => b.get(id)),
      list: () => run('readonly', m => m.getAll()),
      remove: (id, parts) => run('readwrite', (m, b) => { m.delete(id); b.delete(id); drop(b, id, parts); }),
    };
  }

  class SendError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  const UNREADABLE = '読めません。アプリを開き直してください';

  function gasClient(url, getToken, fetchFn) {
    return async (action, data) => {
      let res;
      try {
        // Content-Type を付けない（text/plain になり、事前の問い合わせなしでGASに届く）
        res = await fetchFn(url, { method: 'POST', body: JSON.stringify(Object.assign({ action, token: getToken() }, data)) });
      } catch (e) { throw new SendError('network', '電波がとどきません'); }
      let j;
      try { j = await res.json(); } catch (e) { throw new SendError('server', '受け口から返事がありません'); }
      // 403＝ドライブが受け取らない。いちばん多いのは空きがない時
      if (!j.ok && j.code === 'drive' && /(受付|混み合).*403/.test(j.error)) throw new SendError('drive', 'ドライブがいっぱいかもしれません（403）。けんじに知らせてください');
      if (!j.ok) throw new SendError(j.code || 'server', j.error || '送れませんでした');
      return j;
    };
  }

  /**
   * 1件を送る。item に送り先のURLを覚えさせ（save）、途中で切れても続きから送る。
   * 戻り値＝ドライブでのファイル名
   */
  async function sendItem(item, blob, o) {
    const step = o.chunk;
    let offset = 0, stuck = 0;

    const begin = async () => {
      const r = await o.gas('begin', {
        id: item.id, product: item.product, date: item.date, mime: item.mime, size: blob.size, origin: o.origin, renew: !!item.renew,
      });
      if (r.name) item.name = r.name;
      if (r.done) return true;
      item.url = r.url;
      item.renew = false;
      offset = 0;
      await o.save(item);
      return false;
    };
    // どこまで届いたかをGASに聞く。true＝全部届いている
    const ask = async () => {
      const r = await o.gas('status', { url: item.url, size: blob.size });
      if (r.done) return true;
      if (r.gone) {
        item.url = '';
        item.renew = true; // 次は新しいURLをもらう
        await o.save(item);
        throw new SendError('gone', '送り先の期限が切れました');
      }
      stuck = r.next > offset ? 0 : stuck + 1;
      offset = r.next;
      return false;
    };

    if (item.url ? await ask() : await begin()) return item.name;
    stuck = 0;
    for (;;) {
      if (stuck > 3) throw new SendError('stuck', '電波を確かめてください');
      const end = Math.min(offset + step, blob.size);
      let res = null, body;
      // Safari は IndexedDB から出した Blob をそのまま送ると失敗することがあるので、読み出してから送る
      try { body = await blob.slice(offset, end).arrayBuffer(); }
      catch (e) { throw new SendError('lost', UNREADABLE); }
      try {
        res = await o.fetch(item.url, {
          method: 'PUT',
          headers: { 'Content-Type': item.mime, 'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + blob.size },
          body,
        });
      } catch (e) { /* 電波切れ。下で続きの位置を聞く */ }
      if (res && (res.status === 200 || res.status === 201)) return item.name;
      if (res && res.status === 308 && end < blob.size) {
        // 全部届いた前提で次へ進む。ずれていれば次の回がエラーになり、そこで位置を聞き直す
        offset = end;
      } else {
        if (stuck) await o.wait(1000 * stuck);
        if (await ask()) return item.name;
      }
      if (o.progress) o.progress(offset / blob.size);
    }
  }

  const api = { openStore, gasClient, sendItem, SendError, UNREADABLE };
  if (typeof module !== 'undefined') module.exports = api;
  else root.PolCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
