# Go-live checklist

The site is built and tested (audit: 0 failures, backend: 48/48 tests) and is now in **launch mode**
(`"launch": true`): public pages are indexable, `robots.txt` is open (the apply form, `/api/` and `/admin/` stay
blocked) and the sitemap is published. Launch mode also turns on HSTS and `upgrade-insecure-requests`, so the
site **must be served over HTTPS**.

## Status

Done: `url` (https://www.opennerd.org), `social` (LinkedIn, Instagram, X, TikTok), `launch`, `stillTemplate`.

Still needs your own details (the build warns about each, and the site shows honest fallbacks until you add them):
Facebook and YouTube links, `analytics.ga4`, `foundingYear`, `blogUrl`, and the `content` block: cohort and
orientation dates, team, graduate stories, certificate/refund/attendance policies and Kids safeguarding.
Have the privacy policy reviewed before promoting the site.

**Running it live (deploy, monitoring, backups, troubleshooting): see `PRODUCTION.md`.** The detailed steps below are kept for reference.

## 1. Edit `site.config.json`

| Key | Set it to |
|---|---|
| `url` | your live address with no trailing slash, e.g. `"https://www.opennerd.org"` (replaces `https://www.example.com`) |
| `social` | the profile URLs you actually run (`linkedin`, `instagram`, `facebook`, `x`, `youtube`, `tiktok`); at least one is needed, empty ones are not shown |
| `sameAs` | the same URLs as a list (helps search and AI engines recognise the brand) |
| `launch` | `true` |
| `stillTemplate` | `false` |

Optional but worth doing: `foundingYear`, `analytics.ga4` (your GA4 ID), and `blogUrl` (shows a Blog link in the footer).

## 2. Build and check

```bash
pip install beautifulsoup4 pillow rcssmin rjsmin
python3 tools/seo.py      # should say "LAUNCH MODE (indexable)"
python3 tools/check.py    # should say "0 FAIL, 0 WARN"
```

## 3. Deploy

Deploy the project (the server serves `dist/`) as described in `backend/server/SETUP.md`:

- Environment variables: `NODE_ENV=production`, `ADMIN_TOKEN` (random, 16+ characters), `POW_SECRET` (random), `TRUST_PROXY=1`, `CANONICAL_HOST=www.opennerd.org`, `DATA_DIR` (a **persistent** disk).
- After launch, glance at `/admin/enquiries?tier=quarantine` now and then: it holds enquiries that looked invented or arrived during a burst.
- Health check: `/api/health`. Serve over HTTPS.
- Docker: `docker build -t opennerd .` (builds and audits the site inside the image), then see the `docker run` line in `PRODUCTION.md`.
- Submit a test enquiry on `/apply.html`, then download it from `/admin/enquiries?format=csv`.

## 4. After it is live

1. Add the site in Google Search Console and submit `sitemap.xml`.
2. Run the Rich Results Test on the home page and one course page.
3. Back up regularly with `node backend/server/backup.js`, and copy the backups off the server.
4. Fill in the `content` block in `site.config.json` (fees, dates, team, graduate stories, policies, Kids safeguarding) and have the privacy policy (`src/pages/privacy.html`) reviewed before launch.
