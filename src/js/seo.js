// Conversion tracking and attribution capture (appended to main.js by tools/seo.py).
(() => {
  // Works with GA4/GTM when installed; otherwise it is a harmless no-op.
  window.dataLayer = window.dataLayer || [];
  window.track = (name, params = {}) => {
    window.dataLayer.push({ event: name, ...params });
    if (typeof window.gtag === 'function') window.gtag('event', name, params);
  };

  // Remember where the visitor came from so the apply form can send it along with the lead.
  // localStorage (not sessionStorage) because "Register for a course" opens the form in a NEW tab, which does not inherit sessionStorage.
  // Kept for 30 days; falls back to sessionStorage if localStorage is blocked.
  const store = (() => { try { localStorage.setItem('_t', '1'); localStorage.removeItem('_t'); return localStorage; } catch (e) { return sessionStorage; } })();
  const read = () => { try { const a = JSON.parse(store.getItem('attr') || '{}'); return a.ts && Date.now() - a.ts < 30 * 864e5 ? a : {}; } catch (e) { return {}; } };
  try {
    const q = new URLSearchParams(location.search);
    const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid'];
    const cur = read();
    keys.forEach((k) => { if (q.get(k)) cur[k] = q.get(k); });
    if (!cur.landing) { cur.landing = location.pathname; cur.referrer = document.referrer || ''; }
    cur.ts = cur.ts || Date.now();
    store.setItem('attr', JSON.stringify(cur));
  } catch (e) { /* storage blocked: skip */ }
  window.getAttribution = () => { const { ts, ...rest } = read(); return rest; };

  // Track the clicks that matter.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    const h = a.getAttribute('href');
    const where = a.closest('.mobile-cta') ? 'mobile_bar' : 'page';
    if (a.dataset.track) track('click_' + a.dataset.track, { where });
    else if (h.startsWith('tel:')) track('click_call', { where });
    else if (h.includes('wa.me')) track('click_whatsapp', { where });
    else if (h.startsWith('mailto:')) track('click_email', { where });
    else if (h.includes('apply.html')) track('click_apply', { where, target: h });
  });

})();
