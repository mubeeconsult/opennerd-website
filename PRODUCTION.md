# Production runbook

Everything needed to run OpenNerd live, in the order you will need it. The short go-live list is `LAUNCH.md`.

## What you are running

One small Node process (`backend/server/server.js`, no dependencies) that serves the built website from `dist/` **and** receives
apply-form enquiries. Enquiries are appended to one file, `DATA_DIR/enquiries.jsonl`. There is no database to manage.

## Before the first deploy

1. `make all` (or `python3 tools/seo.py && python3 tools/check.py && cd backend/server && npm test`). Needs `pip install -r tools/requirements.txt`.
   `check.py` must say **0 FAIL**. Read every WARN: each one is a fact the site cannot invent (see "Content still to fill in").
2. Generate two secrets: `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` (run it twice: `ADMIN_TOKEN`, `POW_SECRET`).
3. Choose a host that gives you **a persistent disk** and **HTTPS**, and set:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `ADMIN_TOKEN` | secret #1 (16+ characters). Unlocks `/admin/enquiries` |
| `POW_SECRET` | secret #2 |
| `DATA_DIR` | the mounted disk, e.g. `/data` or `/var/data` |
| `TRUST_PROXY` | `1` |
| `CANONICAL_HOST` | `www.opennerd.org` |
| `NOTIFY_WEBHOOK_URL` | optional: Slack/Discord ping per enquiry |

The server prints a `WARNING:` line at start-up for each of these that is missing, so read the first lines of the log after every deploy.

## Deploy

**Docker (recommended).** `docker build -t opennerd .` builds and audits the site inside the image (the build fails if the audit finds a FAIL), then:

```bash
docker run -d --name opennerd --restart unless-stopped -p 3000:3000 -v opennerd-data:/data \
  -e NODE_ENV=production -e ADMIN_TOKEN=... -e POW_SECRET=... -e CANONICAL_HOST=www.opennerd.org opennerd
```

Put a TLS-terminating proxy or your host's HTTPS in front (Caddy, Nginx, Render, Fly, Railway...). Point **both** `opennerd.org` and `www.opennerd.org`
at it; the server redirects everything that is not `www.opennerd.org`, and plain http, to `https://www.opennerd.org` (301).

**Updating the site:** change `src/` or `site.config.json`, run `make all`, commit, rebuild the image, `docker rm -f opennerd`, run again. The `/data` volume survives.

**CI.** `.github/workflows/ci.yml` runs the build, the audit, the server tests and a Docker start-up check on every push. Make it a required check on your main branch.

## Verify after every deploy (2 minutes)

```bash
curl -s https://www.opennerd.org/api/health                      # {"ok":true,"checks":{"data":true,"site":true}}
curl -sI http://opennerd.org/ | grep -i location                 # https://www.opennerd.org/
curl -sI https://www.opennerd.org/ | grep -i strict-transport    # HSTS present
curl -s https://www.opennerd.org/robots.txt                      # allows crawling, lists Sitemap
```

Then send one real test enquiry from `/apply.html` and find it in `/admin/enquiries?format=csv` (user name: anything, password: `ADMIN_TOKEN`).

## Monitoring

- **Uptime:** point an external monitor (UptimeRobot, Better Stack, Pingdom) at `https://www.opennerd.org/api/health` every minute, alerting on non-200.
  It also catches a full or read-only disk, because health checks that the data folder is writable.
- **Enquiries:** glance at `/admin/enquiries?tier=quarantine` weekly. It holds enquiries that looked invented or arrived during a burst; a real person can occasionally land there.
- **Search:** add the site to Google Search Console and Bing Webmaster Tools, submit `sitemap.xml`, and watch Coverage for errors.
- **Logs:** the server writes one line per saved enquiry (id and programme, never names or contact details) and every warning or error to stdout. Keep your host's log retention on.

## Backups (do this before you promote the site)

Enquiries are personal data, including parents' details and children's first names and ages.

```bash
docker exec opennerd node backend/server/backup.js         # verified, timestamped copy in /data/backups, newest 30 kept
docker cp opennerd:/data/backups ./offsite-backups          # copy OFF the server (cron this daily; or use your host's disk snapshots)
```

A backup on the same disk does not survive losing the disk. **Test a restore once:** stop the server, copy a backup to `DATA_DIR/enquiries.jsonl`, start it, open the admin CSV.

## If something goes wrong

| Symptom | Likely cause and fix |
|---|---|
| Health returns 503 | `checks.data:false` = disk full, unmounted or read-only. `checks.site:false` = image built without the site; rebuild |
| Every visitor gets "too many attempts" | `TRUST_PROXY` is not `1`, so all visitors share one address |
| Applications fail with a "try again" message after each deploy | `POW_SECRET` is not set (a random one is made at every start) |
| `/admin/enquiries` returns 404 | `ADMIN_TOKEN` is not set |
| `/admin/enquiries` returns 429 | 10 wrong tokens from one address: wait 15 minutes |
| Enquiries vanished after a deploy | `DATA_DIR` was not on a persistent disk. Restore from backup, then fix the mount |
| Token leaked | Change `ADMIN_TOKEN`, restart. Existing enquiries are unaffected |
| Flood of fake applications | Already absorbed (proof of work, per-person and site-wide limits, daily caps; extras go to quarantine). Lower `DAILY_ENQUIRY_MAX` or raise `POW_BITS` if needed |

Rollback = redeploy the previous image tag. Tag images (`opennerd:2026-12-13`) so there is always one to go back to.

## Content still to fill in (the audit's WARNs)

These are facts only the school can supply. Until they are filled in the site shows honest fallbacks ("Dates to be announced") rather than inventing anything,
but pages with real dates, fees, team and policies rank and convert better, and the policy text should be **reviewed by someone qualified before you promote the site**:
cohort and orientation dates, Demo Day date, team, graduate stories, refund/attendance/certificate policies, organisation registration, Kids safeguarding details,
Facebook and YouTube links, `foundingYear`, `analytics.ga4`. All of it lives in the `content` block and top level of `site.config.json`.
If you enable Google Analytics, mention it in the privacy policy (the page does this automatically) and consider a cookie notice for EU/UK visitors.

## Limits to know about

- One server instance (see `backend/server/SETUP.md`). Abuse counters are in memory and reset on restart; the daily caps are persisted.
- The site is HTTPS-only once `launch` is `true` (HSTS and `upgrade-insecure-requests`): never serve it over plain http.
- `enquiries.jsonl` is read in full for the admin page. That is fine for tens of thousands of enquiries; if you ever reach hundreds of thousands, move to a database.

## Errors, debug mode and what visitors can see

There is no debug mode to switch off: the server has no debug flag, no verbose-error setting and no development branch. `NODE_ENV=production` only turns on
start-up warnings. Every response body for an error is one of a fixed set of short codes (`server`, `bad_json`, `rate_limited`...). Stack traces, file paths and
settings are written to the server log only, never to a response, including for the authenticated admin page. The pages ship with no source maps, no `console` output
and no HTML comments. `backend/server/production.test.js` fails if any of this regresses. Keep the logs private: they contain file paths and error details.
Two test-only switches weaken protection and must not be set in production: `POW=off` and `EMAIL_DNS_CHECK=off` (the server warns at start-up if they are).
