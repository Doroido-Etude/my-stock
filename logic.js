// 在庫の計算となくなる日の予測（画面に依存しない部分）
(function (root) {
  'use strict';

  const DAY = 24 * 60 * 60 * 1000;

  // 種類の初期値と、1つで約何日もつかの仮の目安（実績がまだ無いときだけ使う）。
  // 種類は画面から追加・変更できる。ここは最初の1回だけ使う初期値。
  // keywords … 商品名やYahoo!のジャンル名にこの言葉が入っていたら、この種類に自動で分ける
  const DEFAULT_CATEGORIES = [
    { id: 'detergent', name: '洗濯用品', daysPerUnit: 30, keywords: '洗濯,洗濯洗剤,衣料用洗剤,衣類用,柔軟剤,漂白剤,ランドリー,おしゃれ着,洗濯ネット' },
    { id: 'paper', name: '紙類', daysPerUnit: 5, keywords: 'トイレットペーパー,ティッシュ,キッチンペーパー,ペーパータオル' },
    { id: 'garbage', name: 'ゴミ袋', daysPerUnit: 3, keywords: 'ゴミ袋,ごみ袋,ポリ袋,ゴミ箱用' },
    { id: 'bath', name: 'シャンプー・せっけん', daysPerUnit: 45, keywords: 'シャンプー,コンディショナー,リンス,トリートメント,ボディソープ,ハンドソープ,石けん,石鹸,せっけん' },
    { id: 'oral', name: '歯みがき', daysPerUnit: 30, keywords: '歯磨き,歯みがき,ハミガキ,歯ブラシ,ハブラシ,デンタル,オーラルケア' },
    { id: 'skincare', name: 'スキンケア', daysPerUnit: 60, keywords: 'スキンケア,化粧水,乳液,美容液,オールインワン,保湿,フェイスクリーム,ボディクリーム,ハンドクリーム,ボディミルク,日焼け止め,UVケア,洗顔,クレンジング,メイク落とし,リップクリーム,シートマスク,フェイスマスク' },
    { id: 'cleaning', name: '掃除用品', daysPerUnit: 30, keywords: '掃除,クリーナー,モップ,ワイパー,住居用洗剤,トイレ用洗剤,お風呂用洗剤,カビ取り' },
    { id: 'kitchen', name: '台所用品', daysPerUnit: 20, keywords: 'ラップ,アルミホイル,スポンジ,食器用洗剤,クッキングシート,保存袋,キッチン用品' },
    { id: 'food', name: '食品', daysPerUnit: 14, keywords: '食品,パスタ,スパゲッティ,麺,米,調味料,缶詰,レトルト,飲料,ミネラルウォーター,お茶,コーヒー,乾物,小麦粉' },
    { id: 'other', name: 'その他', daysPerUnit: 30, keywords: '' },
  ];
  const UNSORTED = { id: '', name: '未分類', daysPerUnit: 30 };

  let categories = DEFAULT_CATEGORIES.map((c) => Object.assign({}, c));
  function setCategories(list) { categories = list; }
  function getCategories() { return categories; }
  function categoryById(id) {
    return categories.find((c) => c.id === id) || UNSORTED;
  }

  // ジャンル名・商品名から種類を推測する。ジャンルでの一致を優先し、長い言葉ほど強くみる。
  function guessCategory(genre, name) {
    let best = null; let bestScore = 0;
    categories.forEach((c) => {
      const words = String(c.keywords || '').split(/[,、\s]+/).map((w) => w.trim()).filter(Boolean);
      let score = 0;
      words.forEach((w) => {
        if (genre && genre.includes(w)) score += 100 + w.length;
        else if (name && name.includes(w)) score += w.length;
      });
      if (score > bestScore) { bestScore = score; best = c; }
    });
    return best;
  }

  // 商品名の似ている度合い（2文字以上のカタカナ・漢字・英字のまとまりがどれだけ共通するか）
  function nameWords(s) {
    return (String(s || '').match(/[ァ-ヶー]{2,}|[一-龠々]{2,}|[A-Za-z]{3,}/g) || []).map((w) => w.toLowerCase());
  }
  function similarity(a, b) {
    const wa = nameWords(a);
    const lb = String(b || '').toLowerCase();
    let score = 0;
    wa.forEach((w) => { if (lb.includes(w)) score += w.length; });
    // 逆向き（相手の言葉がこちらに入っている）も見る
    const la = String(a || '').toLowerCase();
    nameWords(b).forEach((w) => { if (la.includes(w)) score += w.length; });
    // 「サランラップ」と「クレラップ」のような部分一致（カタカナ3文字のまとまり）も少しだけ数える
    const grams = (s) => {
      const set = new Set();
      (String(s || '').match(/[ァ-ヶー]{3,}/g) || []).forEach((w) => { for (let i = 0; i + 3 <= w.length; i++) set.add(w.slice(i, i + 3)); });
      return set;
    };
    const gb = grams(b);
    grams(a).forEach((g) => { if (gb.has(g)) score += 1; });
    return score;
  }

  // 0.5単位に丸める
  function roundHalf(n) {
    return Math.round(Number(n) * 2) / 2;
  }

  // 記録を日付順に並べる（同じ日時なら入力順）
  function sortedEvents(item) {
    return (item.events || [])
      .map((e, i) => ({ e, i }))
      .sort((a, b) => a.e.date - b.e.date || a.i - b.i)
      .map((x) => x.e);
  }

  // 記録した時点の「見た在庫」と「記録後の在庫」
  function observedOf(ev) {
    return ev.type === 'purchase' ? ev.before : ev.value;
  }
  function afterOf(ev) {
    return ev.type === 'purchase' ? ev.before + ev.bought : ev.value;
  }

  // 前回の記録後の在庫 → 今回見た在庫 の差から、1日あたりの減り方を出す。
  // 計算が合わない回（増えている・日数がほぼ0）は捨てる。
  function usageRates(item) {
    const evs = sortedEvents(item);
    const rates = [];
    for (let k = 1; k < evs.length; k++) {
      const prev = evs[k - 1];
      const cur = evs[k];
      const days = (cur.date - prev.date) / DAY;
      const used = afterOf(prev) - observedOf(cur);
      const ok = days >= 0.5 && used >= 0;
      rates.push({ from: prev.date, to: cur.date, days, used, rate: ok ? used / days : null, ok });
    }
    return rates;
  }

  // なくなる日の予測
  function predict(item, now) {
    now = now || Date.now();
    const evs = sortedEvents(item);
    if (evs.length === 0) return { status: 'nodata' };

    const last = evs[evs.length - 1];
    const lastStock = afterOf(last);

    const valid = usageRates(item).filter((r) => r.ok);
    const recent = valid.slice(-3);
    let rate;
    let basis;
    if (recent.length > 0) {
      rate = recent.reduce((s, r) => s + r.rate, 0) / recent.length;
      basis = { kind: 'actual', count: recent.length };
    }
    // 記録の上で減っていない（同じ数を続けて入れた等）ときは、目安の日数で計算する
    if (!(rate > 0)) {
      const days = item.daysPerUnit > 0 ? item.daysPerUnit : categoryById(item.category).daysPerUnit;
      rate = 1 / days;
      basis = { kind: 'default', daysPerUnit: days, custom: item.daysPerUnit > 0 };
    }

    const elapsed = Math.max(0, (now - last.date) / DAY);
    const estimate = Math.max(0, lastStock - rate * elapsed);

    if (rate <= 0) {
      return { status: 'stable', lastStock, estimate: lastStock, rate, basis, lastDate: last.date };
    }
    const emptyAt = last.date + (lastStock / rate) * DAY;
    const daysLeft = (emptyAt - now) / DAY;
    return { status: 'ok', lastStock, estimate, rate, basis, emptyAt, daysLeft, lastDate: last.date };
  }

  const api = { DEFAULT_CATEGORIES, UNSORTED, guessCategory, similarity, setCategories, getCategories, categoryById, roundHalf, sortedEvents, usageRates, predict, DAY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StockLogic = api;
})(this);
