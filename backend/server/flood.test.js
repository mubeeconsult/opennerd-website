// Tests for flood protection that does not depend on who the sender claims to be:
// proof of work, site-wide pacing, quarantine. Run: npm test   (Node 18+, no dependencies, no network)
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const G = require('./guards');
const powClient = require('../../src/js/pow.js');   // the same solver the website uses

const T0 = Date.UTC(2026, 0, 15, 12, 0, 0);
const clock = () => { let t = T0; const now = () => t; now.advance = (ms) => { t += ms; }; return now; };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const solve = (ch) => powClient.make(ch.token + ':', ch.bits)(30000);

// ================================================================ unit: proof of work

test('pow: a solved challenge is accepted once, and only once', () => {
  const now = clock(), pow = G.createPow({ secret: 's', baseBits: 8, minAgeMs: 3000, now });
  const ch = pow.issue(); const nonce = solve(ch);
  now.advance(3000);
  assert.deepEqual(pow.verify(ch.token, nonce), { ok: true });
  assert.equal(pow.verify(ch.token, nonce).error, 'pow_replayed');
});

test('pow: too early, too late, forged, edited, wrong answer and missing answer are all refused', () => {
  const now = clock(), pow = G.createPow({ secret: 's', baseBits: 8, minAgeMs: 3000, ttlMs: 60000, now });
  const ch = pow.issue(), nonce = solve(ch);
  assert.equal(pow.verify(ch.token, nonce).error, 'pow_too_fast');                    // a form cannot be filled in and sent instantly
  now.advance(3000);
  const parts = ch.token.split('.');
  assert.equal(pow.verify(`${parts[0]}.1.${parts[2]}.${parts[3]}`, nonce).error, 'pow_invalid');   // lowering the difficulty breaks the signature
  assert.equal(G.createPow({ secret: 'other', baseBits: 8, minAgeMs: 0, now }).verify(ch.token, nonce).error, 'pow_invalid');   // signed by someone else
  let wrong = 0; while (G.leadingZeroBits(crypto.createHash('sha256').update(`${ch.token}:${wrong}`).digest()) >= 8) wrong++;
  assert.equal(pow.verify(ch.token, String(wrong)).error, 'pow_invalid');
  assert.equal(pow.verify('', '').error, 'pow_missing');
  assert.equal(pow.verify(ch.token, 'abc').error, 'pow_missing');
  now.advance(61000);
  assert.equal(pow.verify(ch.token, nonce).error, 'pow_expired');                     // solutions cannot be stockpiled
});

test('pow: it gets harder as traffic and the daily fill rise, and old easy challenges stop working', () => {
  const now = clock(); let busy = 0, fill = 0;
  const pow = G.createPow({ secret: 's', baseBits: 8, maxBits: 14, minAgeMs: 0, baseline: 10, pressure: () => busy, fill: () => fill, now });
  assert.equal(pow.bits(), 8);
  busy = 10; assert.equal(pow.bits(), 8);              // normal traffic: no extra work
  busy = 20; assert.equal(pow.bits(), 9);              // double: one more bit (twice the work)
  busy = 80; assert.equal(pow.bits(), 11);
  fill = 0.5; assert.equal(pow.bits(), 12);
  fill = 0.85; assert.equal(pow.bits(), 13);
  busy = 100000; assert.equal(pow.bits(), 14);         // capped, so a flood cannot make the form unusable for real visitors
  busy = 0; fill = 0;
  const easy = pow.issue(), nonce = solve(easy);
  busy = 80;                                            // an attack starts after the easy challenge was handed out
  assert.equal(pow.verify(easy.token, nonce).error, 'pow_weak');
  const hard = pow.issue();
  assert.equal(hard.bits, 11); assert.deepEqual(pow.verify(hard.token, solve(hard)), { ok: true });
});

test('pow: the solver in the browser and the server agree, including long challenges and rollovers of the counter', () => {
  const pow = G.createPow({ secret: 's', baseBits: 12, minAgeMs: 0 });
  for (let i = 0; i < 5; i++) { const ch = pow.issue(); assert.deepEqual(pow.verify(ch.token, solve(ch)), { ok: true }); }
});

// ================================================================ unit: meter, ledger, assess

test('rate meter: counts the last window and forgets older events', () => {
  const now = clock(), m = G.createRateMeter({ windowMs: 60000, slices: 12, now });
  for (let i = 0; i < 5; i++) m.hit();
  assert.equal(m.count(), 5);
  now.advance(30000); m.hit(); assert.equal(m.count(), 6);
  now.advance(31000); assert.equal(m.count(), 1);
  now.advance(60000); assert.equal(m.count(), 0);
});

test('ledger: quarantined enquiries have their own ceiling and never use up a daily slot', () => {
  const now = clock(), file = path.join(tmp('led-'), 'u.json'), quiet = { error() {}, warn() {}, log() {} };
  const l = G.createDailyLedger({ file, now, log: quiet });
  assert.ok(l.takeQuarantine(2)); assert.ok(l.takeQuarantine(2)); assert.equal(l.takeQuarantine(2), false);
  assert.equal(l.usage().enquiries, 0); assert.equal(l.usage().quarantined, 2); assert.equal(l.fill(10), 0);
  assert.ok(l.takeEnquiry(10)); assert.equal(l.fill(10), 0.1);
  assert.equal(G.createDailyLedger({ file, now, log: quiet }).usage().quarantined, 2, 'survives a restart');
  l.releaseQuarantine(); assert.equal(l.usage().quarantined, 1);
  now.advance(13 * 3600e3); assert.equal(l.usage().quarantined, 0);                     // new UTC day
});

test('assess: made-up looking data is flagged, ordinary applicants are not', () => {
  const ok = { first: 'Ama', last: 'Owusu-Ansah', email: 'ama.owusu@gmail.com', phone: '+233244152039', landing: '/', referrer: '' };
  assert.deepEqual(G.assess(ok), { strong: [], weak: [] });
  assert.deepEqual(G.assess({ ...ok, first: "Nana Yaa", last: "O'Brien" }).strong, []);
  assert.deepEqual(G.assess({ ...ok, email: 'x@mailinator.com' }).strong, ['disposable_email']);
  assert.deepEqual(G.assess({ ...ok, email: 'x@my-own-throwaway.io' }, { extraDisposable: ['my-own-throwaway.io'] }).strong, ['disposable_email']);
  for (const phone of ['+233111111111', '+233212121212', '+233201234567', '+233987654321', '+23324415203', '+2332441520399']) assert.ok(G.assess({ ...ok, phone }).strong.includes('fake_phone'), phone);
  for (const first of ['Bot123', 'aaaaa', 'http://spam.xyz', '12345', 'a@b']) assert.ok(G.assess({ ...ok, first }).strong.includes('fake_name'), first);
  assert.deepEqual(G.assess({ ...ok, email: 'xkqjzhwpbt@foo.com' }).weak, ['random_email']);
  assert.deepEqual(G.assess({ ...ok, landing: '', referrer: '' }).weak, ['no_landing']);
});

// ================================================================ end to end: a bot that rotates IPs and invents emails and phones

const TOKEN = 'test-token-0123456789';
async function startServer(env = {}) {
  const port = 5200 + Math.floor(Math.random() * 700), base = `http://127.0.0.1:${port}`, dataDir = tmp('flood-data-');
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: port, DATA_DIR: dataDir, STATIC_DIR: tmp('flood-static-'), ADMIN_TOKEN: TOKEN, TRUST_PROXY: '1', RATE_LIMIT_MAX: '100000', IP_HOURLY_MAX: '100000',
      USER_HOURLY_MAX: '100000', DAILY_OUTBOUND_MAX: '100000', EMAIL_DNS_CHECK: 'off', POW_BITS: '8', POW_MAX_BITS: '12', POW_MIN_AGE_SEC: '0', ...env }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 100)); }
  const saved = () => (fs.existsSync(path.join(dataDir, 'enquiries.jsonl')) ? fs.readFileSync(path.join(dataDir, 'enquiries.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const challenge = async (ip) => (await fetch(base + '/api/challenge', { headers: { 'X-Forwarded-For': ip } })).json();
  const post = (body, ip = '198.51.100.1') => fetch(base + '/api/enquiries', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
  const postSolved = async (body, ip) => { const ch = await challenge(ip); return post({ ...body, pow_token: ch.token, pow_nonce: solve(ch) }, ip); };
  const usage = async () => (await (await fetch(base + '/admin/enquiries?tier=all', { headers: { Authorization: 'Bearer ' + TOKEN } })).json());
  return { base, post, postSolved, challenge, saved, usage, stop: () => new Promise((r) => { child.once('exit', r); child.kill(); }) };
}
let n = 0;
// a different "person" every time: new email, new phone, but a form that looks genuine (it says which page the visitor came from)
const fresh = (over = {}) => { n++; return { first: 'Kofi', last: 'Mensah', email: `applicant${n}@goodmail${n % 7}.com`, cc: '+233', phone: '0244' + String(100000 + n * 7919).slice(-6).padStart(6, '3'), wa_same: 'on', programme: 'Software Engineering', landing: '/', ...over }; };

test('flood: with no proof of work, every request is refused however many IPs, emails and phones it invents', async () => {
  const s = await startServer();
  try {
    for (let i = 0; i < 20; i++) {
      const r = await s.post(fresh(), `203.0.113.${i + 1}`);                     // a new IP every time
      assert.equal(r.status, 400); assert.equal((await r.json()).error, 'pow_missing');
    }
    assert.equal(s.saved().length, 0);
  } finally { await s.stop(); }
});

test('flood: a solved challenge works once; replaying it, forging one, or sending it too early fails', async () => {
  const s = await startServer({ POW_MIN_AGE_SEC: '2' });
  try {
    const ch = await s.challenge('203.0.113.9'), nonce = solve(ch);
    let r = await s.post({ ...fresh(), pow_token: ch.token, pow_nonce: nonce });
    assert.equal((await r.json()).error, 'pow_too_fast');
    await new Promise((res) => setTimeout(res, 2100));
    r = await s.post({ ...fresh(), pow_token: ch.token, pow_nonce: nonce }); assert.equal(r.status, 200);
    r = await s.post({ ...fresh(), pow_token: ch.token, pow_nonce: nonce }); assert.equal((await r.json()).error, 'pow_replayed');
    r = await s.post({ ...fresh(), pow_token: ch.token.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')), pow_nonce: nonce }); assert.equal((await r.json()).error, 'pow_invalid');
    assert.equal(s.saved().length, 1);
  } finally { await s.stop(); }
});

test('flood: a rotating-IP bot with real-looking fresh data cannot take more than the site-wide pace; the rest is set aside, and a real applicant is still saved', async () => {
  const hook = [];
  const srv = require('node:http').createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { hook.push(JSON.parse(b)); res.end('ok'); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const s = await startServer({ DAILY_ENQUIRY_MAX: '1000', GLOBAL_PER_MINUTE_MAX: '5', GLOBAL_PER_HOUR_MAX: '100', DOMAIN_HOURLY_MAX: '100000', NOTIFY_WEBHOOK_URL: `http://127.0.0.1:${srv.address().port}/hook` });
  try {
    for (let i = 0; i < 40; i++) assert.equal((await s.postSolved(fresh(), `192.0.2.${i + 1}`)).status, 200, 'the bot is told thanks, so it cannot tell it is being set aside');
    const all = s.saved(), accepted = all.filter((r) => r.tier === 'accepted');
    assert.equal(all.length, 40); assert.equal(accepted.length, 5, 'only the site-wide pace gets through');
    assert.ok(all.filter((r) => r.tier === 'quarantine').every((r) => r.flags.includes('site_busy')));
    const u = await s.usage(); assert.equal(u.usage.enquiries, 5, 'the daily slots used: 5 of 1000'); assert.equal(u.usage.quarantined, 35); assert.deepEqual(u.counts, { accepted: 5, quarantine: 35 });
    assert.equal(u.count, 40, 'tier=all shows everything');
    const q = await (await fetch(s.base + '/admin/enquiries?tier=quarantine', { headers: { Authorization: 'Bearer ' + TOKEN } })).json(); assert.equal(q.count, 35);
    const def = await (await fetch(s.base + '/admin/enquiries', { headers: { Authorization: 'Bearer ' + TOKEN } })).json(); assert.equal(def.count, 5, 'the default staff view only lists accepted enquiries');
    await new Promise((r) => setTimeout(r, 200)); assert.equal(hook.length, 5, 'staff are only pinged for accepted enquiries');
  } finally { await s.stop(); srv.close(); }
});

test('flood: obviously invented data never takes a slot, even when the site is quiet', async () => {
  const s = await startServer();
  try {
    const bad = [{ email: 'a1@mailinator.com' }, { phone: '0201234567' }, { first: 'Bot7788' }, { phone: '0200000000' }];
    for (const over of bad) assert.equal((await s.postSolved(fresh(over), '198.51.100.20')).status, 200);
    assert.equal((await s.postSolved(fresh({ landing: '' }), '198.51.100.20')).status, 200);   // one weak signal alone is fine
    const all = s.saved();
    assert.deepEqual(all.map((r) => r.tier), ['quarantine', 'quarantine', 'quarantine', 'quarantine', 'accepted']);
    assert.deepEqual(all.slice(0, 4).map((r) => r.flags), ['disposable_email', 'fake_phone', 'fake_name', 'fake_phone']);
  } finally { await s.stop(); }
});

test('flood: one attacker-owned email domain with endless addresses is set aside after a few, but Gmail-style providers are not', async () => {
  const s = await startServer({ DOMAIN_HOURLY_MAX: '3' });
  try {
    for (let i = 0; i < 6; i++) await s.postSolved(fresh({ email: `user${i}x@my-own-domain.net` }), '198.51.100.30');
    for (let i = 0; i < 6; i++) await s.postSolved(fresh({ email: `person${i}y@gmail.com` }), '198.51.100.31');
    const all = s.saved();
    assert.deepEqual(all.slice(0, 6).map((r) => r.tier), ['accepted', 'accepted', 'accepted', 'quarantine', 'quarantine', 'quarantine']);
    assert.ok(all.slice(3, 6).every((r) => r.flags.includes('domain_burst')));
    assert.ok(all.slice(6).every((r) => r.tier === 'accepted'));
  } finally { await s.stop(); }
});

test('flood: the challenge gets harder as submissions pile up, up to the ceiling', async () => {
  const s = await startServer({ POW_BITS: '6', POW_MAX_BITS: '10', GLOBAL_PER_MINUTE_MAX: '100000', GLOBAL_PER_HOUR_MAX: '100000' });
  try {
    assert.equal((await s.challenge('198.51.100.40')).bits, 6);
    for (let i = 0; i < 90; i++) await s.postSolved(fresh(), `198.51.100.${50 + (i % 100)}`);
    const bits = (await s.challenge('198.51.100.41')).bits;
    assert.ok(bits > 6 && bits <= 10, `difficulty went up under load: ${bits}`);
  } finally { await s.stop(); }
});

test('flood: with POW=off the old behaviour is unchanged, and the form is told there is nothing to solve', async () => {
  const s = await startServer({ POW: 'off' });
  try {
    assert.deepEqual(await s.challenge('198.51.100.60'), { ok: true, disabled: true });
    assert.equal((await s.post(fresh())).status, 200);
  } finally { await s.stop(); }
});
