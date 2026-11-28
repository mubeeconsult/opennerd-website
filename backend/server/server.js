/**
 * OpenNerd: enquiry backend + site server. No dependencies, Node 18+.
 *
 *   POST /api/enquiries      the apply form posts here          -> {"ok":true}
 *   GET  /api/health         uptime check                       -> {"ok":true}
 *   GET  /admin/enquiries    your team's view (needs ADMIN_TOKEN; browser asks for a password = the token): ?format=csv for Excel/Sheets, default JSON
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
  maxBody: 16 * 1024,
  maxLen: 300,
  rateLimit: { max: Number(env.RATE_LIMIT_MAX) || 8, windowMs: 10 * 60 * 1000 },   // default: 8 enquiries per visitor per 10 minutes
};
const FILE = path.join(CONFIG.dataDir, 'enquiries.jsonl');
fs.mkdirSync(CONFIG.dataDir, { recursive: true });

const COLUMNS = [
  ['receivedAt', 'Received'], ['first', 'First name'], ['last', 'Last name'], ['email', 'Email'], ['phone', 'Phone'],
  ['whatsapp', 'WhatsApp'], ['programme', 'Programme'], ['source', 'Heard about us'], ['landing', 'Landing page'],
  ['referrer', 'Referrer'], ['utmSource', 'UTM source'], ['utmMedium', 'UTM medium'], ['utmCampaign', 'UTM campaign'], ['id', 'ID'],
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
  const sameWa = d.wa_same === 'on' || d.wa_same === true;
  if (!sameWa && !(phone(d.cc, d.whatsapp) || /^\+?\d{6,15}$/.test(clean(d.whatsapp).replace(/[\s().-]/g, '')))) return { error: 'whatsapp' };
  return {
    rec: {
      id: crypto.randomUUID(), receivedAt: new Date().toISOString(),
      first, last, email, phone: ph, whatsapp: sameWa ? ph : (phone(d.cc, d.whatsapp) || clean(d.whatsapp)), programme,
      source: clean(d.source), landing: clean(d.landing), referrer: clean(d.referrer),
      utmSource: clean(d.utm_source), utmMedium: clean(d.utm_medium), utmCampaign: clean(d.utm_campaign),
    },
  };
}

// ---------------------------------------------------------------- storage (append-only, one write at a time)
let writing = Promise.resolve();
const save = (rec) => (writing = writing.then(() => fs.promises.appendFile(FILE, JSON.stringify(rec) + '\n')));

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
const hits = new Map();   // ip -> [timestamps]
function limited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter((t) => now - t < CONFIG.rateLimit.windowMs);
  list.push(now); hits.set(ip, list);
  return list.length > CONFIG.rateLimit.max;
}
setInterval(() => { const now = Date.now(); for (const [ip, l] of hits) if (!l.some((t) => now - t < CONFIG.rateLimit.windowMs)) hits.delete(ip); }, 60 * 1000).unref();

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
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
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

function notify(rec) {
  if (!CONFIG.webhookUrl) return;
  const text = `New enquiry: ${rec.first} ${rec.last}, ${rec.programme}\n${rec.phone} · ${rec.email}`;
  fetch(CONFIG.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(8000) })
    .catch((e) => console.error('Webhook failed (enquiry is saved anyway):', e.message));
}

// ---------------------------------------------------------------- routes
async function createEnquiry(req, res) {
  if (limited(clientIp(req))) return json(res, 429, { ok: false, error: 'rate_limited' });
  let data;
  try { data = JSON.parse(await readBody(req)); }
  catch (e) { return e.message === 'too_large' ? json(res, 413, { ok: false, error: 'too_large' }, { Connection: 'close' }) : json(res, 400, { ok: false, error: 'bad_json' }); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return json(res, 400, { ok: false, error: 'bad_json' });
  if (clean(data.website)) return json(res, 200, { ok: true });          // hidden field filled in = a bot: pretend it worked, save nothing
  const { rec, error } = validate(data);
  if (error) return json(res, 400, { ok: false, error });
  try { await save(rec); } catch (e) { console.error('Could not save enquiry:', e); return json(res, 500, { ok: false, error: 'server' }); }
  console.log(`Enquiry saved: ${rec.id} (${rec.programme})`);
  notify(rec);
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
  const rows = readAll().reverse();                                      // newest first
  if (url.searchParams.get('format') === 'csv') {
    return send(res, 200, toCsv(rows), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="enquiries.csv"' });
  }
  json(res, 200, { ok: true, count: rows.length, enquiries: rows });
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
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'public, max-age=0, must-revalidate' : 'public, max-age=2592000' };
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/enquiries') {
      cors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method' }, { Allow: 'POST, OPTIONS' });
      return await createEnquiry(req, res);
    }
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, service: CONFIG.siteName + ' enquiries' });
    if (url.pathname === '/admin/enquiries') return admin(req, res, url);
    if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(req, res, url);
    json(res, 405, { ok: false, error: 'method' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { ok: false, error: 'server' });
  }
});

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(); writing.finally(() => process.exit(0)); });

if (CONFIG.adminToken && CONFIG.adminToken.length < 16) console.warn('WARNING: ADMIN_TOKEN is short. Use at least 16 random characters.');

server.listen(CONFIG.port, () => {
  console.log(`${CONFIG.siteName} server on http://localhost:${CONFIG.port}`);
  console.log(`  enquiries saved to: ${FILE}`);
  console.log(`  website served from: ${CONFIG.staticDir}`);
  console.log(CONFIG.adminToken ? '  admin view: /admin/enquiries (token required)' : '  admin view: OFF (set ADMIN_TOKEN to turn it on)');
});
