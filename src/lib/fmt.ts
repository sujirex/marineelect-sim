/** Formatting helpers shared by every page. */
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function date(iso: string | null | undefined, withYear = true) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${+d} ${MON[+m - 1]}${withYear ? ' ' + y : ''}`;
}
export const monthYear = (iso: string) => `${MON[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;

/** Money in the project currency. INR uses lakh / crore, others use thousand / million. */
export function money(v: number | null | undefined, cur = 'INR', digits = 2) {
  if (v == null || !isFinite(v)) return '—';
  const neg = v < 0 ? '−' : '', a = Math.abs(v);
  if (cur === 'INR') {
    if (a >= 1e7) return `${neg}₹${(a / 1e7).toFixed(digits)} cr`;
    if (a >= 1e5) return `${neg}₹${(a / 1e5).toFixed(digits)} L`;
    return `${neg}₹${Math.round(a).toLocaleString('en-IN')}`;
  }
  const sym = ({ USD: '$', EUR: '€', GBP: '£', NOK: 'kr ', SGD: 'S$' } as Record<string, string>)[cur] ?? cur + ' ';
  if (a >= 1e6) return `${neg}${sym}${(a / 1e6).toFixed(digits)} M`;
  if (a >= 1e3) return `${neg}${sym}${(a / 1e3).toFixed(1)} k`;
  return `${neg}${sym}${Math.round(a)}`;
}
export const pct = (v: number | null | undefined, d = 0) => (v == null || !isFinite(v) ? '—' : `${v.toFixed(d)}%`);
export const idx = (v: number | null | undefined) => (v == null || !isFinite(v) ? '—' : v.toFixed(2));
export const num = (v: number, d = 0) => v.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });
export const signed = (v: number, d = 0) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`;
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
