/**
 * my-stock用：Yahoo!ショッピング商品検索の中継（Google Apps Script）
 *
 * ブラウザからは Yahoo! のAPIを直接呼べないため、ここを通して調べます。
 * Client ID と合言葉はコードに書かず、「プロジェクトの設定 → スクリプト プロパティ」に入れます。
 *   YAHOO_APPID … Yahoo!デベロッパーネットワークで発行した Client ID
 *   TOKEN       … アプリと決めた合言葉（他の人に使われないようにするため。好きな英数字）
 *
 * 呼び方：<ウェブアプリのURL>?jan=4901234567894&token=合言葉
 * 返す形：{ "items": [ { "name": "...", "image": "https://...", "genre": "ラップ", "brand": "..." } ] }
 *         エラーのとき { "error": "token" | "badjan" | "noappid" | "yahoo_429" | "yahoo_<番号>" | "fetch" }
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

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// エディタで「実行」して、Client IDが正しいか確かめる用（ログに結果が出ます）
function testLookup() {
  var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  Logger.log(JSON.stringify(handle_({ jan: '4900000000009', token: token })));
}
