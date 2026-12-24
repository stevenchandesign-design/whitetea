# Inner Life · Dusk Tea waitlist

Landing page + waitlist emails + analytics + admin panel. One Node.js file, no packages to install.

## Run

```
node server.js
```

- Landing page: http://localhost:3000/
- Admin panel: http://localhost:3000/admin

The admin login is in `.env` (`ADMIN_USER`, `ADMIN_PASSWORD`). It was created with a random
password on first run. To change it, edit `.env` and restart the server.

## What the admin panel counts

| Count | How it is measured |
|---|---|
| Visitors (traffic) | Unique browsers (anonymous random ID kept in the browser), plus total page views |
| Reached the bottom | Page views where the visitor scrolled to the end of the page themselves (not by tapping a button that jumps down) |
| Join the waitlist clicks | Every tap on a "Join the waitlist" button (hero, sticky phone bar, gift section), and how many people tapped |
| Add on LINE clicks | Every tap on the LINE button, and how many people tapped |
| Email sign-ups | Emails sent through the form (duplicates are kept once) |

Also: a daily table, where visitors came from (TikTok, Instagram, `utm_source`, …),
phone vs computer, and the email list with a CSV download. Bots are ignored.
Dates are Thailand time.

### Campaign links

In the admin panel, **Campaign links** makes a link per post or ad
(`?utm_source=tiktok&utm_campaign=<name>`), copies it and keeps it in a list with its own
visitors, Join, LINE and email counts. Links typed by hand in the same format are counted too.

## Data

Stored as plain lines of JSON in `data/events.jsonl`, `data/signups.jsonl` and `data/links.jsonl`.
The `data/` folder is tracked in git, so a commit saves a copy of the numbers.
`signups.jsonl` holds visitors' email addresses: anyone who can read the repo can read
them once it is committed. Empty both files to start counting from zero.

## Hosting

### Vercel

The repo root has `vercel.json` and `api/index.js`: Vercel sends every request to one
function that runs the same code as `server.js`. Vercel's disk is read-only, so the
counts and emails are kept in Upstash Redis instead of `data/`.

1. In the Vercel project: **Storage → Create / Connect → Upstash (Redis)**, 
   connected to this project. The free plan allows one database per account; an existing
   one can be shared (keys here start with `il:`). This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
2. **Settings → Environment Variables**, add:
   - `ADMIN_USER`: the admin username
   - `ADMIN_PASSWORD`: at least 8 characters
   - `SESSION_SECRET`: any long random string
3. **Settings → General**: Root Directory must be empty (the repo root), Framework Preset "Other".
4. Redeploy.

Without step 1 the page still shows, but nothing is counted and the dashboard says
storage isn't connected. Without step 2 the admin sign-in says it isn't set up.

### Any other Node host

A small VPS, Railway, Render (with a persistent disk) or Fly.io (with a volume):
run `node server.js`. Data goes to `data/` unless the Upstash variables are set.
Put it behind HTTPS (most hosts do this for you); the login cookie is then marked Secure.

## Edit the page

Price, ship date, LINE link and social links are in the `CONFIG` block at the top of the
script in `public/index.html`.
