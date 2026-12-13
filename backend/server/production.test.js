// Production-behaviour tests: health, canonical host / HTTPS redirects, cache lifetimes, file permissions, graceful stop.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = [];
const mk = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); tmp.push(d); return d; };
const kids = [];
after(() => { kids.forEach((k) => k.kill()); tmp.forEach((d) => fs.rmSync(d, { recursive: true, force: true })); });

function site() {
  const d = mk('prod-site-');
  fs.mkdirSync(path.join(d, 'assets'));
  for (const f of ['index.html', '404.html', 'robots.txt', 'sitemap.xml', 'llms.txt']) fs.writeFileSync(path.join(d, f), (f.endsWith('.html') ? '<!doctype html>' : '') + 'x'.repeat(600));
  fs.writeFileSync(path.join(d, 'assets', 'pic.webp'), 'x'.repeat(600));
  fs.writeFileSync(path.join(d, '_headers'), '/*\n  X-Test: 1\n');
  return d;
}
async function start(extra = {}, staticDir = site()) {
  const port = 4100 + Math.floor(Math.random() * 800), dataDir = path.join(mk('prod-data-'), 'data');   // a folder the server must create itself
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, PORT: port, DATA_DIR: dataDir, STATIC_DIR: staticDir, ADMIN_TOKEN: 'test-token-0123456789', POW: 'off', EMAIL_DNS_CHECK: 'off', ...extra }, stdio: 'ignore' });
  kids.push(child);
  const exited = new Promise((r) => child.once('exit', (code) => r(code)));
  for (let i = 0; i < 60; i++) { try { await get(port, '/api/health'); return { port, dataDir, child, exited }; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  throw new Error('server did not start');
}
// node:http (not fetch) so the Host and X-Forwarded-Proto headers can be set freely
const get = (port, p, headers = {}) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, headers }, (res) => { res.resume(); res.on('end', () => resolve(res)); }).on('error', reject);
});

test('health reports the data folder and the built site', async () => {
  const s = await start(); const r = await get(s.port, '/api/health'); assert.equal(r.statusCode, 200);
});

test('health fails (503) when the built site is missing, so the host will not send traffic to it', async () => {
  const s = await start({}, mk('empty-site-')); const r = await get(s.port, '/api/health'); assert.equal(r.statusCode, 503);
});

test('the wrong host is redirected (301) to the canonical host; localhost and the health check are not', async () => {
  const s = await start({ CANONICAL_HOST: 'www.example.org' });
  const r = await get(s.port, '/about.html?x=1', { Host: 'example.org' });
  assert.equal(r.statusCode, 301); assert.equal(r.headers.location, 'https://www.example.org/about.html?x=1');
  assert.equal((await get(s.port, '/api/health', { Host: 'example.org' })).statusCode, 200);
  assert.equal((await get(s.port, '/')).statusCode, 200);                                   // 127.0.0.1 (local checks) is left alone
  assert.equal((await get(s.port, '/', { Host: 'www.example.org' })).statusCode, 200);
});

test('behind a proxy, http:// is redirected to https:// (and https is not)', async () => {
  const s = await start({ CANONICAL_HOST: 'www.example.org', TRUST_PROXY: '1' });
  const r = await get(s.port, '/', { Host: 'www.example.org', 'X-Forwarded-Proto': 'http' });
  assert.equal(r.statusCode, 301); assert.equal(r.headers.location, 'https://www.example.org/');
  assert.equal((await get(s.port, '/', { Host: 'www.example.org', 'X-Forwarded-Proto': 'https' })).statusCode, 200);
  assert.equal((await get(s.port, '/api/health', { 'X-Forwarded-Proto': 'http' })).statusCode, 200);   // the host's own health probe is plain http
});

test('without X-Forwarded-Proto trust, the header cannot cause a redirect', async () => {
  const s = await start({ CANONICAL_HOST: 'www.example.org', FORCE_HTTPS: '1' });                     // TRUST_PROXY off
  assert.equal((await get(s.port, '/', { 'X-Forwarded-Proto': 'http' })).statusCode, 200);
});

test('cache lifetimes: root files are always re-checked, only /assets is long-lived', async () => {
  const s = await start();
  for (const f of ['/', '/robots.txt', '/sitemap.xml', '/llms.txt']) assert.match((await get(s.port, f)).headers['cache-control'], /max-age=0, must-revalidate/, f);
  assert.match((await get(s.port, '/assets/pic.webp')).headers['cache-control'], /max-age=2592000/);
});

test('saved enquiries are readable only by the server account (0600, folder 0700)', { skip: process.platform === 'win32' }, async () => {
  const s = await start();
  const body = JSON.stringify({ first: 'Ama', last: 'Owusu', email: 'ama@example.com', cc: '+233', phone: '0244152039', wa_same: 'on', programme: 'Software Engineering' });
  await new Promise((resolve, reject) => { const q = http.request({ host: '127.0.0.1', port: s.port, path: '/api/enquiries', method: 'POST' }, (res) => { res.resume(); res.on('end', resolve); }); q.on('error', reject); q.end(body); });
  assert.equal(fs.statSync(path.join(s.dataDir, 'enquiries.jsonl')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(s.dataDir).mode & 0o777, 0o700);
});

test('SIGTERM stops the server cleanly (exit code 0)', async () => {
  const s = await start(); s.child.kill('SIGTERM'); assert.equal(await s.exited, 0);
});

// ---- nothing internal ever reaches a visitor
const post = (port, body, headers = {}) => new Promise((resolve, reject) => {
  const q = http.request({ host: '127.0.0.1', port, path: '/api/enquiries', method: 'POST', headers }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: b, headers: res.headers })); });
  q.on('error', reject); q.end(body);
});
const INTERNAL = /(\.js:\d+|node_modules|node:internal|\bat (Object|async|Module|Server|process)\b|EISDIR|EACCES|ENOENT|Error:|TypeError|SyntaxError|Unexpected token|stack|DATA_DIR|ADMIN_TOKEN|POW_SECRET|test-token|\/tmp\/|\/home\/)/;

test('a real server-side failure shows the visitor only a generic error (details stay in the log)', async () => {
  const s = await start({ POW: 'off' });
  fs.mkdirSync(path.join(s.dataDir, 'enquiries.jsonl'));                           // a folder where the file should be: saving now throws EISDIR
  const r = await post(s.port, JSON.stringify({ first: 'Ama', last: 'Owusu', email: 'ama@example.com', cc: '+233', phone: '0244152039', wa_same: 'on', programme: 'Software Engineering' }));
  assert.equal(r.status, 500); assert.deepEqual(JSON.parse(r.body), { ok: false, error: 'server' });
  const a = await get(s.port, '/admin/enquiries', { Authorization: 'Bearer test-token-0123456789' });          // authenticated, file unreadable: still generic
  assert.equal(a.statusCode, 500);
});

test('hostile or broken requests never produce a stack trace, path, secret or setting', async () => {
  const s = await start({ NODE_ENV: 'production' });
  const bodies = ['{"first":', '[1,2]', 'null', '{"__proto__":{"x":1}}', 'x'.repeat(1 << 20), JSON.stringify({ first: {}, last: [], email: 5, phone: null, programme: { a: 1 } })];
  for (const b of bodies) { const r = await post(s.port, b); assert.doesNotMatch(r.body, INTERNAL, b.slice(0, 20)); assert.match(r.body, /^\{"ok":(false|true)(,"error":"[a-z_]+")?\}$/, b.slice(0, 20)); }
  for (const p of ['/%', '/%E0%A4%A', '/../../etc/passwd', '/_headers', '/.env', '/backend/server/server.js', '/site.config.json', '/api/unknown', '/admin/']) {
    const r = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: s.port, path: p }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ s: res.statusCode, b, h: res.headers })); }).on('error', reject));
    assert.ok([400, 404].includes(r.s), `${p} -> ${r.s}`); assert.doesNotMatch(r.b, INTERNAL, p);
    assert.equal(r.h.server, undefined); assert.equal(r.h['x-powered-by'], undefined);
  }
});

test('production start-up warns about test-only switches that weaken protection', async () => {
  const port = 4900 + Math.floor(Math.random() * 90), dataDir = mk('warn-data-');
  let log = ''; const c = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, NODE_ENV: 'production', PORT: port, DATA_DIR: dataDir, STATIC_DIR: site(), POW: 'off', EMAIL_DNS_CHECK: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(c); c.stdout.on('data', (d) => (log += d)); c.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 40 && !/admin view/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /POW=off/); assert.match(log, /EMAIL_DNS_CHECK=off/);
});

test('a forged Host header is never echoed into a redirect', async () => {
  const s = await start({ TRUST_PROXY: '1', FORCE_HTTPS: '1' });                  // https forced, but no CANONICAL_HOST configured
  const evil = await get(s.port, '/', { Host: 'evil.example/"><script>', 'X-Forwarded-Proto': 'http' });
  assert.equal(evil.statusCode, 400); assert.equal(evil.headers.location, undefined);
  const ok = await get(s.port, '/x', { Host: 'www.example.org', 'X-Forwarded-Proto': 'http' });
  assert.equal(ok.statusCode, 301); assert.equal(ok.headers['cache-control'], 'no-store');
  const c = await start({ CANONICAL_HOST: 'www.example.org' });                    // with a canonical host the Host header is never used at all
  assert.equal((await get(c.port, '/', { Host: 'evil.example' })).headers.location, 'https://www.example.org/');
});
