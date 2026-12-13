// Mobile navigation: toggle, close on link tap / Escape / outside click / resize to desktop.
(() => {
  const toggle = document.querySelector('.hamburger');
  const links = document.getElementById('nav-links');
  if (!toggle || !links) return;
  const set = (open) => {
    links.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? '✕' : '☰';
  };
  toggle.addEventListener('click', () => set(!links.classList.contains('open')));
  links.addEventListener('click', (e) => { if (e.target.closest('a')) set(false); });
  document.addEventListener('click', (e) => { if (!e.target.closest('nav')) set(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
  matchMedia('(min-width: 921px)').addEventListener('change', (e) => e.matches && set(false));
})();

// "Courses" dropdown: keep aria-expanded in step with what the CSS shows (hover, keyboard focus, tap), close on Escape.
(() => {
  document.querySelectorAll('.dropdown').forEach((dd) => {
    const btn = dd.querySelector('button');
    if (!btn) return;
    const set = (open) => btn.setAttribute('aria-expanded', String(open));
    dd.addEventListener('mouseenter', () => set(true));
    dd.addEventListener('mouseleave', () => { if (!dd.contains(document.activeElement)) set(false); });
    dd.addEventListener('focusin', () => set(true));
    dd.addEventListener('focusout', (e) => { if (!dd.contains(e.relatedTarget)) set(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (dd.contains(document.activeElement)) document.activeElement.blur(); set(false); } });
  });
})();

// Highlight the current page in the navigation (and tell screen readers which page they are on).
(() => {
  const here = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.nav-links > a[href]').forEach((a) => {
    const target = a.getAttribute('href').split('#')[0];
    if (target && target === here) a.setAttribute('aria-current', 'page');
  });
})();
