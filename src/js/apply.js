// Apply form: validation + submit. Submissions are POSTed to the backend URL set as "submitUrl" in site.config.json
// (backend/server). Nothing is ever sent to WhatsApp.
const ENDPOINT = /*ENDPOINT*/ '';   // filled in by the build from "submitUrl" in site.config.json
const form = document.getElementById('apply-form');
const same = document.getElementById('wa-same');
const waField = document.getElementById('wa-field');
const formErr = document.getElementById('form-err');
const PROGS = /*PROGS*/ {};
const submitBtn = form.querySelector('.submit');
const wanted = new URLSearchParams(location.search).get('programme');
if (wanted && PROGS[wanted]) form.elements.programme.value = PROGS[wanted];
form.elements.programme.addEventListener('change', () => { applyKids(); show('child_first', ''); show('child_age', ''); });
// Kids programme: the contact is a parent/guardian, and we also need the child's first name and age.
const kidsBox = document.getElementById('kids-fields');
const isKids = () => /kids/i.test(form.elements.programme.value);
const firstLabel = document.getElementById('first-label');
const lastLabel = document.querySelector('label[for="last"]');
const applyKids = () => {
  const kids = isKids();
  kidsBox.hidden = !kids;
  firstLabel.textContent = kids ? 'Parent/guardian first name' : 'First Name';
  lastLabel.textContent = kids ? 'Parent/guardian last name' : 'Last Name';
  submitBtn.textContent = kids ? 'Join the waitlist' : 'Submit Application';
};
applyKids();
same.addEventListener('change', () => {
  waField.hidden = same.checked;
  if (same.checked) show('whatsapp', '');
  else form.elements.whatsapp.focus();
});

const rules = {
  first: (v) => v.trim() ? '' : 'Enter your first name.',
  last: (v) => v.trim() ? '' : 'Enter your last name.',
  email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? '' : 'Enter a valid email address.',
  phone: (v) => /^\+?\d{6,15}$/.test(v.replace(/[\s().-]/g, '')) ? '' : 'Enter your phone number.',
  // only required when "WhatsApp number is the same" is unticked
  whatsapp: (v) => same.checked || /^\+?\d{6,15}$/.test(v.replace(/[\s().-]/g, '')) ? '' : 'Enter your WhatsApp number.',
  programme: (v) => v ? '' : 'Choose a programme.',
  child_first: (v) => !isKids() || v.trim() ? '' : 'Enter first name.',
  child_age: (v) => !isKids() ? '' : (/^\d{1,2}$/.test(v.trim()) && +v >= 8 && +v <= 14 ? '' : 'Enter an age from 8 to 14.'),
};
const show = (name, msg) => {
  const el = form.elements[name];
  el.classList.toggle('invalid', !!msg);
  el.setAttribute('aria-invalid', msg ? 'true' : 'false');
  el.closest('.field').querySelector('.err').textContent = msg;
  return !msg;
};
Object.keys(rules).forEach((n) => {
  const el = form.elements[n], err = el.closest('.field').querySelector('.err');
  if (!err.id) err.id = n + '-err';
  el.setAttribute('aria-describedby', err.id);
});
Object.keys(rules).forEach((n) => form.elements[n].addEventListener('input', () => { if (form.elements[n].classList.contains('invalid')) show(n, rules[n](form.elements[n].value)); }));
Object.keys(rules).forEach((n) => form.elements[n].addEventListener('blur', () => show(n, rules[n](form.elements[n].value))));

const main = document.querySelector('.apply-main');
const success = document.getElementById('apply-success');

// Swap the form for the confirmation view ("Thanks, we've got it").
const showDone = (programme) => {
  if (window.track) track('generate_lead', { programme });
  main.classList.add('is-done'); success.hidden = false;
  window.scrollTo(0, 0); success.focus({ preventScroll: true });
};
// "Submit another inquiry": back to a clean form.
document.getElementById('ok-again').addEventListener('click', () => {
  form.reset(); waField.hidden = same.checked; applyKids(); formErr.hidden = true;
  form.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
  form.querySelectorAll('.err').forEach((el) => { el.textContent = ''; });
  submitBtn.disabled = false; applyKids();
  success.hidden = true; main.classList.remove('is-done');
  form.elements.first.focus();
});

// Proof of work: the server hands out a challenge, the browser solves it in the background (see pow.js) and sends the answer
// with the form. Starting as soon as the visitor begins typing means it is normally finished before they press Submit.
const CHALLENGE = ENDPOINT.replace(/\/enquiries$/, '/challenge');
let powJob = null;
const startPow = () => {
  if (powJob) return powJob;
  const job = (async () => {
    const res = await fetch(CHALLENGE, { cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
    const ch = await res.json().catch(() => null);
    if (res.status === 429) throw new Error('rate_limited');
    if (!res.ok || !ch || ch.ok !== true) throw new Error('challenge');
    if (ch.disabled) return {};
    const got = Date.now();
    const pow_nonce = await powMake.solve(ch.token + ':', ch.bits);
    const wait = ch.minAgeMs - (Date.now() - got);                      // the server refuses answers that arrive too soon after the challenge
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    return { pow_token: ch.token, pow_nonce };
  })();
  job.catch(() => { if (powJob === job) powJob = null; });              // a failed job is forgotten so the next attempt starts fresh
  return (powJob = job);
};
if (ENDPOINT) form.addEventListener('focusin', () => { startPow(); }, { once: true });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const ok = Object.keys(rules).map((n) => show(n, rules[n](form.elements[n].value))).every(Boolean);
  if (!ok) return form.querySelector('.invalid')?.focus();
  formErr.hidden = true;
  const data = Object.assign(Object.fromEntries(new FormData(form)), window.getAttribution ? window.getAttribution() : {});
  const fail = (msg) => { submitBtn.disabled = false; applyKids(); formErr.textContent = msg; formErr.hidden = false; startPow().catch(() => {}); };   // line up the next answer while they fix things
  if (!ENDPOINT) return fail('This form is not connected yet. Please contact us by email or phone instead.');
  submitBtn.disabled = true; submitBtn.textContent = 'Sending…';
  try {
    let res, out;
    for (let attempt = 0; ; attempt++) {
      const pow = await startPow();
      powJob = null;                                                    // each answer works once
      // text/plain keeps this a "simple" request, so no CORS preflight is needed when the site and server are on different domains. The body is still JSON.
      res = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...data, ...pow }),
        signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined });
      out = await res.json().catch(() => null);   // the backend must answer {"ok":true}; anything else (an HTML error or login page) counts as a failure
      if (out && /^pow_/.test(out.error || '') && attempt < 2) continue;   // answer too old, too early or out of date because the site got busier: get a fresh challenge and try again
      break;
    }
    if (res.status === 429) return fail(out && out.error === 'user_limited'
      ? 'You have already sent several applications with these details. Please wait about an hour, or use the Contact link to reach us directly.'
      : 'Too many attempts. Please wait a few minutes and try again.');
    if (res.status === 503 && out && out.error === 'daily_limit') return fail('We are receiving a very high number of applications today. Please try again tomorrow, or use the Contact link to reach us directly.');
    if (out && out.error === 'email_domain') {                       // the part after the @ does not exist: point at the field, keep everything they typed
      submitBtn.disabled = false; applyKids(); startPow().catch(() => {});
      show('email', "We couldn't find that email domain. Please check it for typos.");
      return form.elements.email.focus();
    }
    if (!res.ok || !out || out.ok !== true) throw new Error((out && out.error) || res.status);
    showDone(data.programme);
  } catch { fail('Something went wrong sending your inquiry. Please try again.'); }
});
