/** Shared page helpers: element lookup, change events, condition picker, editor drawer, downloads. */
import { esc } from '../lib/fmt';

export const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector(s) as T;
export const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll(s)] as T[];

export function toast(msg: string) {
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
}
export function onTheme(fn: () => void) { addEventListener('sim:theme', fn); }

/* numbers */
export const kw = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1).replace(/\.0$/, '')) + ' kW';
export const amps = (v: number) => (v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1)) + ' A';
export const n0 = (v: number) => Math.round(v).toLocaleString('en-US');
export const n1 = (v: number) => (Math.abs(v) < 10 ? v.toFixed(2) : Math.abs(v) < 100 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US'));

export const opt = (v: string, l: string, sel: string | number | undefined) => `<option value="${esc(v)}"${String(sel) === v ? ' selected' : ''}>${esc(l)}</option>`;

/* ───────── editor drawer ───────── */
interface DrawerOpts {
  title: string; body: string; saveLabel?: string;
  onSave: (form: HTMLFormElement, dr: HTMLElement) => string | void;
  onDelete?: () => boolean | void; deleteLabel?: string;
  onOpen?: (dr: HTMLElement) => void;
}
let drawerEl: HTMLElement | null = null;
export function openDrawer(o: DrawerOpts) {
  drawerEl?.remove(); document.querySelector('.scrim')?.remove();
  const scrim = document.createElement('div'); scrim.className = 'scrim';
  const dr = document.createElement('aside'); dr.className = 'drawer'; dr.setAttribute('role', 'dialog'); dr.setAttribute('aria-modal', 'true'); dr.setAttribute('aria-labelledby', 'dr-title');
  dr.innerHTML = `<div class="drawer-h"><h2 id="dr-title">${esc(o.title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">×</button></div>
  <form class="drawer-b" novalidate>${o.body}<p class="err" data-err hidden></p></form>
  <div class="drawer-f">${o.onDelete ? `<button type="button" class="btn danger" data-delete>${esc(o.deleteLabel ?? 'Delete')}</button>` : ''}<span class="sp"></span><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-save>${esc(o.saveLabel ?? 'Save')}</button></div>`;
  document.body.append(scrim, dr); drawerEl = dr;
  requestAnimationFrame(() => dr.classList.add('open'));
  const prevFocus = document.activeElement as HTMLElement | null;
  ($('input, select, textarea', dr) as HTMLElement | null)?.focus();
  const close = () => { dr.classList.remove('open'); scrim.remove(); setTimeout(() => dr.remove(), 250); drawerEl = null; prevFocus?.focus?.(); };
  scrim.addEventListener('click', close);
  dr.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Tab') { const f = $$<HTMLElement>('button, input, select, textarea, a[href]', dr).filter((x) => !(x as HTMLButtonElement).disabled); if (!f.length) return; const first = f[0], last = f[f.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); save(); }
  });
  const form = $('form', dr) as HTMLFormElement;
  const save = () => {
    const err = o.onSave(form, dr);
    if (err) { const e = $('[data-err]', dr); e.textContent = err; e.hidden = false; return; }
    close();
  };
  dr.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    if (el.closest('[data-close]')) close();
    if (el.closest('[data-save]')) save();
    if (el.closest('[data-delete]') && o.onDelete) { if (o.onDelete() !== false) close(); }
  });
  o.onOpen?.(dr);
  return { close, dr };
}
/** read a form into a string map */
export const formVals = (f: HTMLFormElement) => { const fd = new FormData(f), o: Record<string, string> = {}; fd.forEach((v, k) => { o[k] = String(v).trim(); }); return o; };

/* ───────── downloads ───────── */
export function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
export const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n');
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vessel';

