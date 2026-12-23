// ポルカメラの設定。直すのはこのファイルだけ。
// 直したら index.html の ?v= を4か所と sw.js の V を新しい値に変える（変えないと iPhone に古い版が残る）
window.POLCAM = {
  // GASのウェブアプリのURL（/exec で終わる）。空なら「お試しモード」＝どこにも送らない
  GAS_URL: 'https://script.google.com/macros/s/AKfycbyhMqZckukqaTc04da41uMPTqhAeGhHKLm_a2GgeWgNFVzvTD3IYR-1IPR38ReWOQ9U/exec',

  // 商品ボタン。1行足せば増え、1行消せば減る。
  // name＝ファイル名に入る名前。label＝ボタンの文字（省略すると name。\n で改行）
  PRODUCTS: [
    { name: 'シュトレン' },
    { name: 'メロンパン' },
    { name: 'フォカッチャ' },
    { name: 'バナナケーキ' },
    { name: 'その他のパン', label: 'その他の\nパン' },
    { name: 'その他のお菓子', label: 'その他の\nお菓子' },
  ],

  MAX_SECONDS: 120,          // 動画1本の長さの上限（秒）
  VIDEO_BPS: 12000000,       // 動画の画質の目安（1秒あたりのビット数）
  CHUNK_MB: 8,               // 1回に送る大きさ（MB・整数）
};
