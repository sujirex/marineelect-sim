/** Small SVG chart kit: time-series lines, demand-vs-capacity bars, fault-level bars. Hover targets carry data-tip. */
import { esc } from '../fmt';
const toMs = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z');

export interface Series { key: string; label: string; cls: string; pts: { date: string; y: number }[]; dash?: boolean; tip?: (p: { date: string; y: number }) => string }
interface LineOpts {
  w?: number; h?: number; series: Series[]; yFmt: (v: number) => string; yMax?: number; yMin?: number;
  marks?: { date: string; label: string; cls: string }[]; hlines?: { y: number; label: string; cls: string }[];
  xFrom?: string; xTo?: string; label: string;
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function lineChart(o: LineOpts) {
  const W = o.w ?? 760, H = o.h ?? 280, L = 64, R = 16, T = 14, B = 34;
  const all = o.series.flatMap((s) => s.pts);
  if (!all.length) return `<p class="empty">No data yet.</p>`;
  const xs = all.map((p) => toMs(p.date));
  const x0 = o.xFrom ? toMs(o.xFrom) : Math.min(...xs), x1 = Math.max(o.xTo ? toMs(o.xTo) : 0, ...xs, ...(o.marks ?? []).map((m) => toMs(m.date)));
  const yMin = o.yMin ?? 0;
  const rawMax = Math.max(...all.map((p) => p.y), ...(o.hlines ?? []).map((h) => h.y));
  const step = o.yMax != null ? (o.yMax - yMin) / 4 : niceMax((rawMax - yMin) / 4 || 1);
  const yMax = o.yMax ?? yMin + step * Math.max(1, Math.ceil((rawMax - yMin) / step));
  const sx = (ms: number) => L + ((ms - x0) / Math.max(1, x1 - x0)) * (W - L - R);
  const sy = (v: number) => T + (1 - (v - yMin) / Math.max(1e-9, yMax - yMin)) * (H - T - B);
  const nT = Math.round((yMax - yMin) / step);
  const grid = Array.from({ length: nT + 1 }, (_, i) => i / nT).map((f) => { const v = yMin + (yMax - yMin) * f; return `<line x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}" class="grid" /><text x="${L - 8}" y="${sy(v) + 4}" class="tick end">${esc(o.yFmt(v))}</text>`; }).join('');
  // month ticks
  const ticks: string[] = []; const d = new Date(x0); d.setUTCDate(1);
  const months = (x1 - x0) / (30 * 864e5), mStep = months > 18 ? 3 : months > 9 ? 2 : 1;
  for (let i = 0; i < 60; i++) {
    const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1); if (m > x1) break; if (m < x0 || i % mStep) continue;
    const md = new Date(m);
    ticks.push(`<line x1="${sx(m)}" x2="${sx(m)}" y1="${H - B}" y2="${H - B + 4}" class="axis" /><text x="${sx(m)}" y="${H - B + 17}" class="tick mid">${MON[md.getUTCMonth()]}${md.getUTCMonth() === 0 || i === 0 ? ' ' + String(md.getUTCFullYear()).slice(2) : ''}</text>`);
  }
  const marks = (o.marks ?? []).map((m, i) => { const mx = sx(toMs(m.date)), right = mx > W - 90; return `<line x1="${mx}" x2="${mx}" y1="${T}" y2="${H - B}" class="mark ${m.cls}" /><text x="${right ? mx - 4 : mx + 4}" y="${T + 10 + i * 13}" class="mark-l ${m.cls}${right ? ' end' : ''}">${esc(m.label)}</text>`; }).join('');
  const used: number[] = [];
  const hl = (o.hlines ?? []).slice().sort((a, b) => b.y - a.y).map((h) => {
    let ty = sy(h.y) - 5;                                  // label above the line, or below if it would collide
    if (used.some((u) => Math.abs(u - ty) < 13)) ty = sy(h.y) + 14;
    used.push(ty);
    return `<line x1="${L}" x2="${W - R}" y1="${sy(h.y)}" y2="${sy(h.y)}" class="mark ${h.cls}" /><text x="${L + 6}" y="${ty}" class="mark-l ${h.cls}">${esc(h.label)}</text>`;
  }).join('');
  const lines = o.series.map((s) => {
    if (!s.pts.length) return '';
    const path = s.pts.map((p, i) => `${i ? 'L' : 'M'}${sx(toMs(p.date)).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
    const hits = s.pts.map((p) => `<circle cx="${sx(toMs(p.date)).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="8" class="hit" tabindex="-1" data-tip="${esc(s.tip ? s.tip(p) : `${s.label}\n${p.date}: ${o.yFmt(p.y)}`)}" />`).join('');
    const last = s.pts[s.pts.length - 1];
    return `<path d="${path}" class="ln ${s.cls}${s.dash ? ' dash' : ''}" /><circle cx="${sx(toMs(last.date))}" cy="${sy(last.y)}" r="4" class="dot ${s.cls}" />${hits}`;
  }).join('');
  const legend = o.series.map((s) => `<span class="lg"><i class="sw ${s.cls}${s.dash ? ' dash' : ''}"></i>${esc(s.label)}</span>`).join('');
  return `<div class="chart"><div class="legend">${legend}</div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label)}">${grid}<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis" />${ticks.join('')}${hl}${marks}${lines}</svg></div>`;
}

export function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}


/** Categorical slots for consumer groups — fixed order (validated set, see the Guide); the rest fold into "Other" */
export const CAT_SLOTS = 7;
export const catClass = (i: number) => (i < CAT_SLOTS ? `c${i + 1}` : 'cx');

export interface DemandRow { key: string; label: string; parts: { name: string; kw: number }[]; total: number; onlineKW: number; targetKW: number; n1KW?: number; sets: string; tip: string }
/**
 * One horizontal bar per operating condition: demand (stacked by consumer group when parts are given),
 * the capacity of the sets on line (solid tick), the loading target (dashed) and the N−1 capacity (dotted).
 */
export function demandChart(rows: DemandRow[], groups: string[], label: string, w = 760) {
  const rowH = 34, L = 150, R = 20, T = 8, B = 28, H = T + rows.length * rowH + B;
  const max = niceMax(Math.max(1, ...rows.flatMap((r) => [r.total, r.onlineKW, r.n1KW ?? 0])) / 4) * 4;
  const sx = (v: number) => L + (v / max) * (w - L - R);
  const ticks = [0, 1, 2, 3, 4].map((i) => { const v = (max / 4) * i; return `<line x1="${sx(v)}" x2="${sx(v)}" y1="${T}" y2="${H - B}" class="grid" /><text x="${sx(v)}" y="${H - B + 16}" class="tick mid">${Math.round(v).toLocaleString('en-US')}</text>`; }).join('');
  const body = rows.map((r, i) => {
    const y = T + i * rowH + 7, h = rowH - 14;
    let x = L; const segs = r.parts.map((p) => {
      const gi = groups.indexOf(p.name);
      const x0 = x, x1 = x + (p.kw / max) * (w - L - R); x = x1;
      const cls = gi < 0 ? 'cx' : catClass(gi);
      return `<rect x="${x0.toFixed(1)}" y="${y}" width="${Math.max(0, x1 - x0 - (x1 - x0 > 3 ? 2 : 0)).toFixed(1)}" height="${h}" rx="2" class="seg-${cls}" data-tip="${esc(`${r.label} · ${p.name}\n${Math.round(p.kw).toLocaleString('en-US')} kW`)}" />`;
    }).join('');
    const cap = r.onlineKW ? `<line x1="${sx(r.onlineKW)}" x2="${sx(r.onlineKW)}" y1="${y - 5}" y2="${y + h + 5}" class="cap-on" /><line x1="${sx(r.targetKW)}" x2="${sx(r.targetKW)}" y1="${y - 3}" y2="${y + h + 3}" class="cap-tg" />` : '';
    const n1 = r.n1KW ? `<line x1="${sx(r.n1KW)}" x2="${sx(r.n1KW)}" y1="${y - 3}" y2="${y + h + 3}" class="cap-n1" />` : '';
    const lbl = `<text x="${L - 10}" y="${y + h / 2 - 1}" class="rl end">${esc(r.label)}</text><text x="${L - 10}" y="${y + h / 2 + 11}" class="tick end">${esc(r.sets)}</text>`;
    const val = `<text x="${Math.min(sx(Math.max(r.total, r.onlineKW)) + 6, w - R - 2)}" y="${y + h / 2 + 4}" class="tick${sx(Math.max(r.total, r.onlineKW)) + 60 > w ? ' end' : ''}">${Math.round(r.total).toLocaleString('en-US')} kW</text>`;
    return `<g>${lbl}<rect x="${L}" y="${y - 6}" width="${w - L - R}" height="${h + 12}" class="hit" data-tip="${esc(r.tip)}" />${segs}${cap}${n1}${val}</g>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${H}" role="img" aria-label="${esc(label)}" class="dchart">${ticks}<line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis" />${body}<text x="${w - R}" y="${H - 2}" class="cap end">kW</text></svg>`;
}

/** Vertical bars with a limit marker per bar (fault level vs breaker rating, loading vs target) */
export function limitBars(rows: { label: string; v: number; limit?: number; tip: string; bad?: boolean }[], label: string, unit: string, w = 760, h = 240) {
  const L = 48, R = 12, T = 26, B = 64;
  const max = niceMax(Math.max(1, ...rows.flatMap((r) => [r.v, r.limit ?? 0])) / 4) * 4;
  const bw = (w - L - R) / Math.max(1, rows.length);
  const sy = (v: number) => T + (1 - v / max) * (h - T - B);
  const grid = [0, 1, 2, 3, 4].map((i) => { const v = (max / 4) * i; return `<line x1="${L}" x2="${w - R}" y1="${sy(v)}" y2="${sy(v)}" class="grid" /><text x="${L - 6}" y="${sy(v) + 4}" class="tick end">${Math.round(v)}</text>`; }).join('');
  const bars = rows.map((r, i) => {
    const x = L + i * bw + bw * 0.2, bwid = bw * 0.6;
    const lim = r.limit ? `<line x1="${x - 4}" x2="${x + bwid + 4}" y1="${sy(r.limit)}" y2="${sy(r.limit)}" class="lim" />` : '';
    const lab = r.label.length > 16 ? r.label.slice(0, 15) + '…' : r.label;
    return `<g><rect x="${x}" y="${sy(r.v)}" width="${bwid}" height="${Math.max(0, h - B - sy(r.v))}" rx="3" class="vbar${r.bad ? ' bad' : ''}" />${lim}
      <text x="${x + bwid / 2}" y="${sy(r.v) - 5}" class="tick mid">${r.v.toFixed(1)}</text>
      <text transform="translate(${x + bwid / 2},${h - B + 12}) rotate(30)" class="tick">${esc(lab)}</text>
      <rect x="${L + i * bw}" y="${T}" width="${bw}" height="${h - T - B}" class="hit" data-tip="${esc(r.tip)}" /></g>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" class="dchart">${grid}<line x1="${L}" x2="${w - R}" y1="${h - B}" y2="${h - B}" class="axis" />${bars}<text x="${L - 6}" y="12" class="cap end">${esc(unit)}</text></svg>`;
}
