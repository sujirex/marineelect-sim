/**
 * 3-DOF manoeuvring simulation in the MMG form (Yasukawa & Yoshimura 2015) with hull derivatives from
 * Yoshimura & Masumoto (2011), Wageningen B-series propeller (four quadrants for astern), MMG rudder model.
 * Axes: x forward, y to starboard, heading ψ clockwise from north; δ > 0 turns the ship to starboard.
 * Full scale, deep calm water, no wind or current. Runge-Kutta 4, 0.5 s step.
 */
import type { Hull } from './hull';
import { RHO, KN, derivs, resistance, wakeFraction, thrustDeduction } from './hull';
import type { Derivs } from './hull';
import { KT, jZero, thrustTorque } from './bseries';

export interface State { t: number; x: number; y: number; psi: number; u: number; v: number; r: number; delta: number; n: number }
export interface Sample extends State { U: number; deg: number; dDeg: number; rpm: number; T: number }
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
/** rudder rate: 35° port → 30° starboard in 28 s (SOLAS II-1/29) ≈ 2.32 °/s */
export const RUDDER_RATE = 2.32;

/** propeller revolutions (rps) for steady speed V: (1 − t) T = R */
export function selfPropulsionN(h: Hull, vKn = h.V) {
  const v = vKn * KN, w = wakeFraction(h), t = thrustDeduction(h), va = v * (1 - w);
  const need = resistance(h, v) / ((1 - t) * h.screws * RHO * h.D * h.D * va * va); // KT / J² per propeller
  const p = { Z: h.Z, AeA0: h.AeA0, PD: h.PD };
  let lo = 0.01, hi = jZero(p) * 0.999;
  for (let i = 0; i < 80; i++) { const J = (lo + hi) / 2; if (KT(J, p) / (J * J) > need) lo = J; else hi = J; }
  const J = (lo + hi) / 2;
  return va / (J * h.D);
}

interface Model { h: Hull; c: Derivs; w0: number; tP: number; prop: { Z: number; AeA0: number; PD: number }; j0: number; m: number; mx: number; my: number; Izz: number; Jz: number }
export function model(h: Hull): Model {
  const c = derivs(h), q = 0.5 * RHO * h.L * h.L * h.T;
  return { h, c, w0: wakeFraction(h), tP: thrustDeduction(h), prop: { Z: h.Z, AeA0: h.AeA0, PD: h.PD }, j0: jZero({ Z: h.Z, AeA0: h.AeA0, PD: h.PD }),
    m: c.m * q, mx: c.mx * q, my: c.my * q, Izz: c.Izz * q * h.L * h.L, Jz: c.Jz * q * h.L * h.L };
}

function forces(M: Model, s: State) {
  const { h, c } = M, L = h.L, d = h.T;
  const U = Math.hypot(s.u, s.v) || 1e-6;
  const vp = s.v / U, rp = (s.r * L) / U;
  const q = 0.5 * RHO * L * d * U * U;
  // hull
  const XH = -Math.sign(s.u) * resistance(h, Math.abs(s.u)) + q * (c.Xvv * vp * vp + c.Xvr * vp * rp + c.Xrr * rp * rp + c.Xvvvv * vp ** 4);
  const YH = q * (c.Yv * vp + c.Yr * rp + c.Yvvv * vp ** 3 + c.Yvvr * vp * vp * rp + c.Yvrr * vp * rp * rp + c.Yrrr * rp ** 3);
  const NH = q * L * (c.Nv * vp + c.Nr * rp + c.Nvvv * vp ** 3 + c.Nvvr * vp * vp * rp + c.Nvrr * vp * rp * rp + c.Nrrr * rp ** 3);
  // propeller
  const beta = Math.atan2(-s.v, s.u);
  const bP = beta - c.xP * rp;
  const wP = M.w0 * Math.exp(-4 * bP * bP);
  const va = s.u * (1 - wP), n = s.n;
  let T = 0, J = 0, kt = 0;
  if (n > 0 && va >= 0 && (J = va / (n * h.D)) < M.j0) { kt = KT(J, M.prop); T = RHO * n * n * h.D ** 4 * kt; }
  else T = thrustTorque(M.prop, h.D, va, n).T;
  const XP = (1 - M.tP) * T * h.screws;
  // rudder
  let uR: number;
  if (n > 0 && s.u > 0 && kt > 0) {
    const eta = Math.min(1, h.D / h.HR), Jc = Math.max(J, 0.05);
    const race = 1 + c.kappa * (Math.sqrt(1 + (8 * kt) / (Math.PI * Jc * Jc)) - 1);
    uR = c.eps * s.u * (1 - wP) * Math.sqrt(eta * race * race + (1 - eta));
  } else uR = c.eps * s.u * (1 - wP);
  const bR = beta - c.lR * rp;
  const vR = U * c.gammaR * bR;
  const UR2 = uR * uR + vR * vR;
  const aR = s.delta - Math.atan2(vR, Math.abs(uR) + 1e-6);
  const FN = h.screws * 0.5 * RHO * h.AR * UR2 * c.fa * Math.sin(aR) * (s.u >= 0 ? 1 : 0.5);
  const XR = -(1 - c.tR) * FN * Math.sin(s.delta);
  const YR = -(1 + c.aH) * FN * Math.cos(s.delta);
  const NR = -(c.xR + c.aH * c.xH) * L * FN * Math.cos(s.delta);
  return { X: XH + XP + XR, Y: YH + YR, N: NH + NR, T };
}

function deriv(M: Model, s: State) {
  const f = forces(M, s);
  const du = (f.X + M.m * s.v * s.r) / (M.m + M.mx);
  const dv = (f.Y - M.m * s.u * s.r) / (M.m + M.my);
  const dr = f.N / (M.Izz + M.Jz);
  const cp = Math.cos(s.psi), sp = Math.sin(s.psi);
  return { du, dv, dr, dx: s.u * cp - s.v * sp, dy: s.u * sp + s.v * cp, dpsi: s.r, T: f.T };
}

export type Control = (s: State) => { delta: number; n: number };
/** integrate from s0 with a controller giving commanded rudder (rad) and revolutions (rps) */
export function run(h: Hull, s0: State, ctrl: Control, tEnd: number, stop?: (s: Sample) => boolean, dt = 0.5) {
  const M = model(h), out: Sample[] = [];
  let s = { ...s0 };
  const rate = RUDDER_RATE * D2R * dt;
  for (let k = 0; s.t <= tEnd + 1e-9; k++) {
    const cmd = ctrl(s);
    s.delta += Math.max(-rate, Math.min(rate, cmd.delta - s.delta));
    s.n = cmd.n;
    const a = deriv(M, s);
    if (k % Math.round(1 / dt) === 0) {
      const smp: Sample = { ...s, U: Math.hypot(s.u, s.v), deg: s.psi * R2D, dDeg: s.delta * R2D, rpm: s.n * 60, T: a.T };
      out.push(smp); if (stop?.(smp)) break;
    }
    const step = (b: State, k1: ReturnType<typeof deriv>, h2: number): State => ({ ...b, u: b.u + k1.du * h2, v: b.v + k1.dv * h2, r: b.r + k1.dr * h2, x: b.x + k1.dx * h2, y: b.y + k1.dy * h2, psi: b.psi + k1.dpsi * h2 });
    const k2 = deriv(M, step(s, a, dt / 2)), k3 = deriv(M, step(s, k2, dt / 2)), k4 = deriv(M, step(s, k3, dt));
    const avg = (key: 'du' | 'dv' | 'dr' | 'dx' | 'dy' | 'dpsi') => (a[key] + 2 * k2[key] + 2 * k3[key] + k4[key]) / 6;
    s = { ...s, t: s.t + dt, u: s.u + avg('du') * dt, v: s.v + avg('dv') * dt, r: s.r + avg('dr') * dt, x: s.x + avg('dx') * dt, y: s.y + avg('dy') * dt, psi: s.psi + avg('dpsi') * dt };
  }
  return out;
}
const start = (h: Hull, n: number): State => ({ t: 0, x: 0, y: 0, psi: 0, u: h.V * KN, v: 0, r: 0, delta: 0, n });

/* ───────── standard manoeuvres (IMO MSC.137(76), MSC/Circ.1053) ───────── */
export interface Turning { track: Sample[]; advance: number; transfer: number; tactical: number; diameter: number; t90: number; t180: number; speedLoss: number; driftDeg: number }
export function turningCircle(h: Hull, rudderDeg = 35, side: 1 | -1 = 1): Turning {
  const n = selfPropulsionN(h);
  const tr = run(h, start(h, n), () => ({ delta: side * rudderDeg * D2R, n }), 3600, (s) => Math.abs(s.psi) > 2 * Math.PI * 1.05);
  const at = (deg: number) => { const i = tr.findIndex((s) => Math.abs(s.deg) >= deg); return i < 0 ? null : tr[i]; };
  const p90 = at(90), p180 = at(180);
  // steady turning diameter: lateral extent over the second half-circle
  const after = tr.filter((s) => Math.abs(s.deg) >= 180);
  const ys = after.map((s) => s.y), diameter = ys.length ? Math.max(...ys.map(Math.abs)) - Math.min(...ys.map(Math.abs)) : NaN;
  const last = tr[tr.length - 1];
  return {
    track: tr, advance: p90?.x ?? NaN, transfer: Math.abs(p90?.y ?? NaN), tactical: Math.abs(p180?.y ?? NaN), diameter,
    t90: p90?.t ?? NaN, t180: p180?.t ?? NaN, speedLoss: 1 - last.U / (h.V * KN), driftDeg: Math.atan2(-last.v, last.u) * R2D * side * -1,
  };
}

export interface ZigZag { track: Sample[]; os1: number; os2: number; tInitial: number; reachInitial: number; period: number }
/** z/z zig-zag: rudder to +z; when heading reaches +z, rudder to −z; when it reaches −z, rudder to +z … */
export function zigzag(h: Hull, z = 10, executes = 5): ZigZag {
  const n = selfPropulsionN(h), zr = z * D2R;
  let side = 1; const exec: number[] = [];
  const tr = run(h, start(h, n), (s) => {
    const deg = s.psi * R2D;
    if (side === 1 && deg >= z) { side = -1; exec.push(s.t); }
    else if (side === -1 && deg <= -z) { side = 1; exec.push(s.t); }
    return { delta: side * zr, n };
  }, 2400, () => exec.length > executes);
  const peakIn = (t0: number, t1: number, sign: number) => Math.max(...tr.filter((s) => s.t >= t0 && s.t <= t1).map((s) => sign * s.deg));
  const os1 = exec.length >= 2 ? peakIn(exec[0], exec[1], 1) - z : NaN;
  const os2 = exec.length >= 3 ? peakIn(exec[1], exec[2], -1) - z : NaN;
  const first = tr.find((s) => s.deg >= z);
  return { track: tr, os1, os2, tInitial: first?.t ?? NaN, reachInitial: first?.x ?? NaN, period: exec.length >= 3 ? exec[2] - exec[0] : NaN };
}

export interface Stopping { track: Sample[]; headReach: number; trackReach: number; lateral: number; time: number; astern: number; aheadRps: number; peakAsternKW: number }
/** crash stop: full ahead to full astern; revolutions ramp linearly to stop in tStop s, then to astern in tRev s */
export function crashStop(h: Hull, asternRatio = 0.7, tStop = 30, tRev = 30): Stopping {
  const n0 = selfPropulsionN(h), nA = -asternRatio * n0;
  let peakKW = 0;
  const M = model(h);
  const tr = run(h, start(h, n0), (s) => {
    const n = s.t < tStop ? n0 * (1 - s.t / tStop) : s.t < tStop + tRev ? (nA * (s.t - tStop)) / tRev : nA;
    return { delta: 0, n };
  }, 3600, (s) => {
    if (s.n < 0) { const { Q } = thrustTorque(M.prop, h.D, s.u * (1 - M.w0), s.n); peakKW = Math.max(peakKW, Math.abs(Q * 2 * Math.PI * s.n) / 1000); }
    return s.u <= 0.05;
  });
  let dist = 0; for (let i = 1; i < tr.length; i++) dist += Math.hypot(tr[i].x - tr[i - 1].x, tr[i].y - tr[i - 1].y);
  const last = tr[tr.length - 1];
  return { track: tr, headReach: last.x, trackReach: dist, lateral: Math.abs(last.y), time: last.t, astern: nA * 60, aheadRps: n0, peakAsternKW: peakKW };
}

/* ───────── IMO MSC.137(76) criteria ───────── */
export function imo(h: Hull) {
  const LV = h.L / (h.V * KN);
  const z10first = LV < 10 ? 10 : LV >= 30 ? 20 : 5 + 0.5 * LV;
  const z10second = LV < 10 ? 25 : LV >= 30 ? 40 : 17.5 + 0.75 * LV;
  return { LV, advance: 4.5 * h.L, tactical: 5 * h.L, z10first, z10second, z20first: 25, initialReach: 2.5 * h.L, trackReach: 15 * h.L };
}
