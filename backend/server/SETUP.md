# Enquiry backend (Node server)

When someone presses **Submit Application**, the form sends their details to this server, which checks them, saves them
permanently, and the visitor sees the "Thanks, we've got it" page. **Nothing goes to WhatsApp.**

The same server also serves the website from `dist/`, so the site and the backend live on one address and need no
extra configuration (`submitUrl` in `site.config.json` is already `/api/enquiries`).

No `npm install` is needed: it has no dependencies. It needs Node 18 or newer.

## Run it on your computer

```bash
cd backend/server
ADMIN_TOKEN=pick-a-long-secret node server.js
```

Open <http://localhost:3000/apply>, submit the form, then open
<http://localhost:3000/admin/enquiries?format=csv> and, when the browser asks for a password, type your `ADMIN_TOKEN`
(any user name) to download your enquiries as a spreadsheet.

Build the site first (`python3 tools/seo.py`) so `dist/` is up to date. Run the server's checks with `npm test`.

## Put it online

Use any host that runs Node (Render, Railway, Fly.io, a VPS). Deploy the whole repo (the server serves `dist/`) with:

| Setting | Value |
|---|---|
| Root directory | `backend/server` |
| Start command | `node server.js` |
| Environment variables | `NODE_ENV=production`, `ADMIN_TOKEN` (random secret, 16+ characters), `POW_SECRET` (random), `TRUST_PROXY=1`, `CANONICAL_HOST=www.opennerd.org`, and `DATA_DIR` (see below) |
| Health check URL | `/api/health` |

**With Docker:** from the project root run `docker build -t opennerd .` (the image builds and audits the website itself, so no separate build step) and
`docker run -d --restart unless-stopped -p 3000:3000 -v opennerd-data:/data -e ADMIN_TOKEN=... -e POW_SECRET=... -e CANONICAL_HOST=www.opennerd.org opennerd`. The image keeps enquiries in the `/data` volume.

**Use HTTPS.** Every host above gives you a certificate. The server sends the security headers from `dist/_headers`
(including the Content Security Policy, and HSTS once `launch` is true) but it does not terminate TLS itself.

**Important: the data folder must be on a persistent disk.** Many hosts wipe the filesystem on every deploy. Attach a
disk/volume (Render "Disk", Railway "Volume", Fly "Volume") and set `DATA_DIR` to its mount path, e.g. `/var/data`.
Without this, saved enquiries disappear at the next deploy.

All settings are listed in `.env.example`.

## Reading your enquiries

Normal view = enquiries that took a slot. Add `?tier=quarantine` for the set-aside pile (worth a glance each morning, since a real person can occasionally land there) or `?tier=all`.

| What | Where |
|---|---|
| Spreadsheet (opens in Excel or Google Sheets) | `https://YOUR-SITE/admin/enquiries?format=csv`, then type the token as the password when the browser asks |
| JSON | same address without `format=csv`. For scripts: `curl -H "Authorization: Bearer $ADMIN_TOKEN" https://YOUR-SITE/admin/enquiries` |
| Raw file | `DATA_DIR/enquiries.jsonl`, one enquiry per line, only ever appended to |

Keep the token private: anyone who has it can read every applicant's details. If it leaks, change `ADMIN_TOKEN`
and restart. The token is never accepted in the URL, because addresses end up in logs and browser history. After
10 wrong attempts from one address the admin page is blocked for 15 minutes.

**Back up `DATA_DIR/enquiries.jsonl`** regularly. It is a single file on a single disk. `node backup.js` makes a verified, timestamped copy and keeps the newest 30
(`node backup.js /some/folder 90` to choose where and how many). Run it daily from cron and copy the folder somewhere **off** this server. With Docker:
`docker exec opennerd node backend/server/backup.js` then `docker cp opennerd:/data/backups ./backups`.

**Run one instance.** Rate limits, the daily caps and the abuse counters live in the server's memory, so two instances would each allow the full amount and
share nothing. One small instance handles this site's traffic comfortably. If you ever scale out, set the same `POW_SECRET` on all of them and put the counters in a shared store first.

**Health and restarts.** `/api/health` returns 200 only when the data folder is writable and the built website is present, otherwise 503, so a host's health check stops sending visitors to a broken instance.
On `SIGTERM` (every deploy) the server finishes the request it is serving and any enquiry being written, then exits. After an unexpected error it logs, stops cleanly and relies on the host (`--restart unless-stopped`, systemd, Render...) to start a fresh process.

## Optional: get pinged for each enquiry

Create a Slack or Discord *incoming webhook* and set `NOTIFY_WEBHOOK_URL` to it. A short message
("New enquiry: Ama Owusu, Digital Marketing…") is posted for each one. If the webhook is down, the enquiry is still saved. Names typed by visitors are defused so they cannot `@channel` or `@everyone` your team, and a second enquiry from the same email within 10 minutes is saved but does not ping again.

## Hosting the website somewhere else?

If the site stays on Netlify/Cloudflare Pages and only this server is separate:

1. Set `submitUrl` in `site.config.json` to the full address, e.g. `https://enquiries.yourdomain.com/api/enquiries`.
2. Set `ALLOWED_ORIGINS=https://www.yourdomain.com` on the server.
3. Run `python3 tools/seo.py` and redeploy `dist/`.

## What it protects against

- **Bad data:** name, email, phone and programme are re-checked on the server (the browser check alone can be bypassed). Phone numbers are stored as `+233…`.
- **Bots:** the hidden "website" field is checked; filled-in submissions are quietly dropped.
- **Floods, per visitor:** 8 submissions per IP per 10 minutes and 20 per hour (`RATE_LIMIT_MAX`, `IP_HOURLY_MAX`). IPv6 visitors are counted per /64, and behind a proxy only the address your proxy added is trusted. Bodies over 16 KB are refused.
- **Floods, per person:** one email address (counting `ko.fi+x@gmail.com` and `kofi@googlemail.com` as the same mailbox) or one phone number can apply 3 times per hour (`USER_HOURLY_MAX`).
- **Fake email addresses:** the domain after the `@` must exist and be able to receive mail (looked up in DNS, cached). `kofi@example.com`-style placeholder domains are refused. If DNS itself is down, applicants are let through rather than locked out.
- **Spending:** every action that pings staff, emails or texts someone, or calls a paid service must pass one gate (`createOutbound` in `guards.js`). It enforces a **daily hard stop**, `DAILY_SPEND_CAP_USD` (default $5) and `DAILY_OUTBOUND_MAX` (default 200), saved to `DATA_DIR/daily-usage.json` so a restart cannot reset it, and it never contacts the same address twice within 10 minutes (`OUTBOUND_COOLDOWN_MIN`). When the cap is hit the server logs a loud `[spend-cap]` line and keeps saving enquiries. The day resets at 00:00 UTC. A channel with no price in `COSTS` is refused, so nothing can be added unpriced. Today's usage appears under `usage` in `/admin/enquiries`.
- **Floods that look like many different people (rotating IPs, fresh emails and phone numbers):** per-IP and per-person limits cannot stop these, because every request really does look new. Four layers work without trusting anything the sender claims:
  1. **Proof of work.** `GET /api/challenge` hands the form a signed puzzle. The visitor's browser solves it in the background while they type (about a second), and the answer is sent with the form. Each answer works once, not before 3 seconds after it was issued, and expires after 15 minutes, so it cannot be replayed, rushed or stockpiled. A bot pays the same CPU for every fake application, from any number of IPs. It is **adaptive**: every doubling of traffic adds one bit (twice the work), and the puzzle gets harder again at 50% and 80% of the daily slots, up to `POW_MAX_BITS`.
  2. **Site-wide pace.** At most `GLOBAL_PER_MINUTE_MAX` (15) and `GLOBAL_PER_HOUR_MAX` (150) enquiries can take a slot. A flood cannot burn through the day's 1000 slots in minutes; it gets at most the pace above.
  3. **Quarantine instead of refusal.** Enquiries that look invented (throwaway email domain, patterned or wrong-length phone number, a name with digits/links, a burst from one non-mainstream email domain, two weaker signals together), or that arrive past the pace above, or after all slots are taken, are **saved but do not use a slot and do not ping staff**. The visitor sees the normal thank-you, so a bot cannot tell it was set aside and a real person who was caught by mistake is never lost. See them at `/admin/enquiries?tier=quarantine` (the CSV has Tier and Flags columns).
  4. **Hard stop.** Only when the quarantine pile also reaches `DAILY_QUARANTINE_MAX` (3000) does the site say "try again tomorrow".
- **Daily ceiling:** at most `DAILY_ENQUIRY_MAX` (default 1000) enquiries use a slot per UTC day. Past that, new enquiries go to quarantine (see above) rather than being turned away.
- **Spreadsheet tricks:** values starting with `=`, `@` etc. get a leading `'` in the CSV so they can't run as formulas.
- **File access:** only the website folder is served; `..` paths are refused, and `_headers` and dot-files are never served.
- **Speed:** pages are compressed (Brotli or gzip) and cached with an ETag, so repeat visits get a quick "not modified" reply.

It does **not** email applicants or provide a login screen (so today the only outbound action is the optional staff webhook, which the gate above already covers). To be alerted about each enquiry, use the webhook
(Slack/Discord), and download the CSV regularly for your records.

## Running more than one server instance

Set the same `POW_SECRET` on every instance. The counters (rate limits, pace, used challenges) live in each instance's memory and the daily slot count lives on its own disk, so for strict limits run one instance, which is plenty for this site.

## Tuning notes

- Raising `POW_BITS` makes every visitor wait longer on slow phones; 16 to 21 is the useful range. Under normal traffic visitors only ever see the base level.
- Mobile networks in Ghana put many people behind one IP address, so the per-IP limits are deliberately left generous. The proof of work and the site-wide pace are what stop floods, not tighter IP limits.
- A determined attacker who spends real CPU on every request, uses plausible-looking data and stays under the pace can still add a trickle. Each one costs them work and takes a slot only within the pace limit. If that ever happens, the strongest next step is confirming applicants by email or SMS code, or adding a CAPTCHA such as Cloudflare Turnstile, before an enquiry takes a slot.
