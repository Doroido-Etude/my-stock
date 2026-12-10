/**
 * my-stock用：Yahoo!ショッピング商品検索の中継（Google Apps Script）
 *
 * ブラウザからは Yahoo! のAPIを直接呼べないため、ここを通して調べます。
 * Client ID と合言葉はコードに書かず、「プロジェクトの設定 → スクリプト プロパティ」に入れます。
 *   YAHOO_APPID … Yahoo!デベロッパーネットワークで発行した Client ID
 *   TOKEN       … アプリと決めた合言葉（他の人に使われないようにするため。好きな英数字）
 *   GEMINI_KEY  … （任意）Google AI Studio で発行した Gemini API キー。写真から商品名を読むときに使う
 *   GEMINI_MODEL… （任意）使うモデル名。空なら gemini-3.8-flash
 *
 * 呼び方：<ウェブアプリのURL>?jan=4901234567894&token=合言葉
 * 返す形：{ "items": [ { "name": "...", "image": "https://...", "genre": "ラップ", "brand": "..." } ] }
 *         エラーのとき { "error": "token" | "badjan" | "noappid" | "yahoo_429" | "yahoo_<番号>" | "fetch" }
 *
 * 写真から読む：POST 本文 {"token":"合言葉","image":"<JPEGのbase64>"}（Content-Type: text/plain）
 * 返す形：{ "items": [ { "name": "...", "genre": "種類のヒント", "brand": "メーカー" } ] }
 *         エラーのとき { "error": "token" | "nogemini" | "noimage" | "gemini_<番号>" | "unreadable" | "fetch" }
 */

var YAHOO_URL = 'https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch';

function doGet(e) {
  return json_(handle_((e && e.parameter) || {}));
}

function handle_(p) {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('TOKEN');
  if (!token || p.token !== token) return { error: 'token' };

  var jan = String(p.jan || '');
  if (!/^(\d{8}|\d{13})$/.test(jan)) return { error: 'badjan' };

  var appid = props.getProperty('YAHOO_APPID');
  if (!appid) return { error: 'noappid' };

  // 同じJANは6時間覚えておき、Yahoo!への問い合わせを減らす
  var cache = CacheService.getScriptCache();
  var cached = cache.get('jan2:' + jan);
  if (cached) return JSON.parse(cached);

  var url = YAHOO_URL +
    '?appid=' + encodeURIComponent(appid) +
    '&jan_code=' + jan +
    '&results=10&image_size=300';
  var res;
  try {
    res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  } catch (err) {
    return { error: 'fetch' };
  }
  var code = res.getResponseCode();
  if (code !== 200) return { error: 'yahoo_' + code };

  var body = JSON.parse(res.getContentText());
  var seen = {};
  var items = [];
  (body.hits || []).forEach(function (h) {
    var image = (h.exImage && h.exImage.url) || (h.image && (h.image.medium || h.image.small)) || '';
    var key = image || h.name;
    if (!h.name || seen[key]) return;
    seen[key] = true;
    items.push({
      name: h.name,
      image: image,
      genre: (h.genreCategory && h.genreCategory.name) || '',
      brand: (h.brand && h.brand.name) || ''
    });
  });
  var out = { items: items.slice(0, 6) };
  cache.put('jan2:' + jan, JSON.stringify(out), 21600);
  return out;
}

function doPost(e) {
  var p = {};
  try { p = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { p = {}; }
  return json_(readPhoto_(p));
}

// 商品の写真（パッケージ）から、商品名・メーカー・種類をGeminiに読んでもらう
function readPhoto_(p) {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('TOKEN');
  if (!token || p.token !== token) return { error: 'token' };
  var key = props.getProperty('GEMINI_KEY');
  if (!key) return { error: 'nogemini' };
  var image = String(p.image || '');
  if (!image || image.length > 2000000) return { error: 'noimage' };
  var model = props.getProperty('GEMINI_MODEL') || 'gemini-3.8-flash';

  var prompt = 'これは日本の日用品・食品などの商品パッケージの写真です。写っている文字から、買い物リストに書く商品名を読み取ってください。' +
    '商品名にはブランド名・商品名・容量や個数を含め、宣伝文句は入れないでください。' +
    '次の形のJSONだけを返してください：{"name":"商品名","brand":"メーカーやブランド","genre":"商品の種類（例：ラップ、食器用洗剤、ツナ缶、収納ケース）"}。' +
    '読み取れないときは name を空にしてください。';
  var body = {
    contents: [{ parts: [
      { inline_data: { mime_type: 'image/jpeg', data: image } },
      { text: prompt }
    ] }],
    generationConfig: { responseMimeType: 'application/json' }
  };
  var res;
  try {
    res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': key },
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });
  } catch (err) {
    return { error: 'fetch' };
  }
  var code = res.getResponseCode();
  if (code !== 200) return { error: 'gemini_' + code };
  try {
    var out = JSON.parse(res.getContentText());
    var text = out.candidates[0].content.parts.map(function (x) { return x.text || ''; }).join('');
    var r = JSON.parse(text.replace(/^```(json)?|```$/g, '').trim());
    if (!r.name) return { error: 'unreadable' };
    return { items: [{ name: String(r.name), brand: String(r.brand || ''), genre: String(r.genre || ''), image: '' }] };
  } catch (err) {
    return { error: 'unreadable' };
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// エディタで「実行」して、Client IDが正しいか確かめる用（ログに結果が出ます）
function testLookup() {
  var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  Logger.log(JSON.stringify(handle_({ jan: '4900000000009', token: token })));
}
