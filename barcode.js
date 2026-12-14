// バーコード読み取りと、JANコードからYahoo!ショッピングの商品情報を調べる部分
(function () {
  'use strict';

  // ---------- JANコードの確認 ----------
  // チェックデジット（最後の1けた）を計算する。8・12・13・14けた共通
  function checkDigit(body) {
    let sum = 0;
    // 右から数えて奇数桁×3、偶数桁×1
    body.split('').map(Number).reverse().forEach((n, i) => { sum += i % 2 === 0 ? n * 3 : n; });
    return String((10 - (sum % 10)) % 10);
  }
  const okCheck = (code) => checkDigit(code.slice(0, -1)) === code.slice(-1);
  function validJan(code) {
    return /^(\d{8}|\d{13})$/.test(code) && okCheck(code);
  }
  // 8・12・13・14けたのバーコードを、調べるのに使うJANコード（8か13けた）にそろえる。
  // 12けた（アメリカなどのUPC）は頭に0を付ける。14けた（箱・ケースのコード）は、
  // 先頭の1けた（箱の印）を外して中の商品のコードに直す。読めない形なら null。
  function toJan(raw) {
    const code = String(raw || '').replace(/[^0-9]/g, '');
    if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code) || !okCheck(code)) return null;
    if (code.length === 12) return { jan: `0${code}`, fromCase: false };
    if (code.length === 14) {
      if (code[0] === '0') return { jan: code.slice(1), fromCase: false };
      const body = code.slice(1, 13);
      return { jan: body + checkDigit(body), fromCase: true };
    }
    return { jan: code, fromCase: false };
  }

  // ---------- カメラで読み取る ----------
  // 画面いっぱいにカメラを出し、JANコードが読めたら code を返す。やめたら null。
  function scan() {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'scanner';
      wrap.innerHTML = `
        <video playsinline muted autoplay></video>
        <div class="scan-frame"></div>
        <div class="scan-msg">バーコードを枠に合わせてください</div>
        <button type="button" class="btn sub scan-cancel">やめる</button>`;
      document.body.appendChild(wrap);
      const video = wrap.querySelector('video');
      const msg = wrap.querySelector('.scan-msg');
      let stream = null;
      let zxReader = null;
      let done = false;

      function finish(code) {
        if (done) return;
        done = true;
        if (zxReader) { try { zxReader.reset(); } catch (e) { /* 無視 */ } }
        if (stream) stream.getTracks().forEach((t) => t.stop());
        wrap.remove();
        resolve(code);
      }
      // 読み違い防止：正しいJANを2回続けて同じ値で読めたら確定
      let lastCode = '';
      function found(raw) {
        const n = toJan(raw);
        if (!n) return;
        const code = raw.replace(/[^0-9]/g, '');
        if (code === lastCode) {
          if (navigator.vibrate) navigator.vibrate(80);
          finish(code);
        }
        lastCode = code;
      }
      wrap.querySelector('.scan-cancel').addEventListener('click', () => finish(null));

      const constraints = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };

      async function start() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          msg.textContent = 'このブラウザではカメラを使えません。番号を手で入れてください。';
          return;
        }
        // Androidなどブラウザに読み取り機能があるときはそれを使う
        let native = null;
        if ('BarcodeDetector' in window) {
          try {
            const formats = await window.BarcodeDetector.getSupportedFormats();
            if (formats.includes('ean_13')) native = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'itf'].filter((f) => formats.includes(f)) });
          } catch (e) { native = null; }
        }
        try {
          if (native) {
            stream = await navigator.mediaDevices.getUserMedia(constraints);
            video.srcObject = stream;
            await video.play();
            const loop = async () => {
              if (done) return;
              try {
                const codes = await native.detect(video);
                if (codes.length) found(codes[0].rawValue);
              } catch (e) { /* 次のフレームで再挑戦 */ }
              setTimeout(loop, 120);
            };
            loop();
          } else {
            // iPhoneなど：読み取り用ライブラリを使う（初回だけ読み込む）
            await loadZXing();
            if (done) return;
            const ZX = window.ZXing;
            const hints = new Map();
            hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, [ZX.BarcodeFormat.EAN_13, ZX.BarcodeFormat.EAN_8, ZX.BarcodeFormat.UPC_A, ZX.BarcodeFormat.ITF]);
            zxReader = new ZX.BrowserMultiFormatReader(hints, 150);
            await zxReader.decodeFromConstraints(constraints, video, (result) => {
              if (result) found(result.getText());
            });
          }
        } catch (e) {
          msg.textContent = e && e.name === 'NotAllowedError'
            ? 'カメラの使用が許可されていません。ブラウザの設定で許可するか、番号を手で入れてください。'
            : 'カメラを起動できませんでした。番号を手で入れてください。';
        }
      }
      start();
    });
  }

  let zxingPromise = null;
  function loadZXing() {
    if (window.ZXing) return Promise.resolve();
    if (!zxingPromise) {
      zxingPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'vendor/zxing.min.js';
        s.onload = resolve;
        s.onerror = () => { zxingPromise = null; reject(new Error('zxing')); };
        document.head.appendChild(s);
      });
    }
    return zxingPromise;
  }

  // ---------- 中継（Google Apps Script）経由でYahoo!ショッピングを調べる ----------
  class LookupError extends Error {
    constructor(kind, message) { super(message); this.kind = kind; }
  }

  // 「【送料無料】」などの飾りを取って短くする
  function cleanName(s) {
    return String(s || '')
      .replace(/【[^】]*】|［[^］]*］|\[[^\]]*\]|≪[^≫]*≫|《[^》]*》|★[^★\s]*★?|◆|☆/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
  }

  const ERRORS = {
    token: ['auth', '合言葉が中継の設定と合っていません。設定を確かめてください。'],
    noappid: ['auth', '中継にYahoo!のClient IDが入っていません（スクリプト プロパティの YAHOO_APPID）。'],
    badjan: ['other', 'JANコードの形が正しくありません。'],
    yahoo_429: ['busy', '短い時間に調べすぎました。少し待ってからもう一度試してください。'],
    yahoo_401: ['auth', 'Yahoo!のClient IDが正しくないようです。中継の YAHOO_APPID を確かめてください。'],
    yahoo_403: ['auth', 'Yahoo!のClient IDが使えない状態のようです。中継の YAHOO_APPID を確かめてください。'],
    fetch: ['network', '中継からYahoo!につながりませんでした。少し待ってからもう一度試してください。'],
    nogemini: ['nogemini', '写真から読むには、中継のスクリプト プロパティに GEMINI_KEY を入れてください。'],
    noimage: ['other', '写真がうまく送れませんでした。'],
    unreadable: ['other', '写真から商品名を読み取れませんでした。文字が大きく写るように撮り直してください。'],
    gemini_429: ['busy', '今日は写真から読める回数を使い切ったようです。時間をおいて試してください。'],
    gemini_400: ['auth', 'Geminiに断られました。GEMINI_KEY と GEMINI_MODEL を確かめてください。'],
    gemini_403: ['auth', 'GeminiのAPIキーが使えない状態のようです。GEMINI_KEY を確かめてください。'],
    gemini_404: ['auth', 'Geminiのモデルが見つかりません。中継の GEMINI_MODEL を確かめてください。'],
  };

  // 商品ページのURLから名前と写真を読む（中継経由）
  async function readPage(pageUrl, cfg) {
    if (!cfg || !cfg.url || !cfg.token) throw new LookupError('nokey', '調べるための中継がまだ設定されていません。');
    const q = new URLSearchParams({ url: pageUrl, token: cfg.token });
    let res;
    try { res = await fetch(`${cfg.url}${cfg.url.includes('?') ? '&' : '?'}${q}`); } catch (e) {
      throw new LookupError('network', '中継につながりませんでした。電波の状態を確かめてください。');
    }
    let body;
    try { body = await res.json(); } catch (e) {
      throw new LookupError('auth', '中継がページの読み取りに対応していないようです。中継のプログラムを新しくして、デプロイし直してください。');
    }
    if (body.error) {
      const msg = { badurl: 'https:// で始まるURLを入れてください。', unreadable: 'このページからは商品名を読めませんでした。' }[body.error]
        || (ERRORS[body.error] || [])[1] || `ページを読めませんでした（${body.error}）。`;
      throw new LookupError('other', msg);
    }
    return (body.items || []).map((it) => ({ name: cleanName(String(it.name || '').replace(/\s*[|｜]\s*[^|｜]*$/, '')), image: it.image || '', genre: '', brand: '', rawName: String(it.name || '') }));
  }

  // 商品の写真から名前を読む（中継経由でGemini）：[{name, genre, brand, rawName}]
  async function readPhoto(dataUrl, cfg) {
    if (!cfg || !cfg.url || !cfg.token) throw new LookupError('nokey', '調べるための中継がまだ設定されていません。');
    let res;
    try {
      // text/plain にすると、ブラウザの事前確認なしでGoogle Apps Scriptに送れる
      res = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ token: cfg.token, image: String(dataUrl).replace(/^data:image\/\w+;base64,/, '') }) });
    } catch (e) {
      throw new LookupError('network', '中継につながりませんでした。電波の状態を確かめてください。');
    }
    let body;
    try { body = await res.json(); } catch (e) {
      throw new LookupError('auth', '中継が写真の読み取りに対応していないようです。中継のプログラムを新しくして、デプロイし直してください。');
    }
    if (body.error) {
      const [kind, msg] = ERRORS[body.error] || ['other', `写真の読み取りでエラーが出ました（${body.error}）。`];
      throw new LookupError(kind, msg);
    }
    return (body.items || []).filter((it) => it.name).map((it) => ({ name: String(it.name).trim(), image: '', genre: it.genre || '', brand: it.brand || '', rawName: String(it.name) }));
  }

  // JANコードから候補を返す：[{name, image, genre, brand, rawName}]
  async function lookup(jan, cfg) {
    if (!cfg || !cfg.url || !cfg.token) {
      throw new LookupError('nokey', '調べるための中継がまだ設定されていません。');
    }
    const q = new URLSearchParams({ jan, token: cfg.token });
    let res;
    try {
      res = await fetch(`${cfg.url}${cfg.url.includes('?') ? '&' : '?'}${q}`);
    } catch (e) {
      throw new LookupError('network', '中継につながりませんでした。電波の状態か、中継のURLを確かめてください。');
    }
    if (!res.ok) throw new LookupError('auth', `中継から正しい返事がありませんでした（${res.status}）。中継のURLと公開設定を確かめてください。`);
    let body;
    try { body = await res.json(); } catch (e) {
      throw new LookupError('auth', '中継の返事が読めませんでした。中継のURL（/exec で終わるもの）と、アクセスできるユーザーが「全員」になっているか確かめてください。');
    }
    if (body.error) {
      const [kind, msg] = ERRORS[body.error] || ['other', `Yahoo!の検索でエラーが出ました（${body.error}）。`];
      throw new LookupError(kind, msg);
    }
    const seen = new Set();
    const out = [];
    (body.items || []).forEach((it) => {
      const name = cleanName(it.name);
      if (!name || seen.has(it.image || name)) return;
      seen.add(it.image || name);
      out.push({ name, image: it.image || '', genre: it.genre || '', brand: it.brand || '', rawName: String(it.name || '') });
    });
    const list = out.slice(0, 6);
    list.source = body.source || 'yahoo';
    list.suggest = body.suggest || '';
    return list;
  }

  window.StockBarcode = { validJan, toJan, scan, lookup, readPhoto, readPage, LookupError, cleanName };
})();
