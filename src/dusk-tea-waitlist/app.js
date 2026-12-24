// Inner Life · Dusk Tea — request handler shared by server.js (local / any Node host)
// and api/index.js (Vercel). No dependencies. Needs Node 18+.
// Settings come from environment variables: ADMIN_USER, ADMIN_PASSWORD, SESSION_SECRET,
// and on Vercel the Upstash Redis REST URL and token (see store.js).

"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createStore } = require("./store");

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const ADMIN = path.join(ROOT, "admin");
const TZ = "Asia/Bangkok";

let store = null;
const getStore = () => (store ||= createStore(path.join(ROOT, "data")));
const env = () => ({
  user: process.env.ADMIN_USER || "admin",
  pass: process.env.ADMIN_PASSWORD || "",
  secret: process.env.SESSION_SECRET || ""
});

/* ---------- helpers ---------- */
const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const today = () => dayOf.format(new Date());
const clean = (v, n = 60) => String(v ?? "").replace(/[\u0000-\u001f<>"'`]/g, "").trim().slice(0, n);
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|curl|wget|python|node-fetch|axios/i;
const TYPES = new Set(["view", "join", "line", "bottom", "signup"]);
const WHERE = new Set(["hero", "gift", "dock"]);

const ipOf = req => (String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket?.remoteAddress || "";
const isHttps = req => req.socket?.encrypted || req.headers["x-forwarded-proto"] === "https";

// Reads the raw body. On Vercel the platform may already have parsed it into req.body.
function readBody(req, limit = 4096) {
  if (req.body !== undefined && req.body !== null) {
    const b = req.body;
    if (Buffer.isBuffer(b)) return Promise.resolve(b.toString("utf8").slice(0, limit));
    if (typeof b === "string") return Promise.resolve(b.slice(0, limit));
    if (typeof b === "object") {
      const ct = String(req.headers["content-type"] || "");
      return Promise.resolve(ct.includes("urlencoded") ? new URLSearchParams(b).toString() : JSON.stringify(b));
    }
  }
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", ...headers });
  res.end(body);
}
const json = (res, status, obj, headers = {}) =>
  send(res, status, JSON.stringify(obj), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
const redirect = (res, to, headers = {}) => send(res, 303, "", { Location: to, "Cache-Control": "no-store", ...headers });

// Per-IP rate limits, in memory (per server instance).
const buckets = new Map();
function allow(key, max, windowMs) {
  const now = Date.now();
  if (buckets.size > 5000) for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k);
  const b = buckets.get(key);
  if (!b || now > b.reset) { buckets.set(key, { n: 1, reset: now + windowMs }); return true; }
  return ++b.n <= max;
}

/* ---------- sessions (signed cookie) ---------- */
const sign = v => crypto.createHmac("sha256", env().secret).update(v).digest("base64url");
const makeSession = () => { const v = String(Date.now() + 7 * 24 * 3600 * 1000); return `${v}.${sign(v)}`; };
function hasSession(req) {
  if (!env().secret) return false;
  const m = String(req.headers.cookie || "").match(/(?:^|;\s*)il_admin=([^;]+)/);
  if (!m) return false;
  const [v, sig] = m[1].split(".");
  if (!v || !sig) return false;
  const good = Buffer.from(sign(v)), got = Buffer.from(sig);
  return good.length === got.length && crypto.timingSafeEqual(good, got) && Number(v) > Date.now();
}
function sameText(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/* ---------- stats ---------- */
async function stats(days) {
  const s = getStore();
  const [all, signups, saved] = await Promise.all([s.listEvents(), s.listSignups(), s.listLinks()]);
  let from = "0000-00-00";
  if (days > 0) from = dayOf.format(new Date(Date.now() - (days - 1) * 86400000));
  const ev = all.filter(e => e.day >= from);
  const su = signups.filter(x => x.day >= from);

  const uniq = (list, key = "visitor") => new Set(list.map(e => e[key])).size;
  const byType = t => ev.filter(e => e.type === t);
  const views = byType("view"), joins = byType("join"), lines = byType("line"), bottoms = byType("bottom");

  const totals = {
    visitors: uniq(views), views: views.length, bottom: uniq(bottoms, "view"),
    joinClicks: joins.length, joinVisitors: uniq(joins),
    lineClicks: lines.length, lineVisitors: uniq(lines),
    signups: su.length
  };
  const joinWhere = { hero: 0, gift: 0, dock: 0 };
  for (const j of joins) if (j.where in joinWhere) joinWhere[j.where]++;

  const first = days > 0 ? from : ([...all.map(e => e.day), ...signups.map(x => x.day)].sort()[0] || today());
  const dayKeys = [];
  for (let t = new Date(first + "T12:00:00Z").getTime(), end = new Date(today() + "T12:00:00Z").getTime(); t <= end; t += 86400000)
    dayKeys.push(new Date(t).toISOString().slice(0, 10));
  const daily = dayKeys.map(day => {
    const de = ev.filter(e => e.day === day);
    const f = t => de.filter(e => e.type === t);
    return {
      day, visitors: uniq(f("view")), views: f("view").length, bottom: uniq(f("bottom"), "view"),
      join: f("join").length, line: f("line").length, signups: su.filter(x => x.day === day).length
    };
  });

  const srcMap = new Map();
  const row = k => { if (!srcMap.has(k)) srcMap.set(k, { source: k, visitors: new Set(), join: 0, line: 0, signups: 0 }); return srcMap.get(k); };
  for (const e of views) row(e.source || "direct").visitors.add(e.visitor);
  for (const e of joins) row(e.source || "direct").join++;
  for (const e of lines) row(e.source || "direct").line++;
  for (const x of su) row(x.source || "direct").signups++;
  const sources = [...srcMap.values()].map(r => ({ ...r, visitors: r.visitors.size })).sort((a, b) => b.visitors - a.visitors);

  // One row per campaign link: links saved in the admin panel, plus any other
  // utm_campaign that visitors arrived with.
  const linkMap = new Map();
  const linkRow = x => {
    const src = x.source || "direct", campaign = String(x.campaign).toLowerCase(), k = src + "|" + campaign;
    if (!linkMap.has(k)) linkMap.set(k, { source: src, campaign, saved: false, created: "", visitors: new Set(), join: 0, line: 0, signups: 0 });
    return linkMap.get(k);
  };
  for (const l of saved) Object.assign(linkRow(l), { saved: true, created: l.ts });
  for (const e of views) if (e.campaign) linkRow(e).visitors.add(e.visitor);
  for (const e of joins) if (e.campaign) linkRow(e).join++;
  for (const e of lines) if (e.campaign) linkRow(e).line++;
  for (const x of su) if (x.campaign) linkRow(x).signups++;
  const links = [...linkMap.values()].map(r => ({ ...r, visitors: r.visitors.size }))
    .sort((a, b) => b.created.localeCompare(a.created) || b.visitors - a.visitors);

  const devices = { mobile: 0, desktop: 0 };
  const seen = new Set();
  for (const e of views) if (!seen.has(e.visitor)) { seen.add(e.visitor); devices[e.device === "mobile" ? "mobile" : "desktop"]++; }

  const recent = su.slice(-200).reverse().map(x => ({ ts: x.ts, email: x.email, lang: x.lang, source: x.source }));
  return { range: days > 0 ? `${days}d` : "all", from: first, to: today(), totals, joinWhere, daily, sources, links, devices, recent, storage: s.kind };
}

/* ---------- static files ---------- */
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".json": "application/json"
};
function serveFile(req, res, base, rel, extra = {}) {
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base + path.sep)) return send(res, 403, "Forbidden");
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Length": st.size,
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=604800",
      "X-Content-Type-Options": "nosniff",
      ...extra
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- routes ---------- */
async function route(req, res) {
  const url = new URL(req.url, "http://x");
  // On Vercel every path is rewritten to one function; the original path arrives as ?__p=
  const p = url.searchParams.get("__p") ?? url.pathname;
  const ip = ipOf(req);

  if (p === "/api/event" && req.method === "POST") {
    if (!allow("e:" + ip, 120, 60_000)) return send(res, 429, "");
    const ua = String(req.headers["user-agent"] || "");
    if (BOT.test(ua)) return send(res, 204, "");
    let b;
    try { b = JSON.parse(await readBody(req, 2048)); } catch (e) { return send(res, 400, ""); }
    if (!b || !TYPES.has(b.type)) return send(res, 400, "");
    const ev = {
      ts: new Date().toISOString(), day: today(), type: b.type,
      visitor: clean(b.visitor, 40), view: clean(b.view, 40),
      source: clean(b.source, 40).toLowerCase() || "direct", campaign: clean(b.campaign, 60),
      lang: b.lang === "en" ? "en" : "th",
      device: /Mobi|Android|iPhone|iPad/i.test(ua) ? "mobile" : "desktop"
    };
    if (b.type === "join") ev.where = WHERE.has(b.where) ? b.where : "other";
    if (!ev.visitor || !ev.view) return send(res, 400, "");
    await getStore().addEvent(ev);
    return send(res, 204, "");
  }

  if (p === "/api/subscribe" && req.method === "POST") {
    if (!allow("s:" + ip, 10, 60_000)) return json(res, 429, { ok: false });
    let b;
    try { b = JSON.parse(await readBody(req, 2048)); } catch (e) { return json(res, 400, { ok: false }); }
    const email = clean(b?.email, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(res, 400, { ok: false, error: "email" });
    await getStore().addSignup({
      ts: new Date().toISOString(), day: today(), email,
      lang: b.lang === "en" ? "en" : "th", source: clean(b.source, 40).toLowerCase() || "direct",
      campaign: clean(b.campaign, 60), visitor: clean(b.visitor, 40)
    });
    return json(res, 200, { ok: true });
  }

  if (p === "/admin/login" && req.method === "POST") {
    const { user, pass, secret } = env();
    if (!pass || !secret) return redirect(res, "/admin?e=setup");
    if (!allow("l:" + ip, 5, 15 * 60_000)) return redirect(res, "/admin?e=locked");
    const f = new URLSearchParams(await readBody(req, 2048).catch(() => ""));
    const ok = sameText(f.get("user") || "", user) & sameText(f.get("password") || "", pass);
    if (!ok) return redirect(res, "/admin?e=1");
    buckets.delete("l:" + ip);
    return redirect(res, "/admin", {
      "Set-Cookie": `il_admin=${makeSession()}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=604800${isHttps(req) ? "; Secure" : ""}`
    });
  }
  if (p === "/admin/logout" && req.method === "POST")
    return redirect(res, "/admin", { "Set-Cookie": "il_admin=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0" });
  if (p === "/admin" || p === "/admin/")
    return serveFile(req, res, ADMIN, hasSession(req) ? "dashboard.html" : "login.html", { "Cache-Control": "no-store", "X-Frame-Options": "DENY" });
  if (p.startsWith("/admin/")) {
    if (!hasSession(req)) return json(res, 401, { error: "login" });
    if (p === "/admin/api/stats") {
      const d = url.searchParams.get("days");
      return json(res, 200, await stats(d === "all" ? 0 : Math.min(365, Math.max(1, Number(d) || 7))));
    }
    if (p === "/admin/api/links" && (req.method === "POST" || req.method === "DELETE")) {
      let b;
      try { b = JSON.parse(await readBody(req, 1024)); } catch (e) { return json(res, 400, { ok: false }); }
      const link = { ts: new Date().toISOString(), source: String(b?.source || ""), campaign: String(b?.campaign || "") };
      if (req.method === "DELETE") { await getStore().removeLink(link); return json(res, 200, { ok: true }); }
      if (!/^[a-z0-9._-]{1,40}$/.test(link.source) || !/^[a-z0-9._-]{1,60}$/.test(link.campaign)) return json(res, 400, { ok: false });
      await getStore().addLink(link);
      return json(res, 200, { ok: true });
    }
    if (p === "/admin/signups.csv") {
      const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const rows = (await getStore().listSignups()).map(x => [x.ts, x.email, x.lang, x.source, x.campaign].map(esc).join(","));
      return send(res, 200, "\uFEFFtime,email,lang,source,campaign\n" + rows.join("\n"), {
        "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="dusk-tea-waitlist-${today()}.csv"`
      });
    }
    return send(res, 404, "Not found");
  }

  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "");
  if (p === "/" || p === "/index.html") return serveFile(req, res, PUBLIC, "index.html");
  let rel;
  try { rel = decodeURIComponent(p).replace(/^\/+/, ""); } catch (e) { return send(res, 400, ""); }
  return serveFile(req, res, PUBLIC, rel);
}

function handle(req, res) {
  return route(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) {
      const storage = /No storage|Redis/.test(err.message);
      json(res, storage ? 503 : 500, { error: storage ? "storage" : "server" });
    }
  });
}

module.exports = { handle };
