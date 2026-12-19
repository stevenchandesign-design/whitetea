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

Tip: put `?utm_source=tiktok&utm_campaign=<name>` on the link in your TikTok bio or ads,
so each campaign shows up separately.

## Data

Stored as plain lines of JSON in `data/events.jsonl` and `data/signups.jsonl`.
The `data/` folder is tracked in git, so a commit saves a copy of the numbers.
`signups.jsonl` holds visitors' email addresses: anyone who can read the repo can read
them once it is committed. Empty both files to start counting from zero.

## Hosting

Needs a host that runs Node.js 18+ and keeps files on disk, e.g. a small VPS,
Railway or Render (with a persistent disk), or Fly.io (with a volume).
Static hosts such as Netlify, Vercel or GitHub Pages can't run it.
Put it behind HTTPS (most hosts do this for you); the login cookie is then marked Secure.

## Edit the page

Price, ship date, LINE link and social links are in the `CONFIG` block at the top of the
script in `public/index.html`.
