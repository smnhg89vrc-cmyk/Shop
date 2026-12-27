// Cloudflare Worker：鹽酥雞訂單／公告中繼站
// 1227-a：公告／菜單／時段／訂單由這個 Worker 自己保存並即時推送（Durable Object）
// ntfy.sh 只剩「新訂單推播到手機」這一個用途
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

const HUB_ORIGIN_HEADERS = {
  "Access-Control-Allow-Origin": ALLOW_ORIGIN,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin"
};
const STATE_TOPICS = new Set([...QUIET_TOPICS].filter(t => !t.startsWith("salt-pos-sync")));  // 只需最新狀態，不過期
const KEEP_STATE = 20;               // 狀態頻道保留最後幾則
const KEEP_MS = 3 * 86400 * 1000;    // 訂單／收銀同步保留 3 天
const reply = (text, status = 200, type = "text/plain; charset=utf-8") =>
  new Response(text, { status, headers: { ...HUB_ORIGIN_HEADERS, "Content-Type": type, "Cache-Control": "no-store" } });

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: HUB_ORIGIN_HEADERS });
    if (req.method === "POST" && req.headers.get("Origin") !== ALLOW_ORIGIN) return reply("forbidden", 403);
    if (req.method === "GET" && new URL(req.url).pathname === "/") return reply("ok 1227-a");
    return env.HUB.get(env.HUB.idFromName("shop")).fetch(req);
  }
};

export class Hub {
  constructor(ctx, env) {
    this.env = env;
    this.sql = ctx.storage.sql;
    this.clients = new Set();
    this.timer = null;
    this.sql.exec("CREATE TABLE IF NOT EXISTS msgs (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT, topic TEXT, time INTEGER, body TEXT)");
  }

  async fetch(req) {
    if (req.method === "POST") return this.publish(req);
    const url = new URL(req.url);
    const m = /^\/([\w-]+)\/(json|sse)$/.exec(url.pathname);
    if (!m || (m[1] !== ORDER_TOPIC && !QUIET_TOPICS.has(m[1]))) return reply("not found", 404);
    const [, topic, kind] = m;
    const since = url.searchParams.get("since");
    if (kind === "json") return reply(this.history(topic, since || "all").map(b => b + "\n").join(""), 200, "application/x-ndjson; charset=utf-8");

    const { readable, writable } = new TransformStream();
    const client = { topic, writer: writable.getWriter() };
    this.clients.add(client);
    this.send(client, "retry: 3000\n\n");
    if (since) this.history(topic, since).forEach(b => this.send(client, "data: " + b + "\n\n"));
    if (!this.timer) this.timer = setInterval(() => this.clients.forEach(c => this.send(c, ": ka\n\n")), 25000);
    return reply(readable, 200, "text/event-stream; charset=utf-8");
  }

  send(client, text) {
    client.writer.write(new TextEncoder().encode(text)).catch(() => {
      this.clients.delete(client);
      if (!this.clients.size && this.timer) { clearInterval(this.timer); this.timer = null; }
    });
  }

  history(topic, since) {
    let rows = this.sql.exec("SELECT n, id, time, body FROM msgs WHERE topic = ? ORDER BY n", topic).toArray();
    if (!STATE_TOPICS.has(topic) && since !== "all") {   // since 可以是 12h、秒數時間或訊息 id
      const rel = /^(\d+)([smh])$/.exec(since);
      if (rel) {
        const from = Date.now() / 1000 - rel[1] * { s: 1, m: 60, h: 3600 }[rel[2]];
        rows = rows.filter(r => r.time >= from);
      } else if (/^\d+$/.test(since)) rows = rows.filter(r => r.time >= +since);
      else {
        const hit = rows.find(r => r.id === since);
        if (hit) rows = rows.filter(r => r.n > hit.n);
      }
    }
    return rows.map(r => r.body);
  }

  store(topic, fields) {
    const msg = { id: crypto.randomUUID().replace(/-/g, "").slice(0, 12), time: Math.floor(Date.now() / 1000), event: "message", topic, ...fields };
    const body = JSON.stringify(msg);
    this.sql.exec("INSERT INTO msgs (id, topic, time, body) VALUES (?, ?, ?, ?)", msg.id, topic, msg.time, body);
    if (STATE_TOPICS.has(topic)) this.sql.exec("DELETE FROM msgs WHERE topic = ? AND n NOT IN (SELECT n FROM msgs WHERE topic = ? ORDER BY n DESC LIMIT ?)", topic, topic, KEEP_STATE);
    else this.sql.exec("DELETE FROM msgs WHERE topic = ? AND time < ?", topic, Math.floor((Date.now() - KEEP_MS) / 1000));
    this.clients.forEach(c => { if (c.topic === topic) this.send(c, "data: " + body + "\n\n"); });
    return body;
  }

  async publish(req) {
    let b;
    try { b = JSON.parse(await req.text()); } catch (e) { return reply("bad json", 400); }
    if (!b || typeof b !== "object" || (b.topic !== ORDER_TOPIC && !QUIET_TOPICS.has(b.topic))) return reply("bad topic", 403);
    if (JSON.stringify(b).length > 20000) return reply("too large", 413);
    if (b.delay !== undefined) return reply("{}", 200, "application/json");   // 舊版頁面的預約訊息：現在不需要

    const message = typeof b.message === "string" ? b.message : JSON.stringify(b.message === undefined ? "" : b.message);
    if (b.topic !== ORDER_TOPIC) return reply(this.store(b.topic, { message, ...(typeof b.title === "string" ? { title: b.title } : {}) }), 200, "application/json");

    if (typeof b.title !== "string" || !message.trim() || b.title.length > 300) return reply("bad order", 400);
    const push = { title: b.title, message, priority: ORDER_PRIORITY, tags: ORDER_TAGS, click: ORDER_CLICK };
    const saved = this.store(ORDER_TOPIC, push);   // 先存下來，收銀頁一定收得到
    try {                                           // 手機推播失敗不影響訂單
      const auth = this.env.NTFY_TOKEN ? { "Authorization": "Bearer " + this.env.NTFY_TOKEN } : {};
      await fetch("https://ntfy.sh/", { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ topic: ORDER_TOPIC, ...push }), signal: AbortSignal.timeout(8000) });
    } catch (e) {}
    return reply(saved, 200, "application/json");
  }
}
