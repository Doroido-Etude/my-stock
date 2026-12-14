(function () {
  'use strict';
  const L = window.StockLogic;
  const KEY = 'stock-goyomi-v1';
  const DAY = L.DAY;

  // ---------- 保存 ----------
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (d && Array.isArray(d.items)) return d;
    } catch (e) { /* 壊れていたら空で始める */ }
    return { items: [] };
  }
  let data = load();
  function initCategories() {
    if (!Array.isArray(data.categories) || data.categories.length === 0) {
      data.categories = L.DEFAULT_CATEGORIES.map((c) => Object.assign({}, c));
      data.catVersion = 2;
    }
    if ((data.catVersion || 0) < 2) {
      // 前の版のデータ：見分ける言葉と「食品」を足す
      data.categories.forEach((c) => {
        const d = L.DEFAULT_CATEGORIES.find((x) => x.id === c.id);
        if (c.keywords === undefined) c.keywords = d ? d.keywords : '';
      });
      if (!data.categories.some((c) => c.id === 'food')) {
        const food = Object.assign({}, L.DEFAULT_CATEGORIES.find((x) => x.id === 'food'));
        const i = data.categories.findIndex((c) => c.id === 'other');
        if (i >= 0) data.categories.splice(i, 0, food); else data.categories.push(food);
      }
      data.catVersion = 2;
      try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* 次の保存で書く */ }
    }
    if (addSkincare()) { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* 次の保存で書く */ } }
    L.setCategories(data.categories);
  }
  // 版3：「スキンケア」を足す（家で共有中のデータにも使う）。足したら true
  function addSkincare() {
    if ((data.catVersion || 0) >= 4) return false;
    // 版4：「洗剤・柔軟剤」を「洗濯用品」に（掃除の洗剤と混ざらないように）
    const det = data.categories.find((c) => c.id === 'detergent');
    if (det) {
      if (det.name === '洗剤・柔軟剤') det.name = '洗濯用品';
      if (det.keywords === '洗濯洗剤,衣料用洗剤,柔軟剤,漂白剤,洗剤') det.keywords = L.DEFAULT_CATEGORIES.find((x) => x.id === 'detergent').keywords;
    }
    if ((data.catVersion || 0) >= 3) { data.catVersion = 4; return true; }
    if (!data.categories.some((c) => c.id === 'skincare')) {
      const sk = Object.assign({}, L.DEFAULT_CATEGORIES.find((x) => x.id === 'skincare'));
      const i = data.categories.findIndex((c) => c.id === 'cleaning' || c.id === 'food' || c.id === 'other');
      if (i >= 0) data.categories.splice(i, 0, sk); else data.categories.push(sk);
    }
    data.catVersion = 4;
    return true;
  }
  initCategories();
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      cloudPush();
      return true;
    } catch (e) {
      alert('保存できませんでした。端末の保存容量がいっぱいの可能性があります。写真を減らしてください。');
      return false;
    }
  }
  // 家族で共有中なら、変わった分だけクラウドへ送る（save より先に宣言しておく）
  const C = window.StockCloud;
  const cloud = { user: null, houseId: null, house: null, ready: !(C && C.available), msg: '' };
  function cloudPush() {
    if (!cloud.houseId) return;
    C.push(data).catch((e) => { cloud.msg = C.message(e); });
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  // 「いつもの／NG」を item.mark にまとめる（前の版の item.usual と NG一覧から移す）
  function initMarks() {
    if ((data.markVersion || 0) >= 1) return;
    const added = [];
    data.items.forEach((item) => {
      if (item.mark === undefined) item.mark = item.usual ? 'usual' : '';
      delete item.usual;
      (Array.isArray(item.ng) ? item.ng : []).forEach((n) => {
        added.push({ id: uid(), createdAt: Date.now(), events: [], name: n.name, jan: n.jan || '', photo: n.photo || '',
          category: item.category, location: item.location, mark: 'ng', ngMemo: n.memo || '' });
      });
      delete item.ng;
    });
    data.items = data.items.concat(added);
    data.markVersion = 1;
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* 次の保存で書く */ }
  }
  initMarks();
  const isUsual = (i) => i.mark === 'usual';
  const isNg = (i) => i.mark === 'ng';
  const findItem = (id) => data.items.find((i) => i.id === id);
  // アーカイブしていない商品だけ
  const activeItems = () => data.items.filter((i) => !i.archived);

  // ---------- 小物 ----------
  const $ = (sel, el) => (el || document).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtNum = (n) => (Math.round(n * 2) / 2).toString();
  const fmtDate = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
  const fmtDateY = (t) => { const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };
  function todayInput() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  // 入力日付 → その日の時刻（今日なら今の時刻、過去日ならその日の正午）
  function dateFromInput(v) {
    if (!v || v === todayInput()) return Date.now();
    const [y, m, d] = v.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0).getTime();
  }
  // 下に短く出す。横か下にスワイプすると消える
  function toast(msg) {
    document.querySelectorAll('.toast').forEach((x) => x.remove());
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    let gone = false;
    const hide = (dx, dy) => {
      if (gone) return;
      gone = true;
      t.classList.remove('dragging');
      t.classList.add('out');
      t.style.transform = `translate(${dx}px, ${dy}px)`;
      setTimeout(() => t.remove(), 200);
    };
    const timer = setTimeout(() => hide(0, 0), 1500);
    let sx = 0, sy = 0, dragging = false;
    t.addEventListener('pointerdown', (e) => { dragging = true; sx = e.clientX; sy = e.clientY; t.classList.add('dragging'); t.setPointerCapture(e.pointerId); });
    t.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx, dy = Math.max(0, e.clientY - sy);
      t.style.transform = `translate(${dx}px, ${dy}px)`;
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 40 || dy > 30) { clearTimeout(timer); hide(dx * 4, Math.max(0, dy) * 4); }
      else { t.classList.remove('dragging'); t.style.transform = ''; }
    };
    t.addEventListener('pointerup', end);
    t.addEventListener('pointercancel', end);
  }
  function thumbHtml(item, cls) {
    return item.photo
      ? `<img class="${cls}" src="${esc(item.photo)}" alt="">`
      : `<div class="${cls}">📦</div>`;
  }
  function stepper(id, value, min, optional) {
    return `<div class="stepper">
      <button type="button" data-step="${id}" data-d="-0.5" data-min="${min}">−</button>
      <input id="${id}" type="number" inputmode="decimal" step="0.5" min="${min}" value="${value}"${optional ? '' : ' required'}>
      <button type="button" data-step="${id}" data-d="0.5" data-min="${min}">＋</button>
    </div>`;
  }
  function bindSteppers(root) {
    root.querySelectorAll('[data-step]').forEach((b) => {
      b.addEventListener('click', () => {
        const input = document.getElementById(b.dataset.step);
        const v = L.roundHalf((parseFloat(input.value) || 0) + parseFloat(b.dataset.d));
        input.value = Math.max(parseFloat(b.dataset.min), v);
        input.dispatchEvent(new Event('input'));
      });
    });
  }
  function readHalf(id) {
    const v = parseFloat(document.getElementById(id).value);
    return isNaN(v) ? null : L.roundHalf(v);
  }

  // 予測の表示用まとめ
  // 使い切りの物（ツナ缶など）：日数ではなく「何個以下で買い足す」で見る
  const isCount = (item) => typeof item.reorderAt === 'number' && item.reorderAt >= 0;
  // 手で「買う」にした物は、予測に関係なく買い物リストの上に出す
  function describe(item) {
    const d = describeAuto(item);
    if (!item.needBuy) return d;
    return Object.assign({}, d, { level: d.level || 'soon', when: `🛒 買う ・ ${d.when}`, order: -1e6 + (d.order || 0) / 1e6 });
  }
  function describeAuto(item) {
    const p = L.predict(item);
    if (isCount(item) && p.status !== 'nodata') {
      const n = p.lastStock;
      const level = n <= 0 ? 'out' : n <= item.reorderAt ? 'soon' : '';
      const when = n <= 0 ? 'なくなりました' : `残り${fmtNum(n)}個${level ? '・買い足し' : ''}`;
      return { p: Object.assign({}, p, { status: 'count' }), level, when, order: level ? n - item.reorderAt - 1 : 1e8 + n };
    }
    if (p.status === 'nodata') return { p, level: '', when: '在庫がまだ入っていません', order: 1e9 - 1 };
    if (p.status === 'stable') return { p, level: '', when: '最近は減っていません', order: 1e9 };
    const days = Math.floor(p.daysLeft);
    let level = '';
    let when;
    if (p.daysLeft <= 0) { level = 'out'; when = `${fmtDate(p.emptyAt)}ごろ なくなった見込み`; }
    else {
      if (p.daysLeft <= 7) level = 'soon';
      when = `${fmtDate(p.emptyAt)}ごろ なくなる（あと${days < 1 ? '1日未満' : days + '日'}）`;
    }
    return { p, level, when, order: p.daysLeft };
  }
  function basisText(p) {
    if (!p.basis) return '';
    if (p.basis.kind === 'actual') return `直近${p.basis.count}回の実績から計算`;
    return p.basis.custom
      ? `仮の目安（1つで約${p.basis.daysPerUnit}日）で計算`
      : `種類の仮の目安（1つで約${p.basis.daysPerUnit}日）で計算`;
  }

  // ---------- 画面 ----------
  const view = $('#view');
  const titleEl = $('#title');
  const backBtn = $('#backBtn');
  const addBtn = $('#addBtn');
  const headerBar = $('header.bar');
  const editIcon = $('#editIcon');
  const archiveIcon = $('#archiveIcon');
  const APP_NAME = 'my-stock';
  const APP_VERSION = '2026-12-14a';
  const LAST_LIST = 'stock-goyomi-lastlist';

  const tabs = $('#tabs');
  function setHeader(title, back, showAdd, tab) {
    // 下のタブで開いている画面がわかるので、タブの画面では上の文字を出さない
    titleEl.textContent = back ? title : '';
    backBtn.hidden = !back;
    // タブの画面では上の帯ごと出さない（画面を広く使う）
    headerBar.hidden = !back;
    document.body.classList.toggle('no-bar', !back);
    editIcon.hidden = true;
    archiveIcon.hidden = true;
    // 下のタブはどの画面でも出す（すぐホームなどに戻れるように）
    tabs.hidden = false;
    document.body.classList.add('has-tabs');
    const fromList = { '#list': 'list', '#usual': 'usual', '#check': 'check' };
    const h = location.hash;
    const sub = h.startsWith('#item/') || h.startsWith('#edit/') || h.startsWith('#new');
    const setSub = ['#categories', '#relay', '#archive', '#family'].includes(h);
    const active = tab || (!back ? 'home' : sub ? (fromList[sessionStorage.getItem(LAST_LIST)] || 'home') : setSub ? 'settings' : '');
    tabs.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.tab === active));
    {
      const n = activeItems().filter((i) => !isNg(i) && describe(i).level).length;
      const badge = $('#listBadge');
      badge.textContent = n;
      badge.hidden = n === 0;
    }
    addBtn.hidden = showAdd === undefined ? !!back : !showAdd;
    document.title = back ? `${title} - ${APP_NAME}` : APP_NAME;
  }

  function cardHtml(item, d) {
    return `
      <a class="card ${d.level}" href="#item/${item.id}">
        ${thumbHtml(item, 'thumb')}
        <div class="info">
          ${isUsual(item) ? '<div class="usual-mark">★ いつもの</div>' : ''}${isNg(item) ? '<div class="ng-mark">✗ NG（買わない）</div>' : ''}
          <div class="name">${esc(item.name)}</div>
          <div class="meta">${item.private ? '🔒 ' : ''}${esc(L.categoryById(item.category).name)}</div>
          <div class="when">${esc(d.when)}</div>
          ${d.p.status === 'ok' || d.p.status === 'stable' ? `<div class="meta">今およそ ${fmtNum(d.p.estimate)} 個</div>` : ''}
        </div>
      </a>`;
  }
  function sortedRows(items) {
    return items.map((item) => ({ item, d: describe(item) })).sort((a, b) => a.d.order - b.d.order);
  }
  // 種類ごとにまとめる
  function groupsOf(mode) {
    const map = new Map();
    if (mode === 'cat') {
      L.getCategories().forEach((c) => map.set(c.id, { key: c.id, label: c.name, items: [] }));
    }
    activeItems().filter((i) => !i.private).forEach((item) => {
      let key; let label;
      if (mode === 'cat') {
        const c = L.categoryById(item.category);
        key = c.id; label = c.name;
      } else {
        key = item.location || ''; label = item.location || '置き場所なし';
      }
      if (!map.has(key)) map.set(key, { key, label, items: [] });
      map.get(key).items.push(item);
    });
    return Array.from(map.values()).filter((g) => g.items.length > 0);
  }
  function groupHref(mode, key) { return `#group/${mode}/${encodeURIComponent(key)}`; }
  function rememberList() { sessionStorage.setItem(LAST_LIST, location.hash || '#'); }

  function renderHome() {
    setHeader(APP_NAME, false);
    rememberList();
    if (activeItems().length === 0) {
      view.innerHTML = '<div class="empty">まだ商品がありません。<br>右下の「＋」から登録してください。</div>';
      return;
    }
    const mode = 'cat';
    const groups = groupsOf(mode);
    const tile = (href, label, items) => {
      const r = sortedRows(items);
      const n = r.filter((x) => x.d.level).length;
      const pics = r.slice(0, 3).map(({ item }) => thumbHtml(item, 'mini')).join('');
      return `<a class="tile${n ? ' has-soon' : ''}" href="${href}">
        <div class="pics">${pics}</div>
        <div class="tile-name">${esc(label)}</div>
        <div class="meta">${items.length}品${n ? `<span class="soon-badge">そろそろ ${n}</span>` : ''}</div>
      </a>`;
    };
    const q0 = sessionStorage.getItem(SEARCH_KEY) || '';
    view.innerHTML = `
      <div class="search-box"><input id="search" type="search" placeholder="🔍 さがす" autocomplete="off" value="${esc(q0)}"></div>
      <div id="homeBody"></div>`;
    const tilesHtml = `<div class="tiles">
        ${groups.map((g) => tile(groupHref(mode, g.key), g.label, g.items)).join('')}
        ${(() => { const pv = activeItems().filter((i) => i.private); return pv.length ? tile('#group/priv/', '🔒 ひみつ', pv) : ''; })()}
      </div>`;
    const draw = () => {
      const q = norm($('#search').value);
      sessionStorage.setItem(SEARCH_KEY, $('#search').value);
      if (!q) { $('#homeBody').innerHTML = tilesHtml; return; }
      const hits = activeItems().filter((i) => norm([i.name, L.categoryById(i.category).name, i.jan, i.ngMemo, i.private ? 'ひみつ' : ''].join(' ')).includes(q));
      $('#homeBody').innerHTML = hits.length
        ? sortedRows(hits).map(({ item, d }) => cardHtml(item, d)).join('')
        : '<div class="empty">見つかりませんでした。</div>';
    };
    $('#search').addEventListener('input', draw);
    draw();
  }
  // 検索用：カタカナ→ひらがな、全角英数→半角、大文字→小文字、空白を除く
  const SEARCH_KEY = 'stock-goyomi-search';
  function norm(s) {
    return String(s || '').normalize('NFKC').toLowerCase()
      .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
      .replace(/\s+/g, '');
  }

  function renderGroup(mode, key) {
    let items; let title;
    if (mode === 'all') { items = activeItems(); title = 'すべて'; }
    else if (mode === 'priv') { items = activeItems().filter((i) => i.private); title = '🔒 ひみつ'; }
    else if (mode === 'cat') { items = activeItems().filter((i) => !i.private && L.categoryById(i.category).id === key); title = L.categoryById(key).name; }
    else { items = activeItems().filter((i) => (i.location || '') === key); title = key || '置き場所なし'; }
    setHeader(title, true, true, 'home');
    rememberList();
    view.innerHTML = items.length
      ? sortedRows(items).map(({ item, d }) => cardHtml(item, d)).join('')
      : '<div class="empty">ここには商品がありません。</div>';
  }

  // ---------- 買い物リスト ----------
  function renderShopping() {
    setHeader('買い物リスト', false, false, 'list');
    rememberList();
    const rows = sortedRows(activeItems().filter((i) => !isNg(i))).filter((r) => r.d.level);
    if (rows.length === 0) {
      view.innerHTML = '<div class="empty">1週間以内になくなりそうなものはありません。</div>';
      return;
    }
    // 種類ごとにまとめる（なくなる日が近い順のまま）
    const groups = new Map();
    rows.forEach((r) => {
      const c = L.categoryById(r.item.category);
      if (!groups.has(c.id)) groups.set(c.id, { c, rows: [] });
      groups.get(c.id).rows.push(r);
    });
    view.innerHTML =
      Array.from(groups.values()).map((g) => `
        <h2 class="sec">${esc(g.c.name)}</h2>
        ${g.rows.map(({ item, d }) => cardHtml(item, d)).join('')}`).join('');
  }

  // ---------- いつもの ----------
  function usualCardHtml(item) {
    return `<a class="usual-card" href="#item/${item.id}">
      ${item.photo ? `<img src="${esc(item.photo)}" alt="">` : '<div class="usual-noimg">📦</div>'}
      <div class="usual-name">${esc(item.name)}</div>
    </a>`;
  }
  function renderUsual() {
    setHeader('いつもの', false, false, 'usual');
    rememberList();
    const items = activeItems().filter(isUsual);
    if (items.length === 0) {
      view.innerHTML = `<div class="empty">「いつもの」はまだありません。<br>商品のページで「★ いつもの」を押すと、ここに集まります。</div>`;
      return;
    }
    const groups = new Map();
    L.getCategories().concat([L.UNSORTED]).forEach((c) => groups.set(c.id, { c, items: [] }));
    items.forEach((i) => groups.get(L.categoryById(i.category).id).items.push(i));
    view.innerHTML = Array.from(groups.values()).filter((g) => g.items.length).map((g) => `
      <h2 class="sec">${esc(g.c.name)}</h2>
      <div class="usual-grid">${g.items.map(usualCardHtml).join('')}</div>`).join('');
  }

  // ---------- 買い物チェック ----------
  function renderCheck() {
    setHeader('買い物チェック', false, false, 'check');
    rememberList();
    view.innerHTML = `
      <div class="panel">
        <button type="button" class="btn big-scan" id="chkScan">📷 バーコードを読み取る</button>
        <div class="row" style="margin-top:10px">
          <input id="chkJan" inputmode="numeric" pattern="[0-9]*" maxlength="14" placeholder="番号を手で入れる" style="flex:2">
          <button type="button" class="btn sub" id="chkGo" style="margin:0;flex:1">調べる</button>
        </div>
      </div>
      <div id="chkResult"></div>`;
    const go = (jan) => checkJan(jan, $('#chkResult'));
    $('#chkScan').addEventListener('click', async () => {
      const code = await window.StockBarcode.scan();
      if (code) { $('#chkJan').value = code; go(code); }
    });
    $('#chkGo').addEventListener('click', () => go($('#chkJan').value.trim()));
    $('#chkJan').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go($('#chkJan').value.trim()); } });
  }

  // 名前と種類が近い「いつもの」を探す
  function usualMatches(name, categoryId, exceptId) {
    return activeItems().filter((i) => isUsual(i) && i.id !== exceptId).map((i) => ({
      i,
      score: (categoryId && L.categoryById(i.category).id === categoryId ? 5 : 0) + L.similarity(name, i.name),
    })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map((x) => x.i);
  }

  async function checkJan(raw, out) {
    const B = window.StockBarcode;
    const n = B.toJan(raw);
    if (!n) { out.innerHTML = '<div class="verdict ng">バーコードの番号が正しくありません。</div>'; return; }
    const jan = n.jan;
    if ($('#chkJan')) $('#chkJan').value = jan;
    const stockLine = (item) => { const d = describe(item); return `<div class="meta">${esc(d.when)}</div>`; };
    const itemBlock = (item) => `<a class="card" href="#item/${item.id}">${thumbHtml(item, 'thumb')}<div class="info"><div class="name">${esc(item.name)}</div>${stockLine(item)}</div></a>`;

    // 1. 登録済みの商品そのもの
    const same = data.items.find((i) => i.jan === jan);
    if (same && same.archived) {
      out.innerHTML = `<div class="verdict info">アーカイブ中の商品です</div>${itemBlock(same)}<a class="btn sub" href="#archive">アーカイブを開く</a>`;
      return;
    }
    if (same && isNg(same)) {
      const alt = usualMatches(same.name, L.categoryById(same.category).id, same.id);
      out.innerHTML = `<div class="verdict ng">✗ NGです（前に買ってダメだったもの）</div>${itemBlock(same)}
        ${same.ngMemo ? `<p class="panel note">メモ：${esc(same.ngMemo)}</p>` : ''}
        ${alt.length ? `<h2 class="sec">うちの「いつもの」はこちら</h2><div class="usual-grid">${alt.map(usualCardHtml).join('')}</div>` : ''}`;
      return;
    }
    if (same) {
      out.innerHTML = isUsual(same)
        ? `<div class="verdict ok">✓ いつものです</div>${itemBlock(same)}<a class="btn" href="#item/${same.id}">買ったので記録する</a>`
        : `<div class="verdict info">登録済みの商品です（「いつもの」には未設定）</div>${itemBlock(same)}<a class="btn" href="#item/${same.id}">商品を開く</a>`;
      return;
    }
    // 3. 登録されていない商品：Yahoo!で名前とジャンルを調べ、似ている「いつもの」を探す
    out.innerHTML = '<p class="note">登録されていない商品です。似ている「いつもの」を探しています…</p>';
    let found = null;
    let credit = '';
    const cfg = loadRelay();
    if (cfg.url && cfg.token) {
      try { const r = await B.lookup(jan, cfg); found = r[0] || null; credit = r.source === 'google' ? suggestHtml(r.suggest) : creditHtml(); } catch (e) { found = null; }
    }
    const scannedHtml = found
      ? `<div class="card scanned">${found.image ? `<img class="thumb" src="${esc(found.image)}" alt="">` : '<div class="thumb">📦</div>'}<div class="info"><div class="meta">読み取った商品</div><div class="name wrap">${esc(found.name)}</div></div></div>`
      : '';
    let matches = [];
    if (found) {
      const g = L.guessCategory(found.genre, found.rawName || found.name);
      matches = usualMatches(found.rawName || found.name, g ? g.id : null);
    }
    if (matches.length) {
      out.innerHTML = `<div class="verdict warn">⚠ いつものと違う商品かもしれません</div>${scannedHtml}
        <h2 class="sec">うちの「いつもの」はこちら</h2>
        <div class="usual-grid">${matches.map(usualCardHtml).join('')}</div>
        <a class="btn sub" href="#new/${jan}">これも新しく登録する</a>${credit}`;
    } else {
      out.innerHTML = `<div class="verdict info">登録されていない商品です</div>${n.fromCase && !found ? '<p class="note warn-text">箱（ケース）のバーコードのようです。中の商品のバーコードを読んでください。</p>' : ''}${scannedHtml}
        ${found ? '' : `<p class="note">${cfg.url ? 'Yahoo!ショッピングでは見つかりませんでした。' : '調べ先が未設定なので、商品名は分かりません。'}</p>`}
        ${found ? '' : googleBtn(jan)}
        <a class="btn sub" href="#new/${jan}">この商品を登録する</a>${found ? credit : ''}`;
    }
  }

  // どこにも見つからない商品（ニトリなどの自社品）は、ネットで名前を調べて手で入れる
  // Gemini の Google検索で見つけたときは、Googleの規約どおり検索候補を表示する
  const suggestHtml = (html) => (html
    ? `<iframe class="g-suggest" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${esc(html.replace(/<a /g, '<a target="_blank" '))}"></iframe>`
    : '');
  const googleBtn = (jan) => `<a class="btn sub" href="https://www.google.com/search?q=${encodeURIComponent(jan)}" target="_blank" rel="noopener">Googleで調べる</a>`;

  function renderItem(id) {
    const item = findItem(id);
    if (!item) { location.replace('#'); return; }
    if (item.archived) { location.replace('#archive'); return; }
    setHeader(item.name, true);
    const d = describe(item);
    const p = d.p;
    const estHint = p.status === 'ok' ? L.roundHalf(p.estimate) : p.status === 'count' ? p.lastStock : 0;
    const evs = L.sortedEvents(item).slice().reverse();
    view.innerHTML = `
      ${item.photo ? `<img class="hero" src="${esc(item.photo)}" alt="">` : ''}
      <div class="mark-seg" role="radiogroup" aria-label="この商品の印">
        <button type="button" data-mark="usual" class="usual ${isUsual(item) ? 'on' : ''}">★ いつもの</button>
        <button type="button" data-mark="ng" class="ng ${isNg(item) ? 'on' : ''}">✗ NG</button>
      </div>
      ${isNg(item) ? `<p class="note mark-help">${item.ngMemo ? `メモ：${esc(item.ngMemo)} ` : ''}<button type="button" class="link-btn" id="ngMemoBtn">${item.ngMemo ? '直す' : 'メモを書く'}</button></p>` : ''}
      <div class="panel">
        <div class="note">${item.private ? '🔒 ひみつ ・ ' : ''}${esc(L.categoryById(item.category).name)}${item.jan ? ` ・ JAN ${esc(item.jan)}` : ''}</div>
        <div class="when-line ${d.level}">${esc(d.when)}</div>
        ${p.status === 'ok' || p.status === 'stable' ? `<div>今およそ ${fmtNum(p.estimate)} 個</div>` : ''}
        ${isCount(item) ? `<div class="note">${fmtNum(item.reorderAt)}個以下で買い足し</div>` : ''}
        ${p.status === 'count' && p.lastStock > 0 ? '<button type="button" class="btn" id="useOne">1個使った</button>' : ''}
        <button type="button" class="btn ${item.needBuy ? 'sub' : 'buy-now'}" id="needBuy">${item.needBuy ? '買い物リストから外す' : '🛒 買い物リストに入れる'}</button>
      </div>

      <form class="panel" id="buyForm">
        <h2>買ってきた</h2>
        <label for="buyDate">日付</label>
        <input id="buyDate" type="date" value="${todayInput()}" max="${todayInput()}">
        <div class="row">
          <div><label for="before">買う前の残り</label>${stepper('before', estHint, 0)}</div>
          <div><label for="bought">買った数</label>${stepper('bought', 1, 0.5)}</div>
        </div>
        <div class="calc" id="buyCalc"></div>
        <button class="btn" type="submit">記録する</button>
      </form>

      <form class="panel" id="fixForm">
        <h2>在庫の数だけ直す</h2>
        <label for="fixDate">日付</label>
        <input id="fixDate" type="date" value="${todayInput()}" max="${todayInput()}">
        <label for="fixValue">今の在庫</label>
        ${stepper('fixValue', estHint, 0)}
        <button class="btn sub" type="submit">在庫を直す</button>
      </form>

      <div class="panel">
        <h2>これまでの記録</h2>
        ${evs.length === 0 ? '<div class="note">まだ記録がありません。</div>' : `<ul class="history">${evs.map((e) => `
          <li>
            <span class="h-text">${fmtDateY(e.date)}　${e.type === 'purchase'
              ? `購入：残り${fmtNum(e.before)} ＋ ${fmtNum(e.bought)} → ${fmtNum(e.before + e.bought)}個`
              : `在庫を直す：${fmtNum(e.value)}個`}</span>
            <button class="link-btn" data-del="${e.id}">削除</button>
          </li>`).join('')}</ul>`}
      </div>

    `;
    editIcon.hidden = false;
    archiveIcon.hidden = false;
    editIcon.onclick = () => { location.hash = `edit/${id}`; };
    archiveIcon.onclick = () => {
      item.archived = Date.now();
      if (save()) { toast('アーカイブしました'); location.replace(sessionStorage.getItem(LAST_LIST) || '#'); }
    };
    const askMemo = () => {
      const memo = prompt('どこがダメでしたか？（メモ・空でもOK）', item.ngMemo || '');
      if (memo !== null) item.ngMemo = memo.trim();
    };
    view.querySelectorAll('.mark-seg [data-mark]').forEach((b) => b.addEventListener('click', () => {
      // 押すと付き、付いているものをもう一度押すと外れる
      const m = b.dataset.mark === (item.mark || '') ? '' : b.dataset.mark;
      item.mark = m;
      if (m === 'ng' && !item.ngMemo) askMemo();
      if (save()) renderItem(id);
    }));
    if ($('#ngMemoBtn')) $('#ngMemoBtn').addEventListener('click', () => { askMemo(); if (save()) renderItem(id); });
    bindSteppers(view);
    $('#needBuy').addEventListener('click', () => {
      if (item.needBuy) delete item.needBuy; else item.needBuy = true;
      if (save()) renderItem(id);
    });
    if ($('#useOne')) $('#useOne').addEventListener('click', () => {
      item.events.push({ id: uid(), type: 'adjust', date: Date.now(), value: Math.max(0, L.roundHalf(p.lastStock - 1)) });
      if (save()) renderItem(id);
    });

    const calc = () => {
      const b = readHalf('before'), n = readHalf('bought');
      $('#buyCalc').textContent = b != null && n != null ? `記録後の在庫：${fmtNum(b + n)}個` : '';
    };
    $('#before').addEventListener('input', calc);
    $('#bought').addEventListener('input', calc);
    calc();

    $('#buyForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const before = readHalf('before'), bought = readHalf('bought');
      if (before == null || before < 0 || bought == null || bought <= 0) { alert('数を0.5単位で入れてください（買った数は0.5以上）。'); return; }
      item.events.push({ id: uid(), type: 'purchase', date: dateFromInput($('#buyDate').value), before, bought });
      delete item.needBuy;
      if (save()) renderItem(id);
    });
    $('#fixForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const value = readHalf('fixValue');
      if (value == null || value < 0) { alert('数を0.5単位で入れてください。'); return; }
      item.events.push({ id: uid(), type: 'adjust', date: dateFromInput($('#fixDate').value), value });
      if (save()) renderItem(id);
    });
    view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
      if (!confirm('この記録を削除しますか？')) return;
      item.events = item.events.filter((e) => e.id !== b.dataset.del);
      save();
      renderItem(id);
    }));
  }

  function renderForm(id, presetJan) {
    const item = id ? findItem(id) : null;
    if (id && !item) { location.replace('#'); return; }
    setHeader(item ? '商品の情報を変える' : '商品を登録', true);
    let photo = item ? item.photo || '' : '';
    view.innerHTML = `
      <div class="panel" id="janPanel">
        <h2>バーコードから調べる</h2>
        <button type="button" class="btn" id="scanBtn" style="margin-top:0">📷 バーコードを読み取る</button>
        <label for="jan">JANコード</label>
        <div class="row" style="align-items:stretch">
          <input id="jan" inputmode="numeric" pattern="[0-9]*" maxlength="14" value="${esc(item && item.jan ? item.jan : (presetJan || ''))}" placeholder="例：4901234567894" style="flex:2">
          <button type="button" class="btn sub" id="janSearch" style="margin:0;flex:1">調べる</button>
        </div>
        <div id="janResult"></div>
        <details class="url-pick"><summary>商品ページのURLから入れる</summary>
          <div class="row" style="align-items:stretch">
            <input id="pageUrl" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://" style="flex:2">
            <button type="button" class="btn sub" id="pageRead" style="margin:0;flex:1">読む</button>
          </div>
          <div id="pageResult"></div>
        </details>
      </div>

      <form class="panel" id="itemForm">
        <label>写真</label>
        <div class="photo-pick">
          <div id="photoPrev"></div>
          <div class="btns">
            <label class="btn sub" style="text-align:center;color:var(--main)">写真をえらぶ・撮る
              <input id="photoInput" type="file" accept="image/*" hidden>
            </label>
            <button type="button" class="btn sub" id="photoClear">写真を外す</button>
          </div>
        </div>

        <label for="name">商品名</label>
        <input id="name" required maxlength="60" value="${esc(item ? item.name : '')}" placeholder="例：トイレットペーパー ダブル">

        <label for="category">種類</label>
        <select id="category">${L.getCategories().map((c) => `<option value="${c.id}" ${item && item.category === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}${item && L.categoryById(item.category) === L.UNSORTED ? '<option value="" selected>未分類</option>' : ''}</select>


        <label for="reorder">何個以下で買い足すか（使い切りの物）</label>
        <input id="reorder" type="number" inputmode="decimal" min="0" step="0.5" value="${item && isCount(item) ? item.reorderAt : ''}">
        <div id="dpuBox">
        <label for="dpu">1つで約何日もつか</label>
        <input id="dpu" type="number" inputmode="numeric" min="1" step="1" value="${item && item.daysPerUnit ? item.daysPerUnit : ''}" placeholder="">
        </div>

        <div class="mark-seg" id="formMark">
          <button type="button" data-mark="usual" class="usual ${item && isUsual(item) ? 'on' : ''}">★ いつもの</button>
          <button type="button" data-mark="ng" class="ng ${item && isNg(item) ? 'on' : ''}">✗ NG</button>
        </div>
        <label class="check-line"><input type="checkbox" id="private" ${item && item.private ? 'checked' : ''}> 🔒 ひみつ（家族に見せない）</label>

        ${item ? '' : `<label for="initial">今の在庫</label>${stepper('initial', '', 0, true)}`}

        <button class="btn" type="submit">${item ? '保存する' : '登録する'}</button>
      </form>
      ${item ? '<button class="btn danger" id="delItem">この商品をアーカイブする</button>' : ''}
    `;
    bindSteppers(view);

    const showPhoto = () => {
      $('#photoPrev').outerHTML = photo
        ? `<img id="photoPrev" class="thumb" src="${esc(photo)}" alt="">`
        : '<div id="photoPrev" class="thumb">📦</div>';
      $('#photoClear').hidden = !photo;
    };
    showPhoto();
    const dpuNote = () => {
      $('#dpu').placeholder = `${L.categoryById($('#category').value).daysPerUnit}`;
    };
    $('#category').addEventListener('change', dpuNote);
    dpuNote();
    // 買い足す個数を決めた物は、もつ日数を使わない
    const dpuShow = () => { $('#dpuBox').hidden = $('#reorder').value.trim() !== ''; };
    $('#reorder').addEventListener('input', dpuShow);
    dpuShow();

    $('#photoInput').addEventListener('change', async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      try { photo = await shrinkImage(file, 480); showPhoto(); } catch (e) { alert('写真を読みこめませんでした。'); }
    });
    $('#photoClear').addEventListener('click', () => { photo = ''; showPhoto(); });

    // バーコード → Yahoo!ショッピングで調べる → 候補から選ぶ
    const B = window.StockBarcode;
    const janResult = $('#janResult');
    async function searchJan(jan) {
      janResult.innerHTML = '';
      const n = B.toJan(jan);
      if (!n) {
        janResult.innerHTML = '<p class="note warn-text">バーコードの番号が正しくありません。</p>';
        return;
      }
      jan = n.jan;
      $('#jan').value = jan;
      const caseHint = n.fromCase ? '<p class="note warn-text">箱（ケース）のバーコードのようです。中の商品のバーコードを読んでください。</p>' : '';
      const dup = data.items.find((i) => i.jan === jan && (!item || i.id !== item.id));
      if (dup) {
        janResult.innerHTML += `<p class="note warn-text">このバーコードは「${esc(dup.name)}」で登録済みです${dup.archived ? '（アーカイブ中）' : ''}${isNg(dup) ? '（NG）' : ''}。<a href="#item/${dup.id}">その商品を開く</a></p>`;
      }
      const keys = loadRelay();
      if (!keys.url || !keys.token) {
        janResult.innerHTML += '<p class="note">商品名と写真を自動で調べるには、先に<a href="#relay">調べ先の設定</a>が必要です。今は名前と写真を手で入れてください（JANコードは保存されます）。</p>';
        return;
      }
      janResult.insertAdjacentHTML('beforeend', '<p class="note" id="janLoading">Yahoo!ショッピングで調べています…</p>');
      try {
        const list = await B.lookup(jan, keys);
        const loading = $('#janLoading'); if (loading) loading.remove();
        if (list.length === 0) {
          janResult.insertAdjacentHTML('beforeend', `<p class="note">Yahoo!ショッピングでは見つかりませんでした。</p>${caseHint}
            <label class="btn" style="text-align:center">📷 パッケージを撮って名前を読む
              <input type="file" accept="image/*" capture="environment" id="readPhotoInput" hidden>
            </label>
            <div id="readPhotoResult"></div>
            ${googleBtn(jan)}`);
          $('#readPhotoInput').addEventListener('change', (ev) => readFromPhoto(ev.target.files[0], keys));
          return;
        }
        janResult.insertAdjacentHTML('beforeend', `
          <div class="cands">${list.map((c, i) => `
            <button type="button" class="cand" data-i="${i}">
              ${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy">` : '<div class="thumb">📦</div>'}
              <span>${esc(c.name)}</span>
            </button>`).join('')}</div>
          ${list.source === 'google' ? suggestHtml(list.suggest) : `<p class="credit">${YAHOO_CREDIT}</p>`}`);
        janResult.querySelectorAll('.cand').forEach((btn) => btn.addEventListener('click', async () => {
          const c = list[Number(btn.dataset.i)];
          janResult.querySelectorAll('.cand').forEach((b) => b.classList.toggle('picked', b === btn));
          $('#name').value = c.name;
          const g = L.guessCategory(c.genre, c.rawName || c.name);
          if (g && !catTouched) {
            $('#category').value = g.id;
            $('#category').dispatchEvent(new Event('change'));
            catTouched = false;
          }
          if (c.image) { photo = await imageUrlToData(c.image, 480); showPhoto(); }
          $('#name').scrollIntoView({ behavior: 'smooth', block: 'center' });
        }));
      } catch (e) {
        const loading = $('#janLoading'); if (loading) loading.remove();
        const msg = e instanceof B.LookupError ? e.message : '調べている途中でエラーが出ました。';
        janResult.insertAdjacentHTML('beforeend', `<p class="note warn-text">${esc(msg)}${e.kind === 'auth' || e.kind === 'nokey' ? ' <a href="#relay">設定を開く</a>' : ''}</p>`);
      }
    }
    // パッケージの写真から名前を読み、名前・種類・写真を入れる
    async function readFromPhoto(file, keys) {
      if (!file) return;
      const out = $('#readPhotoResult');
      out.innerHTML = '<p class="note">写真から読んでいます…</p>';
      try {
        const big = await shrinkImage(file, 1024);
        const list = await B.readPhoto(big, keys);
        if (!list.length) throw new B.LookupError('other', '写真から商品名を読み取れませんでした。');
        const c = list[0];
        $('#name').value = c.name;
        const g = L.guessCategory(c.genre, c.name);
        if (g && !catTouched) {
          $('#category').value = g.id;
          $('#category').dispatchEvent(new Event('change'));
          catTouched = false;
        }
        if (!photo) { photo = await shrinkImage(file, 480); showPhoto(); }
        out.innerHTML = '';
        $('#name').scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        out.innerHTML = `<p class="note warn-text">${esc(e instanceof B.LookupError ? e.message : '写真を読みこめませんでした。')}</p>`;
      }
    }
    // 商品ページ（ニトリネットなど）のURLから、名前と写真を入れる
    $('#pageRead').addEventListener('click', async () => {
      const out = $('#pageResult');
      const keys = loadRelay();
      const u = $('#pageUrl').value.trim();
      if (!u) return;
      out.innerHTML = '<p class="note">ページを読んでいます…</p>';
      try {
        const list = await B.readPage(u, keys);
        const c = list[0];
        if (!c || !c.name) throw new B.LookupError('other', 'このページからは商品名を読めませんでした。');
        $('#name').value = c.name;
        const g = L.guessCategory('', c.rawName || c.name);
        if (g && !catTouched) {
          $('#category').value = g.id;
          $('#category').dispatchEvent(new Event('change'));
          catTouched = false;
        }
        if (c.image) { photo = await imageUrlToData(c.image, 480); showPhoto(); }
        out.innerHTML = '';
        $('#name').scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        out.innerHTML = `<p class="note warn-text">${esc(e instanceof B.LookupError ? e.message : 'ページを読めませんでした。')}</p>`;
      }
    });
    let formMark = item ? item.mark || '' : '';
    view.querySelectorAll('#formMark [data-mark]').forEach((b) => b.addEventListener('click', () => {
      formMark = formMark === b.dataset.mark ? '' : b.dataset.mark;
      view.querySelectorAll('#formMark [data-mark]').forEach((x) => x.classList.toggle('on', x.dataset.mark === formMark));
    }));
    let catTouched = !!item;
    $('#category').addEventListener('change', (ev) => { if (ev.isTrusted) catTouched = true; });
    if (!item && presetJan) setTimeout(() => searchJan(presetJan), 0);
    $('#scanBtn').addEventListener('click', async () => {
      const code = await B.scan();
      if (!code) return;
      $('#jan').value = code;
      searchJan(code);
    });
    $('#janSearch').addEventListener('click', () => searchJan($('#jan').value.trim()));
    $('#jan').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); searchJan($('#jan').value.trim()); }
    });

    $('#itemForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const name = $('#name').value.trim();
      if (!name) return;
      const dpu = parseInt($('#dpu').value, 10);
      const fields = {
        name,
        category: $('#category').value,
        daysPerUnit: dpu > 0 ? dpu : null,
        reorderAt: $('#reorder').value.trim() !== '' && parseFloat($('#reorder').value) >= 0 ? L.roundHalf(parseFloat($('#reorder').value)) : null,
        photo,
        jan: (window.StockBarcode.toJan($('#jan').value.trim()) || {}).jan || (item && item.jan) || '',
        mark: formMark,
        private: $('#private').checked || undefined,
      };
      let targetId;
      if (item) {
        Object.assign(item, fields);
        targetId = item.id;
      } else {
        const it = Object.assign({ id: uid(), createdAt: Date.now(), events: [] }, fields);
        const initial = readHalf('initial');
        if (initial != null && initial >= 0 && $('#initial').value !== '') {
          it.events.push({ id: uid(), type: 'adjust', date: Date.now(), value: initial });
        }
        data.items.push(it);
        targetId = it.id;
      }
      if (save()) location.replace(`#item/${targetId}`);
    });
    if (item) {
      $('#delItem').addEventListener('click', () => {
        item.archived = Date.now();
        if (save()) { toast('アーカイブしました'); location.replace(sessionStorage.getItem(LAST_LIST) || '#'); }
      });
    }
  }

  // 写真を小さくして保存容量を節約する
  function shrinkImage(file, max) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s);
        c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.75));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('load')); };
      img.src = url;
    });
  }

  // ネットの画像をこの端末に保存できる形にする。できなければURLのまま使う。
  function imageUrlToData(url, max) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const s = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * s);
          c.height = Math.round(img.height * s);
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.8));
        } catch (e) { resolve(url); }
      };
      img.onerror = () => resolve(url);
      img.src = url;
    });
  }

  // ---------- 調べ先（Yahoo!用の中継）の設定 ----------
  const RELAY_KEY = 'stock-goyomi-relay';
  const YAHOO_CREDIT = `<!-- Begin Yahoo! JAPAN Web Services Attribution Snippet -->
<span style="margin:15px 15px 15px 15px"><a href="https://developer.yahoo.co.jp/sitemap/">Webサービス by Yahoo! JAPAN</a></span>
<!-- End Yahoo! JAPAN Web Services Attribution Snippet -->`;
  const RELAY_CODE_URL = 'https://github.com/Doroido-Etude/my-stock/blob/main/relay/yahoo-relay.gs';
  function localRelay() {
    try { return JSON.parse(localStorage.getItem(RELAY_KEY)) || {}; } catch (e) { return {}; }
  }
  // 共有中は家の設定を使う
  function loadRelay() { return cloud.houseId ? (data.relay || {}) : localRelay(); }
  function renderRelay() {
    setHeader('調べ先の設定', true);
    const k = loadRelay();
    view.innerHTML = `
      <form class="panel" id="keyForm">
        <p class="note">バーコードから商品名と写真を調べるのに、Yahoo!ショッピングの商品検索（無料）を、自分のGoogleアカウントに置いた中継を通して使います。${cloud.houseId ? 'ここに入れた内容は家の人と共有されます。' : 'ここに入れた内容はこの端末の中だけに保存され、GitHubには載りません。'}</p>
        <label for="relayUrl">中継のURL（/exec で終わるもの）</label>
        <input id="relayUrl" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(k.url || '')}" placeholder="https://script.google.com/macros/s/…/exec">
        <label for="relayToken">合言葉（中継の TOKEN と同じもの）</label>
        <input id="relayToken" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(k.token || '')}">
        <button class="btn" type="submit">保存する</button>
        <button class="btn sub" type="button" id="relayTest">つながるか試す</button>
        <div id="relayTestResult" class="note"></div>
      </form>
      <div class="panel">
        <h2>中継の作り方（最初の1回だけ）</h2>
        <ol class="note steps">
          <li><a href="https://developer.yahoo.co.jp/" target="_blank" rel="noopener">Yahoo!デベロッパーネットワーク</a>にYahoo! JAPAN IDでログインし、アプリケーションを登録して <b>Client ID</b> を発行します。</li>
          <li><a href="https://script.google.com/" target="_blank" rel="noopener">Google Apps Script</a>で新しいプロジェクトを作り、<a href="${RELAY_CODE_URL}" target="_blank" rel="noopener">中継のプログラム</a>を全部貼りつけて保存します。</li>
          <li>左の歯車「プロジェクトの設定」の「スクリプト プロパティ」に、<b>YAHOO_APPID</b>（発行したClient ID）と <b>TOKEN</b>（好きな英数字の合言葉）を追加します。</li>
          <li>「デプロイ」→「新しいデプロイ」→種類「ウェブアプリ」。次のユーザーとして実行「自分」、アクセスできるユーザー「全員」でデプロイし、出てきたURLをコピーします。</li>
          <li>上の欄にURLと合言葉を入れて保存し、「つながるか試す」を押します。</li>
        </ol>
      </div>
      <p class="credit">${YAHOO_CREDIT}</p>`;
    const read = () => ({ url: $('#relayUrl').value.trim(), token: $('#relayToken').value.trim() });
    $('#keyForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (cloud.houseId) { data.relay = read(); save(); } else localStorage.setItem(RELAY_KEY, JSON.stringify(read()));
      location.replace('#settings');
    });
    $('#relayTest').addEventListener('click', async () => {
      const out = $('#relayTestResult');
      out.textContent = '試しています…';
      try {
        // 実在しないJANコードで問い合わせ、エラーが出なければ設定はOK
        await window.StockBarcode.lookup('4900000000009', read());
        out.textContent = 'つながりました。バーコードで調べられます。';
      } catch (e) {
        out.textContent = e.message || 'うまくつながりませんでした。';
      }
    });
  }

  function creditHtml() { return `<p class="credit">${YAHOO_CREDIT}</p>`; }

  // ---------- 設定メニュー ----------
  function renderSettings() {
    setHeader('設定', false, false, 'settings');
    view.innerHTML = `
      <a class="panel menu-link" href="#family"><b>家族で共有</b><span class="note">${esc(familyStatus())}</span></a>
      <a class="panel menu-link" href="#categories"><b>種類の編集</b><span class="note">${L.getCategories().length}種類・追加や名前の変更、目安の日数</span></a>
      <a class="panel menu-link" href="#archive"><b>アーカイブ</b><span class="note">${data.items.filter((i) => i.archived).length}品・戻す、完全に削除する</span></a>
      <a class="panel menu-link" href="#relay"><b>調べ先の設定</b><span class="note">バーコードで商品を調べる用：${loadRelay().url ? '設定済み' : '未設定'}</span></a>
      <details class="panel"><summary><b>データのバックアップ</b></summary>
        ${cloud.houseId ? '' : '<p class="note">データはこの端末のブラウザの中だけに保存されています。機種変更やブラウザのデータ削除の前に書き出してください。</p>'}
        <button class="btn sub" id="exportBtn">ファイルに書き出す</button>
        <label class="btn sub" style="text-align:center;color:var(--main)">ファイルから読みこむ
          <input id="importInput" type="file" accept="application/json,.json" hidden>
        </label>
      </details>
      <p class="note" style="text-align:center">バージョン ${APP_VERSION}</p>
      ${creditHtml()}`;
    bindBackup();
  }

  // ---------- アーカイブ ----------
  function renderArchive() {
    setHeader('アーカイブ', true);
    const list = data.items.filter((i) => i.archived).sort((a, b) => b.archived - a.archived);
    view.innerHTML = list.length === 0
      ? '<div class="empty">アーカイブした商品はありません。</div>'
      : `<p class="note">アーカイブした商品は、在庫・いつもの・買い物チェックに出ません。完全に削除すると、記録ごと消えて戻せません。</p>
        ${list.map((item) => `
        <div class="panel archived">
          <div class="arc-row">
            ${thumbHtml(item, 'mini')}
            <div class="info"><div class="name">${esc(item.name)}</div><div class="note">${fmtDateY(item.archived)}にアーカイブ</div></div>
          </div>
          <div class="row">
            <button type="button" class="btn sub" data-restore="${item.id}">戻す</button>
            <button type="button" class="btn danger" data-purge="${item.id}">完全に削除</button>
          </div>
        </div>`).join('')}
        <button type="button" class="btn danger purge-all" id="purgeAll">すべて完全に削除（${list.length}品）</button>`;
    // 押し間違い防止：1回目でボタンが変わり、3秒以内にもう一度押すと消える
    const pa = $('#purgeAll');
    if (pa) {
      let armed = null;
      pa.addEventListener('click', () => {
        if (!armed) {
          pa.textContent = 'もう一度押すとすべて消えます';
          armed = setTimeout(() => { armed = null; pa.textContent = `すべて完全に削除（${list.length}品）`; }, 3000);
          return;
        }
        clearTimeout(armed);
        data.items = data.items.filter((i) => !i.archived);
        if (save()) { toast(`${list.length}品を完全に削除しました`); renderArchive(); }
      });
    }
    view.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', () => {
      const item = findItem(b.dataset.restore);
      delete item.archived;
      if (save()) renderArchive();
    }));
    view.querySelectorAll('[data-purge]').forEach((b) => b.addEventListener('click', () => {
      const item = findItem(b.dataset.purge);
      if (!confirm(`「${item.name}」を完全に削除します。記録・いつもの・NGもすべて消え、元に戻せません。よろしいですか？`)) return;
      data.items = data.items.filter((i) => i.id !== item.id);
      if (save()) { toast('完全に削除しました'); renderArchive(); }
    }));
  }

  // ---------- 種類の編集 ----------
  function renderCategories() {
    setHeader('種類の編集', true);
    // 編集中の下書き（保存するまでデータは変えない）
    let draft = L.getCategories().map((c) => Object.assign({}, c));
    const countOf = (id) => data.items.filter((i) => i.category === id).length;
    const draw = () => {
      view.innerHTML = `
        <form class="panel" id="catForm">
          <div class="cat-head"><span>名前</span><span>目安（日）</span><span></span></div>
          ${draft.map((c, i) => `
            <div class="cat-row" data-i="${i}">
              <input class="cat-name" maxlength="20" value="${esc(c.name)}" required aria-label="種類の名前">
              <input class="cat-days" type="number" inputmode="numeric" min="1" step="1" value="${c.daysPerUnit}" required aria-label="目安の日数">
              <button type="button" class="link-btn cat-del" aria-label="削除">削除</button>
            </div>
            <input class="cat-kw" data-i="${i}" value="${esc(c.keywords || '')}" placeholder="見分ける言葉（例：ラップ,アルミホイル）" aria-label="見分ける言葉">
            <div class="note cat-count">${countOf(c.id)}品</div>`).join('')}
          <button type="button" class="btn sub" id="catAdd">＋ 種類を追加</button>
          <button type="submit" class="btn">保存する</button>
        </form>`;
      const sync = () => {
        view.querySelectorAll('.cat-row').forEach((row) => {
          const c = draft[Number(row.dataset.i)];
          c.name = row.querySelector('.cat-name').value.trim();
          c.daysPerUnit = Math.max(1, parseInt(row.querySelector('.cat-days').value, 10) || 30);
        });
        view.querySelectorAll('.cat-kw').forEach((kw) => { draft[Number(kw.dataset.i)].keywords = kw.value.trim(); });
      };
      view.querySelectorAll('.cat-del').forEach((b) => b.addEventListener('click', () => {
        sync();
        const i = Number(b.closest('.cat-row').dataset.i);
        const n = countOf(draft[i].id);
        if (n && !confirm(`「${draft[i].name}」には${n}品あります。削除すると、その商品は「未分類」になります。よろしいですか？`)) return;
        draft.splice(i, 1);
        draw();
      }));
      $('#catAdd').addEventListener('click', () => {
        sync();
        draft.push({ id: 'c' + uid(), name: '', daysPerUnit: 30, keywords: '' });
        draw();
        const names = view.querySelectorAll('.cat-name');
        names[names.length - 1].focus();
      });
      $('#catForm').addEventListener('submit', (ev) => {
        ev.preventDefault();
        sync();
        if (draft.some((c) => !c.name)) { alert('名前が空の種類があります。'); return; }
        data.categories = draft;
        L.setCategories(data.categories);
        if (save()) location.replace('#settings');
      });
    };
    draw();
  }

  // ---------- バックアップ ----------
  function bindBackup() {
    $('#exportBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `my-stock-${todayInput()}.json`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });
    $('#importInput').addEventListener('change', async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      try {
        const d = JSON.parse(await file.text());
        if (!d || !Array.isArray(d.items)) throw new Error('format');
        if (!confirm(`${d.items.length}件の商品を読みこみます。今のデータは置きかわります。よろしいですか？`)) return;
        data = d;
        initCategories();
        initMarks();
        save();
        location.hash = '';
      } catch (e) { alert('このファイルは読みこめませんでした。'); }
    });
  }

  // ---------- 家族で共有 ----------
  function familyStatus() {
    if (!(C && C.available)) return '準備中';
    if (!cloud.ready) return '読みこみ中…';
    if (!cloud.user) return 'ログインしていません';
    if (!cloud.houseId) return 'まだ家に入っていません';
    return cloud.house ? `「${cloud.house.name}」で共有中（${(cloud.house.members || []).length}人）` : '共有中';
  }

  // 家のデータを受け取って、手元に反映する
  function startSync(houseId) {
    cloud.houseId = houseId;
    C.subscribe(houseId, ({ house, items, privItems, privOk, fromOthers }) => {
      cloud.house = house;
      // ひみつの商品は自分の場所から。読めないときは手元の分を残す
      data.items = items.concat(privOk ? privItems : data.items.filter((i) => i.private));
      if (Array.isArray(house.categories) && house.categories.length) data.categories = house.categories;
      data.catVersion = house.catVersion || data.catVersion;
      data.markVersion = house.markVersion || data.markVersion;
      data.relay = house.relay || null;
      const migrated = addSkincare();
      L.setCategories(data.categories);
      if (migrated) cloudPush();
      try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* 次の保存で書く */ }
      if (fromOthers) rerender();
    }, (e) => {
      // 家から外された・家が無くなったとき
      C.stop();
      cloud.houseId = null;
      cloud.house = null;
      cloud.msg = e && e.code === 'not-found' ? '家が見つかりませんでした。' : C.message(e);
      rerender();
    });
  }

  // 入力中やカメラ使用中の画面は書きかえない
  function rerender() {
    const h = location.hash;
    if (/^#(new|edit\/|categories|relay)/.test(h)) return;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    if (document.querySelector('.scanner')) return;
    const y = window.scrollY;
    route();
    window.scrollTo(0, y);
  }

  if (C && C.available) {
    C.onAuth(async (user) => {
      cloud.user = user;
      if (!user) { C.stop(); cloud.houseId = null; cloud.house = null; }
      else if (!cloud.houseId) {
        try {
          const hid = await C.myHouseId();
          if (hid) startSync(hid);
        } catch (e) { cloud.msg = C.message(e); }
      }
      cloud.ready = true;
      if (location.hash === '#family') route();
      else if (location.hash === '#settings') rerender();
    });
  }

  function renderFamily() {
    setHeader('家族で共有', true);
    const msg = cloud.msg;
    cloud.msg = '';
    const msgHtml = `<p id="famMsg" class="note warn-text">${esc(msg)}</p>`;
    if (!(C && C.available)) {
      view.innerHTML = `<div class="panel"><p>共有の準備（Firebaseの設定）がまだです。</p></div>`;
      return;
    }
    if (!cloud.ready) { view.innerHTML = '<div class="panel"><p>読みこみ中…</p></div>'; return; }
    const say = (t) => { $('#famMsg').textContent = t; };
    const busy = async (btn, fn) => {
      btn.disabled = true;
      try { await fn(); } catch (e) { say(e.code === 'nocode' || e.code === 'expired' ? e.message : C.message(e)); }
      btn.disabled = false;
    };

    // ログイン前
    if (!cloud.user) {
      view.innerHTML = `
        <form class="panel" id="loginForm">
          <label for="famEmail">メールアドレス</label>
          <input id="famEmail" type="email" autocomplete="username" autocapitalize="off" spellcheck="false">
          <label for="famPw">パスワード（6文字以上）</label>
          <input id="famPw" type="password" autocomplete="current-password">
          <button class="btn" type="submit" id="loginBtn">ログイン</button>
          <button class="btn sub" type="button" id="signupBtn">新しく登録</button>
          <button class="btn sub" type="button" id="resetBtn">パスワードを忘れた</button>
          ${msgHtml}
        </form>`;
      const email = () => $('#famEmail').value.trim();
      const pw = () => $('#famPw').value;
      $('#loginForm').addEventListener('submit', (ev) => {
        ev.preventDefault();
        busy($('#loginBtn'), () => C.signIn(email(), pw()));
      });
      $('#signupBtn').addEventListener('click', (ev) => busy(ev.currentTarget, () => C.signUp(email(), pw())));
      $('#resetBtn').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
        if (!email()) { say('メールアドレスを入れてください。'); return; }
        await C.resetPassword(email());
        say('パスワードを決め直すメールを送りました。');
      }));
      return;
    }

    const account = `
      <div class="panel">
        <p class="note">${esc(cloud.user.email || '')} でログイン中</p>
        <button class="btn sub" id="logoutBtn">ログアウト</button>
      </div>`;
    const bindLogout = () => $('#logoutBtn').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      await C.signOut();
      cloud.user = null; cloud.houseId = null; cloud.house = null;
      renderFamily();
    }));

    // ログインしたが、まだ家に入っていない
    if (!cloud.houseId) {
      view.innerHTML = `
        <form class="panel" id="createForm">
          <h2>家を作る</h2>
          <label for="houseName">家の名前</label>
          <input id="houseName" value="わが家" maxlength="20">
          <button class="btn" type="submit" id="createBtn">作る（この端末の商品を入れる）</button>
        </form>
        <form class="panel" id="joinForm">
          <h2>招待コードで入る</h2>
          <input id="joinCode" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="招待コード" class="code-input">
          <label class="check-line"><input type="checkbox" id="joinBring"> この端末の商品も入れる</label>
          <button class="btn" type="submit" id="joinBtn">入る</button>
        </form>
        ${msgHtml}
        ${account}`;
      $('#createForm').addEventListener('submit', (ev) => {
        ev.preventDefault();
        busy($('#createBtn'), async () => {
          const hid = await C.createHouse($('#houseName').value.trim(), Object.assign({}, data, { relay: localRelay().url ? localRelay() : null }));
          startSync(hid);
          renderFamily();
        });
      });
      $('#joinForm').addEventListener('submit', (ev) => {
        ev.preventDefault();
        busy($('#joinBtn'), async () => {
          const hid = await C.joinHouse($('#joinCode').value);
          if ($('#joinBring').checked) await C.uploadItems(hid, data.items);
          startSync(hid);
          renderFamily();
        });
      });
      bindLogout();
      return;
    }

    // 家に入っている
    const h = cloud.house || {};
    const members = Object.values(h.memberInfo || {}).map((m) => `<li>${esc(m.email || '')}</li>`).join('');
    const exp = h.inviteExpires && h.inviteExpires.toMillis ? h.inviteExpires.toMillis() : 0;
    const codeHtml = (code, until) => `
      <p class="invite-code">${esc(code)}</p>
      <p class="note" style="text-align:center">${fmtDate(until)} ${String(new Date(until).getHours()).padStart(2, '0')}:${String(new Date(until).getMinutes()).padStart(2, '0')} まで</p>
      <button class="btn sub" type="button" id="shareCode">${navigator.share ? '送る' : 'コピーする'}</button>`;
    view.innerHTML = `
      <div class="panel">
        <h2>${esc(h.name || 'わが家')}</h2>
        <ul class="member-list">${members}</ul>
      </div>
      <div class="panel">
        <h2>招待コード</h2>
        <div id="codeBox">${h.inviteCode && exp > Date.now() ? codeHtml(h.inviteCode, exp) : ''}</div>
        <button class="btn" id="inviteBtn">${h.inviteCode && exp > Date.now() ? '新しいコードを出す' : 'コードを出す'}</button>
      </div>
      ${C.privOk() ? '' : '<p class="note warn-text">🔒 ひみつの商品は、Firestoreのルールを新しくするまでこの端末の中だけに保存されます。</p>'}
      ${msgHtml}
      ${account}
      <div class="panel"><button class="btn sub" id="leaveBtn">家から抜ける</button></div>`;
    const bindShare = (code) => {
      const b = $('#shareCode');
      if (!b) return;
      b.addEventListener('click', async () => {
        const url = location.href.split('#')[0] + '#family';
        const text = `my-stock の招待コード：${code}`;
        try {
          if (navigator.share) await navigator.share({ title: 'my-stock', text, url });
          else { await navigator.clipboard.writeText(`${text}\n${url}`); b.textContent = 'コピーしました'; }
        } catch (e) { /* 閉じただけ */ }
      });
    };
    if (h.inviteCode && exp > Date.now()) bindShare(h.inviteCode);
    $('#inviteBtn').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const r = await C.createInvite(cloud.houseId);
      $('#codeBox').innerHTML = codeHtml(r.code, r.expires);
      $('#inviteBtn').textContent = '新しいコードを出す';
      bindShare(r.code);
    }));
    $('#leaveBtn').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      await C.leaveHouse(cloud.houseId);
      cloud.houseId = null; cloud.house = null;
      renderFamily();
    }));
    bindLogout();
  }

  // ---------- 画面切りかえ ----------
  function route() {
    const h = location.hash.replace(/^#/, '');
    window.scrollTo(0, 0);
    if (h.startsWith('item/')) renderItem(h.slice(5));
    else if (h === 'new') renderForm(null);
    else if (h.startsWith('new/')) renderForm(null, h.slice(4));
    else if (h === 'usual') renderUsual();
    else if (h === 'list') renderShopping();
    else if (h === 'check') renderCheck();
    else if (h.startsWith('edit/')) renderForm(h.slice(5));
    else if (h === 'group/all') renderGroup('all', '');
    else if (h.startsWith('group/')) {
      const m = h.match(/^group\/(loc|cat|priv)\/(.*)$/);
      if (m) renderGroup(m[1], decodeURIComponent(m[2])); else renderHome();
    } else if (h === 'settings') renderSettings();
    else if (h === 'categories') renderCategories();
    else if (h === 'archive') renderArchive();
    else if (h === 'relay') renderRelay();
    else if (h === 'family') renderFamily();
    else renderHome();
  }
  // 戻るボタン：1つ上の画面へ
  function parentOf(h) {
    if (h.startsWith('#edit/')) return `#item/${h.slice(6)}`;
    if (h === '#categories' || h === '#relay' || h === '#archive' || h === '#family') return '#settings';
    if (h.startsWith('#item/') || h === '#new' || h.startsWith('#new/')) return sessionStorage.getItem(LAST_LIST) || '#';
    return '#';
  }
  window.addEventListener('hashchange', route);
  backBtn.addEventListener('click', () => { location.hash = parentOf(location.hash); });
  addBtn.addEventListener('click', () => { location.hash = 'new'; });
  route();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }
})();
