/**
 * OpenNerd: enquiry backend + site server. No dependencies, Node 18+.
 *
 *   GET  /api/challenge      the apply form fetches a proof-of-work challenge first
 *   POST /api/enquiries      the apply form posts here (with the solved challenge) -> {"ok":true}
 *   GET  /api/health         uptime check                       -> {"ok":true}
 *   GET  /admin/enquiries    your team's view (needs ADMIN_TOKEN; browser asks for a password = the token): ?format=csv for Excel/Sheets, default JSON;
 *                            ?tier=quarantine shows enquiries set aside for review, ?tier=all shows both
 *   GET  /*                  serves the built website from ../../dist
 *
 * Every enquiry is appended to DATA_DIR/enquiries.jsonl (one JSON object per line, never rewritten).
 * Setup and deployment: SETUP.md (this folder).
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const dns = require('node:dns');
const { num, ipKey, emailKey, emailDomain, isMainstream, assess, createWindowLimiter, consume, createRateMeter, createPow, createDailyLedger, createOutbound, createEmailDomainChecker } = require('./guards');

// ---------------------------------------------------------------- config (environment variables)
const env = process.env;
const CONFIG = {
  port: Number(env.PORT) || 3000,
  dataDir: path.resolve(env.DATA_DIR || path.join(__dirname, 'data')),
  staticDir: path.resolve(env.STATIC_DIR || path.join(__dirname, '..', '..', 'dist')),
  adminToken: env.ADMIN_TOKEN || '',                       // empty = the /admin routes are switched off
  allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean), // only needed if the website is hosted elsewhere
  trustProxy: env.TRUST_PROXY === '1',                     // set to 1 behind Render/Railway/Nginx so the real visitor IP is used for rate limiting
  webhookUrl: env.NOTIFY_WEBHOOK_URL || '',                // optional: Slack/Discord "incoming webhook" URL, pinged for each enquiry
  siteName: env.SITE_NAME || 'OpenNerd',
  canonicalHost: (env.CANONICAL_HOST || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''),   // e.g. www.opennerd.org: any other Host header is 301-redirected here
  forceHttps: env.FORCE_HTTPS === '1' || (env.TRUST_PROXY === '1' && env.FORCE_HTTPS !== '0' && !!env.CANONICAL_HOST),   // behind a TLS-terminating proxy: redirect http:// to https://
  production: env.NODE_ENV === 'production',
  maxBody: 16 * 1024,
  maxLen: 300,
  rateLimit: { max: Number(env.RATE_LIMIT_MAX) || 8, windowMs: 10 * 60 * 1000 },   // default: 8 enquiries per visitor per 10 minutes
  limits: {
    ipHourly: num(env.IP_HOURLY_MAX, 20),               // per visitor IP per hour (on top of the 10-minute limit above)
    userHourly: num(env.USER_HOURLY_MAX, 3),            // per email address AND per phone number, per hour
    dailyEnquiries: num(env.DAILY_ENQUIRY_MAX, 1000),   // hard stop for the whole site, per UTC day
  },
  outbound: {                                           // everything that emails/texts someone or calls a paid service
    dailyUsd: num(env.DAILY_SPEND_CAP_USD, 5),          // hard stop per UTC day. 0 switches all outbound actions off
    dailyActions: num(env.DAILY_OUTBOUND_MAX, 200),     // hard stop on the NUMBER of outbound actions per UTC day
    cooldownMs: num(env.OUTBOUND_COOLDOWN_MIN, 10) * 60 * 1000,   // the same address is never contacted twice inside this time
    costs: { webhook: num(env.COST_WEBHOOK_USD, 0), email: num(env.COST_EMAIL_USD, 0.001), sms: num(env.COST_SMS_USD, 0.06), api: num(env.COST_API_USD, 0.01) },
  },
  // Flood protection that does not depend on who the sender claims to be (rotating IPs, invented emails and phone numbers)
  pow: {                                                // proof of work: every submission must carry a solved challenge
    enabled: !/^(off|0|false|no)$/i.test(env.POW || ''),
    secret: env.POW_SECRET || crypto.randomBytes(32).toString('hex'),   // set POW_SECRET if you run more than one server instance
    baseBits: num(env.POW_BITS, 16),                    // 16 = about a second of work in the visitor's browser; each extra bit doubles it
    maxBits: num(env.POW_MAX_BITS, 21),                 // the ceiling when the site is under pressure
    minAgeMs: num(env.POW_MIN_AGE_SEC, 3) * 1000,       // a form cannot be sent sooner than this after it was loaded
  },
  pace: {                                               // site-wide pace: past these, enquiries are quarantined instead of using up slots
    perMinute: num(env.GLOBAL_PER_MINUTE_MAX, 15),
    perHour: num(env.GLOBAL_PER_HOUR_MAX, Math.max(1, Math.ceil(num(env.DAILY_ENQUIRY_MAX, 1000) * 0.15))),
    domainPerHour: num(env.DOMAIN_HOURLY_MAX, 6),       // per email domain that is not a big provider (an attacker's own domain has endless addresses)
    dailyQuarantine: num(env.DAILY_QUARANTINE_MAX, 3000),
    extraDisposable: (env.DISPOSABLE_DOMAINS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
  },
  emailDnsCheck: !/^(off|0|false|no)$/i.test(env.EMAIL_DNS_CHECK || ''),   // reject addresses whose domain does not exist
  dnsServers: (env.DNS_SERVERS || '').split(',').map((x) => x.trim()).filter(Boolean),   // optional, e.g. 1.1.1.1,8.8.8.8
  dnsTimeoutMs: num(env.DNS_TIMEOUT_MS, 3000) || 3000,
};
const FILE = path.join(CONFIG.dataDir, 'enquiries.jsonl');
fs.mkdirSync(CONFIG.dataDir, { recursive: true, mode: 0o700 });

const COLUMNS = [
  ['receivedAt', 'Received'], ['first', 'First name'], ['last', 'Last name'], ['email', 'Email'], ['phone', 'Phone'],
  ['whatsapp', 'WhatsApp'], ['programme', 'Programme'], ['childFirst', 'Child first name'], ['childAge', 'Child age'], ['source', 'Heard about us'], ['landing', 'Landing page'],
  ['referrer', 'Referrer'], ['utmSource', 'UTM source'], ['utmMedium', 'UTM medium'], ['utmCampaign', 'UTM campaign'], ['tier', 'Tier'], ['flags', 'Flags'], ['id', 'ID'],
];

// ---------------------------------------------------------------- validation (same rules as the website form)
const clean = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, CONFIG.maxLen);

/** One tidy international format: "+233" + "024 415 2039" or "0244152039" -> "+233244152039". */
function phone(cc, num) {
  const ccd = String(cc || '').replace(/\D/g, '');
  const s = String(num || '').replace(/[\s().-]/g, '');
  let digits;
  if (s.startsWith('+')) digits = s.slice(1);
  else if (s.startsWith('00')) digits = s.slice(2);
  else if (ccd && s.startsWith(ccd) && s.length >= ccd.length + 8) digits = s;
  else digits = ccd + s.replace(/^0/, '');
  return /^\d{7,15}$/.test(digits) ? '+' + digits : '';
}

function validate(d) {
  const first = clean(d.first), last = clean(d.last), email = clean(d.email).toLowerCase(), programme = clean(d.programme);
  if (!first || !last) return { error: 'name' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'email' };
  const ph = phone(d.cc, d.phone);
  if (!ph) return { error: 'phone' };
  if (!programme) return { error: 'programme' };
  // Kids programme: the form asks for a parent/guardian as the contact, plus the child's first name and age
  const isKids = /kids/i.test(programme);
  const childFirst = clean(d.child_first), childAge = clean(d.child_age).replace(/\D/g, '').slice(0, 2);
  // The form already limits the age to 8-14; enforce it here too so a direct request cannot store anything else.
  if (isKids && (!childFirst || !childAge || +childAge < 8 || +childAge > 14)) return { error: 'child' };
  const sameWa = d.wa_same === 'on' || d.wa_same === true;
  if (!sameWa && !(phone(d.cc, d.whatsapp) || /^\+?\d{6,15}$/.test(clean(d.whatsapp).replace(/[\s().-]/g, '')))) return { error: 'whatsapp' };
  return {
    rec: {
      id: crypto.randomUUID(), receivedAt: new Date().toISOString(),
      first, last, email, phone: ph, whatsapp: sameWa ? ph : (phone(d.cc, d.whatsapp) || clean(d.whatsapp)), programme,
      ...(isKids ? { childFirst, childAge } : {}),
      source: clean(d.source), landing: clean(d.landing), referrer: clean(d.referrer),
      utmSource: clean(d.utm_source), utmMedium: clean(d.utm_medium), utmCampaign: clean(d.utm_campaign),
    },
  };
}

// ---------------------------------------------------------------- storage (append-only, one write at a time)
let writing = Promise.resolve();
const save = (rec) => (writing = writing.then(() => fs.promises.appendFile(FILE, JSON.stringify(rec) + '\n', { mode: 0o600 })));

function readAll() {
  if (!fs.existsSync(FILE)) return [];
  return fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

/** Spreadsheet-safe CSV: values that would run as a formula in Excel/Sheets are neutralised. */
function csvCell(v) {
  let s = String(v == null ? '' : v);
  if (/^[=@\t\r-]/.test(s) || /^\+(?![\d\s])/.test(s)) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const toCsv = (rows) => '\uFEFF' + [COLUMNS.map((c) => c[1]).join(',')]
  .concat(rows.map((r) => COLUMNS.map(([k]) => csvCell(r[k])).join(','))).join('\r\n') + '\r\n';

// ---------------------------------------------------------------- small helpers
const HOUR = 60 * 60 * 1000;
const ipShort = createWindowLimiter({ max: CONFIG.rateLimit.max, windowMs: CONFIG.rateLimit.windowMs });
const ipHour = createWindowLimiter({ max: CONFIG.limits.ipHourly, windowMs: HOUR });
const perEmail = createWindowLimiter({ max: CONFIG.limits.userHourly, windowMs: HOUR });
const perPhone = createWindowLimiter({ max: CONFIG.limits.userHourly, windowMs: HOUR });
const ledger = createDailyLedger({ file: path.join(CONFIG.dataDir, 'daily-usage.json') });   // survives restarts, so a restart cannot reset the caps
const outbound = createOutbound({ ledger, caps: { dailyUsd: CONFIG.outbound.dailyUsd, dailyActions: CONFIG.outbound.dailyActions }, costs: CONFIG.outbound.costs, cooldownMs: CONFIG.outbound.cooldownMs });
const resolver = new dns.promises.Resolver({ timeout: CONFIG.dnsTimeoutMs, tries: 1 });
if (CONFIG.dnsServers.length) resolver.setServers(CONFIG.dnsServers);
const perDomain = createWindowLimiter({ max: CONFIG.pace.domainPerHour, windowMs: HOUR });
const challengeIp = createWindowLimiter({ max: 60, windowMs: 10 * 60 * 1000 });          // asking for challenges is cheap, but not unlimited
const busy10 = createRateMeter({ windowMs: 10 * 60 * 1000 });                              // submissions that carried a valid proof of work, last 10 minutes: drives the difficulty
const paceMinute = createRateMeter({ windowMs: 60 * 1000, slices: 12 });                   // enquiries that took a slot, last minute / hour
const paceHour = createRateMeter({ windowMs: HOUR, slices: 60 });
const pow = createPow({ secret: CONFIG.pow.secret, baseBits: CONFIG.pow.baseBits, maxBits: CONFIG.pow.maxBits, minAgeMs: CONFIG.pow.minAgeMs,
  pressure: () => busy10.count(), fill: () => ledger.fill(CONFIG.limits.dailyEnquiries) });
const emailDomains = createEmailDomainChecker({ resolver, timeoutMs: CONFIG.dnsTimeoutMs + 500 });
setInterval(() => { for (const l of [ipShort, ipHour, perEmail, perPhone, perDomain, challengeIp]) l.sweep(); outbound.sweep(); }, 60 * 1000).unref();
const tooMany = (res, error, retryAfterSec) => json(res, 429, { ok: false, error }, { 'Retry-After': String(retryAfterSec) });

// behind your own proxy, the LAST x-forwarded-for entry is the one the proxy added; earlier entries are typed by the visitor and can be faked
const fails = new Map();   // ip -> [timestamps of wrong admin tokens]
function failedLogins(ip, add) {
  const now = Date.now(), list = (fails.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  if (add) list.push(now);
  fails.set(ip, list); return list.length;
}
const clientIp = (req) => (CONFIG.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || '?';

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const json = (res, status, obj, extra) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', extra);

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && CONFIG.allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0, over = false; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (over) return;                                                  // keep draining, store nothing
      if (size > CONFIG.maxBody) { over = true; chunks.length = 0; reject(new Error('too_large')); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const safeEqual = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** Slack/Discord treat @channel, @everyone and <...> specially. Visitors type the name, so defuse those. */
const scrub = (t) => String(t).replace(/[<>]/g, (c) => (c === '<' ? '\u2039' : '\u203a')).replace(/@(?=(everyone|here|channel)\b)/gi, '@\u200b');

/** Fire-and-forget staff ping. Goes through the outbound gate: daily cap, and no second ping for the same address inside the cooldown. */
async function notify(rec) {
  if (!CONFIG.webhookUrl) return;
  const text = scrub(`New enquiry: ${rec.first} ${rec.last}, ${rec.programme}\n${rec.phone} · ${rec.email}`);
  const r = await outbound.attempt({
    kind: 'webhook', recipient: emailKey(rec.email),
    run: async () => {
      const resp = await fetch(CONFIG.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(8000) });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
    },
  });
  if (r.reason === 'error') console.error('Webhook failed (enquiry is saved anyway):', r.error.message);
  else if (!r.sent) console.log(`Notification skipped (${r.reason}); enquiry ${rec.id} is saved.`);
}

// ---------------------------------------------------------------- routes
/** The apply form asks for a proof-of-work challenge as soon as the visitor starts typing, and solves it in the background. */
function challenge(req, res) {
  if (!CONFIG.pow.enabled) return json(res, 200, { ok: true, disabled: true });
  const r = consume([[challengeIp, ipKey(clientIp(req))]]);
  if (!r.allowed) return tooMany(res, 'rate_limited', r.retryAfterSec);
  json(res, 200, { ok: true, ...pow.issue() });
}

async function createEnquiry(req, res) {
  // 1. per visitor IP (cheapest check first: before we read the body or touch DNS)
  const ip = ipKey(clientIp(req));
  const byIp = consume([[ipShort, ip], [ipHour, ip]]);
  if (!byIp.allowed) return tooMany(res, 'rate_limited', byIp.retryAfterSec);
  let data;
  try { data = JSON.parse(await readBody(req)); }
  catch (e) { return e.message === 'too_large' ? json(res, 413, { ok: false, error: 'too_large' }, { Connection: 'close' }) : json(res, 400, { ok: false, error: 'bad_json' }); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return json(res, 400, { ok: false, error: 'bad_json' });
  if (clean(data.website)) return json(res, 200, { ok: true });          // hidden field filled in = a bot: pretend it worked, save nothing
  // 2. proof of work: costs the sender CPU on every submission, whatever IP / email / phone it makes up. Checked before any DNS lookup or disk write.
  if (CONFIG.pow.enabled) {
    const p = pow.verify(typeof data.pow_token === 'string' ? data.pow_token : '', typeof data.pow_nonce === 'string' ? data.pow_nonce : String(data.pow_nonce ?? ''));
    if (!p.ok) return json(res, 400, { ok: false, error: p.error });
    busy10.hit();
  }
  const { rec, error } = validate(data);
  if (error) return json(res, 400, { ok: false, error });
  // 3. the email's domain must exist (checked before the per-person limits, so a typo does not use up someone's allowance)
  if (CONFIG.emailDnsCheck) {
    const d = await emailDomains.check(rec.email);
    if (!d.ok) return json(res, 400, { ok: false, error: 'email_domain' });
    if (d.unverified) console.warn('Email domain could not be verified (DNS problem), letting it through:', rec.email.split('@')[1]);
  }
  // 4. per person: the same email address (or phone number) cannot be used over and over
  const byPerson = consume([[perEmail, emailKey(rec.email)], [perPhone, rec.phone]]);
  if (!byPerson.allowed) return tooMany(res, 'user_limited', byPerson.retryAfterSec);
  // 5. which tier? Nothing from here to the save awaits, so these checks and counters cannot be raced by simultaneous requests.
  //    "accepted" uses one of the daily slots and pings staff. "quarantine" is saved for a human to review but uses no slot and pings nobody:
  //    made-up-looking data, a burst from one unusual domain, going faster than the site-wide pace, or all slots already taken.
  //    The visitor sees the same "thanks" either way, so a bot cannot tell it is being set aside and a real person is never turned away.
  const a = assess(rec, { extraDisposable: CONFIG.pace.extraDisposable });
  const flags = [...a.strong, ...a.weak];
  let why = a.strong[0] || (a.weak.length >= 2 ? 'weak_signals' : '');
  if (!isMainstream(rec.email)) {
    const dom = emailDomain(rec.email), d = consume([[perDomain, dom]]);
    if (!d.allowed) { flags.push('domain_burst'); why = why || 'domain_burst'; }
  }
  if (!why && (paceMinute.count() >= CONFIG.pace.perMinute || paceHour.count() >= CONFIG.pace.perHour)) { flags.push('site_busy'); why = 'site_busy'; }
  let tier = 'accepted';
  if (why || !ledger.takeEnquiry(CONFIG.limits.dailyEnquiries)) {
    if (!why) { flags.push('slots_full'); why = 'slots_full'; }
    if (!ledger.takeQuarantine(CONFIG.pace.dailyQuarantine)) return json(res, 503, { ok: false, error: 'daily_limit' }, { 'Retry-After': String(ledger.secondsUntilReset()) });
    tier = 'quarantine';
  } else { paceMinute.hit(); paceHour.hit(); }
  rec.tier = tier; rec.flags = flags.join(' ');
  try { await save(rec); } catch (e) { (tier === 'accepted' ? ledger.releaseEnquiry() : ledger.releaseQuarantine()); console.error('Could not save enquiry:', e); return json(res, 500, { ok: false, error: 'server' }); }
  console.log(`Enquiry saved: ${rec.id} (${rec.programme})${tier === 'quarantine' ? ` QUARANTINED [${rec.flags}]` : ''}`);
  if (tier === 'accepted') notify(rec);
  json(res, 200, { ok: true });
}

/** Accepts "Authorization: Bearer <token>", or Basic auth with ANY user name and the token as the password (so a browser can ask for it). Never a ?token= in the URL: URLs end up in logs and browser history. */
function adminToken(req) {
  const h = req.headers.authorization || '';
  if (/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '');
  if (/^Basic\s+/i.test(h)) { const s = Buffer.from(h.replace(/^Basic\s+/i, ''), 'base64').toString('utf8'); return s.slice(s.indexOf(':') + 1); }
  return '';
}
function admin(req, res, url) {
  if (!CONFIG.adminToken) return json(res, 404, { ok: false, error: 'not_found' });
  const ip = clientIp(req);
  if (failedLogins(ip) >= 10) return json(res, 429, { ok: false, error: 'rate_limited' });
  if (!safeEqual(adminToken(req), CONFIG.adminToken)) {
    failedLogins(ip, true);
    return json(res, 401, { ok: false, error: 'unauthorised' }, { 'WWW-Authenticate': 'Basic realm="OpenNerd enquiries", charset="UTF-8"' });
  }
  const everything = readAll().reverse();                                // newest first
  const counts = { accepted: 0, quarantine: 0 };
  for (const r of everything) counts[r.tier === 'quarantine' ? 'quarantine' : 'accepted']++;   // enquiries saved before tiers existed count as accepted
  const tier = url.searchParams.get('tier') || 'accepted';               // ?tier=quarantine (set aside for review) or ?tier=all
  const rows = tier === 'all' ? everything : everything.filter((r) => (r.tier === 'quarantine' ? 'quarantine' : 'accepted') === tier);
  if (url.searchParams.get('format') === 'csv') {
    return send(res, 200, toCsv(rows), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="enquiries.csv"' });
  }
  json(res, 200, { ok: true, count: rows.length, counts, usage: ledger.usage(), enquiries: rows });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.webmanifest', '.xml', '.txt', '.svg', '.ico']);

/** The "/*" block of dist/_headers (CSP, HSTS, ...) is applied to every page, so Netlify/Cloudflare and this server send the same headers. */
let sharedHeaders = {};
try {
  let on = false;
  for (const line of fs.readFileSync(path.join(CONFIG.staticDir, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line)) on = line.trim() === '/*';
    else if (on && line.includes(':')) { const i = line.indexOf(':'); sharedHeaders[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  }
} catch { /* no _headers file (site not built yet): fall back to the basics below */ }
if (!Object.keys(sharedHeaders).length) sharedHeaders = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' };

const zipped = new Map();   // "file|mtime|encoding" -> compressed bytes (the whole site is about 1 MB, so this stays small)
const compress = (buf, enc) => new Promise((resolve, reject) => (enc === 'br' ? zlib.brotliCompress : zlib.gzip)(buf, (e, out) => (e ? reject(e) : resolve(out))));

async function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'Bad request', 'text/plain'); }
  if (rel === '/index.html') return send(res, 301, '', 'text/plain', { Location: '/' });   // one address for the homepage
  if (rel.endsWith('/')) rel += 'index.html';
  if (rel.split('/').some((seg) => seg.startsWith('.') || seg.startsWith('_'))) return send(res, 404, 'Not found', 'text/plain');   // _headers, .git, etc. are not public
  let file = path.join(CONFIG.staticDir, rel);
  if (!file.startsWith(CONFIG.staticDir + path.sep) && file !== CONFIG.staticDir) return send(res, 403, 'Forbidden', 'text/plain');
  const stat = (f) => { try { const s = fs.statSync(f); return s.isFile() ? s : null; } catch { return null; } };
  let st = stat(file);
  if (!st && (st = stat(file + '.html'))) file += '.html';               // /apply -> apply.html
  let status = 200;
  if (!st) { file = path.join(CONFIG.staticDir, '404.html'); status = 404; st = stat(file); if (!st) return send(res, 404, 'Not found', 'text/plain'); }
  const ext = path.extname(file);
  const hashed = /\.[0-9a-f]{8}\.(css|js)$/.test(file);
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const headers = { ...sharedHeaders, 'Content-Type': TYPES[ext] || 'application/octet-stream', ETag: etag, 'Last-Modified': st.mtime.toUTCString(),
    // hashed CSS/JS never change; /assets files rarely do; everything else at the root (HTML, robots.txt, sitemap.xml, llms.txt, manifest) must be re-checked so edits reach crawlers promptly
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : rel.startsWith('/assets/') ? 'public, max-age=2592000' : 'public, max-age=0, must-revalidate' };
  if (status === 200 && req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  const accepts = String(req.headers['accept-encoding'] || '');
  const enc = COMPRESSIBLE.has(ext) && st.size > 512 ? (/\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : '') : '';
  if (COMPRESSIBLE.has(ext)) headers.Vary = 'Accept-Encoding';
  let body = null;
  if (enc) {
    const key = `${file}|${st.mtimeMs}|${enc}`;
    if (!zipped.has(key)) zipped.set(key, await compress(await fs.promises.readFile(file), enc));
    body = zipped.get(key); headers['Content-Encoding'] = enc;
  }
  headers['Content-Length'] = body ? body.length : st.size;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();
  if (body) return res.end(body);
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/** Health = the process is up AND it can actually do its job: the data folder is writable and the built site is present. */
function health(res) {
  const checks = { data: false, site: false };
  try { fs.accessSync(CONFIG.dataDir, fs.constants.W_OK); checks.data = true; } catch { /* reported below */ }
  try { fs.accessSync(path.join(CONFIG.staticDir, 'index.html'), fs.constants.R_OK); checks.site = true; } catch { /* reported below */ }
  const ok = checks.data && checks.site;
  json(res, ok ? 200 : 503, { ok, service: CONFIG.siteName + ' enquiries', checks });
}

/** One address per page: wrong host (opennerd.org vs www.) or plain http gets a permanent redirect, so search engines see no duplicates. The health check is exempt. */
function canonicalRedirect(req, res, url) {
  if (url.pathname === '/api/health') return false;
  const host = String(req.headers.host || '').toLowerCase();
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const badHost = CONFIG.canonicalHost && host && host !== CONFIG.canonicalHost && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const badProto = CONFIG.forceHttps && CONFIG.trustProxy && proto === 'http';
  if (!badHost && !badProto) return false;
  // Only ever redirect to the configured host. Without CANONICAL_HOST the visitor's own Host header would be the target, and a forged one must never be echoed back (or cached).
  if (!CONFIG.canonicalHost && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/.test(host)) { send(res, 400, 'Bad request', 'text/plain'); return true; }
  const target = `https://${CONFIG.canonicalHost || host}${req.url}`;
  send(res, 301, '', 'text/plain', { Location: target, 'Cache-Control': CONFIG.canonicalHost ? 'public, max-age=3600' : 'no-store' });
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (canonicalRedirect(req, res, url)) return;
    if (url.pathname === '/api/enquiries') {
      cors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method' }, { Allow: 'POST, OPTIONS' });
      return await createEnquiry(req, res);
    }
    if (url.pathname === '/api/challenge') {
      cors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'method' }, { Allow: 'GET, OPTIONS' });
      return challenge(req, res);
    }
    if (url.pathname === '/api/health') return health(res);
    if (url.pathname === '/admin/enquiries') return admin(req, res, url);
    if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(req, res, url);
    json(res, 405, { ok: false, error: 'method' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { ok: false, error: 'server' });
  }
});

// Slow-client protection: a connection that dribbles its request out is cut off instead of holding a socket open forever.
server.headersTimeout = 15 * 1000; server.requestTimeout = 30 * 1000; server.keepAliveTimeout = 65 * 1000; server.maxHeadersCount = 50;

// Graceful stop (deploys, restarts): finish the request in flight and any enquiry being written, then exit. A hard exit follows after 10 s.
let stopping = false;
function shutdown(code) {
  if (stopping) return; stopping = true;
  setTimeout(() => process.exit(code), 10 * 1000).unref();
  server.close();
  if (server.closeIdleConnections) server.closeIdleConnections();
  writing.catch(() => {}).finally(() => process.exit(code));
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => shutdown(0));
// An unexpected error leaves the process in an unknown state: log it, stop cleanly and let the host (Docker, systemd, Render...) start a fresh one.
process.on('uncaughtException', (e) => { console.error('FATAL uncaughtException:', e); shutdown(1); });
process.on('unhandledRejection', (e) => { console.error('FATAL unhandledRejection:', e); shutdown(1); });

if (CONFIG.adminToken && CONFIG.adminToken.length < 16) console.warn('WARNING: ADMIN_TOKEN is short. Use at least 16 random characters.');
if (CONFIG.production) {   // things that are fine on a laptop but lose data or weaken protection on a live site
  if (!env.DATA_DIR) console.warn('WARNING: DATA_DIR is not set, so enquiries go to ./data inside the app folder. Many hosts wipe that at every deploy. Point DATA_DIR at a persistent disk.');
  if (!CONFIG.adminToken) console.warn('WARNING: ADMIN_TOKEN is not set, so the /admin/enquiries page is OFF and enquiries can only be read from the file on disk.');
  if (!CONFIG.trustProxy) console.warn('WARNING: TRUST_PROXY is not 1. Behind a proxy or load balancer every visitor will look like one address and share one rate limit.');
  if (!CONFIG.canonicalHost) console.warn('WARNING: CANONICAL_HOST is not set (e.g. www.opennerd.org), so opennerd.org and www.opennerd.org may both serve pages and compete in search.');
  if (!CONFIG.pow.enabled) console.warn('WARNING: POW=off. Proof of work is a test setting: with it off, bots can flood the apply form. Remove POW from the production environment.');
  if (!CONFIG.emailDnsCheck) console.warn('WARNING: EMAIL_DNS_CHECK=off. This is a test setting: made-up email domains will be accepted. Remove it from the production environment.');
  if (CONFIG.pow.enabled && !env.POW_SECRET) console.warn('WARNING: POW_SECRET is not set. Visitors mid-form retry after every restart, and several instances would reject each other\'s challenges.');
}

server.listen(CONFIG.port, () => {
  console.log(`${CONFIG.siteName} server on http://localhost:${CONFIG.port}`);
  console.log(`  enquiries saved to: ${FILE}`);
  console.log(`  website served from: ${CONFIG.staticDir}`);
  if (CONFIG.canonicalHost) console.log(`  canonical host: ${CONFIG.canonicalHost}${CONFIG.forceHttps ? ' (http redirected to https)' : ''}`);
  const L = CONFIG.limits, O = CONFIG.outbound;
  console.log(`  limits: ${CONFIG.rateLimit.max}/10min + ${L.ipHourly}/hour per IP, ${L.userHourly}/hour per email and per phone, ${L.dailyEnquiries} enquiries/day`);
  const P = CONFIG.pow, Q = CONFIG.pace;
  console.log(`  proof of work: ${P.enabled ? `ON, ${P.baseBits}-${Math.max(P.baseBits, P.maxBits)} bits, not before ${P.minAgeMs / 1000}s` : 'OFF'}${P.enabled && !env.POW_SECRET ? ' (random secret: set POW_SECRET if you run several instances)' : ''}; site pace ${Q.perMinute}/min and ${Q.perHour}/hour, then quarantine; ${Q.domainPerHour}/hour per non-mainstream email domain`);
  console.log(`  outbound: hard stop at $${O.dailyUsd}/day or ${O.dailyActions} actions/day, same address at most once per ${O.cooldownMs / 60000} min; email domain check ${CONFIG.emailDnsCheck ? 'ON' : 'OFF'}`);
  console.log(CONFIG.adminToken ? '  admin view: /admin/enquiries (token required)' : '  admin view: OFF (set ADMIN_TOKEN to turn it on)');
});
