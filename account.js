// アカウント設定ページ（https://account.nicovideo.jp/my/account）に、
// 時報のON/OFFを切り替える設定パネルを追加する。
// 「ブラウザのプッシュ通知設定」の直前に差し込み、サイトの見た目（.docs 系のクラス）に合わせる。
//
// 会員種別による制限:
//   0時の時報（schedule.js で premiumOnly: true）とイベント時報は、ニコニコプレミアム会員だけがOFFにできる。
//   一般会員が解除しようとしたときは、ブラウザ標準のポップアップ（alert）で知らせる。
//   会員種別は、このページの「会員状態」の表示（.membership--type）から判別して、ブラウザ内に保存する。
(() => {
  "use strict";

  const api = typeof browser !== "undefined" ? browser : chrome;
  const SETTINGS_KEY = "jihouEnabled";     // content.js と共通。{ "0000": true, "0200": false, "events": true }
  const MEMBERSHIP_KEY = "jihouMembership"; // content.js と共通。{ type: "premium" | "normal", checkedAt: ms }
  const SECTION_ID = "jihou-lite-settings";
  const SCHEDULE = globalThis.JIHOU_SCHEDULE || [];
  const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent); // モバイル版は非推奨である旨を表示する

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

  let map = {};          // 保存されているON/OFF
  let membership = null; // "premium" | "normal" | null（未確認。未確認のときは、制限をかけない）
  let mounted = false;
  let mounting = false;
  const rowEls = [];     // { row, input, item }
  let lockExplain = null;

  const isLocked = (row) => membership === "normal" && row.premiumOnly;

  // サイトの #webpush 用トグルと同じ見た目を、このパネル専用に定義する
  const CSS = `
    #${SECTION_ID} .item { display: flex; align-items: center; justify-content: space-between; }
    #${SECTION_ID} .label { display: block; width: auto; flex: 1 1 auto; font-size: 1.3rem; }
    #${SECTION_ID} .status { display: block; width: auto; flex: 0 0 auto; padding-right: 2px; }
    #${SECTION_ID} .note { font-size: 1.1rem; color: #888; line-height: 1.5; }
    #${SECTION_ID} .note.warn { color: #c0392b; font-weight: bold; }
    #${SECTION_ID} .lock-note { display: none; margin-left: 0.6em; font-size: 1.0rem; font-weight: normal; color: #888; }
    #${SECTION_ID} .item.is-locked .lock-note { display: inline; }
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

  async function loadMap() {
    try {
      const got = await api.storage.local.get(SETTINGS_KEY);
      return got[SETTINGS_KEY] || {};
    } catch (_) {
      return {};
    }
  }

  async function loadMembership() {
    try {
      const got = await api.storage.local.get(MEMBERSHIP_KEY);
      return (got[MEMBERSHIP_KEY] && got[MEMBERSHIP_KEY].type) || null;
    } catch (_) {
      return null;
    }
  }

  // 一般会員が、解除（OFFに）しようとしたときのポップアップ（ブラウザ標準の alert）
  function warnLocked(row) {
    alert(`「${row.label}」を解除（OFFに）できるのは、ニコニコプレミアム会員の方のみです。\n一般会員の方は、この時報を解除できません。`);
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
      if (row.premiumOnly) labelText.append(el("span", { class: "lock-note" }, "プレミアム会員のみ解除可"));
      const item = el("p", { class: "item" }, labelText, el("span", { class: "status" }, input, sw));

      // 一般会員のとき、スイッチを押すと（＝解除しようとすると）、ポップアップを出して、操作は取り消す
      sw.addEventListener("click", (ev) => {
        if (isLocked(row)) {
          ev.preventDefault();
          warnLocked(row);
        }
      });
      input.addEventListener("change", async () => {
        if (isLocked(row)) {            // 念のため（通常は、上の click で止まる）
          input.checked = true;
          warnLocked(row);
          return;
        }
        const next = await loadMap();   // 他のタブでの変更を壊さないよう、読み直してから更新
        next[row.key] = input.checked;
        try {
          await api.storage.local.set({ [SETTINGS_KEY]: next });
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
    lockExplain = el(
      "p",
      { class: "item note" },
      "一般会員の方は、0時とイベントの時報を解除できません（ニコニコプレミアム会員の方のみ、解除できます）。"
    );
    lockExplain.style.display = "none";
    const mobileWarn = IS_MOBILE
      ? [el("p", { class: "item note warn" },
          "⚠ モバイル版ブラウザでの利用は非推奨です。時報が鳴らない、表示が崩れるなどの問題が起こる場合があります。")]
      : [];
    return el(
      "section",
      { id: SECTION_ID, class: "docs" },
      el("style", {}, CSS),
      el("header", { class: "docs-header" }, el("h1", { class: "docs-header__title" }, "時報の表示設定")),
      el("div", { class: "docs-body" }, ...rows, note, lockExplain, ...mobileWarn)
    );
  }

  // 保存されている設定と会員種別を、画面に反映する
  function applyState() {
    for (const { row, input, item } of rowEls) {
      const locked = isLocked(row);
      item.classList.toggle("is-locked", locked);
      input.checked = locked ? true : valueOf(map, row.key);
    }
    if (lockExplain) {
      lockExplain.style.display = membership === "normal" && ROWS.some((r) => r.premiumOnly) ? "" : "none";
    }
  }

  // このページの「会員状態」から、会員種別を読み取る
  function readMembership() {
    const e = document.querySelector("#membership .membership--type");
    if (!e) return null;
    const t = (e.textContent || "").trim();
    if (t.includes("プレミアム")) return "premium";
    if (t.includes("一般")) return "normal";
    return null; // 見慣れない表示のときは、判別しない（保存済みの値を変えない）
  }

  async function updateMembership(type) {
    if (type !== membership) {
      membership = type;
      try {
        await api.storage.local.set({ [MEMBERSHIP_KEY]: { type, checkedAt: Date.now() } });
      } catch (e) {
        console.warn("[時報Lite] 会員種別の保存に失敗", e);
      }
    }
    if (type === "normal") {
      // 一般会員では、解除できない項目のOFFが残っていたら、ONに戻す
      const cur = await loadMap();
      let changed = false;
      for (const row of ROWS) {
        if (row.premiumOnly && cur[row.key] === false) { cur[row.key] = true; changed = true; }
      }
      if (changed) {
        map = cur;
        try { await api.storage.local.set({ [SETTINGS_KEY]: cur }); } catch (_) {}
      }
    }
    applyState();
  }

  // 会員状態の表示が出るまで、最大10秒だけ待つ
  function watchMembership() {
    const t0 = Date.now();
    const tick = () => {
      const type = readMembership();
      if (type) { updateMembership(type); return; }
      if (Date.now() - t0 < 10000) setTimeout(tick, 500);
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
      map = await loadMap();
      membership = await loadMembership();
      const section = buildSection();
      column.insertBefore(section, anchor || column.firstChild);
      mounted = true;
      applyState();
      watchMembership();
    } finally {
      mounting = false;
    }
    return mounted;
  }

  // 他のタブで変更されたときに、表示を追従させる
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let touched = false;
    if (changes[SETTINGS_KEY]) { map = changes[SETTINGS_KEY].newValue || {}; touched = true; }
    if (changes[MEMBERSHIP_KEY]) {
      const v = changes[MEMBERSHIP_KEY].newValue;
      membership = (v && v.type) || null;
      touched = true;
    }
    if (touched) applyState();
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
