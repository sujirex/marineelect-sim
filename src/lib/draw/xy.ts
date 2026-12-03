/** Numeric XY charts and the ship-track plot. SVG strings; hover targets carry data-tip. */
import { esc } from '../fmt';

export interface Series { label: string; cls: string; pts: [number, number][]; dash?: boolean; axis?: 'right' }
export interface XYOpts {
  label: string; xLabel: string; yLabel: string; y2Label?: string; w?: number; h?: number;
  xMin?: number; xMax?: number; yMin?: number; yMax?: number; y2Min?: number; y2Max?: number;
  hlines?: { y: number; label: string; cls?: string }[]; vlines?: { x: number; label: string; cls?: string }[];
  points?: { x: number; y: number; label: string; cls?: string }[];
  fmtX?: (v: number) => string; fmtY?: (v: number) => string; fmtY2?: (v: number) => string; tip?: (x: number) => string;
}
export function nice(span: number, n = 5) {
  const raw = span / n, mag = 10 ** Math.floor(Math.log10(Math.abs(raw) || 1)), r = raw / mag;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag;
}
const ext = (v: number[]) => [Math.min(...v), Math.max(...v)];
export function xyChart(series: Series[], o: XYOpts) {
  const W = o.w ?? 720, H = o.h ?? 280, L = 58, R = o.y2Label ? 58 : 16, T = 14, B = 42;
  const left = series.filter((s) => s.axis !== 'right'), right = series.filter((s) => s.axis === 'right');
  const xs = series.flatMap((s) => s.pts.map((p) => p[0]));
  let [x0, x1] = ext(xs); x0 = o.xMin ?? x0; x1 = o.xMax ?? x1; if (x1 === x0) x1 = x0 + 1;
  const ys = left.flatMap((s) => s.pts.map((p) => p[1])).concat((o.hlines ?? []).map((h) => h.y), (o.points ?? []).map((p) => p.y));
  let [y0, y1] = ext(ys.length ? ys : [0, 1]); y0 = o.yMin ?? Math.min(y0, 0 < y0 && y0 < (y1 - y0) * 0.6 ? 0 : y0); y1 = o.yMax ?? y1; if (y1 === y0) y1 = y0 + 1;
  const ys2 = right.flatMap((s) => s.pts.map((p) => p[1]));
  let [z0, z1] = ext(ys2.length ? ys2 : [0, 1]); z0 = o.y2Min ?? z0; z1 = o.y2Max ?? z1; if (z1 === z0) z1 = z0 + 1;
  const sx = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  const sy = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const sz = (v: number) => T + (1 - (v - z0) / (z1 - z0)) * (H - T - B);
  const fx = o.fmtX ?? ((v: number) => String(+v.toFixed(2))), fy = o.fmtY ?? ((v: number) => String(+v.toFixed(2))), fz = o.fmtY2 ?? fy;
  const out: string[] = [];
  const xs_ = nice(x1 - x0), ys_ = nice(y1 - y0);
  for (let v = Math.ceil(x0 / xs_) * xs_; v <= x1 + 1e-9; v += xs_) out.push(`<line x1="${sx(v)}" x2="${sx(v)}" y1="${T}" y2="${H - B}" class="grid" /><text x="${sx(v)}" y="${H - B + 15}" class="tick mid">${fx(v)}</text>`);
  for (let v = Math.ceil(y0 / ys_) * ys_; v <= y1 + 1e-9; v += ys_) out.push(`<line x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}" class="grid" /><text x="${L - 6}" y="${sy(v) + 4}" class="tick end">${fy(v)}</text>`);
  if (right.length) { const zs = nice(z1 - z0); for (let v = Math.ceil(z0 / zs) * zs; v <= z1 + 1e-9; v += zs) out.push(`<text x="${W - R + 6}" y="${sz(v) + 4}" class="tick">${fz(v)}</text>`); }
  out.push(`<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis" /><line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis" />`);
  for (const h of o.hlines ?? []) out.push(`<line x1="${L}" x2="${W - R}" y1="${sy(h.y)}" y2="${sy(h.y)}" class="${h.cls ?? 'lim'}" /><text x="${W - R - 4}" y="${sy(h.y) - 5}" class="tick end lbl">${esc(h.label)}</text>`);
  for (const v of o.vlines ?? []) out.push(`<line x1="${sx(v.x)}" x2="${sx(v.x)}" y1="${T}" y2="${H - B}" class="${v.cls ?? 'lim'}" /><text x="${sx(v.x) + 4}" y="${T + 10}" class="tick lbl">${esc(v.label)}</text>`);
  for (const s of series) {
    const f = s.axis === 'right' ? sz : sy;
    const d = s.pts.filter((p) => isFinite(p[1])).map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${f(p[1]).toFixed(1)}`).join('');
    out.push(`<path d="${d}" class="ln ${s.cls}"${s.dash ? ' stroke-dasharray="5 4"' : ''} />`);
  }
  for (const p of o.points ?? []) out.push(`<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="5" class="op ${p.cls ?? ''}" /><text x="${sx(p.x) + 8}" y="${sy(p.y) - 8}" class="tick lbl">${esc(p.label)}</text>`);
  // hover columns
  if (o.tip) { const n = 40; for (let i = 0; i < n; i++) { const xv = x0 + ((x1 - x0) * (i + 0.5)) / n; out.push(`<rect x="${sx(x0 + ((x1 - x0) * i) / n)}" y="${T}" width="${(W - L - R) / n}" height="${H - T - B}" class="hit" data-tip="${esc(o.tip(xv))}" />`); } }
  out.push(`<text x="${(L + W - R) / 2}" y="${H - 6}" class="cap mid">${esc(o.xLabel)}</text><text transform="translate(13,${(T + H - B) / 2}) rotate(-90)" class="cap mid">${esc(o.yLabel)}</text>`);
  if (o.y2Label) out.push(`<text transform="translate(${W - 10},${(T + H - B) / 2}) rotate(90)" class="cap mid">${esc(o.y2Label)}</text>`);
  const legend = series.length > 1 ? `<div class="legend">${series.map((s) => `<span class="lg"><i class="sw ${s.cls}${s.dash ? ' dash' : ''}"></i>${esc(s.label)}</span>`).join('')}</div>` : '';
  return `${legend}<svg viewBox="0 0 ${W} ${H}" class="chart xy" role="img" aria-label="${esc(o.label)}">${out.join('')}</svg>`;
}

/** Plan view of the track with the ship outline drawn to scale every `every` seconds; north up, x = advance */
export function trackPlot(tracks: { label: string; cls: string; pts: { t: number; x: number; y: number; psi: number }[] }[], L: number, B: number, label: string, every = 60, marks: { x: number; y: number; label: string }[] = []) {
  const all = tracks.flatMap((t) => t.pts);
  const xs = all.map((p) => p.y), ys = all.map((p) => p.x); // east = y (starboard), north = x
  let [e0, e1] = ext(xs.concat([-L, L])), [n0, n1] = ext(ys.concat([-L, L]));
  const pad = L * 0.7; e0 -= pad; e1 += pad; n0 -= pad; n1 += pad;
  const W = 720, spanE = e1 - e0, spanN = n1 - n0, H = Math.max(280, Math.min(480, (W * spanN) / spanE));
  const sc = Math.min((W - 60) / spanE, (H - 40) / spanN);
  const ox = 40 + ((W - 60) - spanE * sc) / 2, oy = 10 + ((H - 40) - spanN * sc) / 2;
  const px = (e: number) => ox + (e - e0) * sc, py = (n: number) => oy + (n1 - n) * sc;
  const out: string[] = [];
  const gstep = nice(Math.max(spanE, spanN) / L, 6) * L;
  for (let v = Math.ceil(e0 / gstep) * gstep; v <= e1; v += gstep) out.push(`<line x1="${px(v)}" x2="${px(v)}" y1="${py(n1)}" y2="${py(n0)}" class="grid" /><text x="${px(v)}" y="${py(n0) + 14}" class="tick mid">${(v / L).toFixed(v % L ? 1 : 0)}L</text>`);
  for (let v = Math.ceil(n0 / gstep) * gstep; v <= n1; v += gstep) out.push(`<line x1="${px(e0)}" x2="${px(e1)}" y1="${py(v)}" y2="${py(v)}" class="grid" /><text x="${px(e0) - 6}" y="${py(v) + 4}" class="tick end">${(v / L).toFixed(v % L ? 1 : 0)}L</text>`);
  const hull = (x: number, y: number, psi: number, cls: string, tip: string) => {
    const pts = [[0.5, 0], [0.38, 0.5], [-0.5, 0.5], [-0.5, -0.5], [0.38, -0.5]].map(([a, b]) => { const lx = a * L, ly = b * B; const n = x + lx * Math.cos(psi) - ly * Math.sin(psi), e = y + lx * Math.sin(psi) + ly * Math.cos(psi); return `${px(e).toFixed(1)},${py(n).toFixed(1)}`; });
    return `<polygon points="${pts.join(' ')}" class="hullp ${cls}" data-tip="${esc(tip)}" />`;
  };
  for (const tr of tracks) {
    out.push(`<path d="${tr.pts.map((p, i) => `${i ? 'L' : 'M'}${px(p.y).toFixed(1)},${py(p.x).toFixed(1)}`).join('')}" class="ln ${tr.cls}" />`);
    for (const p of tr.pts) if (Math.round(p.t) % every === 0) out.push(hull(p.x, p.y, p.psi, tr.cls, `${tr.label}\nt = ${Math.round(p.t)} s · heading ${((p.psi * 180) / Math.PI).toFixed(0)}°`));
  }
  for (const m of marks) out.push(`<circle cx="${px(m.y)}" cy="${py(m.x)}" r="4" class="op" /><text x="${px(m.y) + 7}" y="${py(m.x) + 4}" class="tick lbl">${esc(m.label)}</text>`);
  out.push(`<g transform="translate(${W - 26},26)"><path d="M0,-14 L5,4 L0,0 L-5,4 Z" class="north" /><text y="18" class="tick mid">N</text></g>`);
  const legend = tracks.length > 1 ? `<div class="legend">${tracks.map((t) => `<span class="lg"><i class="sw ${t.cls}"></i>${esc(t.label)}</span>`).join('')}</div>` : '';
  return `${legend}<svg viewBox="0 0 ${W} ${H.toFixed(0)}" class="chart track" role="img" aria-label="${esc(label)}">${out.join('')}</svg>`;
}
