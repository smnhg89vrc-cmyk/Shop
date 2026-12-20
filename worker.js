// Cloudflare Worker：鹽酥雞訂單／公告中繼站
// 網頁 → 這個 Worker → ntfy.sh（由伺服器端發送，不會被 ntfy.sh 擋）
// 只有「客人訂單」會推播到手機；其餘背景同步訊息一律不推播（網頁照常讀得到）
const ALLOW_ORIGIN = "https://smnhg89vrc-cmyk.github.io";
const ORDER_TOPIC = "salt-chicken-jn7ovfnl4u4als62";            // 客人訂單（會通知）
const QUIET_TOPICS = new Set([
  "salt-pos-sync-7f3c9a2d6e8b4f1a",   // 兩支手機收銀同步
  "salt-stock-h8ppt9tbymvyced3",      // 售完／菜單
  "salt-slots-g8smme824r9qqvif",      // 取餐時段
  "salt-notice-549f79bbb6c4c7375913"  // 公休／忙碌公告
]);
const FIELDS = ["topic", "title", "message", "priority", "tags", "click", "delay"];
// 訂單通知的優先權／標籤／點擊連結一律由 Worker 決定，不採用瀏覽器傳來的值（避免被塞釣魚連結或延遲發送）
const ORDER_PRIORITY = 5;
const ORDER_TAGS = ["rotating_light", "fried_shrimp"];
const ORDER_CLICK = "https://ntfy.sh/" + ORDER_TOPIC;

export default {
  async fetch(req, env) {
    const cors = {
      "Access-Control-Allow-Origin": ALLOW_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Expose-Headers": "Retry-After",
      "Vary": "Origin"
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return new Response("ok", { status: 200, headers: cors });
    if (req.headers.get("Origin") !== ALLOW_ORIGIN) return new Response("forbidden", { status: 403, headers: cors });

    let body;
    try { body = JSON.parse(await req.text()); } catch (e) { return new Response("bad json", { status: 400, headers: cors }); }
    if (!body || typeof body !== "object" || (body.topic !== ORDER_TOPIC && !QUIET_TOPICS.has(body.topic))) return new Response("bad topic", { status: 403, headers: cors });
    const clean = {};
    FIELDS.forEach(k => { if (body[k] !== undefined) clean[k] = body[k]; });
    if (JSON.stringify(clean).length > 6000) return new Response("too large", { status: 413, headers: cors });

    const auth = env.NTFY_TOKEN ? { "Authorization": "Bearer " + env.NTFY_TOKEN } : {};   // 選用：ntfy 帳號 token
    let r;
    if (clean.topic === ORDER_TOPIC) {
      if (typeof clean.title !== "string" || typeof clean.message !== "string" || !clean.message.trim() || clean.title.length > 300) {
        return new Response("bad order", { status: 400, headers: cors });
      }
      const order = {
        topic: ORDER_TOPIC,
        title: clean.title,
        message: clean.message,
        priority: ORDER_PRIORITY,
        tags: ORDER_TAGS,
        click: ORDER_CLICK
      };
      r = await fetch("https://ntfy.sh/", {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify(order)
      });
    } else {
      const h = { ...auth, "Firebase": "no", "Priority": "min", "Content-Type": "text/plain; charset=utf-8" };
      if (clean.delay !== undefined) {
        // 只接受 1～72 小時的「Nh」格式（ntfy 最長可延遲 3 天）
        const dm = /^(\d{1,2})h$/.exec(String(clean.delay));
        if (!dm || +dm[1] < 1 || +dm[1] > 72) return new Response("bad delay", { status: 400, headers: cors });
        h["Delay"] = dm[0];
      }
      const msg = typeof clean.message === "string" ? clean.message : JSON.stringify(clean.message === undefined ? "" : clean.message);
      r = await fetch("https://ntfy.sh/" + clean.topic, { method: "POST", headers: h, body: msg });
    }
    const out = { ...cors };
    const ra = r.headers.get("Retry-After"); if (ra) out["Retry-After"] = ra;
    return new Response(await r.text(), { status: r.status, headers: out });
  }
};
