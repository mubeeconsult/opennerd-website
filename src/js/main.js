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
