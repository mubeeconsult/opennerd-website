// Tests for the abuse / cost protections. Run: npm test   (Node 18+, no dependencies, no real network or DNS)
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const dgram = require('node:dgram');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const G = require('./guards');

const T0 = Date.UTC(2026, 0, 15, 12, 0, 0);
const clock = () => { let t = T0; const now = () => t; now.advance = (ms) => { t += ms; }; return now; };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const quiet = { error() {}, warn() {}, log() {} };

// ================================================================ unit: keys

test('ipKey: IPv6 visitors are counted per /64, IPv4-mapped addresses as IPv4', () => {
  assert.equal(G.ipKey('203.0.113.7'), '203.0.113.7');
  assert.equal(G.ipKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(G.ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), G.ipKey('2001:DB8:1:2::1'));      // same /64 = same visitor
  assert.notEqual(G.ipKey('2001:db8:1:2::1'), G.ipKey('2001:db8:1:3::1'));                     // different /64
  assert.equal(G.ipKey('fe80::1%eth0'), G.ipKey('fe80::2'));
  assert.equal(G.ipKey(undefined), '?');
});

test('emailKey: +tags, Gmail dots and googlemail.com cannot be used to dodge the limits', () => {
  assert.equal(G.emailKey('Ko.fi+promo@GoogleMail.com'), 'kofi@gmail.com');
  assert.equal(G.emailKey('kofi@gmail.com'), 'kofi@gmail.com');
  assert.equal(G.emailKey('a+b@corp.com'), 'a@corp.com');
  assert.equal(G.emailKey('first.last@corp.com'), 'first.last@corp.com');   // dots only matter for Gmail
});

// ================================================================ unit: rate limiter

test('window limiter: allows max, then blocks with a Retry-After, then recovers', () => {
  const now = clock(), l = G.createWindowLimiter({ max: 2, windowMs: 1000, now });
  for (let i = 0; i < 2; i++) { assert.equal(l.check('k').allowed, true); l.record('k'); now.advance(100); }
  const r = l.check('k'); assert.equal(r.allowed, false); assert.equal(r.retryAfterSec, 1);
  assert.equal(l.check('other').allowed, true);                         // keys are independent
  now.advance(1000); assert.equal(l.check('k').allowed, true);          // window slid past the first hits
});

test('consume(): counts against every limiter only if ALL allow it (no phantom hits)', () => {
  const A = G.createWindowLimiter({ max: 1, windowMs: 1000 }), B = G.createWindowLimiter({ max: 2, windowMs: 1000 });
  assert.equal(G.consume([[A, 'x'], [B, 'x']]).allowed, true);
  assert.equal(G.consume([[A, 'x'], [B, 'x']]).allowed, false);         // A refuses ...
  assert.equal(B.check('x').allowed, true);                             // ... and B was NOT charged for the refused request
  B.record('x'); assert.equal(B.check('x').allowed, false);
});

test('window limiter: memory stays bounded under a flood of distinct keys', () => {
  const l = G.createWindowLimiter({ max: 1, windowMs: 60000, maxKeys: 3 });
  for (let i = 0; i < 50; i++) l.record('k' + i);
  assert.ok(l.size() <= 3);
});

// ================================================================ unit: daily ledger (the hard stop)

test('ledger: spending cap is a hard stop with exact money maths, and survives a restart', () => {
  const file = path.join(tmp('led-'), 'u.json'), now = clock();
  const caps = { capUsd: 0.3, maxActions: 100 };
  let l = G.createDailyLedger({ file, now, log: quiet });
  for (let i = 0; i < 3; i++) assert.equal(l.chargeOutbound({ costUsd: 0.1, ...caps }).ok, true, 'charge ' + i);   // 3 x $0.10 = exactly $0.30
  assert.deepEqual(l.chargeOutbound({ costUsd: 0.1, ...caps }), { ok: false, reason: 'spend_cap' });
  l = G.createDailyLedger({ file, now, log: quiet });                    // "restart the server"
  assert.equal(l.chargeOutbound({ costUsd: 0, ...caps }).ok, false, 'a restart must not reset the cap, not even for a free action');
  assert.equal(l.usage().spentUsd, 0.3);
});

test('ledger: action-count cap, zero cap = off switch, and the cap resets at 00:00 UTC', () => {
  const file = path.join(tmp('led-'), 'u.json'), now = clock(), l = G.createDailyLedger({ file, now, log: quiet });
  assert.equal(l.chargeOutbound({ costUsd: 0, capUsd: 5, maxActions: 2 }).ok, true);
  assert.equal(l.chargeOutbound({ costUsd: 0, capUsd: 5, maxActions: 2 }).ok, true);
  assert.equal(l.chargeOutbound({ costUsd: 0, capUsd: 5, maxActions: 2 }).reason, 'max_actions');
  assert.equal(l.chargeOutbound({ costUsd: 0, capUsd: 0, maxActions: 99 }).ok, false, 'a $0 cap switches outbound off');
  assert.equal(l.secondsUntilReset(), 12 * 3600);
  now.advance(12 * 3600 * 1000);                                         // midnight UTC
  assert.equal(l.chargeOutbound({ costUsd: 0, capUsd: 5, maxActions: 2 }).ok, true);
  assert.equal(l.usage().outbound, 1);
});

test('ledger: daily enquiry ceiling can be released when a save fails', () => {
  const l = G.createDailyLedger({ file: path.join(tmp('led-'), 'u.json'), now: clock(), log: quiet });
  assert.equal(l.takeEnquiry(2), true); assert.equal(l.takeEnquiry(2), true); assert.equal(l.takeEnquiry(2), false);
  l.releaseEnquiry(); assert.equal(l.takeEnquiry(2), true);
});

test('ledger: an unreadable usage file pauses outbound actions (fails safe) but never blocks enquiries', () => {
  const file = path.join(tmp('led-'), 'u.json'); fs.writeFileSync(file, '{not json');
  const now = clock(), l = G.createDailyLedger({ file, now, log: quiet });
  assert.equal(l.chargeOutbound({ costUsd: 0, capUsd: 5, maxActions: 9 }).reason, 'locked');
  assert.equal(l.takeEnquiry(10), true);
  now.advance(24 * 3600 * 1000);
  assert.equal(l.chargeOutbound({ costUsd: 0, capUsd: 5, maxActions: 9 }).ok, true);
});

// ================================================================ unit: the outbound gate

test('outbound gate: same address at most once per 10 minutes; a suppressed repeat costs nothing', async () => {
  const now = clock(), ledger = G.createDailyLedger({ file: path.join(tmp('gate-'), 'u.json'), now, log: quiet });
  const gate = G.createOutbound({ ledger, caps: { dailyUsd: 100, dailyActions: 100 }, costs: { email: 0.5 }, now });
  let sent = 0; const run = async () => { sent++; };
  assert.equal((await gate.attempt({ kind: 'email', recipient: 'a@x.com', run })).sent, true);
  now.advance(9 * 60 * 1000 + 59 * 1000);
  assert.equal((await gate.attempt({ kind: 'email', recipient: 'A@x.com', run })).reason, 'cooldown');   // 9m59s later, any capitalisation
  assert.equal(ledger.usage().spentUsd, 0.5, 'the blocked repeat must not be charged');
  assert.equal((await gate.attempt({ kind: 'email', recipient: 'b@x.com', run })).sent, true);           // other addresses unaffected
  now.advance(2000);                                                                                      // now > 10 minutes after the first
  assert.equal((await gate.attempt({ kind: 'email', recipient: 'a@x.com', run })).sent, true);
  assert.equal(sent, 3);
});

test('outbound gate: daily spending cap hard-stops, and the action is never run once refused', async () => {
  const ledger = G.createDailyLedger({ file: path.join(tmp('gate-'), 'u.json'), now: clock(), log: quiet });
  const gate = G.createOutbound({ ledger, caps: { dailyUsd: 1, dailyActions: 100 }, costs: { sms: 0.5 }, now: clock() });
  let ran = 0; const run = async () => { ran++; };
  assert.equal((await gate.attempt({ kind: 'sms', recipient: '+1', run })).sent, true);
  assert.equal((await gate.attempt({ kind: 'sms', recipient: '+2', run })).sent, true);
  assert.equal((await gate.attempt({ kind: 'sms', recipient: '+3', run })).reason, 'spend_cap');
  assert.equal(ran, 2);
});

test('outbound gate: an unpriced channel is refused, a failed send still counts, simultaneous repeats send once', async () => {
  const now = clock(), ledger = G.createDailyLedger({ file: path.join(tmp('gate-'), 'u.json'), now, log: quiet });
  const gate = G.createOutbound({ ledger, caps: { dailyUsd: 10, dailyActions: 10 }, costs: { api: 1 }, now });
  await assert.rejects(gate.attempt({ kind: 'fax', recipient: 'x', run: async () => {} }), /no price/);
  const failed = await gate.attempt({ kind: 'api', recipient: 'f@x.com', run: async () => { throw new Error('boom'); } });
  assert.equal(failed.reason, 'error'); assert.equal(ledger.usage().spentUsd, 1);
  assert.equal((await gate.attempt({ kind: 'api', recipient: 'f@x.com', run: async () => {} })).reason, 'cooldown');
  let runs = 0; const slow = async () => { runs++; await new Promise((r) => setTimeout(r, 30)); };
  const both = await Promise.all([1, 2].map(() => gate.attempt({ kind: 'api', recipient: 's@x.com', run: slow })));
  assert.equal(runs, 1); assert.deepEqual(both.map((r) => r.sent).sort(), [false, true]);
});

// ================================================================ unit: email domain check

const dnsErr = (code) => Object.assign(new Error(code), { code });
function stubResolver(zones, calls = { n: 0 }) {
  const z = (d) => { calls.n++; calls.last = d; const v = zones[d]; if (!v) throw dnsErr('ENOTFOUND'); if (v === 'servfail') throw dnsErr('ESERVFAIL'); return v; };
  return {
    calls,
    resolveMx: async (d) => { const v = z(d); if (!v.mx) throw dnsErr('ENODATA'); return v.mx; },
    resolve4: async (d) => { const v = z(d); if (!v.a) throw dnsErr('ENODATA'); return v.a; },
    resolve6: async () => { throw dnsErr('ENODATA'); },
  };
}

test('email domain: real, A-only and null-MX domains', async () => {
  const resolver = stubResolver({ 'good.com': { mx: [{ exchange: 'mx.good.com', priority: 10 }] }, 'aonly.com': { a: ['1.2.3.4'] }, 'nullmx.com': { mx: [{ exchange: '', priority: 0 }] } });
  const c = G.createEmailDomainChecker({ resolver });
  assert.deepEqual(await c.check('a@good.com'), { ok: true });
  assert.deepEqual(await c.check('a@aonly.com'), { ok: true });                          // no MX: falls back to the domain's address
  assert.deepEqual(await c.check('a@nullmx.com'), { ok: false, reason: 'no_mail' });     // domain publishes "no mail here"
  assert.deepEqual(await c.check('a@ghost.com'), { ok: false, reason: 'no_domain' });    // does not exist
  assert.equal((await c.check('a@good.com.')).ok, true, 'trailing dot');
});

test('email domain: bad syntax and reserved names are refused without any DNS lookup', async () => {
  const resolver = stubResolver({}); const c = G.createEmailDomainChecker({ resolver });
  for (const e of ['a@nodot', 'a@-bad.com', 'a@bad-.com', 'a@123.456', 'a@exa mple.com', 'a@', 'a@a..com', 'a@' + 'x'.repeat(64) + '.com']) assert.equal((await c.check(e)).ok, false, e);
  for (const e of ['a@example.com', 'a@x.test', 'a@something.invalid', 'a@box.localhost', 'a@printer.local']) assert.equal((await c.check(e)).reason, 'reserved', e);
  assert.equal(resolver.calls.n, 0);
});

test('email domain: DNS trouble lets the address through (never locks out real people) and is not remembered', async () => {
  const resolver = stubResolver({ 'flaky.com': 'servfail' });
  const c = G.createEmailDomainChecker({ resolver });
  assert.deepEqual(await c.check('a@flaky.com'), { ok: true, unverified: true });
  const before = resolver.calls.n; await c.check('a@flaky.com'); assert.ok(resolver.calls.n > before, 'asked again');
  const hang = { resolveMx: () => new Promise(() => {}), resolve4: () => new Promise(() => {}), resolve6: () => new Promise(() => {}) };   // DNS that never answers
  assert.equal((await G.createEmailDomainChecker({ resolver: hang, timeoutMs: 40 }).check('a@slow.com')).unverified, true);
});

test('email domain: answers are cached, and simultaneous checks share one lookup', async () => {
  const resolver = stubResolver({ 'good.com': { mx: [{ exchange: 'mx.good.com', priority: 1 }] } });
  const c = G.createEmailDomainChecker({ resolver });
  await Promise.all([1, 2, 3, 4, 5].map(() => c.check('a@good.com')));
  await c.check('b@good.com');
  assert.equal(resolver.calls.n, 1);
  const idn = stubResolver({ 'xn--bcher-kva.de': { a: ['1.1.1.1'] } });
  assert.equal((await G.createEmailDomainChecker({ resolver: idn }).check('a@bücher.de')).ok, true);   // international domains are looked up in their ASCII form
});

// ================================================================ end to end: the real server

function dnsServer(zones) {     // a tiny DNS server so the tests need no internet
  const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
  const name = (h) => Buffer.concat([...String(h).split('.').filter(Boolean).map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
  const rr = (type, rdata) => Buffer.concat([Buffer.from([0xc0, 0x0c]), u16(type), u16(1), Buffer.from([0, 0, 0, 60]), u16(rdata.length), rdata]);
  const sock = dgram.createSocket('udp4');
  sock.on('message', (msg, rinfo) => {
    let i = 12; const labels = [];
    while (msg[i] !== 0) { labels.push(msg.toString('ascii', i + 1, i + 1 + msg[i])); i += msg[i] + 1; }
    const qname = labels.join('.').toLowerCase(), qtype = msg.readUInt16BE(i + 1), qEnd = i + 5, zone = zones[qname];
    let rcode = 0, answers = [];
    if (!zone) rcode = 3;                                                                              // NXDOMAIN
    else if (qtype === 15 && zone.mx) answers = zone.mx.map(([pref, host]) => rr(15, Buffer.concat([u16(pref), name(host)])));
    else if (qtype === 1 && zone.a) answers = zone.a.map((ip) => rr(1, Buffer.from(ip.split('.').map(Number))));
    const head = Buffer.alloc(12); msg.copy(head, 0, 0, 2); head.writeUInt16BE(0x8180 | rcode, 2); head.writeUInt16BE(1, 4); head.writeUInt16BE(answers.length, 6);
    sock.send(Buffer.concat([head, msg.subarray(12, qEnd), ...answers]), rinfo.port, rinfo.address);
  });
  return new Promise((res) => sock.bind(0, '127.0.0.1', () => res({ port: sock.address().port, close: () => sock.close() })));
}

function webhookReceiver() {
  const bodies = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { bodies.push(JSON.parse(b)); res.end('ok'); }); });
  return new Promise((res) => srv.listen(0, '127.0.0.1', () => res({ bodies, url: `http://127.0.0.1:${srv.address().port}/hook`, close: () => srv.close() })));
}

const TOKEN = 'test-token-0123456789';
let seq = 0;
const phoneN = () => '0244' + String(++seq).padStart(6, '0');
const person = (over = {}) => ({ first: 'Kofi', last: 'Mensah', email: `p${++seq}@goodmail.com`, cc: '+233', phone: phoneN(), wa_same: 'on', programme: 'Software Engineering', ...over });

async function startServer(env = {}, dataDir = tmp('guard-data-')) {
  const port = 4200 + Math.floor(Math.random() * 700), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: port, DATA_DIR: dataDir, STATIC_DIR: tmp('guard-static-'), ADMIN_TOKEN: TOKEN, TRUST_PROXY: '', RATE_LIMIT_MAX: '1000', IP_HOURLY_MAX: '1000', USER_HOURLY_MAX: '1000',
      DAILY_ENQUIRY_MAX: '1000', DAILY_OUTBOUND_MAX: '1000', EMAIL_DNS_CHECK: 'off', POW: 'off', GLOBAL_PER_MINUTE_MAX: '100000', GLOBAL_PER_HOUR_MAX: '100000', DOMAIN_HOURLY_MAX: '100000', ...env }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 100)); }
  const post = (body, headers = {}) => fetch(base + '/api/enquiries', { method: 'POST', headers: { 'Content-Type': 'text/plain', ...headers }, body: JSON.stringify(body) });
  const saved = () => (fs.existsSync(path.join(dataDir, 'enquiries.jsonl')) ? fs.readFileSync(path.join(dataDir, 'enquiries.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const usage = async () => (await (await fetch(base + '/admin/enquiries', { headers: { Authorization: 'Bearer ' + TOKEN } })).json()).usage;
  return { base, post, saved, usage, dataDir, stop: () => new Promise((r) => { child.once('exit', r); child.kill(); }) };
}
const waitFor = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return fn(); };

test('server: an email whose domain does not exist is rejected; real, A-only domains pass; null-MX and placeholder domains are refused', async () => {
  const dns = await dnsServer({ 'goodmail.com': { mx: [[10, 'mx.goodmail.com']] }, 'aonly.net': { a: ['10.0.0.1'] }, 'nullmx.org': { mx: [[0, '']] } });
  const s = await startServer({ EMAIL_DNS_CHECK: 'on', DNS_SERVERS: `127.0.0.1:${dns.port}`, DNS_TIMEOUT_MS: '1500' });
  try {
    const expect = async (email, status, error) => { const r = await s.post(person({ email })); assert.equal(r.status, status, email); if (error) assert.equal((await r.json()).error, error, email); };
    await expect('real@goodmail.com', 200);
    await expect('a@aonly.net', 200);
    await expect('typo@gmial-doesnt-exist.com', 400, 'email_domain');
    await expect('x@nullmx.org', 400, 'email_domain');
    await expect('kofi@example.com', 400, 'email_domain');       // the form's own placeholder
    await expect('not-an-email', 400, 'email');                  // plain format errors keep their old code
    assert.deepEqual(s.saved().map((r) => r.email), ['real@goodmail.com', 'a@aonly.net'], 'rejected addresses were not stored');
  } finally { await s.stop(); dns.close(); }
});

test('server: if DNS itself is down, applicants are NOT locked out', async () => {
  const s = await startServer({ EMAIL_DNS_CHECK: 'on', DNS_SERVERS: '127.0.0.1:9', DNS_TIMEOUT_MS: '400' });   // nothing listens on port 9
  try { assert.equal((await s.post(person())).status, 200); assert.equal(s.saved().length, 1); } finally { await s.stop(); }
});

test('server: per person, one email address (however it is spelled) or one phone number gets 3 per hour', async () => {
  const s = await startServer({ USER_HOURLY_MAX: '3' });
  try {
    const phone = phoneN();
    for (const email of ['kofi@gmail.com', 'ko.fi@gmail.com', 'Kofi+a@googlemail.com']) assert.equal((await s.post(person({ email, phone: phoneN() }))).status, 200, email);
    const r = await s.post(person({ email: 'kofi+b@gmail.com', phone: phoneN() }));
    assert.equal(r.status, 429); assert.equal((await r.json()).error, 'user_limited');
    assert.ok(Number(r.headers.get('retry-after')) > 0, 'Retry-After tells the visitor when to try again');
    for (let i = 0; i < 3; i++) assert.equal((await s.post(person({ phone }))).status, 200);                   // same phone, new emails
    assert.equal((await s.post(person({ phone }))).status, 429);
    assert.equal((await s.post(person())).status, 200, 'an unrelated person is unaffected');
    assert.equal(s.saved().length, 7);
  } finally { await s.stop(); }
});

test('server: per IP limits (10-minute and hourly), keyed on the proxy-added address, not one the visitor typed', async () => {
  const s = await startServer({ IP_HOURLY_MAX: '3', TRUST_PROXY: '1' });
  try {
    const from = (spoof, real) => ({ 'X-Forwarded-For': `${spoof}, ${real}` });
    for (let i = 1; i <= 3; i++) assert.equal((await s.post(person(), from('1.1.1.' + i, '198.51.100.1'))).status, 200);   // spoofed first entry changes every time
    const r = await s.post(person(), from('1.1.1.9', '198.51.100.1'));
    assert.equal(r.status, 429); assert.equal((await r.json()).error, 'rate_limited'); assert.ok(Number(r.headers.get('retry-after')) > 0);
    assert.equal((await s.post(person(), from('1.1.1.1', '198.51.100.2'))).status, 200, 'a different real visitor is fine');
  } finally { await s.stop(); }
  const s2 = await startServer({ RATE_LIMIT_MAX: '2' });
  try {
    assert.equal((await s2.post(person())).status, 200); assert.equal((await s2.post(person())).status, 200);
    assert.equal((await s2.post(person())).status, 429, 'the original 10-minute limit still works');
  } finally { await s2.stop(); }
});

test('server: the staff webhook is capped per day (hard stop that survives a restart), skips repeats for one address, and cannot be used to @everyone', async () => {
  const hook = await webhookReceiver(), dataDir = tmp('guard-data-');
  let s = await startServer({ NOTIFY_WEBHOOK_URL: hook.url, DAILY_OUTBOUND_MAX: '3' }, dataDir);
  try {
    assert.equal((await s.post(person({ email: 'twice@goodmail.com' }))).status, 200);
    assert.equal((await s.post(person({ email: 'twice@goodmail.com' }))).status, 200);          // same address again, inside 10 minutes
    await waitFor(() => hook.bodies.length >= 1); await new Promise((r) => setTimeout(r, 150));
    assert.equal(hook.bodies.length, 1, 'only one ping for the same address');
    assert.equal(s.saved().length, 2, 'but both enquiries were saved');
    // a name built to @everyone the team is now caught earlier: it is quarantined, so it never reaches the webhook at all (the webhook text is still defused as a second layer)
    assert.equal((await s.post(person({ first: '@everyone', last: '<!channel>' }))).status, 200);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(hook.bodies.length, 1, 'a mass-ping name sends no ping');
    assert.equal(s.saved().pop().tier, 'quarantine');
    assert.equal((await s.post(person())).status, 200);                                          // 2nd distinct address
    await waitFor(() => hook.bodies.length >= 2);
    assert.equal((await s.post(person())).status, 200);                                          // 3rd distinct address
    await waitFor(() => hook.bodies.length >= 3);
    assert.equal((await s.post(person())).status, 200);                                          // 4th: over the daily cap of 3
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(hook.bodies.length, 3, 'hard stop: no 4th ping');
    assert.equal(s.saved().length, 6, 'enquiries are still saved after the cap is hit');
    assert.equal((await s.usage()).outbound, 3);
    await s.stop(); s = await startServer({ NOTIFY_WEBHOOK_URL: hook.url, DAILY_OUTBOUND_MAX: '3' }, dataDir);   // restart the server
    assert.equal((await s.post(person())).status, 200);
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(hook.bodies.length, 3, 'a restart does not reset the cap');
  } finally { await s.stop(); hook.close(); }
});

test('server: a dollar cap hard-stops paid actions (priced here at $1 each, cap $2.50)', async () => {
  const hook = await webhookReceiver();
  const s = await startServer({ NOTIFY_WEBHOOK_URL: hook.url, COST_WEBHOOK_USD: '1', DAILY_SPEND_CAP_USD: '2.5' });
  try {
    for (let i = 0; i < 4; i++) assert.equal((await s.post(person())).status, 200);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(hook.bodies.length, 2, 'a third $1 action would pass $2.50, so it is refused');
    assert.deepEqual({ spent: (await s.usage()).spentUsd, saved: s.saved().length }, { spent: 2, saved: 4 });
  } finally { await s.stop(); hook.close(); }
});

test('server: a $0 cap switches all outbound actions off while enquiries keep working', async () => {
  const hook = await webhookReceiver();
  const s = await startServer({ NOTIFY_WEBHOOK_URL: hook.url, DAILY_SPEND_CAP_USD: '0' });
  try {
    assert.equal((await s.post(person())).status, 200); await new Promise((r) => setTimeout(r, 250));
    assert.equal(hook.bodies.length, 0); assert.equal(s.saved().length, 1);
  } finally { await s.stop(); hook.close(); }
});

test('server: the daily enquiry ceiling stops new enquiries with a 503 until tomorrow, even after a restart', async () => {
  const dataDir = tmp('guard-data-');
  let s = await startServer({ DAILY_ENQUIRY_MAX: '2', DAILY_QUARANTINE_MAX: '1' }, dataDir);
  try {
    assert.equal((await s.post(person())).status, 200); assert.equal((await s.post(person())).status, 200);
    assert.equal((await s.post(person())).status, 200);                      // slots are full: set aside for review, not turned away
    assert.deepEqual(s.saved().map((r) => r.tier), ['accepted', 'accepted', 'quarantine']);
    const r = await s.post(person());                                        // review pile full as well: now it is a hard stop
    assert.equal(r.status, 503); assert.equal((await r.json()).error, 'daily_limit'); assert.ok(Number(r.headers.get('retry-after')) > 0);
    await s.stop(); s = await startServer({ DAILY_ENQUIRY_MAX: '2', DAILY_QUARANTINE_MAX: '1' }, dataDir);
    assert.equal((await s.post(person())).status, 503); assert.equal(s.saved().length, 3);
  } finally { await s.stop(); }
});
