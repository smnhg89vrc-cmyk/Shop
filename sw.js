/* 安全版 Service Worker（放在 Pos1.html 同一個資料夾，檔名 sw.js）
   不快取、不攔截任何請求：頁面與 ntfy 公告資料永遠直接走網路，不會再看到舊版或舊公告。
   第一次啟用時會清掉舊版留下的所有快取，並讓已開啟的頁面自動重新載入新版。 */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) {
  e.waitUntil((async function () {
    try { var ks = await caches.keys(); await Promise.all(ks.map(function (k) { return caches.delete(k); })); } catch (_) {}
    try { await self.clients.claim(); } catch (_) {}
    try {
      var cs = await self.clients.matchAll({ type: "window" });
      cs.forEach(function (c) { try { c.navigate(c.url); } catch (_) {} });
    } catch (_) {}
  })());
});
self.addEventListener("fetch", function () { /* 不攔截：交給瀏覽器直接走網路 */ });
