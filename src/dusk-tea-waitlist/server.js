// Inner Life · Dusk Tea — landing page + waitlist + analytics + admin panel.
// No dependencies. Needs Node 18+.  Run:  node server.js
// Settings live in .env next to this file (created on first run if missing).

"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const ADMIN = path.join(ROOT, "admin");
const DATA = path.join(ROOT, "data");
const EVENTS = path.join(DATA, "events.jsonl");
const SIGNUPS = path.join(DATA, "signups.jsonl");
const ENV_FILE = path.join(ROOT, ".env");
const TZ = "Asia/Bangkok";

/* ---------- .env (created with a random admin password on first run) ---------- */
function loadEnv() {
  if (!fs.existsSync(ENV_FILE)) {
    const pass = crypto.randomBytes(9).toString("base64url");
    fs.writeFileSync(ENV_FILE, [
      "# Admin panel login. Change these, then restart the server.",
      "ADMIN_USER=admin",
      `ADMIN_PASSWORD=${pass}`,
      "# Signs the login cookie. Changing it logs everyone out.",
      `SESSION_SECRET=${crypto.randomBytes(32).toString("hex")}`,
      "PORT=3000",
      ""
    ].join("\n"), { mode: 0o600 });
    console.log("Created .env with a new admin login. Open .env to see the password.");
  }
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv();
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const PORT = Number(process.env.PORT) || 3000;
if (ADMIN_PASSWORD.length < 8) { console.error("ADMIN_PASSWORD in .env must be at least 8 characters."); process.exit(1); }
fs.mkdirSync(DATA, { recursive: true });

/* ---------- helpers ---------- */
const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const today = () => dayOf.format(new Date());
const clean = (v, n = 60) => String(v ?? "").replace(/[\u0000-\u001f<>"'`]/g, "").trim().slice(0, n);
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|curl|wget|python|node-fetch|axios/i;
const TYPES = new Set(["view", "join", "line", "bottom", "signup"]);
const WHERE = new Set(["hero", "gift", "dock"]);

function ipOf(req) {
  return (String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "";
}
function isHttps(req) { return req.socket.encrypted || req.headers["x-forwarded-proto"] === "https"; }

function readBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...headers
  });
  res.end(body);
}
const json = (res, status, obj, headers = {}) =>
  send(res, status, JSON.stringify(obj), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });

// Simple per-IP rate limits, kept in memory.
const buckets = new Map();
function allow(key, max, windowMs) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now > b.reset) { buckets.set(key, { n: 1, reset: now + windowMs }); return true; }
  return ++b.n <= max;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k); }, 60_000).unref();

/* ---------- sessions (signed cookie) ---------- */
const sign = v => crypto.createHmac("sha256", SECRET).update(v).digest("base64url");
function makeSession() {
  const exp = Date.now() + 7 * 24 * 3600 * 1000;
  const v = `${exp}`;
  return `${v}.${sign(v)}`;
}
function hasSession(req) {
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

/* ---------- data ---------- */
function append(file, obj) { fs.appendFile(file, JSON.stringify(obj) + "\n", () => {}); }
function readLines(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    try { out.push(JSON.parse(line)); } catch (e) {}
  }
  return out;
}
const signupEmails = new Set(readLines(SIGNUPS).map(s => s.email));

function stats(days) {
  const all = readLines(EVENTS);
  const signups = readLines(SIGNUPS);
  let from = "0000-00-00";
  if (days > 0) {
    const d = new Date(Date.now() - (days - 1) * 86400000);
    from = dayOf.format(d);
  }
  const ev = all.filter(e => e.day >= from);
  const su = signups.filter(s => s.day >= from);

  const uniq = (list, key = "visitor") => new Set(list.map(e => e[key])).size;
  const byType = t => ev.filter(e => e.type === t);
  const views = byType("view"), joins = byType("join"), lines = byType("line"), bottoms = byType("bottom");

  const totals = {
    visitors: uniq(views),
    views: views.length,
    bottom: uniq(bottoms, "view"),
    joinClicks: joins.length,
    joinVisitors: uniq(joins),
    lineClicks: lines.length,
    lineVisitors: uniq(lines),
    signups: su.length
  };
  const joinWhere = { hero: 0, gift: 0, dock: 0 };
  for (const j of joins) if (j.where in joinWhere) joinWhere[j.where]++;

  // Daily rows, oldest first, including empty days.
  const dayKeys = [];
  const first = days > 0 ? from : (all[0]?.day || signups[0]?.day || today());
  for (let t = new Date(first + "T12:00:00Z").getTime(), end = new Date(today() + "T12:00:00Z").getTime(); t <= end; t += 86400000)
    dayKeys.push(new Date(t).toISOString().slice(0, 10));
  const daily = dayKeys.map(day => {
    const de = ev.filter(e => e.day === day);
    const f = t => de.filter(e => e.type === t);
    return {
      day,
      visitors: uniq(f("view")), views: f("view").length,
      bottom: uniq(f("bottom"), "view"),
      join: f("join").length, line: f("line").length,
      signups: su.filter(s => s.day === day).length
    };
  });

  // By source (first-touch source as the page saw it).
  const srcMap = new Map();
  const row = s => { if (!srcMap.has(s)) srcMap.set(s, { source: s, visitors: new Set(), join: 0, line: 0, signups: 0 }); return srcMap.get(s); };
  for (const e of views) row(e.source || "direct").visitors.add(e.visitor);
  for (const e of joins) row(e.source || "direct").join++;
  for (const e of lines) row(e.source || "direct").line++;
  for (const s of su) row(s.source || "direct").signups++;
  const sources = [...srcMap.values()].map(r => ({ ...r, visitors: r.visitors.size })).sort((a, b) => b.visitors - a.visitors);

  const devices = { mobile: 0, desktop: 0 };
  const seen = new Set();
  for (const e of views) if (!seen.has(e.visitor)) { seen.add(e.visitor); devices[e.device === "mobile" ? "mobile" : "desktop"]++; }

  const recent = su.slice(-200).reverse().map(s => ({ ts: s.ts, email: s.email, lang: s.lang, source: s.source }));
  return { range: days > 0 ? `${days}d` : "all", from: days > 0 ? from : first, to: today(), totals, joinWhere, daily, sources, devices, recent };
}

/* ---------- static files ---------- */
const TYPES_MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".json": "application/json"
};
function serveFile(res, base, rel, extra = {}) {
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base + path.sep) && file !== base) return send(res, 403, "Forbidden");
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      "Content-Type": TYPES_MIME[ext] || "application/octet-stream",
      "Content-Length": st.size,
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=604800",
      "X-Content-Type-Options": "nosniff",
      ...extra
    });
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- routes ---------- */
async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const ip = ipOf(req);

  // Analytics events from the landing page.
  if (p === "/api/event" && req.method === "POST") {
    if (!allow("e:" + ip, 120, 60_000)) return send(res, 429, "");
    const ua = String(req.headers["user-agent"] || "");
    if (BOT.test(ua)) return send(res, 204, "");
    let b;
    try { b = JSON.parse(await readBody(req, 2048)); } catch (e) { return send(res, 400, ""); }
    if (!TYPES.has(b.type)) return send(res, 400, "");
    const ev = {
      ts: new Date().toISOString(), day: today(), type: b.type,
      visitor: clean(b.visitor, 40), view: clean(b.view, 40),
      source: clean(b.source, 40).toLowerCase() || "direct", campaign: clean(b.campaign, 60),
      lang: b.lang === "en" ? "en" : "th",
      device: /Mobi|Android|iPhone|iPad/i.test(ua) ? "mobile" : "desktop"
    };
    if (b.type === "join") ev.where = WHERE.has(b.where) ? b.where : "other";
    if (!ev.visitor || !ev.view) return send(res, 400, "");
    append(EVENTS, ev);
    return send(res, 204, "");
  }

  // Waitlist email sign-ups.
  if (p === "/api/subscribe" && req.method === "POST") {
    if (!allow("s:" + ip, 10, 60_000)) return json(res, 429, { ok: false });
    let b;
    try { b = JSON.parse(await readBody(req, 2048)); } catch (e) { return json(res, 400, { ok: false }); }
    const email = clean(b.email, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(res, 400, { ok: false, error: "email" });
    if (!signupEmails.has(email)) {
      signupEmails.add(email);
      append(SIGNUPS, {
        ts: new Date().toISOString(), day: today(), email,
        lang: b.lang === "en" ? "en" : "th", source: clean(b.source, 40).toLowerCase() || "direct",
        campaign: clean(b.campaign, 60), visitor: clean(b.visitor, 40)
      });
    }
    return json(res, 200, { ok: true });
  }

  // Admin.
  if (p === "/admin/login" && req.method === "POST") {
    if (!allow("l:" + ip, 5, 15 * 60_000)) return redirect(res, "/admin?e=locked");
    const f = new URLSearchParams(await readBody(req, 2048).catch(() => ""));
    const ok = sameText(f.get("user") || "", ADMIN_USER) & sameText(f.get("password") || "", ADMIN_PASSWORD);
    if (!ok) return redirect(res, "/admin?e=1");
    buckets.delete("l:" + ip);
    return redirect(res, "/admin", {
      "Set-Cookie": `il_admin=${makeSession()}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=604800${isHttps(req) ? "; Secure" : ""}`
    });
  }
  if (p === "/admin/logout" && req.method === "POST") {
    return redirect(res, "/admin", { "Set-Cookie": "il_admin=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0" });
  }
  if (p === "/admin" || p === "/admin/") {
    const noStore = { "Cache-Control": "no-store", "X-Frame-Options": "DENY" };
    return serveFile(res, ADMIN, hasSession(req) ? "dashboard.html" : "login.html", noStore);
  }
  if (p.startsWith("/admin/")) {
    if (!hasSession(req)) return json(res, 401, { error: "login" });
    if (p === "/admin/api/stats") {
      const d = url.searchParams.get("days");
      return json(res, 200, stats(d === "all" ? 0 : Math.min(365, Math.max(1, Number(d) || 7))));
    }
    if (p === "/admin/signups.csv") {
      const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const rows = readLines(SIGNUPS).map(s => [s.ts, s.email, s.lang, s.source, s.campaign].map(esc).join(","));
      return send(res, 200, "\uFEFFtime,email,lang,source,campaign\n" + rows.join("\n"), {
        "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="dusk-tea-waitlist-${today()}.csv"`
      });
    }
    return send(res, 404, "Not found");
  }

  // Landing page and its images.
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "");
  if (p === "/" || p === "/index.html") return serveFile(res, PUBLIC, "index.html");
  return serveFile(res, PUBLIC, decodeURIComponent(p).replace(/^\/+/, ""));
}
function redirect(res, to, headers = {}) { send(res, 303, "", { Location: to, "Cache-Control": "no-store", ...headers }); }

http.createServer((req, res) => {
  handle(req, res).catch(err => { console.error(err); if (!res.headersSent) send(res, 500, "Server error"); });
}).listen(PORT, () => {
  console.log(`Dusk Tea page:  http://localhost:${PORT}/`);
  console.log(`Admin panel:    http://localhost:${PORT}/admin   (login in .env)`);
});
