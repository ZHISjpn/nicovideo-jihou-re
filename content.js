(() => {
  "use strict";
  if (window.__jihouLiteLoaded) return;
  window.__jihouLiteLoaded = true;

  // ====================== 設定 ======================
  const CONFIG = {
    // --- マーキーエリア（時報・ニュース共通。プレーヤー直上に表示） ---
    BAR_HEIGHT: 56,          // マーキーエリアの高さ(px)
    // --- 時報 ---
    JIHOU_W: 544,            // 時報動画の元サイズ
    JIHOU_H: 56,
    VOLUME: 0.5,             // 時報の音量 0.0〜1.0
    DIM: 0.55,               // 時報中に動画を暗くする濃さ 0〜1
    ONLY_WHEN_PLAYING: false, // false: 再生中・一時停止中・停止中のどれでも時報を出す（一時停止・停止中なら、時報のあとも維持）／true: 再生中のときだけ
    // --- ニュース／お知らせ ---
    NEWS_ENABLED: true,
    NEWS_ROTATE_SEC: 10,     // 表示を止めておく秒数（その後、次へスクロール）
    NEWS_SLIDE_MS: 450,      // 切り替え時のスクロール時間
    NEWS_ORDER: "random",    // 表示順。"random"＝無作為（ページを開くたびに変わる）／"newest"＝日時の新しい順
    NEWS_REFRESH_MIN: 10,    // フィード再取得の間隔(分)
    MAX_PER_FEED: 0,         // 各フィードから使う最大件数（0＝XMLに含まれるすべての項目）
    SKIP_KEEP_DAYS: 30,      // スキップした記事を覚えておく日数
  };
  // 読み込むフィード（background.js の FEED_URLS のキーと対応）。すべての項目を合わせて、日時の新しい順に表示される。
  const FEEDS = [
    { key: "news", label: "ニュース" },
    { key: "notice", label: "お知らせ" },
  ];

  // 時報スケジュールとイベントは schedule.js で設定する
  const SCHEDULE = globalThis.JIHOU_SCHEDULE || [];
  // ==================================================

  const api = typeof browser !== "undefined" ? browser : chrome;
  const MAXZ = "2147483647";
  const state = { jihou: false, barVisible: false };

  // ---------- ON/OFF設定 ----------
  // アカウントページ（account.js が出す設定パネル）で切り替える。storage.local に保存される。
  //   { "0000": true, "0200": false, "events": true }  … キーは schedule.js の id / "events"。未設定はON
  //
  // 設定は、ログイン中の「ユーザーID」ごとに保存する（キー: jihouEnabled.<ユーザーID>）。
  //   Firefox のコンテナタブでは、コンテナごとに別のアカウントでログインできる。一方、拡張機能のストレージは
  //   全コンテナで共通なので、アカウントを区別せずに保存すると、設定が混ざってしまう。
  //   0.9.0 以前の設定（キー: jihouEnabled。全アカウント共通）は、ユーザー別の設定がまだ無いアカウントの
  //   初期値として引き継ぐ。ユーザーIDを読み取れないページ（ログインしていないページなど）でも、この共通の設定を使う。
  //
  // 会員種別とユーザーIDは、保存せず、このページ自身が持つ「ログイン中のユーザーの情報」から読む。
  // プレミアム会員だけがOFFにできる項目（schedule.js で premiumOnly: true の時報と、イベント時報）は、
  // このページの会員種別が「一般会員」と分かっている間は、保存されたOFFを無視して、常にONとして扱う
  // （保存された設定そのものは、書き換えない）。会員種別を読み取れないときは、保存された設定のとおりに動く。
  const SETTINGS_KEY = "jihouEnabled";
  const userSettingsKey = (id) => `${SETTINGS_KEY}.${id}`;
  const isSettingsKey = (k) => k === SETTINGS_KEY || k.startsWith(SETTINGS_KEY + ".");
  let allSettings = {}; // storage にある、jihouEnabled で始まるキーの値だけ
  let settingsLoaded = false;

  // ページに埋め込まれたデータ（<meta name="server-response">）から、ログイン中のユーザーの情報を読む。
  //   data.response.viewer          … 視聴ページ。id と、プレミアム会員か（isPremium）
  //   data.googleTagManager.user    … ログイン状態（login_status）、会員状態（member_status）、user_id
  // 戻り値: { id: "123…" | null, type: "premium" | "normal" | null }（読み取れないものは null）
  let viewerCache = { at: 0, id: null, type: null };
  function readViewer() {
    const now = Date.now();
    if (now - viewerCache.at < 5000) return viewerCache;
    let id = null, type = null;
    try {
      for (const m of document.querySelectorAll('meta[name="server-response"]')) {
        let d;
        try { d = JSON.parse(m.getAttribute("content")); } catch (_) { continue; }
        const data = d && d.data;
        const viewer = data && data.response && data.response.viewer;
        const u = data && data.googleTagManager && data.googleTagManager.user;
        if (viewer && typeof viewer.isPremium === "boolean") {
          type = viewer.isPremium ? "premium" : "normal";
          if (viewer.id != null) id = String(viewer.id);
        } else if (u && u.login_status === "login" && u.member_status) {
          type = u.member_status === "premium" ? "premium" : "normal";
        }
        if (!id && u && u.login_status === "login" && u.user_id) id = String(u.user_id);
        if (type && id) break;
      }
    } catch (_) { /* 読み取れなかったときは、前回の値を保つ */ }
    if (id && !/^\d+$/.test(id)) id = null;
    viewerCache = { at: now, id: id || viewerCache.id, type: type || viewerCache.type };
    return viewerCache;
  }
  const readMembership = () => readViewer().type;
  const maskId = (id) => (id ? id.slice(0, 2) + "…" + id.slice(-2) : null); // 診断の表示用（全桁は出さない）

  // いまのページのユーザーの設定。ユーザー別の設定が無ければ、共通の設定（旧版の引き継ぎ）を使う
  const currentMap = () => {
    const { id } = readViewer();
    return (id && allSettings[userSettingsKey(id)]) || allSettings[SETTINGS_KEY] || {};
  };

  const isPremiumOnly = (key) =>
    key === "events" || (globalThis.JIHOU_SCHEDULE || []).some((r) => r.id === key && r.premiumOnly === true);
  const isEnabled = (key) => (isPremiumOnly(key) && readMembership() === "normal") || currentMap()[key] !== false;
  api.storage.local.get(null)
    .then((got) => {
      for (const [k, v] of Object.entries(got)) if (isSettingsKey(k)) allSettings[k] = v;
    })
    .catch(() => {})
    .then(() => { settingsLoaded = true; });
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [k, c] of Object.entries(changes)) {
      if (!isSettingsKey(k)) continue;
      if (c.newValue === undefined) delete allSettings[k];
      else allSettings[k] = c.newValue;
    }
  });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- イベント定義の読み込み ----------
  function parseAt(str) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(str || "").trim());
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
  }
  function normEvent(e) {
    return { ...e, atMs: parseAt(e.at) };
  }
  const EVENTS = (globalThis.JIHOU_EVENTS || [])
    .filter((e) => e && e.enabled !== false)
    .map(normEvent)
    .filter((e) => {
      if (!e.id || !e.file || e.atMs == null) {
        console.warn("[時報Lite] イベント設定が不正です（id / file / at を確認）:", e);
        return false;
      }
      if (!e.url) console.warn("[時報Lite] イベントに url が未設定です:", e.id);
      return true;
    });

  // ---------- UI ----------
  // 動画を暗くする膜（時報中のみ）。バー本体とは別要素にして重なり順を分ける
  const dimEl = document.createElement("div");
  dimEl.id = "jihou-lite-dim";
  dimEl.style.cssText =
    `all:initial;display:none;position:absolute;background:#000;pointer-events:none;z-index:${MAXZ};`;

  // バー本体。通常時は低い z-index にして、サイトの検索候補などの下に回す
  const host = document.createElement("div");
  host.id = "jihou-lite-host";
  host.style.cssText = "all:initial;position:absolute;left:0;top:0;width:0;height:0;z-index:1;";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      * { box-sizing: border-box; }
      #bar { position: absolute; display: none; overflow: hidden; background: #000;
             font-family: "Meiryo","Yu Gothic UI","Hiragino Sans",sans-serif; }
      #news { position: absolute; inset: 0; display: flex; align-items: stretch; }
      #bar[data-mode="jihou"] #news { display: none; }
      .side { flex: 0 0 28px; border: 0; margin: 0; padding: 0; background: #2e2e2e;
              cursor: pointer; position: relative; }
      .side:hover { background: #444; }
      .side::before { content: ""; position: absolute; left: 50%; top: 50%;
                      border-style: solid; transform: translate(-50%, -50%); }
      #prev::before { border-width: 6px 8px 6px 0; border-color: transparent #9a9a9a transparent transparent; }
      #next::before { border-width: 6px 0 6px 8px; border-color: transparent transparent transparent #9a9a9a; }
      #viewport { position: relative; flex: 1 1 auto; overflow: hidden; background: #000; }
      .item { position: absolute; left: 0; top: 0; width: 100%; height: 100%;
              display: block; padding: 0 14px; line-height: var(--h, 56px);
              white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
              color: #fff; text-decoration: none; font-size: 15px; will-change: transform; }
      .item:hover { text-decoration: underline; }
      #divider { flex: 0 0 1px; align-self: center; height: 28px; background: #555; }
      #skip { flex: 0 0 52px; border: 0; margin: 0; padding: 0; background: #000; color: #ddd;
              cursor: pointer; font-size: 22px; line-height: 1; }
      #skip:hover { background: #222; color: #fff; }
      #jihou { position: absolute; inset: 0; display: none; align-items: center;
               justify-content: center; background: #000; }
      #bar[data-mode="jihou"] #jihou { display: flex; }
      #jihou.clickable { cursor: pointer; }
      #jv { background: #000; display: block; }
    </style>
    <div id="bar" data-mode="news">
      <div id="news">
        <button class="side" id="prev" title="前へ" aria-label="前へ"></button>
        <div id="viewport"></div>
        <div id="divider"></div>
        <button id="skip" title="この項目をスキップ" aria-label="スキップ">✕</button>
        <button class="side" id="next" title="次へ" aria-label="次へ"></button>
      </div>
      <div id="jihou"><video id="jv" playsinline preload="auto"></video></div>
    </div>`;
  const $ = (id) => shadow.getElementById(id);
  const bar = $("bar"), viewport = $("viewport"), jihouBox = $("jihou"), jv = $("jv");

  // ---------- メイン動画の特定 ----------
  function pickVideo() {
    // 現行UIのメイン動画（PiP用の video#pipVideoElement は除外される）
    const main = document.querySelector('video[data-name="video-content"]');
    if (main && main.getBoundingClientRect().width > 0) return main;
    let best = null, bestArea = 0;
    for (const v of document.querySelectorAll("video")) {
      const r = v.getBoundingClientRect();
      const a = r.width * r.height;
      if (a > bestArea) { best = v; bestArea = a; }
    }
    return best;
  }
  const onWatchPage = () => location.pathname.startsWith("/watch/");

  // ---------- ZenzaWatch 対応（試験的。アカウント設定でONにしたときだけ有効） ----------
  // ZenzaWatch(HLS対応版)の動画は、<zenza-video> というカスタム要素のシャドウDOMの中にあるため、
  // その中の本物の <video> を取り出して、一時停止・再開・位置の基準に使う。
  function findZenza() {
    const dlg = document.getElementById("zenzaVideoPlayerDialog");
    if (!dlg || !dlg.classList.contains("is-open")) return null;
    const hostEl = dlg.querySelector("zenza-video") || dlg.querySelector("video");
    if (!hostEl) return null;
    let real = null;
    if (hostEl.localName === "video") {
      real = hostEl;
    } else {
      // 閉じたシャドウDOMも読めるよう、ブラウザごとの拡張用APIを使う（Firefox: openOrClosedShadowRoot / Chromium: chrome.dom）
      const root = hostEl.openOrClosedShadowRoot
        || (api.dom && api.dom.openOrClosedShadowRoot ? api.dom.openOrClosedShadowRoot(hostEl) : null)
        || hostEl.shadowRoot;
      real = root ? root.querySelector("video") : null;
    }
    if (!real) return null;
    const box = real.getBoundingClientRect().width > 0 ? real : hostEl;
    return { video: real, box, overlay: true };
  }
  // 時報の対象（video＝停止・再開する本物の動画 / box＝位置の基準 / overlay＝動画の上端に重ねる）
  function pickTarget() {
    if (currentMap().zenza === true) {
      const z = findZenza();
      if (z) return z;
    }
    if (!onWatchPage()) return null;
    const v = pickVideo();
    return v ? { video: v, box: v, overlay: false } : null;
  }

  // ---------- レイアウト追従 ----------
  // 通常時: マーキーエリアをプレーヤーの「外・直上」に置く。
  //         そのぶんの空きは、プレーヤー全体(fullscreen-target)に margin-top を付けて確保する。
  // 全画面時: 外に置く場所がないので、時報のときだけ動画上端に重ねる。
  const reserveStyle = document.createElement("style");
  reserveStyle.id = "jihou-lite-reserve";
  (document.head || document.documentElement).appendChild(reserveStyle);
  let reserved = false;
  function setReserve(on) {
    if (on === reserved) return;
    reserved = on;
    reserveStyle.textContent = on
      ? `[data-styling-name="fullscreen-target"]{margin-top:${CONFIG.BAR_HEIGHT}px !important;}`
      : "";
  }

  let lastKey = "";
  function hideAll() {
    bar.style.display = "none";
    dimEl.style.display = "none";
    state.barVisible = false;
    lastKey = "";
  }
  function layout() {
    const fsEl = document.fullscreenElement;
    const fs = !!fsEl && fsEl.tagName !== "VIDEO";
    const t = pickTarget();
    const overlay = fs || !!(t && t.overlay); // 全画面・ZenzaWatch上は、動画の上端に重ねる（座標はビューポート基準）
    const parent = fs ? fsEl : document.documentElement;
    if (dimEl.parentNode !== parent) { parent.appendChild(dimEl); lastKey = ""; }
    if (host.parentNode !== parent) { parent.appendChild(host); lastKey = ""; } // dim の後ろ＝全画面では dim の上
    host.style.position = overlay ? "fixed" : "absolute";
    host.style.zIndex = overlay ? MAXZ : "1";
    dimEl.style.position = overlay ? "fixed" : "absolute";

    setReserve(!!t && !overlay && (CONFIG.NEWS_ENABLED || state.jihou));
    if (!t) { hideAll(); return; }

    const r = t.box.getBoundingClientRect();
    if (r.width < 320 || r.height < 180) { hideAll(); return; }

    let scale, h, top;
    if (overlay) {
      if (!state.jihou) { hideAll(); return; }
      scale = fs ? Math.min(Math.max(r.width / 728, 1), 3) : Math.min(1, r.width / CONFIG.JIHOU_W);
      h = Math.round(CONFIG.BAR_HEIGHT * scale);
      top = r.top;                       // 全画面・ZenzaWatch上は動画上端に重ねる
    } else {
      if (!state.jihou && !CONFIG.NEWS_ENABLED) { hideAll(); return; }
      scale = Math.min(1, r.width / CONFIG.JIHOU_W);
      h = CONFIG.BAR_HEIGHT;
      top = r.top - h;                   // プレーヤーの直上
    }
    // 通常時は文書座標(absolute)、全画面時はビューポート座標(fixed)
    const ox = overlay ? 0 : window.scrollX, oy = overlay ? 0 : window.scrollY;
    const key = [r.left + ox, top + oy, r.width, r.height, h, state.jihou, overlay].map((n) => Math.round(+n)).join(",");
    state.barVisible = true;
    if (key === lastKey) return;
    lastKey = key;

    bar.dataset.mode = state.jihou ? "jihou" : "news";
    bar.style.cssText = `display:block;left:${r.left + ox}px;top:${top + oy}px;width:${r.width}px;height:${h}px;`;
    bar.style.setProperty("--h", h + "px");
    jv.style.width = Math.round(CONFIG.JIHOU_W * scale) + "px";
    jv.style.height = Math.round(CONFIG.JIHOU_H * scale) + "px";
    if (state.jihou) {
      dimEl.style.cssText =
        `all:initial;display:block;position:${overlay ? "fixed" : "absolute"};left:${r.left + ox}px;top:${r.top + oy}px;` +
        `width:${r.width}px;height:${r.height}px;background:#000;opacity:${CONFIG.DIM};pointer-events:none;z-index:${MAXZ};`;
    } else {
      dimEl.style.display = "none";
    }
  }
  (function frame() { try { layout(); } catch (e) { console.warn("[時報Lite]", e); } requestAnimationFrame(frame); })();

  // ---------- 時報 ----------
  async function playJihou(entry, force = false) {
    if (state.jihou) return;
    const t = pickTarget();
    if (!t) return;
    const v = t.video;
    if (!force && CONFIG.ONLY_WHEN_PLAYING && (v.paused || v.ended)) return;

    state.jihou = true;
    const wasPlaying = !v.paused && !v.ended;
    const guard = () => { if (state.jihou && !v.paused) v.pause(); };
    v.addEventListener("play", guard);
    v.pause();
    lastKey = "";

    jihouBox.classList.toggle("clickable", !!entry.url);
    jihouBox.onclick = entry.url ? () => window.open(entry.url, "_blank", "noopener") : null;

    try {
      jv.src = api.runtime.getURL(entry.file);
      jv.volume = CONFIG.VOLUME;
      jv.muted = false;
      const finished = new Promise((resolve) => {
        jv.onended = resolve;
        jv.onerror = () => { console.warn("[時報Lite] 時報動画の読み込みに失敗", jv.error); resolve(); };
      });
      try {
        await jv.play();
      } catch (e) {
        if (e && e.name === "NotAllowedError") { jv.muted = true; await jv.play(); } else throw e;
      }
      await Promise.race([finished, sleep(120000)]);
    } catch (e) {
      console.warn("[時報Lite] 時報の再生中にエラー", e);
    } finally {
      jv.pause();
      jv.removeAttribute("src");
      jv.load();
      v.removeEventListener("play", guard);
      state.jihou = false;
      lastKey = "";
      nextAt = Date.now() + CONFIG.NEWS_ROTATE_SEC * 1000;
      if (wasPlaying) v.play().catch(() => {});
    }
  }

  // ---------- 時刻チェック ----------
  const fired = new Map();
  const sameMinute = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate() && a.getHours() === b.getHours() && a.getMinutes() === b.getMinutes();

  // イベントのメッセージ。時報が終わった直後に、ニュース／お知らせ欄の最初に一度だけ表示する
  function showEventMessage(e, force = false) {
    if (!e.message || !CONFIG.NEWS_ENABLED) return;
    if (!force && !isEnabled("events")) return; // イベント時報がOFFならメッセージも出さない
    pinMessage({ key: "event:" + e.id, title: e.message, link: e.messageUrl || e.url, label: null, once: true });
  }

  // 裏のタブは、ブラウザがタイマーを間引く（Chromium系では、最大で1分に1回になることがある）。
  // 遅れて確認されても取りこぼさないよう、裏のタブでは「発動できる幅」を広げる（前面のタブは10秒）。
  const GRACE_VISIBLE_MS = 10 * 1000;
  const GRACE_HIDDEN_MS = 70 * 1000;

  function checkSchedule() {
    if (!settingsLoaded) return;
    const now = new Date();
    const nowMs = now.getTime();
    const grace = document.hidden ? GRACE_HIDDEN_MS : GRACE_VISIBLE_MS;

    // 1) イベント時報（優先。設定でOFFのときは出さず、定時の時報の邪魔もしない）
    const events = isEnabled("events") ? EVENTS : [];
    for (const e of events) {
      const dt = nowMs - e.atMs;
      if (dt >= 0 && dt < grace && !fired.has("ev:" + e.id)) {
        fired.set("ev:" + e.id, true);
        playJihou(e).then(() => showEventMessage(e)); // 時報が終わったらメッセージ
      }
    }

    // 2) 定時の時報（同じ「分」にイベントがあれば出さない）
    for (const r of SCHEDULE) {
      if (!isEnabled(r.id)) continue;
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), r.hour, r.minute, 0, 0);
      const dt = nowMs - target.getTime();
      if (dt < 0 || dt >= grace) continue;
      if (events.some((e) => sameMinute(new Date(e.atMs), target))) continue;
      const key = now.toDateString() + r.id;
      if (fired.get(r.id) === key) continue;
      fired.set(r.id, key);
      playJihou(r);
    }
  }
  setInterval(checkSchedule, 500);
  // 裏のタブでは、タイマーが間引かれて遅れることがある。前面に戻ったときにも確認する
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkSchedule(); });

  // ---------- テスト用（DevToolsのコンソールで実行。ON/OFF設定には影響されません） ----------
  //   document.dispatchEvent(new Event("jihou:0"))    … 0時の時報
  //   document.dispatchEvent(new Event("jihou:2"))   … 2時の時報
  //   document.dispatchEvent(new Event("jihou:event"))    … schedule.js の1番目のイベント
  //   document.dispatchEvent(new Event("jihou:zenza"))   … ZenzaWatch対応の診断（結果はコンソールに出力）
  document.addEventListener("jihou:zenza", () => {
    const dlg = document.getElementById("zenzaVideoPlayerDialog");
    const z = findZenza();
    console.log("[時報Lite] ZenzaWatch診断", {
      設定ON: currentMap().zenza === true,
      ユーザーID: maskId(readViewer().id),
      会員種別: readMembership(),
      ダイアログあり: !!dlg,
      開いている: !!(dlg && dlg.classList.contains("is-open")),
      動画を検出: !!z,
      動画の位置: z ? JSON.stringify(z.video.getBoundingClientRect()) : null,
      基準の位置: z ? JSON.stringify(z.box.getBoundingClientRect()) : null,
      一時停止中: z ? z.video.paused : null,
    });
  });
  //   document.dispatchEvent(new Event("jihou:member"))  … 会員種別の判別結果（このページから読んだ値）を出力
  document.addEventListener("jihou:member", () => {
    viewerCache = { at: 0, id: null, type: null };
    console.log("[時報Lite] 会員種別の診断", {
      会員種別: readMembership(),
      埋め込みデータ数: document.querySelectorAll('meta[name="server-response"]').length,
      ユーザーID: maskId(readViewer().id),
      このユーザーの設定: JSON.stringify(currentMap()),
      設定のキー: Object.keys(allSettings).map((k) => k.replace(/(\.\d{2})\d+(\d{2})$/, "$1…$2")).join(", "),
    });
  });
  document.addEventListener("jihou:0", () => {
    const r = SCHEDULE.find((x) => x.hour === 0) || SCHEDULE[0];
    if (r) playJihou(r, true);
  });
  document.addEventListener("jihou:2", () => {
    const r = SCHEDULE.find((x) => x.hour === 2);
    if (r) playJihou(r, true); else console.warn("[時報Lite] 2時の定時時報が未設定です");
  });
  document.addEventListener("jihou:event", () => {
    const raw = (globalThis.JIHOU_EVENTS || [])[0];
    if (!raw) { console.warn("[時報Lite] schedule.js にイベントがありません"); return; }
    const e = normEvent(raw);
    playJihou(e, true).then(() => showEventMessage(e, true)); // テストはON/OFF設定に関係なく実行
  });

  // ---------- ニュース／お知らせ ----------
  const news = {
    feeds: {},        // key -> [{title, link, label}]
    items: [],        // 表示対象（フィードを交互に並べ、スキップ済みを除外）
    idx: 0,
    cur: null,        // いま表示中の項目
    skipped: {},      // key(link またはイベントkey) -> 記録時刻(ms)
    busyUntil: 0,
    pinned: [],       // イベントのメッセージ（一度きり。先頭に差し込む）
    rank: new Map(),  // 無作為順のための、項目ごとの乱数（key -> 0〜1）
  };
  const keyOf = (i) => i.key || i.link;
  let nextAt = Date.now() + CONFIG.NEWS_ROTATE_SEC * 1000;

  // 子要素のうち、名前（localName）が names のどれかに一致する最初の非空テキスト
  function childText(el, names) {
    for (const c of el.children) {
      if (names.includes(c.localName)) {
        const t = (c.textContent || "").trim();
        if (t) return t;
      }
    }
    return "";
  }

  function parseFeed(text, label) {
    const doc = new DOMParser().parseFromString(text, "text/xml");
    if (doc.querySelector("parsererror")) throw new Error("feed parse error");
    const out = [];
    doc.querySelectorAll("item, entry").forEach((el) => {
      const title = childText(el, ["title"]).replace(/\s+/g, " ");
      // Atom は link が複数ある場合があるので、rel が無いか alternate のものを優先
      const links = Array.from(el.children).filter((c) => c.localName === "link");
      const linkEl = links.find((l) => !l.getAttribute("rel") || l.getAttribute("rel") === "alternate") || links[0];
      const link = (linkEl?.getAttribute("href") || linkEl?.textContent || "").trim();
      // 日時: RSS の pubDate / dc:date、Atom の published / updated
      let at = Date.parse(childText(el, ["pubDate", "published", "updated", "date"]));
      if (Number.isNaN(at)) at = null;
      if (title && /^https?:\/\//.test(link)) out.push({ title, link, label, at });
    });
    return CONFIG.MAX_PER_FEED > 0 ? out.slice(0, CONFIG.MAX_PER_FEED) : out;
  }

  function renderItem(item, dir) {
    const el = document.createElement("a");
    el.className = "item";
    el.href = item.link;
    el.target = "_blank";
    el.rel = "noopener noreferrer";
    el.title = item.title;
    // フィード項目は 【ニュース】／【お知らせ】 を付ける。イベントのメッセージは文面そのまま
    el.textContent = (item.label ? `【${item.label}】` : "") + item.title;

    const old = Array.from(viewport.children);
    viewport.appendChild(el);
    news.cur = item;
    if (dir && old.length) {
      // 表示は静止。切り替え時だけ横にスクロール（dir=+1: 右→左 / -1: 左→右）
      const opt = { duration: CONFIG.NEWS_SLIDE_MS, easing: "ease-in-out", fill: "forwards" };
      news.busyUntil = Date.now() + CONFIG.NEWS_SLIDE_MS;
      el.animate([{ transform: `translateX(${100 * dir}%)` }, { transform: "translateX(0)" }], opt);
      old.forEach((o) => {
        const a = o.animate([{ transform: "translateX(0)" }, { transform: `translateX(${-100 * dir}%)` }], opt);
        a.onfinish = () => o.remove();
      });
    } else {
      old.forEach((o) => o.remove());
    }
  }

  function rebuildItems() {
    // すべてのフィードの項目を集め、同じURLは1件にまとめ、スキップ済みを除く
    const seen = new Set();
    const all = [];
    for (const f of FEEDS) {
      for (const i of news.feeds[f.key] || []) {
        const k = keyOf(i);
        if (k in news.skipped || seen.has(k)) continue;
        seen.add(k);
        all.push(i);
      }
    }
    let merged;
    if (CONFIG.NEWS_ORDER === "newest") {
      // 日時の新しい順。日時のない項目は最後に回し、同じ日時のものは元の並びを保つ
      merged = all
        .map((item, n) => ({ item, n }))
        .sort((x, y) => {
          const tx = x.item.at ?? -Infinity, ty = y.item.at ?? -Infinity;
          return tx === ty ? x.n - y.n : ty - tx;
        })
        .map((x) => x.item);
    } else {
      // 無作為。フィードを再取得しても並びが入れ替わらないよう、項目ごとの乱数を最初に決めて覚えておく
      merged = all
        .map((item) => {
          const k = keyOf(item);
          if (!news.rank.has(k)) news.rank.set(k, Math.random());
          return { item, r: news.rank.get(k) };
        })
        .sort((x, y) => x.r - y.r)
        .map((x) => x.item);
    }
    news.items = news.pinned.concat(merged);

    const at = news.cur ? news.items.findIndex((i) => keyOf(i) === keyOf(news.cur)) : -1;
    if (at >= 0) { news.idx = at; return; }
    news.idx = 0;
    if (news.items.length) renderItem(news.items[0], 0);
    else { viewport.textContent = ""; news.cur = null; }
  }

  // イベントのメッセージを先頭に差し込み、すぐ表示枠に出す（一度きり）
  function pinMessage(item) {
    news.pinned = news.pinned.filter((i) => keyOf(i) !== keyOf(item));
    news.pinned.unshift(item);
    rebuildItems();
    const at = news.items.findIndex((i) => keyOf(i) === keyOf(item));
    if (at >= 0) {
      news.idx = at;
      renderItem(news.items[at], 0);
      nextAt = Date.now() + CONFIG.NEWS_ROTATE_SEC * 1000;
    }
  }

  // 表示中の「一度きり」メッセージを、離れる前に取り除く。取り除いた位置を返す（なければ -1）
  function dropOnceIfShown() {
    const cur = news.cur;
    if (!cur || !cur.once) return -1;
    news.pinned = news.pinned.filter((i) => keyOf(i) !== keyOf(cur));
    const at = news.items.findIndex((i) => keyOf(i) === keyOf(cur));
    if (at >= 0) news.items.splice(at, 1);
    return at;
  }

  function go(step) {
    if (!news.items.length) return;
    if (Date.now() < news.busyUntil) return;
    const dropped = dropOnceIfShown();
    if (dropped >= 0) news.idx = step >= 0 ? dropped - 1 : dropped; // 次/前が正しい位置に来るよう調整
    const len = news.items.length;
    if (!len) { viewport.textContent = ""; news.cur = null; return; }
    news.idx = (news.idx + step + len * 2) % len;
    renderItem(news.items[news.idx], len > 1 || dropped >= 0 ? (step >= 0 ? 1 : -1) : 0);
    nextAt = Date.now() + CONFIG.NEWS_ROTATE_SEC * 1000;
  }

  function skipCurrent() {
    if (!news.cur || Date.now() < news.busyUntil) return;
    const dropped = dropOnceIfShown();
    if (dropped >= 0) {
      if (!news.items.length) { viewport.textContent = ""; news.cur = null; return; }
      news.idx = dropped % news.items.length;
      renderItem(news.items[news.idx], 1);
      nextAt = Date.now() + CONFIG.NEWS_ROTATE_SEC * 1000;
      return;
    }
    news.skipped[keyOf(news.cur)] = Date.now();
    try { api.storage.local.set({ jihouSkipped: news.skipped }); } catch (_) {}
    const len = news.items.length;
    news.items.splice(news.idx, 1);
    if (!news.items.length) { viewport.textContent = ""; news.cur = null; return; }
    news.idx = news.idx % news.items.length;      // 次の項目が同じ位置に繰り上がる
    renderItem(news.items[news.idx], len > 1 ? 1 : 0);
    nextAt = Date.now() + CONFIG.NEWS_ROTATE_SEC * 1000;
  }

  $("prev").addEventListener("click", () => go(-1));
  $("next").addEventListener("click", () => go(+1));
  $("skip").addEventListener("click", skipCurrent);

  async function refreshFeeds() {
    await Promise.all(FEEDS.map(async (f) => {
      try {
        const res = await api.runtime.sendMessage({ type: "fetchFeed", key: f.key });
        if (!res || !res.ok) throw new Error(res ? res.error : "no response");
        news.feeds[f.key] = parseFeed(res.text, f.label);
        console.debug(`[時報Lite] ${f.label} 取得:`, news.feeds[f.key].length, "件");
      } catch (e) {
        console.warn(`[時報Lite] ${f.label} 取得失敗`, e);
      }
    }));
    rebuildItems();
  }

  async function initNews() {
    try {
      const got = await api.storage.local.get("jihouSkipped");
      const lim = Date.now() - CONFIG.SKIP_KEEP_DAYS * 86400000;
      for (const [k, t] of Object.entries(got.jihouSkipped || {})) if (t > lim) news.skipped[k] = t;
    } catch (_) {}
    await refreshFeeds();
    setInterval(refreshFeeds, CONFIG.NEWS_REFRESH_MIN * 60 * 1000);
    // 自動切り替え（表示中・時報中でないときだけカウントを進める）
    setInterval(() => {
      const ok = CONFIG.NEWS_ENABLED && state.barVisible && !state.jihou && !document.hidden && news.items.length > 1;
      if (!ok) { nextAt = Date.now() + CONFIG.NEWS_ROTATE_SEC * 1000; return; }
      if (Date.now() >= nextAt) go(+1);
    }, 250);
  }
  if (CONFIG.NEWS_ENABLED) initNews();

  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) {
    console.warn("[時報Lite] モバイル版ブラウザでの利用は非推奨です。時報が鳴らない、表示が崩れるなどの問題が起こる場合があります。");
  }
  console.debug("[時報Lite] 読み込み完了");
})();
