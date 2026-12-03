/** Wageningen B-series open-water characteristics: first quadrant polynomials and four-quadrant series. */
import { KT as TKT, KQ as TKQ, Q4 } from './bseries-data';

export interface Prop { Z: number; AeA0: number; PD: number }
const poly = (M: number[][], J: number, p: Prop) => M.reduce((s, [c, a, b, e, z]) => s + c * J ** a * p.PD ** b * p.AeA0 ** e * p.Z ** z, 0);
export const KT = (J: number, p: Prop) => poly(TKT, J, p);
export const KQ = (J: number, p: Prop) => poly(TKQ, J, p);
export const eta0 = (J: number, p: Prop) => { const kq = KQ(J, p); return kq > 0 && J > 0 ? (J * KT(J, p)) / (2 * Math.PI * kq) : 0; };
/** advance ratio where thrust becomes zero (end of the useful curve) */
export function jZero(p: Prop) { let lo = 0, hi = 2; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (KT(m, p) > 0) lo = m; else hi = m; } return lo; }
export function curves(p: Prop, n = 60) {
  const j0 = jZero(p), out: { J: number; KT: number; KQ10: number; eta: number }[] = [];
  for (let i = 0; i <= n; i++) { const J = (j0 * i) / n; out.push({ J, KT: KT(J, p), KQ10: 10 * KQ(J, p), eta: eta0(J, p) }); }
  return out;
}
export const inRange = (p: Prop) => p.Z >= 2 && p.Z <= 7 && p.AeA0 >= 0.3 && p.AeA0 <= 1.05 && p.PD >= 0.5 && p.PD <= 1.4;

/* ───────── four quadrants ───────── */
/** nearest tabulated 4Q propeller: B4-70 for its P/D range, otherwise by blades and area at P/D 1.0 */
export function q4Model(p: Prop) {
  if (p.Z === 4) {
    const opts: [string, number][] = [['B4_70_5', 0.5], ['B4_70_6', 0.6], ['B4_70_8', 0.8], ['B4_70_1', 1.0], ['B4_70_12', 1.2], ['B4_70_14', 1.4]];
    return opts.reduce((a, b) => (Math.abs(b[1] - p.PD) < Math.abs(a[1] - p.PD) ? b : a))[0];
  }
  const byZ: Record<number, string> = { 3: 'B3_65_1', 5: 'B5_75_1', 6: 'B6_80_1', 7: 'B7_85_1' };
  return byZ[p.Z] ?? 'B4_70_1';
}
/** CT*, CQ* at hydrodynamic pitch angle β (rad, 0–2π) */
export function ctcq(model: string, beta: number) {
  const M = Q4[model]; let ct = 0, cq = 0;
  for (const [k, at, bt, aq, bq] of M) { ct += at * Math.cos(k * beta) + bt * Math.sin(k * beta); cq += aq * Math.cos(k * beta) + bq * Math.sin(k * beta); }
  return { ct: ct / 100, cq: -cq / 1000 };
}
/** β from advance speed Va (m/s) and revolutions n (rps) */
export function betaOf(va: number, n: number, D: number) {
  const vr = 0.7 * Math.PI * n * D;
  if (Math.abs(n) < 1e-9) return va >= 0 ? Math.PI / 2 : (3 * Math.PI) / 2;
  const a = Math.atan(va / vr);
  if (va >= 0 && n > 0) return a; if (n < 0) return Math.PI + a; return 2 * Math.PI + a;
}
/** thrust (N) and torque (N·m) in any quadrant; the four-quadrant data is scaled to match the chosen propeller's KT/KQ at J = 0 */
export function thrustTorque(p: Prop, D: number, va: number, n: number, rho = 1025, model = q4Model(p)) {
  const beta = betaOf(va, n, D), { ct, cq } = ctcq(model, beta);
  const vr2 = va * va + (0.7 * Math.PI * n * D) ** 2;
  const k = ct0Scale(p, model);
  const A = (Math.PI / 4) * D * D;
  return { T: ct * k.t * 0.5 * rho * vr2 * A, Q: cq * k.q * 0.5 * rho * vr2 * A * D, beta };
}
const scaleCache = new Map<string, { t: number; q: number }>();
function ct0Scale(p: Prop, model: string) {
  const key = `${model}|${p.Z}|${p.AeA0}|${p.PD}`; const c = scaleCache.get(key); if (c) return c;
  const f = 8 / (Math.PI * (0.7 * Math.PI) ** 2); // CT* at J = 0 = KT · 8 / (π (0.7π)²)
  const { ct, cq } = ctcq(model, 0);
  const s = { t: (KT(0, p) * f) / ct, q: (KQ(0, p) * f) / cq };
  scaleCache.set(key, s); return s;
}
