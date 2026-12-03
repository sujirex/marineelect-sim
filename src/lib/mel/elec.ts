/**
 * Electrical engines: currents, load analysis by operating condition, generator sets and N−1,
 * motor-start voltage dip, cable rating / voltage drop / short-circuit withstand, and fault levels.
 *
 * References (see the Guide page for the method in full):
 *  - IEC 60092-352 — cable current ratings at 45 °C ambient, correction factors, 6 % voltage drop limit
 *  - IEC 60092-301 — voltage and frequency tolerances, transient dip
 *  - IEC 61363-1   — short-circuit currents on ships (simplified here)
 *  - SOLAS II-1/41 — main source capacity with any one set stopped
 */
import type { Bus, Cable, CondKey, Generator, Load, Vessel } from './model';
import { COND_KEYS, INSULATION, START_MULT } from './model';

export const SQ3 = Math.sqrt(3);

/* ───────── cable data (copper, 0.6/1 kV) ───────── */
export const SIZES = [1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300];
/** single-core current rating (A), 90 °C conductor, 45 °C ambient — IEC 60092-352 */
export const I0_90 = [18, 23, 30, 40, 52, 72, 96, 127, 157, 196, 242, 293, 339, 389, 444, 522, 601];
/** DC conductor resistance at 20 °C (Ω/km) */
export const R20 = [18.1, 12.1, 7.41, 4.61, 3.08, 1.83, 1.15, 0.727, 0.524, 0.387, 0.268, 0.193, 0.153, 0.124, 0.0991, 0.0754, 0.0601];
/** typical reactance at 50 Hz for multicore / trefoil cables (Ω/km) — scaled with frequency */
export const X50 = [0.12, 0.11, 0.105, 0.1, 0.095, 0.09, 0.085, 0.083, 0.081, 0.08, 0.079, 0.078, 0.077, 0.077, 0.077, 0.076, 0.076];
/** k for copper, 90 °C → 250 °C short-circuit temperature (A·√s/mm²) */
export const K_SC = 143;
export const VD_LIMIT = 6;
export const IR_MIN_MOHM = 1;

const si = (mm2: number) => { const i = SIZES.indexOf(mm2); return i < 0 ? SIZES.findIndex((s) => s >= mm2) : i; };
export const coreFactor = (cores: number) => (cores >= 3 ? 0.7 : cores === 2 ? 0.85 : 1);
/** ambient correction: IEC 60092-352 table for 90 °C cables, otherwise √((Tmax − Ta)/(Tmax − 45)) */
const AMB_90: [number, number][] = [[35, 1.1], [40, 1.05], [45, 1], [50, 0.94], [55, 0.88], [60, 0.82], [65, 0.74], [70, 0.64], [75, 0.58], [80, 0.47]];
export function ambientFactor(tmax: number, ta: number) {
  if (ta >= tmax) return 0;
  if (tmax === 90 && ta >= 35 && ta <= 80) { // IEC 60092-352 table for 90 °C cables, interpolated
    const i = AMB_90.findIndex(([t]) => t >= ta); if (AMB_90[i][0] === ta) return AMB_90[i][1];
    const [t0, f0] = AMB_90[i - 1], [t1, f1] = AMB_90[i]; return f0 + ((f1 - f0) * (ta - t0)) / (t1 - t0);
  }
  return Math.sqrt((tmax - ta) / (tmax - 45));
}
/** rating at 45 °C for a conductor temperature other than 90 °C, by the same heat-balance law */
export const tempClassFactor = (tmax: number) => Math.sqrt((tmax - 45) / 45);
export const rAt = (mm2: number, t: number) => R20[si(mm2)] * (1 + 0.00393 * (t - 20));
export const xAt = (mm2: number, f: number) => X50[si(mm2)] * (f / 50);

/* ───────── buses ───────── */
export const busById = (v: Vessel, id: string) => v.buses.find((b) => b.id === id);
export const childBuses = (v: Vessel, id: string) => v.buses.filter((b) => b.parentId === id);
/** this bus and every bus below it */
export function subtree(v: Vessel, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const c of childBuses(v, out[i])) out.push(c.id);
  return out;
}
export const mainBus = (v: Vessel) => v.buses.find((b) => b.kind === 'MSB' && !b.parentId) ?? v.buses.find((b) => !b.parentId);
export const emergencyBus = (v: Vessel) => v.buses.find((b) => b.kind === 'ESB');
/** path from the bus up to the top (bus first) */
export function pathUp(v: Vessel, id: string): Bus[] {
  const out: Bus[] = []; let b = busById(v, id); const seen = new Set<string>();
  while (b && !seen.has(b.id)) { out.push(b); seen.add(b.id); b = b.parentId ? busById(v, b.parentId) : undefined; }
  return out;
}

/* ───────── consumers ───────── */
export const inputKW = (l: Load) => l.kW / (l.eff || 1);
export const tanPhi = (pf: number) => Math.tan(Math.acos(Math.min(1, Math.max(0.05, pf))));
/** rated line current of one unit (A) */
export function ratedCurrent(kWin: number, volts: number, pf: number, phases: 1 | 3) {
  if (!volts || !pf) return 0;
  return (kWin * 1000) / ((phases === 3 ? SQ3 : 1) * volts * pf);
}
export const loadCurrent = (v: Vessel, l: Load) => ratedCurrent(inputKW(l), busById(v, l.busId)?.voltage ?? 440, l.pf, l.phases);
export const genCurrent = (g: Generator) => (g.ratedKVA * 1000) / (SQ3 * g.voltage);
export const genKW = (g: Generator) => g.ratedKVA * g.pf;

/* ───────── load analysis ───────── */
export interface Demand { pC: number; qC: number; pI: number; qI: number; p: number; q: number; s: number; pf: number }
const zero = (): Demand => ({ pC: 0, qC: 0, pI: 0, qI: 0, p: 0, q: 0, s: 0, pf: 1 });
/** kW drawn by one consumer line in one condition (all running units) */
export function useKW(l: Load, c: CondKey) {
  const u = l.use[c]; if (!u || l.duty === 'S') return 0;
  return Math.min(u[0], l.qty) * u[1] * inputKW(l);
}
function finish(d: Demand, div: number) {
  d.p = d.pC + d.pI * div; d.q = d.qC + d.qI * div; d.s = Math.hypot(d.p, d.q); d.pf = d.s ? d.p / d.s : 1; return d;
}
/** Demand of a set of buses in one condition. Transformer losses taken as 1.5 % of throughput. */
export function busDemand(v: Vessel, busIds: string[], c: CondKey): Demand {
  const d = zero(), set = new Set(busIds), div = v.diversity[c] ?? 0.5;
  for (const l of v.loads) {
    if (!set.has(l.busId)) continue;
    const p = useKW(l, c); if (!p) continue;
    const q = p * tanPhi(l.pf);
    let k = 1;
    for (const b of pathUp(v, l.busId)) { if (!set.has(b.id)) break; if (b.feed === 'tx' && b.parentId && set.has(b.parentId)) k *= 1.015; }
    if (l.duty === 'I') { d.pI += p * k; d.qI += q * k; } else { d.pC += p * k; d.qC += q * k; }
  }
  return finish(d, div);
}
/** Ship demand in a condition: whole tree from the main bus, or the emergency bus alone in 'emer' */
export function shipDemand(v: Vessel, c: CondKey): Demand {
  const top = c === 'emer' ? emergencyBus(v) ?? mainBus(v) : mainBus(v);
  if (!top) return zero();
  return busDemand(v, subtree(v, top.id), c);
}
export const allDemand = (v: Vessel) => Object.fromEntries(COND_KEYS.map((c) => [c, shipDemand(v, c)])) as Record<CondKey, Demand>;
/** demand per category in a condition (kW, before diversity split) */
export function byCategory(v: Vessel, c: CondKey) {
  const top = c === 'emer' ? emergencyBus(v) ?? mainBus(v) : mainBus(v);
  const set = new Set(top ? subtree(v, top.id) : []), div = v.diversity[c] ?? 0.5, out = new Map<string, number>();
  for (const l of v.loads) {
    if (!set.has(l.busId)) continue;
    const p = useKW(l, c) * (l.duty === 'I' ? div : 1);
    if (p) out.set(l.category, (out.get(l.category) ?? 0) + p);
  }
  return [...out.entries()].sort((a, b) => b[1] - a[1]);
}

/* ───────── generators ───────── */
export interface GenPlan {
  cond: CondKey; load: Demand; online: Generator[]; onlineKW: number; onlineKVA: number;
  loadPct: number; kvaPct: number; ok: boolean; reserveKW: number;
  /** SOLAS II-1/41: installed available capacity with the largest set stopped */
  n1KW: number; n1ok: boolean;
}
export const mainSets = (v: Vessel) => v.generators.filter((g) => g.kind !== 'emergency');
/** Fewest available sets (largest first) that keep loading at or under the target; all sets if none suffice */
export function genPlan(v: Vessel, c: CondKey): GenPlan {
  const load = shipDemand(v, c);
  const pool = (c === 'emer' ? v.generators.filter((g) => g.kind === 'emergency') : mainSets(v).filter((g) => g.kind !== 'harbour' || c === 'harb'))
    .filter((g) => g.available).sort((a, b) => genKW(b) - genKW(a));
  const online: Generator[] = []; let kw = 0, kva = 0;
  const target = c === 'emer' ? 1 : v.genTarget;
  for (const g of pool) {
    const min = v.minSets?.[c] ?? 1;
    if (online.length >= min && load.p <= kw * target && load.s <= kva * target) break;
    online.push(g); kw += genKW(g); kva += g.ratedKVA;
  }
  const all = (c === 'emer' ? v.generators.filter((g) => g.kind === 'emergency') : mainSets(v)).filter((g) => g.available);
  const instKW = all.reduce((s, g) => s + genKW(g), 0), big = Math.max(0, ...all.map(genKW));
  const n1KW = c === 'emer' ? instKW : instKW - big;
  return {
    cond: c, load, online, onlineKW: kw, onlineKVA: kva,
    loadPct: kw ? (load.p / kw) * 100 : Infinity, kvaPct: kva ? (load.s / kva) * 100 : Infinity,
    ok: kw > 0 && online.length >= Math.min(v.minSets?.[c] ?? 1, pool.length) && load.p <= kw * target + 1e-6 && load.s <= kva * target + 1e-6, reserveKW: kw - load.p,
    n1KW, n1ok: c === 'emer' ? load.p <= n1KW : load.p <= n1KW + 1e-6,
  };
}
export const allPlans = (v: Vessel) => COND_KEYS.map((c) => genPlan(v, c));

/** Equivalent per-unit reactance of sets running in parallel, on their combined kVA base */
export function parallelX(gens: Generator[], key: 'xd1' | 'xd2') {
  const S = gens.reduce((s, g) => s + g.ratedKVA, 0);
  const inv = gens.reduce((s, g) => s + g.ratedKVA / (g[key] || 0.2), 0);
  return S && inv ? S / inv : Infinity;
}
/**
 * Transient voltage dip when the largest motor that can run in this condition is started
 * with the sets of the plan online: ΔU ≈ x'd·Sst / (Sg + x'd·Sst) — the motor's locked-rotor
 * kVA forms a divider with the sets' transient reactance. Limit 15 % (IEC 60092-301 class practice).
 */
export interface Dip { load: Load | null; startKVA: number; dipPct: number; ok: boolean }
export function motorStartDip(v: Vessel, plan: GenPlan): Dip {
  const top = plan.cond === 'emer' ? emergencyBus(v) : mainBus(v);
  if (!top || !plan.online.length) return { load: null, startKVA: 0, dipPct: 0, ok: true };
  const set = new Set(subtree(v, top.id));
  let best: Load | null = null, sk = 0;
  for (const l of v.loads) {
    if (!set.has(l.busId) || l.starter === 'none' || l.duty === 'S') continue;
    const u = l.use[plan.cond]; if (!u || !u[0]) continue;
    const b = busById(v, l.busId)!;
    const s = (SQ3 * b.voltage * loadCurrent(v, l) * START_MULT[l.starter]) / 1000;
    if (s > sk) { sk = s; best = l; }
  }
  const x = parallelX(plan.online, 'xd1'), S = plan.onlineKVA;
  const dip = S ? (x * sk) / (S + x * sk) * 100 : 0;
  return { load: best, startKVA: sk, dipPct: dip, ok: dip <= 15 };
}

/* ───────── cables ───────── */
export interface CableCheck {
  ib: number; iz: number; izSource: 'table' | 'maker' | 'none'; util: number;
  vdPct: number; vdTotal: number; withstandKA: number; faultKA: number; tClear: number;
  status: 'ok' | 'warn' | 'bad'; issues: string[]; volts: number; pf: number;
}
/** design current of the circuit a cable feeds */
export function designCurrent(v: Vessel, c: Cable, demand?: Map<string, number>): { ib: number; pf: number } {
  const t = c.to;
  if (t.kind === 'load') { const l = v.loads.find((x) => x.id === t.id); return l ? { ib: loadCurrent(v, l), pf: l.pf } : { ib: 0, pf: 0.85 }; }
  if (t.kind === 'gen') { const g = v.generators.find((x) => x.id === t.id); return g ? { ib: genCurrent(g), pf: g.pf } : { ib: 0, pf: 0.8 }; }
  if (t.kind === 'bus') {
    const b = busById(v, t.id); if (!b) return { ib: 0, pf: 0.85 };
    const from = busById(v, c.fromBusId);
    // a transformer feeder carries the transformer's rated current on the side the cable is on
    if (b.feed === 'tx' && b.txKVA) { const onPrimary = from?.id === b.parentId, u = onPrimary ? from!.voltage : b.voltage, k = (onPrimary ? from!.phases : b.phases) === 3 ? SQ3 : 1; return { ib: (b.txKVA * 1000) / (k * u), pf: 0.85 }; }
    const kva = demand?.get(b.id) ?? maxBusKVA(v, b.id);
    return { ib: (kva * 1000) / ((b.phases === 3 ? SQ3 : 1) * b.voltage), pf: 0.85 };
  }
  return { ib: c.measuredA ?? 0, pf: 0.85 };
}
export function maxBusKVA(v: Vessel, id: string) {
  let m = 0; const ids = subtree(v, id);
  for (const c of COND_KEYS) m = Math.max(m, busDemand(v, ids, c).s);
  return m;
}
export function cableIz(c: Cable, volts: number): { iz: number; src: CableCheck['izSource'] } {
  if (c.ratingA) return { iz: c.ratingA * Math.max(1, c.parallel), src: 'maker' };
  if (volts > 1000) return { iz: 0, src: 'none' };
  const tmax = INSULATION[c.insulation].tmax, i = si(c.sizeMm2);
  if (i < 0) return { iz: 0, src: 'none' };
  const iz = I0_90[i] * tempClassFactor(tmax) * coreFactor(c.cores) * ambientFactor(tmax, c.ambientC) * (c.bunched ? 0.85 : 1) * Math.max(1, c.parallel);
  return { iz, src: 'table' };
}
/** voltage drop of the cable in % of nominal: √3·I·L·(R cosφ + X sinφ) for three-phase, 2·I·L·(…) single-phase */
export function cableVD(c: Cable, ib: number, volts: number, pf: number, phases: 1 | 3, freq: number) {
  const tmax = INSULATION[c.insulation].tmax, par = Math.max(1, c.parallel);
  const r = rAt(c.sizeMm2, tmax), x = xAt(c.sizeMm2, freq), sin = Math.sqrt(1 - pf * pf);
  const k = phases === 3 ? SQ3 : 2;
  const du = (k * ib * (c.lengthM / 1000) * (r * pf + x * sin)) / par;
  return (du / volts) * 100;
}
/** supply-side voltage drop down to a bus, through its feeder cables (transformers re-regulate: not added) */
export function busVD(v: Vessel, busId: string, cache = new Map<string, number>()): number {
  if (cache.has(busId)) return cache.get(busId)!;
  const b = busById(v, busId); let out = 0;
  if (b && b.parentId && b.feed !== 'tx') {
    const cab = v.cables.find((c) => c.to.kind === 'bus' && (c.to as { id: string }).id === b.id);
    const parentVD = busVD(v, b.parentId, cache);
    if (cab) { const { ib, pf } = designCurrent(v, cab); out = parentVD + cableVD(cab, ib, b.voltage, pf, b.phases, v.freq); } else out = parentVD;
  }
  cache.set(busId, out); return out;
}

export function checkCable(v: Vessel, c: Cable, faults?: Map<string, BusFault>, vdCache = new Map<string, number>()): CableCheck {
  const from = busById(v, c.fromBusId);
  let volts = from?.voltage ?? 440, phases: 1 | 3 = from?.phases ?? 3;
  if (c.to.kind === 'bus') { const tb = busById(v, c.to.id); if (tb && tb.feed !== 'tx') { volts = tb.voltage; phases = tb.phases; } }
  if (c.to.kind === 'load') { const l = v.loads.find((x) => x.id === (c.to as { id: string }).id); if (l) phases = l.phases; }
  const { ib, pf } = designCurrent(v, c);
  const { iz, src } = cableIz(c, volts);
  const vd = cableVD(c, ib, volts, pf || 0.85, phases, v.freq);
  const up = c.to.kind === 'gen' ? 0 : busVD(v, c.fromBusId, vdCache);
  const vdTotal = vd + up;
  const viaTie = c.to.kind === 'bus' && busById(v, c.to.id)?.feed === 'tie';
  const tClear = c.to.kind === 'gen' || viaTie ? 0.5 : 0.01;
  const withstandKA = (K_SC * c.sizeMm2 * Math.max(1, c.parallel)) / Math.sqrt(tClear) / 1000;
  const faultKA = faults?.get(c.fromBusId)?.ikKA ?? 0;
  const issues: string[] = []; let status: CableCheck['status'] = 'ok';
  const bad = (m: string) => { issues.push(m); status = 'bad'; };
  const warn = (m: string) => { issues.push(m); if (status === 'ok') status = 'warn'; };
  if (src === 'none') warn('Enter the maker’s current rating (HV or non-standard size)');
  else if (ib > iz + 1e-6) bad(`Design current ${ib.toFixed(0)} A exceeds rating ${iz.toFixed(0)} A`);
  else if (ib > 0.9 * iz) warn(`Loaded to ${((ib / iz) * 100).toFixed(0)} % of rating`);
  if (c.measuredA && iz && c.measuredA > iz) bad(`Measured ${c.measuredA} A exceeds rating`);
  if (vdTotal > VD_LIMIT) (vdTotal > VD_LIMIT * 1.25 ? bad : warn)(`Voltage drop ${vdTotal.toFixed(1)} % from the main bus (limit ${VD_LIMIT} %)`);
  if (faultKA && volts <= 1000 && withstandKA < faultKA) {
    if (tClear < 0.1) issues.push(`Fault level ${faultKA.toFixed(1)} kA: the breaker's let-through I²t must stay under k²S² = ${(((K_SC * c.sizeMm2 * Math.max(1, c.parallel)) ** 2) / 1e6).toFixed(1)} kA²s`);
    else warn(`Short-circuit withstand ${withstandKA.toFixed(1)} kA for ${tClear} s is below the ${faultKA.toFixed(1)} kA fault level`);
  }
  const lastIR = c.ir.length ? [...c.ir].sort((a, b) => a.date.localeCompare(b.date)).at(-1)! : null;
  if (lastIR && lastIR.mohm < IR_MIN_MOHM) bad(`Insulation ${lastIR.mohm} MΩ (minimum ${IR_MIN_MOHM} MΩ)`);
  else if (lastIR && lastIR.mohm < 2) warn(`Insulation ${lastIR.mohm} MΩ — falling, monitor`);
  if (c.condition === 'Earth fault' || c.condition === 'Damaged') bad(c.condition);
  else if (c.condition === 'Insulation low' || c.condition === 'Monitor') warn(c.condition);
  return { ib, iz, izSource: src, util: iz ? ib / iz : 0, vdPct: vd, vdTotal, withstandKA, faultKA, tClear, status, issues, volts, pf };
}

/**
 * Smallest standard size (with parallel runs above 300 mm²) meeting the design current and a
 * voltage-drop budget for this cable. Returns size and number of runs.
 */
export function autoSize(c: Omit<Cable, 'sizeMm2' | 'parallel'>, ib: number, volts: number, pf: number, phases: 1 | 3, freq: number, vdBudget: number) {
  for (let par = 1; par <= 8; par++) {
    for (const s of SIZES) {
      if (s < 1.5) continue;
      const trial = { ...c, sizeMm2: s, parallel: par } as Cable;
      const { iz } = cableIz({ ...trial, ratingA: undefined }, Math.min(volts, 1000));
      if (iz < ib) continue;
      if (cableVD(trial, ib, volts, pf, phases, freq) > vdBudget) continue;
      return { sizeMm2: s, parallel: par };
    }
  }
  return { sizeMm2: 300, parallel: 8 };
}

/* ───────── fault level (simplified IEC 61363-1 style) ───────── */
export interface BusFault { busId: string; ikKA: number; ipKA: number; genKA: number; motorKA: number; icuKA?: number; icmKA?: number; ok: boolean; xr: number }
/** minimum making capacity factor n = Icm/Icu, IEC 60947-2 Table 2 (cos φ by Icu band) */
export const makingFactor = (icu: number) => (icu > 50 ? 2.2 : icu > 20 ? 2.1 : icu > 10 ? 2.0 : icu > 6 ? 1.7 : 1.5);
interface Z { r: number; x: number }
/**
 * Initial symmetrical fault current at every bus with the most sets that run in any condition:
 *  - generators: E''/x''d each (E'' = 1.0 pu), X/R 15
 *  - running motors: 4 × rated current, X/R 6 (motor contribution decays within a few cycles)
 *  - downstream buses through feeder cable R + jX or transformer uk (X/R 6)
 * Peak ip = κ·√2·I''k with κ = 1.02 + 0.98·e^(−3R/X).
 */
export function faultLevels(v: Vessel): Map<string, BusFault> {
  const out = new Map<string, BusFault>();
  const msb = mainBus(v); if (!msb) return out;
  const plans = allPlans(v).filter((p) => p.cond !== 'emer');
  const worst = plans.reduce((a, b) => (b.online.length > a.online.length || (b.online.length === a.online.length && b.onlineKVA > a.onlineKVA) ? b : a), plans[0]);
  const U = msb.voltage;
  // generator source at MSB voltage (Ω)
  let gy = { g: 0, b: 0 }; // admittance sum
  const addY = (z: Z) => { const m = z.r * z.r + z.x * z.x; gy = { g: gy.g + z.r / m, b: gy.b + z.x / m }; };
  let genKA = 0;
  for (const g of worst?.online ?? []) {
    const x = (g.xd2 || 0.15) * (U * U) / (g.ratedKVA * 1000); addY({ r: x / 15, x });
    genKA += genCurrent(g) / (g.xd2 || 0.15) / 1000;
  }
  // motor contribution, condition with the worst case
  let motorA = 0;
  const msbSet = new Set(subtree(v, msb.id));
  for (const l of v.loads) {
    if (!msbSet.has(l.busId) || l.starter === 'none' || l.starter === 'VFD') continue;
    const u = worst ? l.use[worst.cond] : undefined; if (!u || !u[0]) continue;
    const b = busById(v, l.busId)!; motorA += loadCurrent(v, l) * Math.min(u[0], l.qty) * (b.voltage / U);
  }
  if (motorA) { const x = U / (SQ3 * 4 * motorA); addY({ r: x / 6, x }); }
  const m = gy.g * gy.g + gy.b * gy.b;
  const zsrc: Z = m ? { r: gy.g / m, x: gy.b / m } : { r: 0, x: 1e9 };
  const record = (b: Bus, z: Z, scale: number) => {
    const mag = Math.hypot(z.r, z.x), ik = mag ? b.voltage / (SQ3 * mag) / 1000 : 0;
    const kappa = 1.02 + 0.98 * Math.exp((-3 * z.r) / (z.x || 1e-9));
    const icm = b.icuKA ? b.icuKA * makingFactor(b.icuKA) : undefined;
    const ip = kappa * Math.SQRT2 * ik;
    out.set(b.id, { busId: b.id, ikKA: ik, ipKA: ip, genKA: genKA * scale, motorKA: (4 * motorA / 1000) * scale, icuKA: b.icuKA, icmKA: icm, ok: !b.icuKA || (ik <= b.icuKA && (!icm || ip <= icm)), xr: z.x / (z.r || 1e-9) });
  };
  const walk = (b: Bus, z: Z, scale: number) => {
    record(b, z, scale);
    for (const ch of childBuses(v, b.id)) {
      let zc: Z = { ...z }, sc = scale;
      if (ch.feed === 'tx' && ch.txKVA) {
        const ratio = ch.voltage / b.voltage, zb = (ch.voltage * ch.voltage) / (ch.txKVA * 1000), uk = (ch.txUk ?? 4) / 100;
        zc = { r: z.r * ratio * ratio + (uk * zb) / Math.hypot(1, 6), x: z.x * ratio * ratio + (uk * zb * 6) / Math.hypot(1, 6) }; sc = 0;
        // motors on the secondary side feed the fault directly: 4 × rated current in parallel
        const subSet = new Set(subtree(v, ch.id)); let mA = 0;
        for (const l of v.loads) {
          if (!subSet.has(l.busId) || l.starter === 'none' || l.starter === 'VFD') continue;
          const u = worst ? l.use[worst.cond] : undefined; if (!u || !u[0]) continue;
          mA += loadCurrent(v, l) * Math.min(u[0], l.qty) * (busById(v, l.busId)!.voltage / ch.voltage);
        }
        if (mA) {
          const xm = ch.voltage / (SQ3 * 4 * mA), zm: Z = { r: xm / 6, x: xm };
          const m1 = zc.r * zc.r + zc.x * zc.x, m2 = zm.r * zm.r + zm.x * zm.x;
          const g = zc.r / m1 + zm.r / m2, bb = zc.x / m1 + zm.x / m2, mm = g * g + bb * bb;
          zc = { r: g / mm, x: bb / mm };
        }
      } else {
        const cab = v.cables.find((c) => c.to.kind === 'bus' && (c.to as { id: string }).id === ch.id);
        if (cab) { const par = Math.max(1, cab.parallel), L = cab.lengthM / 1000; zc = { r: z.r + (rAt(cab.sizeMm2, 20) * L) / par, x: z.x + (xAt(cab.sizeMm2, v.freq) * L) / par }; }
      }
      walk(ch, zc, sc);
    }
  };
  walk(msb, zsrc, 1);
  // emergency board when it runs alone on the emergency generator
  const esb = emergencyBus(v);
  if (esb && !out.has(esb.id)) {
    const eg = v.generators.filter((g) => g.kind === 'emergency' && g.available);
    if (eg.length) { const x = parallelX(eg, 'xd2') * (esb.voltage ** 2) / (eg.reduce((s, g) => s + g.ratedKVA, 0) * 1000); walk(esb, { r: x / 15, x }, 1); }
  }
  return out;
}

/* ───────── vessel health summary ───────── */
export interface Finding { level: 'bad' | 'warn' | 'info'; text: string; href: string }
export function findings(v: Vessel, today: string): Finding[] {
  const f: Finding[] = [];
  const plans = allPlans(v), n1: string[] = [], dips = new Map<string, string[]>();
  let n1worst = { kw: 0, need: 0 };
  for (const p of plans) {
    if (!p.load.p) continue;
    const name = v.conds[p.cond];
    if (!p.online.length) f.push({ level: 'bad', text: `${name}: no generator available`, href: '/generators/' });
    else if (!p.ok) f.push({ level: 'bad', text: `${name}: ${p.load.p.toFixed(0)} kW is more than the available sets carry at ${(v.genTarget * 100).toFixed(0)} % loading`, href: '/generators/' });
    if (p.cond !== 'emer' && !p.n1ok) { n1.push(name); if (p.load.p > n1worst.need) n1worst = { kw: p.n1KW, need: p.load.p }; }
    const d = motorStartDip(v, p);
    if (!d.ok && d.load) { const k = `${d.load.name}|${d.dipPct.toFixed(0)}`; dips.set(k, [...(dips.get(k) ?? []), name]); }
  }
  if (n1.length) f.push({ level: v.grt >= 500 ? 'bad' : 'info', text: `With the largest set stopped only ${n1worst.kw.toFixed(0)} kW remains — short in ${n1.join(', ')} (SOLAS II-1/41)${v.grt >= 500 ? '' : '; not required under 500 GT'}`, href: '/generators/' });
  for (const [k, names] of dips) { const [ld, pc] = k.split('|'); f.push({ level: 'warn', text: `Starting ${ld} dips the voltage about ${pc} % (limit 15 %) — ${names.join(', ')}`, href: '/generators/' }); }
  const faults = faultLevels(v);
  for (const [id, bf] of faults) if (!bf.ok) { const b = busById(v, id)!; f.push({ level: 'bad', text: `${b.name}: fault level ${bf.ikKA.toFixed(1)} kA exceeds breaker rating ${bf.icuKA} kA`, href: '/fault-level/' }); }
  const vd = new Map<string, number>();
  const cb = v.cables.map((c) => ({ c, k: checkCable(v, c, faults, vd) }));
  const nb = cb.filter((x) => x.k.status === 'bad').length, nw = cb.filter((x) => x.k.status === 'warn').length;
  if (nb) f.push({ level: 'bad', text: `${nb} cable${nb > 1 ? 's' : ''} with a failed check`, href: '/cables/?status=bad' });
  if (nw) f.push({ level: 'warn', text: `${nw} cable${nw > 1 ? 's' : ''} to watch`, href: '/cables/?status=warn' });
  const over = v.maintenance.filter((m) => m.nextDue && m.nextDue < today).length;
  if (over) f.push({ level: 'bad', text: `${over} maintenance / survey item${over > 1 ? 's' : ''} overdue`, href: '/maintenance/' });
  const unack = v.faults.filter((x) => !x.acknowledged).length, open = v.faults.filter((x) => !x.resolvedAt).length;
  if (unack) f.push({ level: 'bad', text: `${unack} alarm${unack > 1 ? 's' : ''} not acknowledged`, href: '/faults/' });
  else if (open) f.push({ level: 'warn', text: `${open} fault${open > 1 ? 's' : ''} open`, href: '/faults/' });
  if (v.grt >= 500 && !v.generators.some((g) => g.kind === 'emergency')) f.push({ level: 'warn', text: 'No emergency generator entered', href: '/generators/' });
  return f;
}
