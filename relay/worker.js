const ALLOW_ORIGIN = "https://smnhg89vrc-cmyk.github.io";
const TOPICS = new Set([
  "salt-chicken-jn7ovfnl4u4als62",
  "salt-pos-sync-7f3c9a2d6e8b4f1a",
  "salt-stock-h8ppt9tbymvyced3",
  "salt-slots-g8smme824r9qqvif",
  "salt-notice-549f79bbb6c4c7375913"
]);
const FIELDS = ["topic", "title", "message", "priority", "tags", "click", "delay"];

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
    if (!body || !TOPICS.has(body.topic)) return new Response("bad topic", { status: 403, headers: cors });
    const clean = {};
    FIELDS.forEach(k => { if (body[k] !== undefined) clean[k] = body[k]; });
    if (JSON.stringify(clean).length > 6000) return new Response("too large", { status: 413, headers: cors });

    const headers = { "Content-Type": "application/json" };
    if (env.NTFY_TOKEN) headers["Authorization"] = "Bearer " + env.NTFY_TOKEN;
    const r = await fetch("https://ntfy.sh/", { method: "POST", headers, body: JSON.stringify(clean) });
    const out = { ...cors };
    const ra = r.headers.get("Retry-After"); if (ra) out["Retry-After"] = ra;
    return new Response(await r.text(), { status: r.status, headers: out });
  }
};
