// Where events and waitlist emails are kept.
//  - Upstash Redis (Vercel Storage → Upstash), when its REST URL and token are set.
//  - Otherwise plain JSON-lines files in data/ (local runs and normal servers).
// On Vercel the disk is read-only, so Redis must be connected there.

"use strict";
const fs = require("node:fs");
const path = require("node:path");

const EV_KEY = "il:events", SU_KEY = "il:signups", EMAILS_KEY = "il:emails", LINKS_KEY = "il:links";
const linkId = l => l.source + "|" + l.campaign;

function redisStore(url, token) {
  const base = url.replace(/\/+$/, "");
  async function cmd(args) {
    const r = await fetch(base, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error("Redis: " + (j.error || r.status));
    return j.result;
  }
  const parse = list => (list || []).map(s => { try { return JSON.parse(s); } catch (e) { return null; } }).filter(Boolean);
  return {
    kind: "redis",
    addEvent: ev => cmd(["RPUSH", EV_KEY, JSON.stringify(ev)]),
    async addSignup(s) {
      const added = await cmd(["SADD", EMAILS_KEY, s.email]);
      if (added) await cmd(["RPUSH", SU_KEY, JSON.stringify(s)]);
      return !!added;
    },
    listEvents: async () => parse(await cmd(["LRANGE", EV_KEY, "0", "-1"])),
    listSignups: async () => parse(await cmd(["LRANGE", SU_KEY, "0", "-1"])),
    addLink: l => cmd(["HSETNX", LINKS_KEY, linkId(l), JSON.stringify(l)]),
    removeLink: l => cmd(["HDEL", LINKS_KEY, linkId(l)]),
    listLinks: async () => parse(await cmd(["HVALS", LINKS_KEY]))
  };
}

function fileStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const EVENTS = path.join(dir, "events.jsonl"), SIGNUPS = path.join(dir, "signups.jsonl"), LINKS = path.join(dir, "links.jsonl");
  const read = file => {
    if (!fs.existsSync(file)) return [];
    const out = [];
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch (e) {}
    }
    return out;
  };
  const emails = new Set(read(SIGNUPS).map(s => s.email));
  return {
    kind: "file",
    addEvent: async ev => fs.promises.appendFile(EVENTS, JSON.stringify(ev) + "\n"),
    async addSignup(s) {
      if (emails.has(s.email)) return false;
      emails.add(s.email);
      await fs.promises.appendFile(SIGNUPS, JSON.stringify(s) + "\n");
      return true;
    },
    listEvents: async () => read(EVENTS),
    listSignups: async () => read(SIGNUPS),
    async addLink(l) {
      if (!read(LINKS).some(x => linkId(x) === linkId(l))) fs.appendFileSync(LINKS, JSON.stringify(l) + "\n");
    },
    async removeLink(l) {
      fs.writeFileSync(LINKS, read(LINKS).filter(x => linkId(x) !== linkId(l)).map(x => JSON.stringify(x) + "\n").join(""));
    },
    listLinks: async () => read(LINKS)
  };
}

function missingStore() {
  const fail = async () => { throw new Error("No storage: connect Upstash Redis to this Vercel project."); };
  return { kind: "none", addEvent: fail, addSignup: fail, listEvents: fail, listSignups: fail, addLink: fail, removeLink: fail, listLinks: fail };
}

function createStore(dataDir) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return redisStore(url, token);
  if (process.env.VERCEL) return missingStore();
  return fileStore(dataDir);
}

module.exports = { createStore };
