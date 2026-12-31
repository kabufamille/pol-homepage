(function () {
  'use strict';
  const C = window.POLCAM, Core = window.PolCore;
  const TRIAL = !C.GAS_URL;
  const $ = id => document.getElementById(id);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const TOKEN_KEY = 'polcam_token', COUNT_KEY = 'polcam_sent';
  const BAD_KEY = 'pol.tokenBad'; // 受け口に断られた印（ポルアプリの入口と共通）
  const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
  const gas = TRIAL ? null : Core.gasClient(C.GAS_URL, getToken, (u, o) => fetch(u, o));

  const store = Core.openStore(); // 端末の中の置き場
  const items = new Map();     // 送る前・送信中のもの（id → meta）
  const memBlobs = new Map();  // 置き場に入れられなかった中身
  let product = '', mode = 'video';

  // ===== 画面の切り替え =====
  function show(name) {
    ['home', 'camera', 'review', 'settings'].forEach(s => { $(s).hidden = s !== name; });
  }
  function today() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  C.PRODUCTS.forEach(p => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = p.label || p.name;
    b.addEventListener('click', () => {
      if (!TRIAL && !getToken()) { openSettings('さいしょに合言葉を入れてください'); return; }
      product = p.name;
      openCamera();
    });
    $('products').append(b);
  });

  // 画面を自動で消さないよう頼む。戻り値を呼ぶと元に戻る（使えない端末では何もしない）
  function keepAwake() {
    const lock = (async () => navigator.wakeLock.request('screen'))().catch(() => null);
    return () => { lock.then(l => l && l.release()).catch(() => {}); };
  }

  // ===== カメラ =====
  let stream = null, camSeq = 0, recorder = null, recTimer = 0, busy = false;

  function stopCamera() {
    camSeq++;
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    $('live').srcObject = null;
  }

  function cameraMessage(text) {
    $('cameraMsg').textContent = text || '';
    $('cameraMsg').hidden = !text;
  }

  async function getCamera() {
    // iPhone では「横長」で頼むと、縦に持った時に縦長 1080×1920 で届く。
    // 「縦長」で頼むと iOS 26.6 以降で横倒しになる報告がある（WebKit Bug 323550）
    const photo = mode === 'photo';
    const video = { facingMode: { ideal: 'environment' }, width: { ideal: photo ? 3840 : 1920 }, height: { ideal: photo ? 2160 : 1080 }, frameRate: { ideal: 30 } };
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) throw new Error('no camera');
    if (photo) return md.getUserMedia({ video });
    try { return await md.getUserMedia({ video, audio: true }); }
    catch (e) { return md.getUserMedia({ video }); } // マイクが使えなければ音なしで撮る
  }

  // お試しモードでカメラが無いPC用：動く絵をカメラの代わりにする
  function sampleCamera() {
    const c = document.createElement('canvas');
    c.width = 1080; c.height = 1920;
    const g = c.getContext('2d');
    const draw = () => {
      const t = Date.now() / 1000;
      g.fillStyle = '#5a3d2b'; g.fillRect(0, 0, 1080, 1920);
      g.fillStyle = '#f3b562'; g.beginPath(); g.arc(540 + 250 * Math.sin(t), 960, 230, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = '700 76px sans-serif'; g.textAlign = 'center';
      g.fillText('見本の映像', 540, 420);
      g.fillText('（カメラの代わり）', 540, 530);
    };
    draw();
    const s = c.captureStream(30), timer = setInterval(draw, 33), track = s.getVideoTracks()[0];
    const stop = track.stop.bind(track);
    track.stop = () => { clearInterval(timer); stop(); };
    return s;
  }

  async function openCamera() {
    show('camera');
    $('productName').textContent = product;
    await startCamera();
  }

  async function startCamera() {
    stopCamera();
    const seq = camSeq, live = freshLive();
    $('shutter').disabled = true;
    $('timer').textContent = '';
    $('micMsg').hidden = true;
    drawMode();
    cameraMessage('カメラを開いています');
    let s;
    try {
      s = await getCamera();
    } catch (e) {
      if (TRIAL && e.name !== 'NotAllowedError') s = sampleCamera();
      else {
        if (seq === camSeq) cameraMessage('カメラが使えません\nもどって、もう一度ひらき「許可」を押してください');
        return;
      }
    }
    if (seq !== camSeq) { s.getTracks().forEach(t => t.stop()); return; } // 待つ間に画面が変わった
    stream = s;
    live.srcObject = s;
    $('micMsg').hidden = mode === 'photo' || s.getAudioTracks().length > 0;
    s.getVideoTracks()[0].addEventListener('ended', () => {
      if (stream !== s) return;
      if (recorder) stopRecording();
      cameraMessage('カメラが止まりました\nもどって、もう一度ひらいてください');
      $('shutter').disabled = true;
    });
    try { await live.play(); } catch (e) { /* 次の確認で分かる */ }
    // 最初の1コマが届くまで、縦横の大きさは信用できない
    for (let i = 0; i < 100 && !live.videoWidth; i++) await wait(50);
    if (seq !== camSeq) return;
    if (!live.videoWidth) { cameraMessage('カメラの映像が出ません\nもどって、もう一度ひらいてください'); return; }
    cameraMessage(live.videoWidth > live.videoHeight && navigator.maxTouchPoints ? 'iPhoneを縦に持ってください' : '');
    $('shutter').disabled = false;
  }
  function watchSize(v) {
    v.addEventListener('resize', () => {
      if (v === $('live') && stream && v.videoWidth && !$('shutter').disabled) {
        cameraMessage(v.videoWidth > v.videoHeight && navigator.maxTouchPoints ? 'iPhoneを縦に持ってください' : '');
      }
    });
  }
  watchSize($('live'));
  // 同じ video に2回目の映像をつなぐと、iPhoneで小さく出ることがあるので、毎回作り直す
  function freshLive() {
    const v = document.createElement('video');
    v.id = 'live';
    ['autoplay', 'playsinline', 'muted'].forEach(a => v.setAttribute(a, ''));
    v.autoplay = v.playsInline = v.muted = true;
    $('live').replaceWith(v);
    watchSize(v);
    return v;
  }

  function drawMode() {
    const rec = !!recorder;
    $('modeVideo').setAttribute('aria-pressed', mode === 'video');
    $('modePhoto').setAttribute('aria-pressed', mode === 'photo');
    $('modeVideo').disabled = $('modePhoto').disabled = $('back').disabled = rec;
    $('shutter').className = 'shutter' + (mode === 'photo' ? ' photo' : '') + (rec ? ' rec' : '');
    $('shutter').setAttribute('aria-label', mode === 'photo' ? '写真を撮る' : rec ? '撮るのを止める' : '動画を撮る');
  }
  function setMode(m) { if (m !== mode && !recorder && !busy) { mode = m; startCamera(); } }
  $('modeVideo').addEventListener('click', () => setMode('video'));
  $('modePhoto').addEventListener('click', () => setMode('photo'));
  $('back').addEventListener('click', () => { if (!recorder && !busy) { stopCamera(); show('home'); } });

  $('shutter').addEventListener('click', () => {
    if (busy || !stream) return;
    if (mode === 'photo') takePhoto();
    else if (recorder) stopRecording();
    else startRecording();
  });

  async function takePhoto() {
    busy = true;
    $('shutter').disabled = true;
    try {
      const v = $('live'), c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
      if (!blob) throw new Error('no photo');
      await finishShot(blob, 'image/jpeg');
    } catch (e) {
      $('shutter').disabled = false;
      cameraMessage('撮れませんでした\nもう一度押してください');
    } finally { busy = false; }
  }

  function videoType() {
    const list = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4'];
    if (TRIAL) list.push('video/webm'); // PCでの確認用。GASは受け取らない
    return list.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }

  function startRecording() {
    const type = videoType();
    if (!type) { cameraMessage('このiPhoneでは動画を撮れません\niOSを新しくしてください'); return; }
    const parts = [];
    // 撮りながら1秒ごとに端末へ置く（録画中にアプリが閉じても残るように）
    const rec = { id: crypto.randomUUID(), state: 'rec', product, date: today(), kind: 'video', mime: type.split(';')[0], size: 0, parts: 0, url: '', name: '', at: Date.now() };
    if (!stream.getAudioTracks().length) rec.noSound = true;
    let saved = 0, allowSleep = () => {}, journal = Promise.resolve(), journalOk = true;
    let r;
    try {
      r = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: C.VIDEO_BPS });
      r.ondataavailable = e => {
        if (!e.data || !e.data.size) return;
        const n = parts.push(e.data) - 1;
        journal = journal.then(async () => {
          if (!journalOk) return; // 1つ抜けたら後ろは置かない（歯抜けの動画を作らない）
          try { await store.chunk(Object.assign({}, rec, { parts: n + 1 }), e.data, n); saved = n + 1; }
          catch (x) { journalOk = false; }
        });
      };
      r.onerror = () => stopRecording();
      r.onstop = async () => {
        clearInterval(recTimer);
        allowSleep();
        recorder = null;
        busy = true; // 端末に置き終わるまで次を撮らせない
        drawMode();
        $('timer').textContent = '';
        try {
          await journal;
          const mime = (r.mimeType || type).split(';')[0];
          const blob = new Blob(parts, { type: mime });
          if (!blob.size) throw new Error('no video');
          await finishShot(blob, mime, rec.id, saved, rec.noSound);
        } catch (e) { cameraMessage('撮れませんでした\nもう一度押してください'); }
        finally { busy = false; }
      };
      r.start(1000);
    } catch (e) { cameraMessage('撮れませんでした\nもう一度押してください'); return; }
    recorder = r;
    allowSleep = keepAwake(); // 画面が消えると録画が止まるので、撮り終わるまで消さない
    cameraMessage('');
    drawMode();
    const t0 = Date.now();
    const tick = () => {
      const s = Math.floor((Date.now() - t0) / 1000);
      $('timer').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (s >= C.MAX_SECONDS) stopRecording();
    };
    tick();
    recTimer = setInterval(tick, 250);
  }
  function stopRecording() {
    if (recorder && recorder.state !== 'inactive') { busy = true; recorder.stop(); }
  }

  // ===== 撮ったものの確認 =====
  let shot = null, shotUrl = '';

  // 「送る」を押す前にアプリが閉じても消えないよう、撮った時点で端末の中に置く
  async function finishShot(blob, mime, id, parts, noSound) {
    const item = {
      id: id || crypto.randomUUID(), state: 'review', product, date: today(), kind: mime.indexOf('image/') === 0 ? 'photo' : 'video',
      mime, size: blob.size, url: '', name: '', at: Date.now(),
    };
    if (noSound) item.noSound = true;
    try { await store.add(item, blob, parts); }
    catch (e) { item.parts = parts; memBlobs.set(item.id, blob); }
    items.set(item.id, item);
    showReview(item, blob);
  }

  // 録画の途中で閉じた分を1本にまとめて、確認待ちにする。全部読めない時は何も消さずに残す
  async function recover(rec) {
    const bufs = [];
    for (let i = 0; i < rec.parts; i++) {
      try { bufs.push(await (await store.part(rec.id, i)).arrayBuffer()); }
      catch (e) { notice = '録画の途中のデータが' + Core.UNREADABLE; return; }
    }
    const blob = new Blob(bufs, { type: rec.mime });
    const item = Object.assign({}, rec, { state: 'review', cut: true, size: blob.size, parts: 0 });
    try { await store.add(item, blob, rec.parts); }
    catch (e) { item.parts = rec.parts; memBlobs.set(item.id, blob); }
    items.set(item.id, item);
  }

  function showReview(item, blob) {
    shot = item;
    shotUrl = URL.createObjectURL(blob);
    const v = $('playback'), p = $('photo'), isPhoto = item.kind === 'photo';
    v.hidden = isPhoto; p.hidden = !isPhoto;
    $('reviewName').textContent = item.product;
    v.muted = true; // 音なしで始める（音つきだと自動で再生できない）
    drawSound(item);
    note(memBlobs.has(item.id) ? '送り終わるまで、アプリを閉じないでください' : '');
    const measured = (w, h) => {
      if (shot !== item) return;
      $('lastShot').textContent = '最後に撮ったもの：' + w + '×' + h + '・' + (item.size / 1048576).toFixed(1) + 'MB・' + item.mime;
      if (w > h && navigator.maxTouchPoints) note('横向きに撮れています。縦に持って撮り直してください');
    };
    if (isPhoto) { p.onload = () => measured(p.naturalWidth, p.naturalHeight); p.src = shotUrl; }
    else {
      // 途中で切れた動画は、開けると分かるまで送れないようにする
      let dead = false;
      const broken = () => {
        if (shot !== item || !item.cut) return;
        dead = true;
        $('send').disabled = true;
        note('この動画は壊れていて開けないので、送れません。「撮り直す」を押すと消えます');
      };
      // 映像の大きさは、読み込みより後（resize）で分かることがある
      const ready = () => { if (shot === item && item.cut && !dead && v.videoWidth) $('send').disabled = false; };
      v.onerror = broken;
      v.onresize = ready;
      v.onloadedmetadata = () => { ready(); measured(v.videoWidth, v.videoHeight); };
      // エラーも出ず大きさも分からない時は、知らせたうえで人が見て決める
      if (item.cut) setTimeout(() => {
        if (shot !== item || dead || !$('send').disabled) return;
        $('send').disabled = false;
        note('映像を確かめられませんでした。再生して映像が見えないときは、送らずに「撮り直す」を押してください');
      }, 8000);
      v.src = shotUrl;
      v.play().catch(() => {});
    }
    $('retake').disabled = false;
    $('send').disabled = !!item.cut;
    if (item.cut) note('録画の途中で閉じたので、途中までの動画です。再生して確かめてから送ってください');
    show('review');
    function note(t) { $('reviewMsg').textContent = t; $('reviewMsg').hidden = !t; }
  }

  function drawSound(item) {
    const b = $('sound');
    b.hidden = item.kind === 'photo';
    b.disabled = !!item.noSound;
    b.textContent = item.noSound ? '音は入っていません' : $('playback').muted ? '音を出す' : '音を消す';
  }
  $('sound').addEventListener('click', () => {
    if (!shot || shot.noSound) return;
    const v = $('playback');
    v.muted = !v.muted;
    v.play().catch(() => {});
    drawSound(shot);
  });

  function closeReview() {
    $('playback').removeAttribute('src'); $('playback').load();
    $('photo').removeAttribute('src');
    URL.revokeObjectURL(shotUrl);
    product = shot.product;
    shot = null;
    if (stream && stream.getVideoTracks()[0].readyState === 'live') { show('camera'); $('shutter').disabled = false; $('live').play().catch(() => {}); }
    else openCamera();
  }

  // 端末から消す。呼んでよいのは「撮り直す」を押した時と、送り終わった時だけ
  async function forget(id) {
    const parts = items.has(id) ? items.get(id).parts : 0;
    items.delete(id);
    memBlobs.delete(id);
    await store.remove(id, parts).catch(() => {});
  }
  // 覚え書きに失敗しても送信は続けられる（番号が同じなら、GASが同じ送り先を返す）
  const saveMeta = async item => { if (!memBlobs.has(item.id)) await store.save(item).catch(() => {}); };
  // 端末から読む。だめなら少し待って読み直し、それでもだめなら null（消さない）
  async function readBlob(id) {
    if (memBlobs.has(id)) return memBlobs.get(id);
    for (let i = 0; i < 3; i++) {
      if (i) await wait(500);
      const b = await store.blob(id).catch(() => null);
      if (b && b.size) return b;
    }
    return null;
  }

  $('retake').addEventListener('click', async () => {
    // 動画は撮り直しがきかないので、押しまちがいで消さないようにたずねる
    if (shot.kind === 'video' && !window.confirm('撮った動画を消して、撮り直しますか？')) return;
    $('retake').disabled = $('send').disabled = true;
    await forget(shot.id);
    closeReview();
  });
  $('send').addEventListener('click', async () => {
    $('retake').disabled = $('send').disabled = true;
    const item = shot;
    item.state = 'queue';
    await saveMeta(item);
    closeReview();
    pump();
  });

  // ===== 送信（1件ずつ） =====
  let pumping = false, failed = '', notice = '', percent = 0, retryTimer = 0;
  const queued = () => [...items.values()].filter(i => i.state === 'queue').sort((a, b) => a.at - b.at);

  // その1件だけの問題で送れないもの。後ろの送信を止めないよう脇に置く（次に開いた時か「もう一度送る」でまた試す）
  const bad = () => [...items.values()].filter(i => i.state === 'bad');
  const ITEM_ERRORS = ['lost', 'size', 'type', 'request'];

  function sentToday() {
    try { const s = JSON.parse(localStorage.getItem(COUNT_KEY)); return s && s.date === today() ? s.n : 0; } catch (e) { return 0; }
  }

  // ホーム画面のポルアプリのアイコンに、レジとカメラの未送信の合計を出す（使えない端末では何もしない）
  function setIconBadge(n) {
    localStorage.setItem('polcam.pending', n);
    if (!navigator.setAppBadge) return;
    let reg = 0;
    try { reg = JSON.parse(localStorage.getItem('pol.sendQueue') || '[]').length; } catch {}
    try { const t = JSON.parse(localStorage.getItem('pol.tsushin') || '{}'); reg += (t.wait || 0) + (t.photo || 0); } catch {}
    (n + reg ? navigator.setAppBadge(n + reg) : navigator.clearAppBadge()).catch(() => {});
  }

  function drawStatus() {
    const n = queued().length + bad().length, done = sentToday(), t = [];
    if (failed && !pumping) t.push('送れていません ' + n + '件\n' + failed);
    else if (n) t.push('送信中 ' + n + '件' + (percent ? ' ' + percent + '%' : '') + '（閉じないで）');
    else if (notice) t.push(notice);
    if (!t.length || (done && !failed && !notice)) t.push('今日 ' + done + '件 送りました');
    $('statusText').textContent = t.join(' ・ ');
    setIconBadge(n);
    $('retry').hidden = !failed || pumping;
  }

  async function pump() {
    if (pumping) { drawStatus(); return; }
    pumping = true;
    clearTimeout(retryTimer);
    failed = '';
    let used = '';
    const allowSleep = keepAwake();
    try {
      for (let q; (q = queued()).length;) {
        const item = q[0];
        used = getToken();
        percent = 0;
        drawStatus();
        if (TRIAL) await wait(1500);
        else try {
          const blob = await readBlob(item.id);
          if (!blob) throw new Core.SendError('lost', Core.UNREADABLE);
          await Core.sendItem(item, blob, {
            gas, fetch: (u, o) => fetch(u, o), save: saveMeta, wait, origin: location.origin, chunk: C.CHUNK_MB * 1048576,
            progress: p => { percent = Math.floor(p * 100); drawStatus(); },
          });
        } catch (e) {
          const known = e instanceof Core.SendError;
          if (known && ITEM_ERRORS.indexOf(e.code) < 0) throw e; // 電波や合言葉など、全部に関わるもの
          item.state = 'bad';
          item.error = known ? e.message : Core.UNREADABLE;
          continue;
        }
        await forget(item.id);
        localStorage.setItem(COUNT_KEY, JSON.stringify({ date: today(), n: sentToday() + 1 }));
      }
    } catch (e) {
      failed = (e instanceof Core.SendError && e.message) || '電波を確かめてください';
      // 断られたのが今の合言葉なら、ポルアプリの入口に入れ直す欄を出す（待つ間に入れ直した時は印を付けない）
      if (e.code === 'auth' && used && used === getToken()) localStorage.setItem(BAD_KEY, '1');
      // 合言葉ちがいなどは、待っても直らないので自動では繰り返さない
      if (['network', 'stuck', 'gone', 'drive', 'server'].indexOf(e.code) >= 0) retryTimer = setTimeout(pump, 30000);
    }
    if (!failed && bad().length) failed = bad()[0].error;
    allowSleep();
    percent = 0;
    pumping = false;
    drawStatus();
  }
  const retryAll = () => { bad().forEach(i => { i.state = 'queue'; }); if (queued().length) pump(); };
  $('retry').addEventListener('click', retryAll);
  window.addEventListener('online', () => { if (queued().length) pump(); });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopRecording(); return; } // 途中まで撮れた分は残す
    retryAll();
    const dead = !stream || stream.getVideoTracks()[0].readyState !== 'live';
    if (!$('camera').hidden && dead && !recorder && !busy) startCamera();
  });

  // ===== ポルアプリへ戻る =====
  // 送り終わる前に移ると送信が止まるので、先にたずねる
  document.querySelectorAll('.toapp').forEach(a => a.addEventListener('click', e => {
    // 送れずに脇に置いたもの（bad）も、端末に保存できていなければ移ると消える
    const lose = queued().concat(bad()).some(i => memBlobs.has(i.id));
    if (!queued().length && !lose) return;
    if (!window.confirm('まだ送り終わっていません。\n' + (lose ? '移ると、撮ったものが消えます。' : '移ると送信が止まります（次にポルカメラを開くと続きを送ります）。') + '\n移りますか？')) e.preventDefault();
  }));

  // ===== 設定 =====
  function openSettings(msg) {
    stopCamera();
    $('token').value = getToken();
    $('tokenMsg').textContent = msg || (TRIAL ? 'お試し中なので、合言葉はいりません' : '');
    $('tokenForm').querySelectorAll('input, button').forEach(x => { x.disabled = TRIAL; });
    show('settings');
  }
  $('openSettings').addEventListener('click', () => openSettings());
  $('closeSettings').addEventListener('click', () => show('home'));
  $('tokenForm').addEventListener('submit', async e => {
    e.preventDefault();
    const value = $('token').value.trim();
    // 空で保存すると、レジと共通の合言葉が消えるので断る
    if (!value) { $('tokenMsg').textContent = '合言葉を入れてください（空では保存しません）'; return; }
    $('saveToken').disabled = true;
    $('tokenMsg').textContent = '確かめています';
    // レジと共通なので、受け口で確かめてから書き換える
    let err = null;
    try { await Core.gasClient(C.GAS_URL, () => value, fetchFor(20000))('ping'); }
    catch (x) { err = x; }
    $('saveToken').disabled = false;
    const now = getToken(), usable = now && !localStorage.getItem(BAD_KEY);
    if (!err) {
      saveToken(value);
      $('tokenMsg').textContent = 'つながりました。もどって撮れます';
    } else if (err.code === 'auth') {
      if (now === value) localStorage.setItem(BAD_KEY, '1');
      $('tokenMsg').textContent = '合言葉がちがいます。' + (now === value ? '' : '保存していません。') + (usable && now !== value ? '前の合言葉のまま使えます' : 'もう一度入れてください');
    } else if (usable && now !== value) {
      $('tokenMsg').textContent = err.message + '。確かめられないので、前の合言葉のままにしています。電波のよい所で、もう一度「保存する」を押してください';
    } else {
      // 使える合言葉がまだ無い時は、撮れるように入れておく。ちがっていれば送る時に分かり、撮ったものは端末に残る
      if (now !== value) saveToken(value);
      $('tokenMsg').textContent = err.message + '。合言葉はまだ確かめていませんが、もどって撮れます。撮ったものは端末に残り、つながったら送ります';
    }
    if (getToken() === value && queued().length) pump();
  });
  function saveToken(value) {
    localStorage.setItem(TOKEN_KEY, value);
    localStorage.removeItem(BAD_KEY);
    localStorage.setItem('pol.live', '1'); // レジ：合言葉を持った端末は、以後お試し扱いにしない（入口と同じ）
  }
  // 電波が弱い時に待ち続けないよう、時間で打ち切る
  function fetchFor(ms) {
    return (u, o) => {
      const ctl = new AbortController();
      setTimeout(() => ctl.abort(), ms);
      return fetch(u, Object.assign({ signal: ctl.signal }, o));
    };
  }

  // ===== 起動 =====
  (async () => {
    $('trial').hidden = !TRIAL;
    // 画面はためた物をすぐ出すので、裏で新しい版が入ったら開き直す。まだ何も触っていない時だけ（送っている間と、触った後は、次に開いた時に新しくなる）
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      let touched = false;
      ['pointerdown', 'keydown'].forEach(t => window.addEventListener(t, () => { touched = true; }, { capture: true, once: true }));
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (!touched && !pumping && !recorder && !busy) location.reload(); }, { once: true });
    }
    // 電波なしでも開けるようにする
    if (navigator.serviceWorker) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
    drawStatus();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    let list = null;
    for (let i = 0; i < 3 && !list; i++) {
      if (i) await wait(500);
      list = await store.list().catch(() => null);
    }
    if (!list) notice = '端末の中を' + Core.UNREADABLE;
    (list || []).forEach(i => { if (i.state === 'bad') i.state = 'queue'; items.set(i.id, i); });
    for (const rec of (list || []).filter(i => i.state === 'rec')) await recover(rec);
    // 「送る」を押す前に閉じたものがあれば、その確認画面から始める。読めないものは消さずに残す
    for (const left of [...items.values()].filter(i => i.state === 'review').sort((a, b) => a.at - b.at)) {
      const blob = await readBlob(left.id);
      if (!blob) { notice = '撮ったものが' + Core.UNREADABLE; continue; }
      // 待つ間に撮り始めていたら邪魔しない（次に開いた時に出る）
      if (!$('home').hidden) showReview(left, blob);
      break;
    }
    if (queued().length) pump(); else drawStatus();
  })();
})();
