// Apply form: validation + submit. Submissions are POSTed to the backend URL set as "submitUrl" in site.config.json
// (backend/server). Nothing is ever sent to WhatsApp.
const ENDPOINT = "/api/enquiries";   // filled in by the build from "submitUrl" in site.config.json
const form = document.getElementById('apply-form');
const same = document.getElementById('wa-same');
const waField = document.getElementById('wa-field');
const formErr = document.getElementById('form-err');
const PROGS = {"software-engineering": "Software Engineering (Full-Stack Developer)", "digital-marketing": "Digital Marketing & Creative (24-Hour Sprint)", "kids": "OpenNerd Coding - Kids"};
const wanted = new URLSearchParams(location.search).get('programme');
if (wanted && PROGS[wanted]) form.elements.programme.value = PROGS[wanted];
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
};
const show = (name, msg) => {
  const el = form.elements[name];
  el.classList.toggle('invalid', !!msg);
  el.setAttribute('aria-invalid', msg ? 'true' : 'false');
  el.closest('.field').querySelector('.err').textContent = msg;
  return !msg;
};
Object.keys(rules).forEach((n) => form.elements[n].addEventListener('input', () => { if (form.elements[n].classList.contains('invalid')) show(n, rules[n](form.elements[n].value)); }));
Object.keys(rules).forEach((n) => form.elements[n].addEventListener('blur', () => show(n, rules[n](form.elements[n].value))));

const main = document.querySelector('.apply-main');
const success = document.getElementById('apply-success');
const submitBtn = form.querySelector('.submit');

// Swap the form for the confirmation view ("Thanks, we've got it").
const showDone = (programme) => {
  if (window.track) track('generate_lead', { programme });
  main.classList.add('is-done'); success.hidden = false;
  window.scrollTo(0, 0); success.focus({ preventScroll: true });
};
// "Submit another inquiry": back to a clean form.
document.getElementById('ok-again').addEventListener('click', () => {
  form.reset(); waField.hidden = same.checked; formErr.hidden = true;
  form.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
  form.querySelectorAll('.err').forEach((el) => { el.textContent = ''; });
  submitBtn.disabled = false; submitBtn.textContent = 'Submit inquiry';
  success.hidden = true; main.classList.remove('is-done');
  form.elements.first.focus();
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const ok = Object.keys(rules).map((n) => show(n, rules[n](form.elements[n].value))).every(Boolean);
  if (!ok) return form.querySelector('.invalid')?.focus();
  formErr.hidden = true;
  const data = Object.assign(Object.fromEntries(new FormData(form)), window.getAttribution ? window.getAttribution() : {});
  const fail = (msg) => { submitBtn.disabled = false; submitBtn.textContent = 'Submit inquiry'; formErr.textContent = msg; formErr.hidden = false; };
  if (!ENDPOINT) return fail('This form is not connected yet. Please contact us by email or phone instead.');
  submitBtn.disabled = true; submitBtn.textContent = 'Sending…';
  try {
    // text/plain keeps this a "simple" request, so no CORS preflight is needed when the site and server are on different domains. The body is still JSON.
    const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(data),
      signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined });
    const out = await res.json().catch(() => null);   // the backend must answer {"ok":true}; anything else (an HTML error or login page) counts as a failure
    if (res.status === 429) return fail('Too many attempts. Please wait a few minutes and try again.');
    if (!res.ok || !out || out.ok !== true) throw new Error((out && out.error) || res.status);
    showDone(data.programme);
  } catch { fail('Something went wrong sending your inquiry. Please try again.'); }
});
