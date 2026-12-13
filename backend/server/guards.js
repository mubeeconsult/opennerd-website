/**
 * Abuse and cost protection for the enquiry server. No dependencies.
 *
 *   createWindowLimiter  sliding-window rate limit for any key (IP, email, phone)
 *   createDailyLedger    per-day counters saved to disk, so a restart cannot reset a spending cap
 *   createOutbound       the ONE gate every email / SMS / paid-API / webhook call must go through:
 *                        daily spending cap (hard stop) + "same address at most once per 10 minutes"
 *   createEmailDomainChecker  rejects addresses whose domain does not exist or cannot receive mail
 *   createPow            proof-of-work challenges: every submission costs the sender CPU, however many IPs / emails / phones it invents
 *   createRateMeter      cheap site-wide counters (how busy are we right now?)
 *   assess               looks for the signs of made-up data; flagged enquiries are quarantined instead of using up a daily slot
 *
 * All of them take their clock / resolver as arguments so tests can run without waiting or a network.
 */
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const { domainToASCII } = require('node:url');

/** A non-negative number from an environment variable, or the default when it is missing or nonsense. */
const num = (v, dflt) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : dflt; };

// ---------------------------------------------------------------- keys: what counts as "the same" visitor / address

/** IPv6 visitors can hop between billions of addresses inside their /64, so that is the unit we count. IPv4-mapped IPv6 is treated as IPv4. */
function ipKey(ip) {
  ip = String(ip || '?').trim().toLowerCase().split('%')[0];
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(Math.max(8 - h.length - t.length, 0)).fill('0'), ...t] : h;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/** "Ko.fi+promo@GoogleMail.com" and "kofi@gmail.com" are one mailbox: strip +tags, and dots/googlemail for Gmail, so the limits cannot be dodged by retyping. */
function emailKey(email) {
  const s = String(email || '').trim().toLowerCase(), at = s.lastIndexOf('@');
  if (at < 1) return s;
  let local = s.slice(0, at), domain = s.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  const base = local.split('+')[0];
  if (base) local = base;
  if (domain === 'gmail.com') local = local.replace(/\./g, '') || local;
  return local + '@' + domain;
}

// ---------------------------------------------------------------- sliding-window rate limit

function createWindowLimiter({ max, windowMs, maxKeys = 50000, now = Date.now }) {
  const hits = new Map();   // key -> [timestamps of ALLOWED requests]
  const live = (key, t) => (hits.get(key) || []).filter((x) => t - x < windowMs);
  return {
    /** Would one more request be allowed? Does not count it. */
    check(key) {
      const t = now(), l = live(key, t);
      if (l.length < max) return { allowed: true };
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(((l[0] ?? t) + windowMs - t) / 1000)) };
    },
    record(key) {
      const t = now(), l = live(key, t); l.push(t);
      hits.delete(key);                                                        // re-insert = most recently used
      if (hits.size >= maxKeys) hits.delete(hits.keys().next().value);         // bounded memory under a flood of fake keys
      hits.set(key, l);
    },
    sweep() { const t = now(); for (const [k, l] of hits) if (!l.some((x) => t - x < windowMs)) hits.delete(k); },
    size: () => hits.size,
  };
}

/** Check several limits for one request; count it against ALL of them only if ALL allow it. */
function consume(entries) {
  let retryAfterSec = 0;
  for (const [limiter, key] of entries) {
    const r = limiter.check(key);
    if (!r.allowed) retryAfterSec = Math.max(retryAfterSec, r.retryAfterSec);
  }
  if (retryAfterSec) return { allowed: false, retryAfterSec };
  for (const [limiter, key] of entries) limiter.record(key);
  return { allowed: true };
}

// ---------------------------------------------------------------- daily ledger (spending + volume), persisted

function createDailyLedger({ file, now = Date.now, log = console }) {
  const today = () => new Date(now()).toISOString().slice(0, 10);   // days are UTC, so the reset is 00:00 UTC
  const fresh = () => ({ day: today(), micros: 0, outbound: 0, enquiries: 0, quarantined: 0, locked: false });
  const warned = new Set();
  let s;
  try {
    if (fs.existsSync(file)) {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (![j.micros, j.outbound, j.enquiries].every(Number.isInteger) || typeof j.day !== 'string') throw new Error('unexpected contents');
      s = { ...fresh(), ...j, quarantined: Number.isInteger(j.quarantined) ? j.quarantined : 0, locked: false };
    } else s = fresh();
  } catch (e) {
    // We cannot know what was already spent today, so stay on the safe side: no outbound actions until the day rolls over.
    log.error(`[spend-cap] usage file ${file} is unreadable (${e.message}). Outbound actions are PAUSED until 00:00 UTC.`);
    s = { ...fresh(), locked: true };
  }
  const roll = () => { if (s.day !== today()) { s = fresh(); warned.clear(); } };
  const persist = () => {
    try { fs.writeFileSync(file + '.tmp', JSON.stringify({ day: s.day, micros: s.micros, outbound: s.outbound, enquiries: s.enquiries, quarantined: s.quarantined })); fs.renameSync(file + '.tmp', file); }
    catch (e) { log.error('[spend-cap] could not save the usage file (counts still enforced until restart):', e.message); }
  };
  const warnOnce = (what, msg) => { if (!warned.has(what)) { warned.add(what); log.error(`[spend-cap] ${msg}`); } };
  return {
    /** Reserve one outbound action. Refuses, and keeps refusing until 00:00 UTC, once the money cap OR the action-count cap is reached. */
    chargeOutbound({ costUsd, capUsd, maxActions }) {
      roll();
      const cost = Math.round(costUsd * 1e6), cap = Math.round(capUsd * 1e6);   // whole micro-dollars: no floating-point drift
      let reason = null;
      if (s.locked) reason = 'locked';
      else if (s.outbound >= maxActions) reason = 'max_actions';
      else if (s.micros >= cap || s.micros + cost > cap) reason = 'spend_cap';
      if (reason) { warnOnce(reason, `DAILY OUTBOUND LIMIT REACHED (${reason}): spent $${(s.micros / 1e6).toFixed(2)}, ${s.outbound} actions today. Nothing more will be sent until 00:00 UTC. Enquiries are still saved.`); return { ok: false, reason }; }
      s.micros += cost; s.outbound += 1; persist();
      return { ok: true };
    },
    takeEnquiry(max) {
      roll();
      if (s.enquiries >= max) { warnOnce('enquiries', `DAILY ENQUIRY LIMIT REACHED (${max}). New enquiries are refused until 00:00 UTC.`); return false; }
      s.enquiries += 1; persist(); return true;
    },
    releaseEnquiry() { roll(); if (s.enquiries > 0) { s.enquiries -= 1; persist(); } },
    /** Enquiries set aside for a human to review (they do NOT use up one of the daily slots). Has its own, larger, daily ceiling. */
    takeQuarantine(max) {
      roll();
      if (s.quarantined >= max) { warnOnce('quarantine', `DAILY QUARANTINE LIMIT REACHED (${max}). New enquiries are refused until 00:00 UTC.`); return false; }
      s.quarantined += 1; persist(); return true;
    },
    releaseQuarantine() { roll(); if (s.quarantined > 0) { s.quarantined -= 1; persist(); } },
    /** How full today's slots are, 0..1. Used to make the proof-of-work harder as the day fills up. */
    fill(max) { roll(); return max > 0 ? Math.min(1, s.enquiries / max) : 1; },
    usage() { roll(); return { day: s.day, spentUsd: s.micros / 1e6, outbound: s.outbound, enquiries: s.enquiries, quarantined: s.quarantined, paused: s.locked }; },
    secondsUntilReset() { const d = new Date(now()); return Math.max(1, Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - d.getTime()) / 1000)); },
  };
}

// ---------------------------------------------------------------- the outbound gate

/**
 * Every email, SMS, paid-API call or webhook goes through attempt(). It refuses when:
 *   - the same recipient was contacted less than cooldownMs ago (default 10 minutes), or
 *   - today's spending cap or action cap is used up (hard stop until 00:00 UTC).
 * A channel without an entry in `costs` is refused outright, so nothing can be added without being priced.
 */
function createOutbound({ ledger, caps, costs, cooldownMs = 10 * 60 * 1000, now = Date.now, maxRecipients = 20000 }) {
  const recent = new Map();   // recipient -> time of last contact
  return {
    async attempt({ kind, recipient, run }) {
      const t = now(), key = String(recipient || '').trim().toLowerCase();
      if (!(kind in costs)) throw new Error(`outbound channel "${kind}" has no price in COSTS: add one before using it`);
      const last = key ? recent.get(key) : undefined;
      if (last !== undefined && t - last < cooldownMs) return { sent: false, reason: 'cooldown' };   // checked first: a suppressed repeat costs nothing
      const c = ledger.chargeOutbound({ costUsd: costs[kind], capUsd: caps.dailyUsd, maxActions: caps.dailyActions });
      if (!c.ok) return { sent: false, reason: c.reason };
      if (key) {                                       // recorded BEFORE sending, so two simultaneous requests cannot both go out
        recent.delete(key); recent.set(key, t);
        if (recent.size > maxRecipients) recent.delete(recent.keys().next().value);
      }
      try { await run(); return { sent: true }; }
      catch (error) { return { sent: false, reason: 'error', error }; }   // the charge and cooldown stay: the provider may still have billed
    },
    sweep() { const t = now(); for (const [k, v] of recent) if (t - v >= cooldownMs) recent.delete(k); },
  };
}

// ---------------------------------------------------------------- does the email's domain exist?

const RESERVED_TLDS = new Set(['test', 'example', 'invalid', 'localhost', 'local', 'onion']);
const RESERVED_DOMAINS = new Set(['example.com', 'example.net', 'example.org']);
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MISSING = new Set(['ENOTFOUND', 'ENODATA', 'EBADNAME']);   // the DNS said "no such domain / no such records"

const withTimeout = (p, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Object.assign(new Error('DNS timeout'), { code: 'ETIMEOUT' })), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

/**
 * ok:false only when the DNS clearly says the domain is not real (or publishes "no mail here"). If DNS itself fails
 * (timeout, server error) the address is let through, so a DNS outage can never lock real applicants out.
 */
function createEmailDomainChecker({ resolver, timeoutMs = 3000, now = Date.now, okTtlMs = 6 * 3600e3, badTtlMs = 10 * 60e3, maxCache = 5000 }) {
  const cache = new Map(), inflight = new Map();
  async function lookup(domain) {
    try {
      const mx = await withTimeout(resolver.resolveMx(domain), timeoutMs);
      if (mx.some((r) => r.exchange && r.exchange !== '.')) return { ok: true };
      if (mx.length) return { ok: false, reason: 'no_mail' };               // null MX (RFC 7505): the domain says it accepts no mail
    } catch (e) { if (!MISSING.has(e && e.code)) return { ok: true, unverified: true }; }
    for (const type of ['resolve4', 'resolve6']) {                          // no MX records: mail falls back to the domain's own address (RFC 5321)
      try { const r = await withTimeout(resolver[type](domain), timeoutMs); if (r && r.length) return { ok: true }; }
      catch (e) { if (!MISSING.has(e && e.code)) return { ok: true, unverified: true }; }
    }
    return { ok: false, reason: 'no_domain' };
  }
  return {
    async check(email) {
      const s = String(email || ''), domain = domainToASCII(s.slice(s.lastIndexOf('@') + 1).trim().toLowerCase().replace(/\.$/, ''));
      const tld = domain.slice(domain.lastIndexOf('.') + 1);
      if (!domain || domain.length > 253 || !DOMAIN_RE.test(domain) || !/[a-z]/.test(tld)) return { ok: false, reason: 'bad_domain' };
      if (RESERVED_TLDS.has(tld) || RESERVED_DOMAINS.has(domain)) return { ok: false, reason: 'reserved' };
      const hit = cache.get(domain), t = now();
      if (hit && hit.exp > t) return hit.res;
      if (inflight.has(domain)) return inflight.get(domain);               // many simultaneous requests for one domain = one lookup
      const p = lookup(domain).then((res) => {
        if (!res.unverified) {                                               // never remember "DNS was down"
          if (cache.size >= maxCache) cache.delete(cache.keys().next().value);
          cache.set(domain, { res, exp: now() + (res.ok ? okTtlMs : badTtlMs) });
        }
        return res;
      }).finally(() => inflight.delete(domain));
      inflight.set(domain, p);
      return p;
    },
  };
}

// ---------------------------------------------------------------- site-wide counters

/** Counts events in the last windowMs using a few time slices, so it stays cheap however many events there are. */
function createRateMeter({ windowMs, slices = 20, now = Date.now }) {
  const size = windowMs / slices, counts = new Map();   // slice number -> events in that slice
  const prune = (cur) => { for (const k of counts.keys()) if (k <= cur - slices) counts.delete(k); };
  return {
    hit() { const cur = Math.floor(now() / size); counts.set(cur, (counts.get(cur) || 0) + 1); if (counts.size > slices + 1) prune(cur); },
    count() { const cur = Math.floor(now() / size); prune(cur); let n = 0; for (const v of counts.values()) n += v; return n; },
  };
}

// ---------------------------------------------------------------- proof of work

const leadingZeroBits = (buf) => { let n = 0; for (const b of buf) { if (b === 0) { n += 8; continue; } return n + Math.clz32(b) - 24; } return n; };

/**
 * A stateless, signed challenge "issuedAt.bits.random.signature". The visitor's browser must find a nonce so that
 * SHA-256(challenge + ":" + nonce) starts with `bits` zero bits (about 2^bits attempts: roughly a second of background
 * work at the default). It costs the sender the same CPU whether the request comes from one IP or a thousand, and
 * whether the email and phone are real or invented, which is exactly what per-IP / per-email limits cannot do.
 *
 *   - single use (the random part is remembered until the challenge expires), so one solution cannot be replayed
 *   - not accepted before minAgeMs: a form cannot be filled in and sent in under a few seconds
 *   - expires after ttlMs, so solutions cannot be stockpiled
 *   - adaptive: harder when many submissions arrive in a short time and as the day's slots fill up
 */
function createPow({ secret, baseBits = 16, maxBits = 21, minAgeMs = 3000, ttlMs = 15 * 60e3, graceBits = 1, baseline = 10, pressure = () => 0, fill = () => 0, now = Date.now, maxUsed = 100000 }) {
  maxBits = Math.max(baseBits, Math.min(maxBits, 28));
  const used = new Map();   // challenge random part -> expiry
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const timingEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  function bits() {
    const p = pressure(), f = fill();
    const busy = p > baseline ? Math.ceil(Math.log2(p / baseline)) : 0;   // double the traffic = one more bit = double the work
    const full = f >= 0.8 ? 2 : f >= 0.5 ? 1 : 0;
    return Math.min(maxBits, baseBits + busy + full);
  }
  return {
    bits,
    issue() {
      const payload = `${now()}.${bits()}.${crypto.randomBytes(12).toString('hex')}`;
      return { token: `${payload}.${sign(payload)}`, bits: Number(payload.split('.')[1]), minAgeMs, ttlMs };
    },
    /** { ok: true } or { ok: false, error } where error starts with "pow_" (the website then fetches a fresh challenge and retries). */
    verify(token, nonce) {
      if (typeof token !== 'string' || typeof nonce !== 'string' || token.length > 200 || !/^\d{1,15}$/.test(nonce)) return { ok: false, error: 'pow_missing' };
      const parts = token.split('.');
      if (parts.length !== 4 || !/^\d{1,15}$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1]) || !/^[0-9a-f]{24}$/.test(parts[2])) return { ok: false, error: 'pow_invalid' };
      if (!timingEq(sign(parts.slice(0, 3).join('.')), parts[3])) return { ok: false, error: 'pow_invalid' };
      const t = now(), issued = Number(parts[0]), d = Number(parts[1]), age = t - issued;
      if (age < minAgeMs) return { ok: false, error: 'pow_too_fast' };
      if (age > ttlMs) return { ok: false, error: 'pow_expired' };
      if (d < bits() - graceBits) return { ok: false, error: 'pow_weak' };                 // it got busier since this challenge was issued
      if (used.has(parts[2])) return { ok: false, error: 'pow_replayed' };
      if (leadingZeroBits(crypto.createHash('sha256').update(`${token}:${nonce}`).digest()) < d) return { ok: false, error: 'pow_invalid' };
      for (const [k, exp] of used) { if (exp > t) break; used.delete(k); }                  // oldest first: forget expired entries
      if (used.size >= maxUsed) used.delete(used.keys().next().value);
      used.set(parts[2], issued + ttlMs);
      return { ok: true };
    },
  };
}

// ---------------------------------------------------------------- does this enquiry look made up?

const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'sharklasers.com', 'grr.la', '10minutemail.com', '10minutemail.net', 'tempmail.com', 'temp-mail.org', 'temp-mail.io',
  'tempmail.net', 'tempr.email', 'yopmail.com', 'yopmail.net', 'trashmail.com', 'trashmail.net', 'getnada.com', 'nada.email', 'maildrop.cc', 'dispostable.com', 'fakeinbox.com', 'mailnesia.com', 'mintemail.com',
  'emailondeck.com', 'mohmal.com', 'tempail.com', 'burnermail.io', 'spamgourmet.com', 'discard.email', 'moakt.com', 'throwawaymail.com', 'mytemp.email', 'tmpmail.org', 'tmail.ws', 'mail.tm', 'inboxkitten.com',
  'emailfake.com', 'fakemail.net', 'mailcatch.com', 'spambox.us', 'trbvm.com', 'dropmail.me', 'harakirimail.com', 'anonbox.net', 'wegwerfmail.de', 'luxusmail.org', 'cuvox.de', 'armyspy.com', 'dayrep.com', 'einrot.com', 'fleckens.hu', 'gustr.com', 'jourrapide.com', 'rhyta.com', 'superrito.com', 'teleworm.us']);
// big providers: ordinary people use these, so many different people sharing one of these domains is normal
const MAINSTREAM = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.fr', 'ymail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'zoho.com', 'gmx.com', 'mail.com', 'yandex.com']);

const emailDomain = (email) => String(email || '').trim().toLowerCase().slice(String(email || '').lastIndexOf('@') + 1).replace(/\.$/, '');
const isMainstream = (email) => MAINSTREAM.has(emailDomain(email));

/** Ghana numbers are +233 and 9 more digits. Anything repeated, patterned or counting up is not a real person's phone. */
function phoneLooksFake(e164) {
  const digits = String(e164 || '').replace(/\D/g, '');
  if (digits.startsWith('233') && digits.length !== 12) return true;
  const tail = digits.startsWith('233') ? digits.slice(3) : digits.slice(-9);
  if (new Set(tail).size <= 2) return true;                                   // 000000000, 121212121
  let run = 1, dir = 0;
  for (let i = 1; i < tail.length; i++) {                                      // 123456 or 987654 anywhere inside
    const step = Number(tail[i]) - Number(tail[i - 1]);
    if (step === 1 || step === -1) { if (step === dir) run++; else { run = 2; dir = step; } } else { run = 1; dir = 0; }
    if (run >= 6) return true;
  }
  return false;
}

const nameLooksFake = (n) => /\d|[@<>_=\\\/:]|https?|www\.|\.(com|net|org|ru|xyz)\b/i.test(n) || /(.)\1{3,}/.test(n) || !/\p{L}/u.test(n);

/**
 * Returns { strong, weak }: lists of flag names. One strong flag, or two weak ones, and the server quarantines the enquiry
 * (it is saved and shown to staff, but does not use up a daily slot or ping anyone). Nothing here rejects a person outright.
 */
function assess(rec, { extraDisposable = [] } = {}) {
  const strong = [], weak = [];
  const domain = emailDomain(rec.email);
  if (DISPOSABLE.has(domain) || extraDisposable.includes(domain)) strong.push('disposable_email');
  if (phoneLooksFake(rec.phone)) strong.push('fake_phone');
  if (nameLooksFake(rec.first) || nameLooksFake(rec.last)) strong.push('fake_name');
  const local = emailKey(rec.email).split('@')[0].replace(/[^a-z]/g, '');
  if (local.length >= 9 && (local.match(/[aeiouy]/g) || []).length / local.length < 0.2) weak.push('random_email');
  if (!rec.landing && !rec.referrer) weak.push('no_landing');                  // the real form always reports which page the visitor came from
  return { strong, weak };
}

module.exports = { num, ipKey, emailKey, emailDomain, isMainstream, phoneLooksFake, assess, leadingZeroBits, createWindowLimiter, consume, createRateMeter, createPow, createDailyLedger, createOutbound, createEmailDomainChecker };
