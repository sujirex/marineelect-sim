/** Propulsion: operating point, speed–power, engine layout margins, cavitation (Keller), pitch matching, bollard pull. */
import type { Hull } from './hull';
import { RHO, KN, G, resistance, wakeFraction, thrustDeduction, etaR } from './hull';
import { KT, KQ, jZero } from './bseries';

const pr = (h: Hull, PD = h.PD) => ({ Z: h.Z, AeA0: h.AeA0, PD });

export interface OpPoint {
  vKn: number; R: number; PE: number; screws: number; w: number; t: number; T: number; Va: number;
  J: number; KT: number; KQ: number; n: number; rpmProp: number; rpmEng: number; Q: number;
  eta0: number; etaH: number; etaR: number; etaD: number; PD: number; PB: number; pctPower: number; pctRpm: number;
}
/** propeller loading needed for the hull at speed v (kn): find J where KT/J² = T/(ρ D² Va²) */
export function operatingPoint(h: Hull, vKn = h.V, PD = h.PD, margin = 0): OpPoint {
  const v = vKn * KN, w = wakeFraction(h), t = thrustDeduction(h), R = resistance(h, v) * (1 + margin);
  const T = R / (1 - t) / h.screws, Va = v * (1 - w), p = pr(h, PD);
  const need = T / (RHO * h.D * h.D * Va * Va);
  let lo = 1e-4, hi = jZero(p) * 0.9999;
  for (let i = 0; i < 80; i++) { const J = (lo + hi) / 2; if (KT(J, p) / (J * J) > need) lo = J; else hi = J; }
  const J = (lo + hi) / 2, kt = KT(J, p), kq = KQ(J, p), n = Va / (J * h.D);
  const Q = kq * RHO * n * n * h.D ** 5, e0 = (J * kt) / (2 * Math.PI * kq), eH = (1 - t) / (1 - w), eR = etaR(h);
  const PDel = (2 * Math.PI * n * Q) / eR; // delivered power at the propeller (behind hull)
  const PB = PDel / h.etaS; // per shaft
  return {
    vKn, R, PE: R * v, screws: h.screws, w, t, T, Va, J, KT: kt, KQ: kq, n, rpmProp: n * 60, rpmEng: n * 60 * h.gear, Q: Q / eR,
    eta0: e0, etaH: eH, etaR: eR, etaD: e0 * eH * eR, PD: PDel, PB, pctPower: PB / 1000 / h.MCR, pctRpm: (n * 60 * h.gear) / h.rpmMCR,
  };
}
export function speedPower(h: Hull, from = 0.5, to = 1.15, steps = 24) {
  const out: OpPoint[] = [];
  for (let i = 0; i <= steps; i++) out.push(operatingPoint(h, h.V * (from + ((to - from) * i) / steps)));
  return out;
}
/** speed reachable at a given brake power (kW), by bisection on speed */
/** total installed brake power across shafts (kW) */
export const totalPB = (op: OpPoint) => (op.PB / 1000) * op.screws;
export function speedAtPower(h: Hull, kW: number, margin = 0) {
  let lo = 1, hi = h.V * 1.6;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (operatingPoint(h, m, h.PD, margin).PB / 1000 < kW) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/** Keller: minimum Ae/A0 = (1.3 + 0.3 Z) T / ((p0 − pv) D²) + K, shaft immersion h = T_draft − 0.55 D */
export function keller(h: Hull, T: number, K = 0.2) {
  const immersion = Math.max(0.5, h.T - 0.55 * h.D);
  const p0pv = 101325 + RHO * G * immersion - 1700;
  return { min: ((1.3 + 0.3 * h.Z) * T) / (p0pv * h.D * h.D) + K, immersion, p0pv };
}

/** P/D giving the engine its design rpm at the service point (light running margin applied) */
export function matchPitch(h: Hull, lrm = 0.05) {
  const target = h.rpmMCR / (1 + lrm);
  let lo = 0.5, hi = 1.4;
  const rpmAt = (pd: number) => operatingPoint(h, h.V, pd).rpmEng;
  if (rpmAt(lo) < target) return { PD: lo, ok: false };
  if (rpmAt(hi) > target) return { PD: hi, ok: false };
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (rpmAt(m) > target) lo = m; else hi = m; }
  return { PD: (lo + hi) / 2, ok: true };
}

/** bollard pull (propeller torque limited by the engine's rated torque, rpm limited to rated) */
export function bollard(h: Hull) {
  const p = pr(h), kt0 = KT(0, p), kq0 = KQ(0, p);
  const nMax = h.rpmMCR / h.gear / 60;
  const Qmax = (h.MCR * 1000 * h.etaS) / (2 * Math.PI * nMax); // rated torque at the propeller
  const n = Math.min(nMax, Math.sqrt(Qmax / (RHO * kq0 * h.D ** 5)));
  const T = kt0 * RHO * n * n * h.D ** 4;
  const P = (2 * Math.PI * n * kq0 * RHO * n * n * h.D ** 5) / h.etaS;
  // bollard pull ≈ 0.95 T per propeller (thrust deduction at zero speed), all propellers
  return { n, rpm: n * 60, T, tonnes: (T * 0.95 * h.screws) / (G * 1000), kW: (P / 1000) * h.screws, pctMCR: P / 1000 / h.MCR };
}

/** engine layout: propeller law P ∝ n³ through the service point, with sea margin and light running margin */
export function layout(h: Hull, sea = 0.15, lrm = 0.05) {
  const op = operatingPoint(h), heavy = operatingPoint(h, h.V, h.PD, sea);
  const k = heavy.PB / 1000 / heavy.rpmEng ** 3; // heavy propeller curve
  const kLight = op.PB / 1000 / op.rpmEng ** 3;
  return { op, heavy, k, kLight, csr: heavy.PB / 1000, lrm, sea };
}
