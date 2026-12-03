/** Shell behaviour shared by every page: theme, mobile menu, tooltip, keyboard-scrollable regions. */

export function initShell() {
  const root = document.documentElement;
  document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
    const t = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', t);
    try { localStorage.setItem('marineelect-sim-theme', t); } catch { /* private mode */ }
    dispatchEvent(new CustomEvent('sim:theme'));
  });
  const menu = document.querySelector<HTMLButtonElement>('[data-menu]');
  const setNav = (open: boolean) => { document.body.classList.toggle('nav-open', open); menu?.setAttribute('aria-expanded', String(open)); };
  menu?.addEventListener('click', () => setNav(!document.body.classList.contains('nav-open')));
  document.querySelector('[data-menu-close]')?.addEventListener('click', () => setNav(false));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') setNav(false); });

  initTip();
  // scrollable tables and diagrams can be reached and scrolled with the keyboard
  const regions = () => {
    const used = new Set<string>();
    document.querySelectorAll<HTMLElement>('.tw, .sld-wrap, .scroll-x').forEach((w) => {
      const scrolls = w.scrollWidth > w.clientWidth + 1 || w.scrollHeight > w.clientHeight + 1;
      if (!scrolls) { if (w.dataset.region) { w.removeAttribute('tabindex'); w.removeAttribute('role'); w.removeAttribute('aria-label'); delete w.dataset.region; } return; }
      const base = (w.getAttribute('data-label') || w.closest('section, .card, main')?.querySelector('h2, h1')?.textContent || 'Scrollable area').replace(/\s+/g, ' ').trim().slice(0, 50);
      let lbl = base, k = 2; while (used.has(lbl)) lbl = `${base} (${k++})`;
      used.add(lbl); w.tabIndex = 0; w.setAttribute('role', 'region'); w.setAttribute('aria-label', lbl); w.dataset.region = '1';
    });
  };
  let rt = 0;
  new MutationObserver(() => { clearTimeout(rt); rt = window.setTimeout(regions, 150); }).observe(document.querySelector('main') ?? document.body, { childList: true, subtree: true });
  addEventListener('resize', () => { clearTimeout(rt); rt = window.setTimeout(regions, 150); });
  regions(); addEventListener('load', regions);
}

/** One floating tooltip for every [data-tip] element: mouse, touch and keyboard focus */
function initTip() {
  const tip = document.querySelector<HTMLElement>('.tip');
  if (!tip) return;
  let cur: Element | null = null;
  const show = (el: Element, x: number, y: number) => {
    const text = el.getAttribute('data-tip'); if (!text) return;
    if (cur !== el) { tip.textContent = text; cur = el; }
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = x + 14, top = y + 14;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > innerHeight - 8) top = y - r.height - 14;
    tip.style.left = `${Math.max(8, left)}px`; tip.style.top = `${Math.max(8, top)}px`;
  };
  const hide = () => { tip.hidden = true; cur = null; };
  document.addEventListener('pointermove', (e) => {
    const el = (e.target as Element).closest?.('[data-tip]');
    if (el) show(el, e.clientX, e.clientY); else if (cur) hide();
  });
  document.addEventListener('focusin', (e) => {
    const el = (e.target as Element).closest?.('[data-tip]');
    if (el) { const r = el.getBoundingClientRect(); show(el, r.left + r.width / 2, r.bottom); } else hide();
  });
  document.addEventListener('scroll', hide, { passive: true, capture: true });
  document.addEventListener('pointerleave', hide);
}
