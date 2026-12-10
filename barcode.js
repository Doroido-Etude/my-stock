// バーコード読み取りと、JANコードから楽天の商品情報を調べる部分
(function () {
  'use strict';

  // ---------- JANコードの確認 ----------
  function validJan(code) {
    if (!/^(\d{8}|\d{13})$/.test(code)) return false;
    const d = code.split('').map(Number);
    const check = d.pop();
    let sum = 0;
    // 右から数えて奇数桁×3、偶数桁×1
    d.reverse().forEach((n, i) => { sum += i % 2 === 0 ? n * 3 : n; });
    return (10 - (sum % 10)) % 10 === check;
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
      function found(code) {
        if (!validJan(code)) return;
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
            if (formats.includes('ean_13')) native = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8'] });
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
            hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, [ZX.BarcodeFormat.EAN_13, ZX.BarcodeFormat.EAN_8]);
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

  // ---------- 楽天で調べる ----------
  const PRODUCT_URL = 'https://openapi.rakuten.co.jp/ichibaproduct/api/Product/Search/20250801';
  const ITEM_URL = 'https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20220601';

  class LookupError extends Error {
    constructor(kind, message) { super(message); this.kind = kind; }
  }

  async function callApi(base, params, keys) {
    const q = new URLSearchParams(Object.assign({
      format: 'json',
      formatVersion: '2',
      applicationId: keys.appId,
      accessKey: keys.accessKey,
    }, params));
    let res;
    try {
      res = await fetch(`${base}?${q}`);
    } catch (e) {
      throw new LookupError('network', '通信できませんでした。電波の状態を確かめてください。');
    }
    if (res.status === 404) return null; // 該当なし
    if (res.status === 401 || res.status === 403) {
      throw new LookupError('auth', '楽天のアプリIDかアクセスキーが正しくないか、許可したサイトにこのアプリのアドレスが入っていません。設定を確かめてください。');
    }
    if (res.status === 429) throw new LookupError('busy', '短い時間に調べすぎました。少し待ってからもう一度試してください。');
    if (!res.ok) throw new LookupError('other', `楽天の検索でエラーが出ました（${res.status}）。`);
    return res.json();
  }

  // 「【送料無料】」などの飾りを取って短くする
  function cleanName(s) {
    return String(s || '')
      .replace(/【[^】]*】|［[^］]*］|\[[^\]]*\]|≪[^≫]*≫|《[^》]*》|★[^★\s]*★?|◆|☆/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
  }
  // 画像のURLを少し大きいサイズにする
  function biggerImage(url) {
    if (!url) return '';
    return url.replace(/_ex=\d+x\d+/, '_ex=400x400');
  }
  const imgOf = (x) => (typeof x === 'string' ? x : x && x.imageUrl) || '';

  // JANコードから候補を返す：[{name, image, source}]
  async function lookup(jan, keys) {
    if (!keys || !keys.appId || !keys.accessKey) {
      throw new LookupError('nokey', '楽天のアプリIDとアクセスキーがまだ設定されていません。');
    }
    const out = [];
    const seen = new Set();
    const add = (name, image, source) => {
      name = cleanName(name);
      if (!name || seen.has(image || name)) return;
      seen.add(image || name);
      out.push({ name, image: biggerImage(image), source });
    };

    // 1. 製品検索（正式な製品名が取れる）
    let p = null;
    try {
      p = await callApi(PRODUCT_URL, { productCode: jan }, keys);
    } catch (e) {
      if (e.kind !== 'other') throw e; // 製品検索だけの不具合なら市場検索へ進む
    }
    if (p) {
      (p.Products || []).forEach((x) => {
        const it = x.Product || x;
        add(it.productName, it.mediumImageUrl || it.smallImageUrl, '楽天 製品検索');
      });
    }
    // 2. 見つからなければ、楽天市場の商品をJANコードで検索
    if (out.length === 0) {
      const r = await callApi(ITEM_URL, { keyword: jan, hits: '10', imageFlag: '1' }, keys);
      if (r) {
        (r.Items || []).forEach((x) => {
          const it = x.Item || x;
          add(it.itemName, imgOf((it.mediumImageUrls || [])[0]) || imgOf((it.smallImageUrls || [])[0]), '楽天市場');
        });
      }
    }
    return out.slice(0, 6);
  }

  window.StockBarcode = { validJan, scan, lookup, LookupError, cleanName };
})();
