# Enquiry backend (Node server)

When someone presses **Submit inquiry**, the form sends their details to this server, which checks them, saves them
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
| Environment variables | `ADMIN_TOKEN` (random secret, 16+ characters), `TRUST_PROXY=1`, and `DATA_DIR` (see below) |
| Health check URL | `/api/health` |

**With Docker:** from the project root run `python3 tools/seo.py`, then `docker build -t opennerd .` and
`docker run -p 3000:3000 -v opennerd-data:/data -e ADMIN_TOKEN=... opennerd`. The image keeps enquiries in the `/data` volume.

**Use HTTPS.** Every host above gives you a certificate. The server sends the security headers from `dist/_headers`
(including the Content Security Policy, and HSTS once `launch` is true) but it does not terminate TLS itself.

**Important: the data folder must be on a persistent disk.** Many hosts wipe the filesystem on every deploy. Attach a
disk/volume (Render "Disk", Railway "Volume", Fly "Volume") and set `DATA_DIR` to its mount path, e.g. `/var/data`.
Without this, saved enquiries disappear at the next deploy.

All settings are listed in `.env.example`.

## Reading your enquiries

| What | Where |
|---|---|
| Spreadsheet (opens in Excel or Google Sheets) | `https://YOUR-SITE/admin/enquiries?format=csv`, then type the token as the password when the browser asks |
| JSON | same address without `format=csv`. For scripts: `curl -H "Authorization: Bearer $ADMIN_TOKEN" https://YOUR-SITE/admin/enquiries` |
| Raw file | `DATA_DIR/enquiries.jsonl`, one enquiry per line, only ever appended to |

Keep the token private: anyone who has it can read every applicant's details. If it leaks, change `ADMIN_TOKEN`
and restart. The token is never accepted in the URL, because addresses end up in logs and browser history. After
10 wrong attempts from one address the admin page is blocked for 15 minutes.

**Back up `DATA_DIR/enquiries.jsonl`** regularly (download the CSV weekly, or snapshot the disk). It is a single file on a single disk.

## Optional: get pinged for each enquiry

Create a Slack or Discord *incoming webhook* and set `NOTIFY_WEBHOOK_URL` to it. A short message
("New enquiry: Ama Owusu, Digital Marketing…") is posted for each one. If the webhook is down, the enquiry is still saved.

## Hosting the website somewhere else?

If the site stays on Netlify/Cloudflare Pages and only this server is separate:

1. Set `submitUrl` in `site.config.json` to the full address, e.g. `https://enquiries.yourdomain.com/api/enquiries`.
2. Set `ALLOWED_ORIGINS=https://www.yourdomain.com` on the server.
3. Run `python3 tools/seo.py` and redeploy `dist/`.

## What it protects against

- **Bad data:** name, email, phone and programme are re-checked on the server (the browser check alone can be bypassed). Phone numbers are stored as `+233…`.
- **Bots:** the hidden "website" field is checked; filled-in submissions are quietly dropped.
- **Floods:** 8 submissions per visitor per 10 minutes (`RATE_LIMIT_MAX` changes this); bodies over 16 KB are refused.
- **Spreadsheet tricks:** values starting with `=`, `@` etc. get a leading `'` in the CSV so they can't run as formulas.
- **File access:** only the website folder is served; `..` paths are refused, and `_headers` and dot-files are never served.
- **Speed:** pages are compressed (Brotli or gzip) and cached with an ETag, so repeat visits get a quick "not modified" reply.

It does **not** email applicants or provide a login screen. To be alerted about each enquiry, use the webhook
(Slack/Discord), and download the CSV regularly for your records.
