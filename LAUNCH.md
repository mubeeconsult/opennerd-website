# Go-live checklist

The site is built and tested (audit: 0 failures, backend: 9/9 tests). It is deliberately in **pre-launch mode**
(`"launch": false`): every page is `noindex` and `robots.txt` blocks all crawlers, so search engines cannot
index a half-finished site. Going live needs three values only you have.

## 1. Edit `site.config.json`

| Key | Set it to |
|---|---|
| `url` | your live address with no trailing slash, e.g. `"https://www.opennerd.org"` (replaces `https://www.example.com`) |
| `social` | the six profile URLs: `linkedin`, `instagram`, `facebook`, `x`, `youtube`, `tiktok` (the build refuses to launch without them) |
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

- Environment variables: `ADMIN_TOKEN` (random, 16+ characters), `TRUST_PROXY=1`, `DATA_DIR` (a **persistent** disk).
- Health check: `/api/health`. Serve over HTTPS.
- Docker: `docker build -t opennerd .` then `docker run -p 3000:3000 -v opennerd-data:/data -e ADMIN_TOKEN=... opennerd`.
- Submit a test enquiry on `/apply.html`, then download it from `/admin/enquiries?format=csv`.

## 4. After it is live

1. Add the site in Google Search Console and submit `sitemap.xml`.
2. Run the Rich Results Test on the home page and one course page.
3. Back up `DATA_DIR/enquiries.jsonl` regularly.
4. Fill in real fees, the next intake date, reviews and graduate outcomes (see `docs/SEO-STRATEGY.md`).
