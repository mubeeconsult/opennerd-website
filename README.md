# OpenNerd website

A fast, static, SEO-ready website (plain HTML, CSS and JavaScript: no framework; the apply form needs the small Node backend to receive enquiries).

```
opennerd-website/
├── dist/              THE FINISHED SITE. Upload/deploy this folder. (generated: don't edit by hand)
├── src/               everything you edit
│   ├── pages/         index.html · hire.html · apply.html · about.html · privacy.html
│   ├── css/           styles.css · brand.css (colours + theme (OpenNerd navy + orange)) · seo.css · course-pages.css
│   ├── js/            main.js · seo.js · apply.js (enquiry form)
│   ├── images/        photos, course images, logo, og-image.jpg (social sharing)
│   └── fonts/         Poppins + Inter (self-hosted)
├── backend/           server/ (Node server: receives + stores apply-form enquiries, serves dist/)
├── PRODUCTION.md · LAUNCH.md   run-book and go-live checklist
├── tools/             seo.py (build) · check.py (audit) · course_pages.py (course content)
├── docs/              SEO-STRATEGY.md
└── site.config.json   business details, links and the launch switch
```

## Preview
```bash
cd backend/server && node server.js          # open http://localhost:3000 (site + working apply form)
```
(`python3 -m http.server` in `dist/` shows the pages but cannot receive the form.)

## Change something, rebuild, check
```bash
pip install -r tools/requirements.txt        # once
python3 tools/seo.py                         # rebuilds dist/
python3 tools/check.py                       # audit: FAIL = fix it, WARN = needs your attention
```

| To change… | Edit |
|---|---|
| Phones, email, WhatsApp number, domain, analytics ID | `site.config.json` |
| Where every "Apply now" / "Join the waitlist" button goes | `registerUrl` in `site.config.json` |
| Social media links (only accounts you fill in are shown; empty ones are left out) | `social` in `site.config.json` |
| Alternate brand name, and whether AI training crawlers are allowed | `alternateName` and `aiTraining` (`allow` or `block`) in `site.config.json` |
| Course FAQ answers (shown on the page and sent to search and AI engines) | `FAQS` in `tools/course_pages.py` |
| Colours, fonts, buttons, cards | `src/css/brand.css` (tokens at the top) |
| Home / hire / apply / about / privacy page text | `src/pages/*.html` |
| **Fees, scholarship %, cohort dates, orientation, Demo Day, team, graduate stories, refund / attendance / certificate policy, Kids safeguarding** | the `content` block in `site.config.json`. Anything left empty is simply not shown, and `python3 tools/check.py` lists what is still empty |
| The three course pages (text, facts, FAQ) | `tools/course_pages.py` |
| Page titles and meta descriptions | the `SEO` block in `tools/seo.py` |
| Social sharing image | `src/images/og-image.jpg` (1200x630) |
| Where apply-form enquiries go | `submitUrl` in `site.config.json`. Default `/api/enquiries` = `backend/server` (see its `SETUP.md`). The form never opens WhatsApp. |
| Logo | `src/images/logo-source.png` (favicons are generated from it) |

The build validates `site.config.json` and stops with a clear message if a phone number, email or URL is malformed.

## Deploy
Upload the contents of `dist/` to any static host (Netlify, Cloudflare Pages, Vercel, cPanel...). `dist/_headers` sets caching and security headers on Netlify/Cloudflare.

## Launch lock
The site ships **pre-launch**: every page is `noindex` and `robots.txt` blocks crawlers. `tools/seo.py` refuses to make it indexable (`"launch": true` + `"stillTemplate": false`) while the finished pages still contain another organisation's people, handles or details, or while any social link is missing. `tools/check.py` lists what is left. See `docs/SEO-STRATEGY.md` (sections 0 and 9).

## Before going live (production checklist)

1. `python3 tools/seo.py && python3 tools/check.py` shows `0 FAIL`. Read every WARN.
2. Deploy the server (`backend/server/SETUP.md`): persistent `DATA_DIR`, a long `ADMIN_TOKEN`, `TRUST_PROXY=1`, HTTPS. `cd backend/server && npm test` passes.
3. Send a real test enquiry from the live apply page and find it in `/admin/enquiries?format=csv`.
4. Set `url`, `social`, `foundingYear`, then `launch: true` and `stillTemplate: false`, rebuild and redeploy. The build adds HSTS and `upgrade-insecure-requests` at that point.
5. Submit `sitemap.xml` in Google Search Console and Bing Webmaster Tools, and schedule a weekly backup of the enquiries file.

**Going live:** see `LAUNCH.md` for the short checklist and `PRODUCTION.md` for the full runbook (deploy, monitoring, backups, troubleshooting). `make all` builds, audits and tests everything; CI does the same on every push.
