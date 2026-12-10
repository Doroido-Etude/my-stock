// 家族での共有（Firebase Authentication ＋ Cloud Firestore、無料のSparkプラン）
// 写真置き場（Cloud Storage）は無料プランで使えないため、写真は小さくした文字列のまま商品データに入れる。
(function () {
  'use strict';

  const cfg = window.FIREBASE_CONFIG;
  const available = !!(cfg && cfg.apiKey && cfg.projectId);
  let auth = null;
  let db = null;
  // 共有を使うときだけ Firebase の部品を読みこむ（使わない人の表示を重くしない）
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(Object.assign(new Error('load'), { code: 'auth/network-request-failed' }));
      document.head.appendChild(s);
    });
  }
  const V = '?v=13.5.0';
  const ready = !available ? Promise.resolve(false) : loadScript(`vendor/firebase/firebase-app-compat.js${V}`)
    .then(() => Promise.all([loadScript(`vendor/firebase/firebase-auth-compat.js${V}`), loadScript(`vendor/firebase/firebase-firestore-compat.js${V}`)]))
    .then(() => {
      firebase.initializeApp(cfg);
      auth = firebase.auth();
      db = firebase.firestore();
      // 電波が無いときも使えるように、端末にも保存しておく
      db.enablePersistence({ synchronizeTabs: true }).catch(() => { /* 使えない端末ではそのまま */ });
      return true;
    })
    .catch(() => false);

  // キーの順番に左右されない文字列化（変化の有無の比べっこ用）
  function stable(v) {
    if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
    if (v && typeof v === 'object') {
      return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  const clean = (o) => JSON.parse(JSON.stringify(o));

  // ---------- ログイン ----------
  const ERR = {
    'auth/invalid-email': 'メールアドレスの形が正しくありません。',
    'auth/missing-password': 'パスワードを入れてください。',
    'auth/weak-password': 'パスワードは6文字以上にしてください。',
    'auth/email-already-in-use': 'このメールアドレスはもう登録されています。「ログイン」から入ってください。',
    'auth/invalid-credential': 'メールアドレスかパスワードが違います。',
    'auth/wrong-password': 'メールアドレスかパスワードが違います。',
    'auth/user-not-found': 'メールアドレスかパスワードが違います。',
    'auth/too-many-requests': '何度も失敗したので、しばらく待ってからもう一度試してください。',
    'auth/network-request-failed': '通信できませんでした。電波の状態を確かめてください。',
    'permission-denied': 'この操作は許可されていません。',
  };
  function message(e) {
    return (e && ERR[e.code]) || `うまくいきませんでした（${(e && (e.code || e.message)) || '不明'}）。`;
  }

  const signUp = (email, pw) => auth.createUserWithEmailAndPassword(email, pw);
  const signIn = (email, pw) => auth.signInWithEmailAndPassword(email, pw);
  const signOut = () => { stop(); return auth.signOut(); };
  const isReady = () => !!auth;
  const resetPassword = (email) => auth.sendPasswordResetEmail(email);
  const currentUser = () => (auth ? auth.currentUser : null);
  function onAuth(cb) { ready.then(() => { if (auth) auth.onAuthStateChanged(cb); else cb(null); }); }

  // ---------- 家 ----------
  const houseRef = (id) => db.collection('houses').doc(id);
  const userRef = (uid) => db.collection('users').doc(uid);

  async function myHouseId() {
    const u = currentUser();
    if (!u) return null;
    const snap = await userRef(u.uid).get();
    return snap.exists ? snap.data().houseId || null : null;
  }

  async function createHouse(name, data) {
    const u = currentUser();
    const ref = db.collection('houses').doc();
    await ref.set({
      name: name || 'わが家',
      owner: u.uid,
      members: [u.uid],
      memberInfo: { [u.uid]: { email: u.email } },
      categories: clean(data.categories || []),
      catVersion: data.catVersion || 2,
      markVersion: data.markVersion || 1,
      relay: data.relay || null,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
    await userRef(u.uid).set({ houseId: ref.id, email: u.email });
    await uploadItems(ref.id, data.items || []);
    return ref.id;
  }

  // 自分だけの商品（ひみつ）は家ではなく自分の場所に置く。家の人には読めない。
  const privRef = () => userRef(currentUser().uid).collection('items');
  async function uploadItems(houseId, items) {
    // 1回の書き込みが大きくなりすぎないよう、写真入りの商品を少しずつ送る
    for (let i = 0; i < items.length; i += 20) {
      const batch = db.batch();
      items.slice(i, i + 20).forEach((it) => batch.set((it.private ? privRef() : houseRef(houseId).collection('items')).doc(it.id), clean(it)));
      await batch.commit();
    }
  }

  // 招待コード（3日間有効）
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  async function createInvite(houseId) {
    let code = '';
    const rnd = new Uint32Array(8);
    crypto.getRandomValues(rnd);
    rnd.forEach((n) => { code += CODE_CHARS[n % CODE_CHARS.length]; });
    const expires = firebase.firestore.Timestamp.fromMillis(Date.now() + 3 * 24 * 60 * 60 * 1000);
    await houseRef(houseId).update({ inviteCode: code, inviteExpires: expires });
    await db.collection('invites').doc(code).set({ houseId, expires });
    return { code, expires: expires.toMillis() };
  }

  async function joinHouse(rawCode) {
    const u = currentUser();
    const code = String(rawCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const inv = await db.collection('invites').doc(code).get();
    if (!inv.exists) throw Object.assign(new Error('招待コードが見つかりません。'), { code: 'nocode' });
    const { houseId, expires } = inv.data();
    if (expires.toMillis() < Date.now()) throw Object.assign(new Error('招待コードの期限が切れています。家の人に新しいコードを出してもらってください。'), { code: 'expired' });
    await houseRef(houseId).update({
      members: firebase.firestore.FieldValue.arrayUnion(u.uid),
      [`memberInfo.${u.uid}`]: { email: u.email },
      joinWith: code,
    });
    await userRef(u.uid).set({ houseId, email: u.email });
    return houseId;
  }

  async function leaveHouse(houseId) {
    const u = currentUser();
    stop();
    await houseRef(houseId).update({
      members: firebase.firestore.FieldValue.arrayRemove(u.uid),
      [`memberInfo.${u.uid}`]: firebase.firestore.FieldValue.delete(),
    });
    await userRef(u.uid).set({ houseId: null, email: u.email });
  }

  // ---------- 同期 ----------
  let unsub = [];
  const fresh = () => ({ items: new Map(), priv: new Map(), house: '', privOk: false });
  let synced = fresh();
  let liveHouseId = null;
  function stop() { unsub.forEach((f) => f()); unsub = []; liveHouseId = null; synced = fresh(); }

  // onChange({house, items, privItems, privOk, fromOthers}) を、家の情報か商品が変わるたびに呼ぶ
  // privOk が false のときは、ひみつの商品を読めていない（ルールが古いなど）ので、手元の分をそのまま使う
  function subscribe(houseId, onChange, onError) {
    stop();
    liveHouseId = houseId;
    let house = null;
    let items = null;
    let privItems = null;
    const emit = (fromOthers) => {
      if (house && items && privItems) onChange({ house, items, privItems, privOk: synced.privOk, fromOthers });
    };
    const listen = (ref, mapKey, set) => ref.onSnapshot((snap) => {
      let fromOthers = false;
      const map = new Map();
      const list = snap.docs.map((d) => {
        const it = d.data();
        const key = stable(it);
        if (synced[mapKey].get(it.id) !== key) fromOthers = true;
        map.set(it.id, key);
        return it;
      });
      if (map.size !== synced[mapKey].size) fromOthers = true;
      synced[mapKey] = map;
      set(list);
      emit(fromOthers);
    }, (e) => {
      if (mapKey === 'priv') { synced.privOk = false; privItems = []; emit(false); } else if (onError) onError(e);
    });
    unsub.push(houseRef(houseId).onSnapshot((snap) => {
      if (!snap.exists) { onError && onError({ code: 'not-found' }); return; }
      house = snap.data();
      const key = stable(houseShared(house));
      const fromOthers = key !== synced.house;
      synced.house = key;
      emit(fromOthers);
    }, (e) => onError && onError(e)));
    unsub.push(listen(houseRef(houseId).collection('items'), 'items', (l) => { items = l; }));
    synced.privOk = true;
    unsub.push(listen(privRef(), 'priv', (l) => { privItems = l; }));
  }
  const houseShared = (h) => ({ categories: h.categories || [], catVersion: h.catVersion || 0, markVersion: h.markVersion || 0, relay: h.relay || null });

  // 手元のデータと、最後にそろえた内容との違いだけを書きこむ
  async function push(data) {
    if (!liveHouseId) return;
    const ref = houseRef(liveHouseId);
    const ops = [];
    const sync = (list, mapKey, col) => {
      const ids = new Set();
      list.forEach((it) => {
        ids.add(it.id);
        const key = stable(it);
        if (synced[mapKey].get(it.id) !== key) {
          synced[mapKey].set(it.id, key);
          ops.push((b) => b.set(col.doc(it.id), clean(it)));
        }
      });
      Array.from(synced[mapKey].keys()).forEach((id) => {
        if (!ids.has(id)) {
          synced[mapKey].delete(id);
          ops.push((b) => b.delete(col.doc(id)));
        }
      });
    };
    const all = data.items || [];
    sync(all.filter((it) => !it.private), 'items', ref.collection('items'));
    if (synced.privOk) sync(all.filter((it) => it.private), 'priv', privRef());
    const shared = houseShared({ categories: data.categories, catVersion: data.catVersion, markVersion: data.markVersion, relay: data.relay });
    const hk = stable(shared);
    if (hk !== synced.house) {
      synced.house = hk;
      ops.push((b) => b.update(ref, clean(shared)));
    }
    for (let i = 0; i < ops.length; i += 20) {
      const batch = db.batch();
      ops.slice(i, i + 20).forEach((op) => op(batch));
      await batch.commit();
    }
  }
  const privOk = () => synced.privOk;

  window.StockCloud = {
    available, ready, isReady, message, onAuth, signUp, signIn, signOut, resetPassword, currentUser,
    myHouseId, createHouse, createInvite, joinHouse, leaveHouse, uploadItems, subscribe, push, stop, privOk,
  };
})();
