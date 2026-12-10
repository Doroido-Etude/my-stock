/**
 * my-stock用：Yahoo!ショッピング商品検索の中継（Google Apps Script）
 *
 * ブラウザからは Yahoo! のAPIを直接呼べないため、ここを通して調べます。
 * Client ID と合言葉はコードに書かず、「プロジェクトの設定 → スクリプト プロパティ」に入れます。
 *   YAHOO_APPID … Yahoo!デベロッパーネットワークで発行した Client ID
 *   TOKEN       … アプリと決めた合言葉（他の人に使われないようにするため。好きな英数字）
 *   GEMINI_KEY  … （任意）Google AI Studio で発行した Gemini API キー。写真から商品名を読むときに使う
 *   GEMINI_MODEL… （任意）使うモデル名。空なら gemini-3.8-flash
 *   （GEMINI_KEY があれば、Yahoo!で見つからないJANを Gemini の Google検索で調べる。
 *     そのときは "source":"google" と、Googleの規約で表示が必要な検索候補 "suggest"（HTML）も返す）
 *
 * 呼び方：<ウェブアプリのURL>?jan=4901234567894&token=合言葉
 * 返す形：{ "items": [ { "name": "...", "image": "https://...", "genre": "ラップ", "brand": "..." } ] }
 *         エラーのとき { "error": "token" | "badjan" | "noappid" | "yahoo_429" | "yahoo_<番号>" | "fetch" }
 *
 * 商品ページから読む：<ウェブアプリのURL>?url=https://...&token=合言葉 → { "items": [ { "name", "image" } ] }
 * 写真から読む：POST 本文 {"token":"合言葉","image":"<JPEGのbase64>"}（Content-Type: text/plain）
 * 返す形：{ "items": [ { "name": "...", "genre": "種類のヒント", "brand": "メーカー" } ] }
 *         エラーのとき { "error": "token" | "nogemini" | "noimage" | "gemini_<番号>" | "unreadable" | "fetch" }
 */

var YAHOO_URL = 'https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch';

function doGet(e) {
  var p = (e && e.parameter) || {};
  return json_(p.url ? readPage_(p) : handle_(p));
}

// 商品ページのURL（ニトリネットなど、本人が開いたページ）から、名前と写真を読む。
// リンクを貼ったときのプレビューと同じく、ページに書かれた og:title / og:image を使う。
function readPage_(p) {
  var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token || p.token !== token) return { error: 'token' };
  var url = String(p.url || '');
  if (!/^https:\/\/[^\s]+$/.test(url)) return { error: 'badurl' };
  var res;
  try {
    res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: { 'Accept-Language': 'ja' } });
  } catch (err) {
    return { error: 'fetch' };
  }
  if (res.getResponseCode() !== 200) return { error: 'page_' + res.getResponseCode() };
  var html = res.getContentText('UTF-8').slice(0, 500000);
  function meta(prop) {
    var re1 = new RegExp('<meta[^>]+(?:property|name)=["\']' + prop + '["\'][^>]*content=["\']([^"\']*)["\']', 'i');
    var re2 = new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + prop + '["\']', 'i');
    var m = html.match(re1) || html.match(re2);
    return m ? decode_(m[1]) : '';
  }
  var title = meta('og:title') || meta('twitter:title');
  if (!title) { var t = html.match(/<title[^>]*>([^<]*)<\/title>/i); title = t ? decode_(t[1]) : ''; }
  var image = meta('og:image') || meta('twitter:image');
  if (image && image.indexOf('//') === 0) image = 'https:' + image;
  if (!title) return { error: 'unreadable' };
  return { items: [{ name: title.trim(), image: image, genre: '', brand: '' }], source: 'page' };
}

function decode_(s) {
  return String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); });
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
  var out = { items: items.slice(0, 6), source: 'yahoo' };
  if (items.length === 0 && props.getProperty('GEMINI_KEY')) {
    var g = searchJan_(jan, props);
    if (g.error) return { items: [], searchError: g.error };
    out = g;
  }
  cache.put('jan2:' + jan, JSON.stringify(out), 21600);
  return out;
}

// Yahoo!にないJANを、GeminiにGoogle検索させて調べる
function searchJan_(jan, props) {
  var model = props.getProperty('GEMINI_MODEL') || 'gemini-3.8-flash';
  var prompt = 'JANコード「' + jan + '」の商品を、Google検索で調べてください。' +
    '検索結果にこのJANコードと商品名が一緒に書かれているときだけ、その商品名を答えてください。推測はしないでください。' +
    '商品名にはブランド名・商品名・容量やサイズを含め、宣伝文句は入れないでください。' +
    '答えは次の形のJSONだけにしてください：{"name":"商品名","brand":"メーカーや販売店","genre":"商品の種類（例：ラップ、収納ケース、ツナ缶）"}。' +
    '見つからないときは {"name":""} としてください。';
  var res;
  try {
    res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': props.getProperty('GEMINI_KEY') },
      payload: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], tools: [{ google_search: {} }] }),
      muteHttpExceptions: true
    });
  } catch (err) {
    return { error: 'fetch' };
  }
  var code = res.getResponseCode();
  if (code !== 200) return { error: 'gemini_' + code };
  try {
    var body = JSON.parse(res.getContentText());
    var cand = body.candidates[0];
    var text = cand.content.parts.map(function (x) { return x.text || ''; }).join('');
    var m = text.match(/\{[\s\S]*\}/);
    var r = m ? JSON.parse(m[0]) : {};
    var meta = cand.groundingMetadata || {};
    if (!r.name) return { items: [], source: 'google' };
    return {
      items: [{ name: String(r.name), brand: String(r.brand || ''), genre: String(r.genre || ''), image: '' }],
      source: 'google',
      suggest: (meta.searchEntryPoint && meta.searchEntryPoint.renderedContent) || ''
    };
  } catch (err) {
    return { items: [], source: 'google' };
  }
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
