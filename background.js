// 背景処理（Firefox／Chromium 共通）
//  1) ニュース／お知らせのフィード取得（content script からはCORSで取れないため、ここで取得する）
//  2) モバイル版ブラウザに導入されたとき、非推奨の旨を表示する
const api = typeof browser !== "undefined" ? browser : chrome;

// ---------- 1) フィード取得 ----------
const FEED_URLS = {
  news: "https://news.nicovideo.jp/topiclist?rss=2.0",
  notice: "https://blog.nicovideo.jp/niconews/feed/topics/index.xml",
};
const CACHE_MS = 3 * 60 * 1000;
const cache = {}; // key -> { at, text }

async function fetchFeed(key) {
  const url = FEED_URLS[key];
  if (!url) return { ok: false, error: "unknown feed" };
  const c = cache[key];
  if (c && Date.now() - c.at < CACHE_MS) return { ok: true, text: c.text, cached: true };
  try {
    const res = await fetch(url, { cache: "no-store", credentials: "omit" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    cache[key] = { at: Date.now(), text };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// Firefox と Chromium のどちらでも動くよう、sendResponse ＋ return true の形で非同期に応答する
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "fetchFeed") return false;
  fetchFeed(msg.key).then(sendResponse);
  return true;
});

// ---------- 2) モバイル版の警告（導入時に一度だけ） ----------
const MOBILE_FLAG = "jihouMobileWarned";

async function warnIfMobile() {
  try {
    const info = await api.runtime.getPlatformInfo();
    if (info.os !== "android") return;
    const got = await api.storage.local.get(MOBILE_FLAG);
    if (got[MOBILE_FLAG]) return; // すでに表示済み
    await api.storage.local.set({ [MOBILE_FLAG]: Date.now() });
    await api.tabs.create({ url: api.runtime.getURL("warning.html") });
  } catch (e) {
    console.warn("[時報Lite] モバイル警告の表示に失敗", e);
  }
}
// 0.8.0 は、会員種別を保存していた（コンテナタブで別のアカウントに効いてしまうため、0.9.0 で保存をやめた）。更新時に、その記録を削除する
function removeOldMembership() {
  try {
    api.storage.local.remove("jihouMembership").catch(() => {});
  } catch (_) {}
}
api.runtime.onInstalled.addListener(() => { removeOldMembership(); warnIfMobile(); });
