// Smoke tests for the enquiry server. Run: npm test   (Node 18+, no dependencies)
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const TOKEN = 'test-token-0123456789';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enq-'));
const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
let child;

const good = { first: 'Kofi', last: 'Mensah', email: 'kofi@example.com', cc: '+233', phone: '0244152039', wa_same: 'on', programme: 'Software Engineering' };
const post = (body, extra = {}) => fetch(`${BASE}/api/enquiries`, { method: 'POST', headers: { 'Content-Type': 'text/plain', ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) });

before(async () => {
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>Home</title>' + '<p>hello</p>'.repeat(100));
  fs.writeFileSync(path.join(staticDir, '404.html'), '<!doctype html><title>Missing</title>');
  fs.writeFileSync(path.join(staticDir, 'apply.html'), '<!doctype html><title>Apply</title>');
  fs.writeFileSync(path.join(staticDir, '_headers'), '/*.html\n  Cache-Control: x\n/*\n  X-Test-Header: yes\n  X-Frame-Options: SAMEORIGIN\n');
  child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dataDir, STATIC_DIR: staticDir, ADMIN_TOKEN: TOKEN, TRUST_PROXY: '', RATE_LIMIT_MAX: '1000',
    // The abuse limits have their own tests (guards.test.js). These tests reuse one address and a reserved domain, so switch the limits off here.
    EMAIL_DNS_CHECK: 'off', POW: 'off', GLOBAL_PER_MINUTE_MAX: '100000', GLOBAL_PER_HOUR_MAX: '100000', DOMAIN_HOURLY_MAX: '100000', IP_HOURLY_MAX: '100000', USER_HOURLY_MAX: '100000', DAILY_ENQUIRY_MAX: '100000', DAILY_OUTBOUND_MAX: '100000' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
after(() => { child.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(staticDir, { recursive: true, force: true }); });

test('health check', async () => assert.equal((await fetch(`${BASE}/api/health`)).status, 200));

test('a valid enquiry is saved with a tidy +233 number', async () => {
  const r = await post(good); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true });
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'enquiries.jsonl'), 'utf8').trim().split('\n').pop());
  assert.equal(saved.phone, '+233244152039'); assert.equal(saved.whatsapp, '+233244152039'); assert.equal(saved.email, 'kofi@example.com');
});

test('missing or bad fields are rejected', async () => {
  for (const [field, bad] of [['first', ''], ['last', ''], ['email', 'nope'], ['phone', '12'], ['programme', '']]) {
    const r = await post({ ...good, [field]: bad }); assert.equal(r.status, 400, field);
  }
});

test('Kids enquiries need the child\'s first name and age, and store them', async () => {
  const kids = { ...good, programme: 'OpenNerd Coding - Kids' };
  assert.equal((await post(kids)).status, 400);
  assert.equal((await post({ ...kids, child_first: 'Efua' })).status, 400);
  assert.equal((await post({ ...kids, child_first: 'Efua', child_age: '10' })).status, 200);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'enquiries.jsonl'), 'utf8').trim().split('\n').pop());
  assert.equal(saved.childFirst, 'Efua'); assert.equal(saved.childAge, '10');
  // the Kids programme is for ages 8-14: anything else is rejected, the limits themselves are accepted
  for (const age of ['3', '7', '15', '99']) assert.equal((await post({ ...kids, email: `age${age}@example.com`, child_first: 'Efua', child_age: age })).status, 400, `age ${age} should be rejected`);
  for (const age of ['8', '14']) assert.equal((await post({ ...kids, email: `age${age}@example.com`, child_first: 'Efua', child_age: age })).status, 200, `age ${age} should be accepted`);
});

test('WhatsApp number is required when it is not the same as the phone', async () => {
  assert.equal((await post({ ...good, wa_same: undefined })).status, 400);
  assert.equal((await post({ ...good, wa_same: undefined, whatsapp: '0201234567' })).status, 200);
});

test('the hidden bot field is accepted silently and nothing is saved', async () => {
  const before = fs.readFileSync(path.join(dataDir, 'enquiries.jsonl'), 'utf8');
  const r = await post({ ...good, website: 'http://spam.example' }); assert.equal(r.status, 200);
  assert.equal(fs.readFileSync(path.join(dataDir, 'enquiries.jsonl'), 'utf8'), before);
});

test('oversized and malformed bodies get a clear error', async () => {
  assert.equal((await post('x'.repeat(40000))).status, 413);
  assert.equal((await post('{not json')).status, 400);
});

test('admin needs the token (Bearer or Basic), never a URL token', async () => {
  assert.equal((await fetch(`${BASE}/admin/enquiries`)).status, 401);
  assert.equal((await fetch(`${BASE}/admin/enquiries?token=${TOKEN}`)).status, 401);
  const basic = await fetch(`${BASE}/admin/enquiries`, { headers: { Authorization: 'Basic ' + Buffer.from('admin:' + TOKEN).toString('base64') } });
  assert.equal(basic.status, 200);
  const r = await fetch(`${BASE}/admin/enquiries?format=csv`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/csv/); assert.match(await r.text(), /Kofi/);
});

test('pages are served with the shared headers, and private files are not served', async () => {
  const home = await fetch(`${BASE}/`); assert.equal(home.status, 200); assert.equal(home.headers.get('x-test-header'), 'yes');
  assert.equal((await fetch(`${BASE}/apply`)).status, 200);                    // clean URL
  assert.equal((await fetch(`${BASE}/_headers`)).status, 404);
  assert.equal((await fetch(`${BASE}/nope`)).status, 404);
  assert.equal((await fetch(`${BASE}/..%2f..%2fserver.js`)).status === 200, false);
  const redirect = await fetch(`${BASE}/index.html`, { redirect: 'manual' }); assert.equal(redirect.status, 301);
});

test('pages are compressed and cached with an ETag', async () => {
  const r = await fetch(`${BASE}/`, { headers: { 'Accept-Encoding': 'gzip' } }); assert.equal(r.headers.get('content-encoding'), 'gzip');
  const tag = r.headers.get('etag'); assert.ok(tag);
  assert.equal((await fetch(`${BASE}/`, { headers: { 'If-None-Match': tag } })).status, 304);
});
