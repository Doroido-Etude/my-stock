// 在庫の計算となくなる日の予測（画面に依存しない部分）
(function (root) {
  'use strict';

  const DAY = 24 * 60 * 60 * 1000;

  // 種類の初期値と、1つで約何日もつかの仮の目安（実績がまだ無いときだけ使う）。
  // 種類は画面から追加・変更できる。ここは最初の1回だけ使う初期値。
  const DEFAULT_CATEGORIES = [
    { id: 'detergent', name: '洗剤・柔軟剤', daysPerUnit: 30 },
    { id: 'paper', name: '紙類', daysPerUnit: 5 },
    { id: 'garbage', name: 'ゴミ袋', daysPerUnit: 3 },
    { id: 'bath', name: 'シャンプー・せっけん', daysPerUnit: 45 },
    { id: 'oral', name: '歯みがき', daysPerUnit: 30 },
    { id: 'cleaning', name: '掃除用品', daysPerUnit: 30 },
    { id: 'kitchen', name: '台所用品', daysPerUnit: 20 },
    { id: 'other', name: 'その他', daysPerUnit: 30 },
  ];
  const UNSORTED = { id: '', name: '未分類', daysPerUnit: 30 };

  let categories = DEFAULT_CATEGORIES.map((c) => Object.assign({}, c));
  function setCategories(list) { categories = list; }
  function getCategories() { return categories; }
  function categoryById(id) {
    return categories.find((c) => c.id === id) || UNSORTED;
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
    } else {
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

  const api = { DEFAULT_CATEGORIES, UNSORTED, setCategories, getCategories, categoryById, roundHalf, sortedEvents, usageRates, predict, DAY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StockLogic = api;
})(this);
