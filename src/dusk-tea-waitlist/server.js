// Inner Life · Dusk Tea — run the landing page, waitlist and admin panel on any Node host.
// No dependencies. Needs Node 18+.  Run:  node server.js
// Settings live in .env next to this file (created with a random admin password on first run).
// For Vercel, see api/index.js and vercel.json at the repo root instead.

"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ENV_FILE = path.join(__dirname, ".env");
if (!fs.existsSync(ENV_FILE)) {
  fs.writeFileSync(ENV_FILE, [
    "# Admin panel login. Change these, then restart the server.",
    "ADMIN_USER=admin",
    `ADMIN_PASSWORD=${crypto.randomBytes(9).toString("base64url")}`,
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
if ((process.env.ADMIN_PASSWORD || "").length < 8) { console.error("ADMIN_PASSWORD in .env must be at least 8 characters."); process.exit(1); }
if (!process.env.SESSION_SECRET) { console.error("SESSION_SECRET is missing from .env."); process.exit(1); }

const { handle } = require("./app");
const PORT = Number(process.env.PORT) || 3000;
http.createServer(handle).listen(PORT, () => {
  console.log(`Dusk Tea page:  http://localhost:${PORT}/`);
  console.log(`Admin panel:    http://localhost:${PORT}/admin   (login in .env)`);
});
