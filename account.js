// アカウント設定ページ（https://account.nicovideo.jp/my/account）に、
// 時報のON/OFFを切り替える設定パネルを追加する。
// 「ブラウザのプッシュ通知設定」の直前に差し込み、サイトの見た目（.docs 系のクラス）に合わせる。
//
// 会員種別による制限:
//   0時の時報（schedule.js で premiumOnly: true）とイベント時報は、ニコニコプレミアム会員だけがOFFにできる。
//   一般会員が解除しようとしたときは、ブラウザ標準のポップアップ（alert）で知らせる。
//   会員種別は、このページの「会員状態」の表示（.membership--type）から判別する。
//   保存はしない（Firefox のコンテナタブでは、コンテナごとに別のアカウントでログインでき、
//   拡張機能のストレージは全コンテナで共通なため、保存すると、別のアカウントに効いてしまう）。
//
// ON/OFFの設定は、このページに表示されている「ユーザーID」ごとに保存する（キー: jihouEnabled.<ユーザーID>）。
//   同じ理由で、アカウントを区別せずに保存すると、コンテナをまたいで、設定が混ざってしまうため。
//   0.9.0 以前の設定（キー: jihouEnabled。全アカウント共通）は、ユーザー別の設定がまだ無いアカウントの初期値として引き継ぐ。
(() => {
  "use strict";

  const api = typeof browser !== "undefined" ? browser : chrome;
  const SETTINGS_KEY = "jihouEnabled"; // content.js と共通。旧: 全アカウント共通の設定 { "0000": true, "0200": false, "events": true }
  const userSettingsKey = (id) => `${SETTINGS_KEY}.${id}`; // ユーザーIDごとの設定
  const isSettingsKey = (k) => k === SETTINGS_KEY || k.startsWith(SETTINGS_KEY + ".");
  const SECTION_ID = "jihou-lite-settings";
  const SCHEDULE = globalThis.JIHOU_SCHEDULE || [];
  const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent); // モバイル版は非推奨である旨を表示する

  // 「プレミアム会員のみ解除可」を示すマーク（一般会員のとき、ロックされた項目の、スイッチの左に表示する）
  const PREMIUM_BADGE =
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" fill="none" viewBox="0 0 40 40">' +
    '<path fill="#D9A300" fill-rule="evenodd" d="m40 40-20-6.45L0 40V1.29C0 .58.6 0 1.33 0h37.34C39.4 0 40 .58 40 1.29z" clip-rule="evenodd"></path>' +
    '<path fill="#fff" fill-rule="evenodd" d="M22.14 15.77c1.55 0 3.47 0 3.47-2.49 0-2.58-1.79-2.58-3.47-2.58h-3.61c-.6 0-.8.15-.8.8v4.27zm-4.41 10.06c0 1.34-.65 2.04-2.18 2.04-1.34 0-2.22-.47-2.22-2.04V10.26c0-1.32 0-3.6 3.54-3.6h5.53c1.37 0 3.44.03 5.25 1.45A6.5 6.5 0 0 1 30 13.36c0 1.17-.28 3.57-2.33 5.07-1.62 1.22-3.28 1.37-5.3 1.37h-4.64z" clip-rule="evenodd"></path>' +
    "</svg>";

  // 一般会員が、解除しようとしたときのポップアップの文面（ブラウザ標準の alert）
  const LOCK_MESSAGE = "「時報解除」を利用するにはニコニコプレミアム登録が必要です";

  // 切り替え項目: schedule.js の定時の時報（1件ごと）＋ イベント時報
  const pad = (n) => String(n).padStart(2, "0");
  const ROWS = [
    ...SCHEDULE.map((r) => ({
      key: r.id,
      label: r.label || `${r.hour}:${pad(r.minute)} の時報`,
      premiumOnly: r.premiumOnly === true,
    })),
    { key: "events", label: "イベント時報", premiumOnly: true },
    // 試験的。既定はOFF（ONにしたときだけ、ZenzaWatchのプレーヤー上でも時報を表示する）
    { key: "zenza", label: "ZenzaWatch上でも時報を表示（試験的）", premiumOnly: false },
  ];
  const DEFAULT_OFF = new Set(["zenza"]);
  const valueOf = (m, key) => (DEFAULT_OFF.has(key) ? m[key] === true : m[key] !== false);

  let map = {};          // このアカウントのON/OFF
  let userId = null;     // このページのユーザーID（数字の文字列。読み取れないときは null）
  let membership = null; // このページの会員種別。"premium" | "normal" | null（読み取れない。そのときは、制限をかけない）
  let mounted = false;
  let mounting = false;
  const rowEls = [];     // { row, input, item }

  const isLocked = (row) => membership === "normal" && row.premiumOnly;

  // サイトの #webpush 用トグルと同じ見た目を、このパネル専用に定義する
  const CSS = `
    #${SECTION_ID} .item { display: flex; align-items: center; justify-content: space-between; }
    #${SECTION_ID} .label { display: block; width: auto; flex: 1 1 auto; font-size: 1.3rem; }
    #${SECTION_ID} .status { display: block; width: auto; flex: 0 0 auto; padding-right: 2px; }
    #${SECTION_ID} .note { font-size: 1.1rem; color: #888; line-height: 1.5; }
    #${SECTION_ID} .note.warn { color: #c0392b; font-weight: bold; }
    #${SECTION_ID} .lock-badge { display: none; margin-left: 0.6em; vertical-align: middle; width: 18px; height: 18px; }
    #${SECTION_ID} .lock-badge svg { display: block; width: 100%; height: 100%; }
    #${SECTION_ID} .item.is-locked .lock-badge { display: inline-block; }
    #${SECTION_ID} .item.is-locked .toggle-switch { opacity: 0.5; cursor: not-allowed; }
    #${SECTION_ID} input[type=checkbox].toggle-button { height: 0; width: 0; visibility: hidden; position: absolute; }
    #${SECTION_ID} .toggle-switch {
      cursor: pointer; display: block; position: relative;
      width: 52px; height: 20px; border-radius: 30px; line-height: 20px;
      background-color: #f36a5f; margin: 2px 0;
    }
    #${SECTION_ID} .toggle-switch:after {
      content: ""; position: absolute; top: -2px; left: -2px;
      width: 24px; height: 24px; border-radius: 12px; background-color: #fff;
      box-shadow: 0 0 4px rgba(0,0,0,0.4); transition: 0.3s;
    }
    #${SECTION_ID} input:checked + .toggle-switch { background-color: #48cb31; }
    #${SECTION_ID} input:checked + .toggle-switch:after { left: calc(100% - 24px); }
    #${SECTION_ID} .toggle-status { position: absolute; top: 0; font-weight: bold; color: #fff; font-size: 1.1rem; }
    #${SECTION_ID} .on-label  { left: 8px;  display: none; }
    #${SECTION_ID} .off-label { right: 6px; display: inline-block; }
    #${SECTION_ID} input:checked + .toggle-switch .on-label  { display: inline-block; }
    #${SECTION_ID} input:checked + .toggle-switch .off-label { display: none; }
  `;

  function el(tag, attrs, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") e.className = v;
      else e.setAttribute(k, v);
    }
    for (const c of children) e.append(c);
    return e;
  }

  // SVG の文字列から、要素を作る（innerHTML を使わない）
  function svgElement(markup) {
    const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
    return document.importNode(doc.documentElement, true);
  }

  // 設定を保存するキー。ユーザーIDを読み取れないときは、共通のキーを使う
  const settingsKey = () => (userId ? userSettingsKey(userId) : SETTINGS_KEY);

  // このアカウントの設定。ユーザー別の設定がまだ無ければ、共通の設定（0.9.0 以前のもの）を初期値にする
  async function loadMap() {
    try {
      const got = await api.storage.local.get([settingsKey(), SETTINGS_KEY]);
      return got[settingsKey()] || got[SETTINGS_KEY] || {};
    } catch (_) {
      return {};
    }
  }

  function buildSection() {
    const rows = ROWS.map((row) => {
      const id = `${SECTION_ID}-${row.key}`;
      const input = el("input", { type: "checkbox", id, class: "toggle-button", "data-key": row.key });
      const sw = el(
        "label",
        { for: id, class: "toggle-switch" },
        el("span", { class: "toggle-status on-label" }, "ON"),
        el("span", { class: "toggle-status off-label" }, "OFF")
      );
      const labelText = el("span", { class: "label" }, row.label);
      if (row.premiumOnly) {
        const badge = el("span", { class: "lock-badge", role: "img", "aria-label": "ニコニコプレミアム会員のみ解除可" });
        badge.append(svgElement(PREMIUM_BADGE));
        labelText.append(badge);
      }
      const item = el("p", { class: "item" }, labelText, el("span", { class: "status" }, input, sw));

      // 一般会員のとき、スイッチを押すと（＝解除しようとすると）、ポップアップを出して、操作は取り消す
      sw.addEventListener("click", (ev) => {
        if (isLocked(row)) {
          ev.preventDefault();
          alert(LOCK_MESSAGE);
        }
      });
      input.addEventListener("change", async () => {
        if (isLocked(row)) {            // 念のため（通常は、上の click で止まる）
          input.checked = true;
          alert(LOCK_MESSAGE);
          return;
        }
        const next = await loadMap();   // 他のタブでの変更を壊さないよう、読み直してから更新
        next[row.key] = input.checked;
        try {
          await api.storage.local.set({ [settingsKey()]: next });
        } catch (e) {
          console.warn("[時報Lite] 設定の保存に失敗", e);
          input.checked = !input.checked;
        }
      });
      rowEls.push({ row, input, item });
      return item;
    });

    const note = el(
      "p",
      { class: "item note" },
      "拡張機能「時報 Lite」の設定です。このブラウザの視聴ページにのみ反映され、視聴ページの再読み込みは不要です。"
    );
    const mobileWarn = IS_MOBILE
      ? [el("p", { class: "item note warn" },
          "⚠ モバイル版ブラウザでの利用は非推奨です。時報が鳴らない、表示が崩れるなどの問題が起こる場合があります。")]
      : [];
    return el(
      "section",
      { id: SECTION_ID, class: "docs" },
      el("style", {}, CSS),
      el("header", { class: "docs-header" }, el("h1", { class: "docs-header__title" }, "時報の表示設定")),
      el("div", { class: "docs-body" }, ...rows, note, ...mobileWarn)
    );
  }

  // 保存されている設定と、このページの会員種別を、画面に反映する
  function applyState() {
    for (const { row, input, item } of rowEls) {
      const locked = isLocked(row);
      item.classList.toggle("is-locked", locked);
      input.checked = locked ? true : valueOf(map, row.key); // 一般会員の、解除できない項目は、常にON表示（保存された値は、書き換えない）
    }
  }

  // このページの「会員状態」から、会員種別を読み取る
  function readMembership() {
    const e = document.querySelector("#membership .membership--type");
    if (!e) return null;
    const t = (e.textContent || "").trim();
    if (t.includes("プレミアム")) return "premium";
    if (t.includes("一般")) return "normal";
    return null; // 見慣れない表示のときは、判別しない（制限をかけない）
  }

  // このページに表示されている「ユーザーID」を読み取る（<p class="item profile-id"><span class="label">ID</span>123…</p>）
  function readAccountId() {
    const e = document.querySelector(".profile-id");
    if (!e) return null;
    const m = (e.textContent || "").replace(/ID/gi, "").match(/\d+/);
    return m ? m[0] : null;
  }

  // 会員状態とユーザーIDの表示が出るまで、最大10秒だけ待つ
  function watchPage() {
    const t0 = Date.now();
    const tick = async () => {
      let changed = false;
      const type = readMembership();
      if (type && type !== membership) { membership = type; changed = true; }
      const id = readAccountId();
      if (id && id !== userId) { userId = id; map = await loadMap(); changed = true; }
      if (changed) applyState();
      if ((!membership || !userId) && Date.now() - t0 < 10000) setTimeout(tick, 500);
    };
    tick();
  }

  async function mount() {
    if (mounted || mounting) return mounted;
    if (document.getElementById(SECTION_ID)) { mounted = true; return true; } // すでにパネルがある（二重に差し込まない）
    // 差し込み先: 「ブラウザのプッシュ通知設定」の直前。見つからなければ右カラムの先頭
    const anchor = document.getElementById("webpush");
    const column = anchor ? anchor.parentNode : document.querySelector(".column:last-child");
    if (!column) return false;
    mounting = true;
    try {
      userId = readAccountId();       // すでに表示されていれば、すぐに反映する（ちらつきを避ける）
      membership = readMembership();
      map = await loadMap();
      const section = buildSection();
      column.insertBefore(section, anchor || column.firstChild);
      mounted = true;
      applyState();
      if (!membership || !userId) watchPage();
    } finally {
      mounting = false;
    }
    return mounted;
  }

  // 他のタブでON/OFFが変更されたときに、表示を追従させる
  api.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local" || !Object.keys(changes).some(isSettingsKey)) return;
    map = await loadMap(); // このアカウントの設定（または、引き継ぎ元の共通の設定）が変わったかもしれないので、読み直す
    applyState();
  });

  // ページの描画が遅れても差し込めるよう、見つかるまで最大10秒だけ待つ
  mount().then((ok) => {
    if (ok) return;
    const obs = new MutationObserver(() => {
      mount().then((done) => { if (done) obs.disconnect(); });
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), 10000);
  });
})();
