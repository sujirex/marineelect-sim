/** Shared ship particulars form for the manoeuvring and propulsion pages; remembered in this browser. */
import type { Hull } from '../lib/hull';
import { PRESETS, KN, Fn, disp, derivRange } from '../lib/hull';
import { inRange } from '../lib/bseries';
import { esc } from '../lib/fmt';
import { opt } from './ui';

const KEY = 'marineelect-sim-hull';
export function loadHull(): { key: string; h: Hull } {
  try { const d = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (d && d.h && typeof d.h.L === 'number') return { key: d.key, h: { ...PRESETS.bulk, ...d.h } }; } catch { /* */ }
  return { key: 'bulk', h: { ...PRESETS.bulk } };
}
export const saveHull = (key: string, h: Hull) => { try { localStorage.setItem(KEY, JSON.stringify({ key, h })); } catch { /* */ } };

type F = [keyof Hull, string, number, number, number, string?];
const GROUPS: [string, F[]][] = [
  ['Hull', [['L', 'Length Lpp', 30, 400, 0.1, 'm'], ['B', 'Beam', 5, 70, 0.1, 'm'], ['T', 'Draught', 1, 25, 0.1, 'm'], ['Cb', 'Block coefficient', 0.45, 0.9, 0.01], ['V', 'Service / approach speed', 4, 30, 0.1, 'kn'], ['lcb', 'LCB from midship, + fwd', -5, 5, 0.1, '% L'], ['CR3', 'Residuary resistance CR ×10³', 0, 4, 0.05]]],
  ['Propeller', [['D', 'Diameter', 0.8, 12, 0.01, 'm'], ['Z', 'Blades', 2, 7, 1], ['AeA0', 'Expanded area ratio', 0.3, 1.05, 0.01], ['PD', 'Pitch ratio P/D', 0.5, 1.4, 0.01]]],
  ['Rudder', [['AR', 'Area (each)', 1, 200, 0.1, 'm²'], ['HR', 'Height', 1, 20, 0.1, 'm']]],
  ['Engine (per shaft)', [['MCR', 'MCR', 100, 90000, 10, 'kW'], ['rpmMCR', 'Engine rpm at MCR', 50, 2000, 1, 'rpm'], ['gear', 'Gear ratio (1 = direct)', 1, 10, 0.01], ['etaS', 'Shaft / gear efficiency', 0.9, 1, 0.005]]],
];

export function hullInfo(h: Hull, manoeuvring = false) {
  const warn = [...(manoeuvring ? derivRange(h).map((x) => `Manoeuvring regression range: ${x}`) : []), ...(inRange(h) ? [] : ['Propeller outside the B-series range (Z 2–7, Ae/A0 0.30–1.05, P/D 0.5–1.4)'])];
  return `<div class="calc"><div class="r"><span>Displacement</span><b>${Math.round(disp(h) / 1000).toLocaleString('en-US')} t</b></div><div class="r"><span>Froude number</span><b>${Fn(h).toFixed(3)}</b></div><div class="r"><span>L/B · B/T</span><b>${(h.L / h.B).toFixed(2)} · ${(h.B / h.T).toFixed(2)}</b></div><div class="r"><span>Speed</span><b>${(h.V * KN).toFixed(2)} m/s</b></div></div>
    ${warn.length ? `<ul class="alerts" style="margin-top:8px">${warn.map((w) => `<li class="warn"><span>${esc(w)}</span></li>`).join('')}</ul>` : ''}
    ${Fn(h) > 0.24 ? '<p class="fine">Fn above 0.24: wave resistance matters — set CR from model tests or a fuller method.</p>' : ''}`;
}
export function hullForm(key: string, h: Hull, manoeuvring = false) {
  return `<form class="card hullform" data-hull novalidate>
    <div class="ch"><h2>Ship</h2></div>
    <label class="f">Starting point<select name="_preset">${opt('custom', 'Custom', key)}${Object.entries(PRESETS).map(([k, p]) => opt(k, p.name, key)).join('')}</select></label>
    ${GROUPS.map(([g, fs]) => `<fieldset><legend>${g}</legend><div class="fgrid">${fs.map(([k, l, mn, mx, st, u]) => `<label class="f">${l}${u ? ` <span class="muted">(${u})</span>` : ''}<input type="number" name="${k}" min="${mn}" max="${mx}" step="${st}" value="${h[k]}" /></label>`).join('')}
      ${g === 'Hull' ? `<label class="f">Stern<select name="Fa">${opt('-2', 'U-shaped', h.Fa)}${opt('0', 'Normal', h.Fa)}${opt('2', 'V-shaped', h.Fa)}</select></label>` : ''}
      ${g === 'Propeller' ? `<label class="f">Propellers<select name="screws">${opt('1', 'Single screw', h.screws)}${opt('2', 'Twin screw', h.screws)}</select></label>` : ''}</div></fieldset>`).join('')}
    <div data-hullinfo>${hullInfo(h, manoeuvring)}</div>
  </form>`;
}
/** read the form; returns null if a value is missing */
export function readHull(f: HTMLFormElement, base: Hull): Hull | null {
  const n: Hull = { ...base };
  for (const el of Array.from(f.elements) as HTMLInputElement[]) {
    if (!el.name || el.name === '_preset') continue;
    const v = +el.value; if (!isFinite(v) || el.value === '') return null;
    (n as unknown as Record<string, number>)[el.name] = v;
  }
  n.Z = Math.round(n.Z); n.screws = (n.screws === 2 ? 2 : 1);
  if (n.L <= 0 || n.B <= 0 || n.T <= 0 || n.D <= 0 || n.V <= 0 || n.Cb <= 0.3 || n.Cb >= 1) return null;
  return n;
}
/** wire a hull form inside root; cb receives (key, hull) whenever it changes */
export function bindHull(root: HTMLElement, cb: (key: string, h: Hull) => void, get: () => Hull) {
  let tmr = 0;
  root.addEventListener('change', (e) => {
    const t = e.target as HTMLSelectElement;
    if (t.name === '_preset') { if (t.value !== 'custom') { const h = { ...PRESETS[t.value] }; saveHull(t.value, h); cb(t.value, h); } return; }
    const f = t.closest<HTMLFormElement>('form[data-hull]'); if (!f) return;
    const h = readHull(f, get()); if (h) { saveHull('custom', h); cb('custom', h); }
  });
  root.addEventListener('input', (e) => {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('form[data-hull]'); if (!f || (e.target as HTMLElement).tagName === 'SELECT') return;
    clearTimeout(tmr); tmr = window.setTimeout(() => { const h = readHull(f, get()); if (h) { saveHull('custom', h); cb('custom', h); } }, 500);
  });
}
