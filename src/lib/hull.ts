/**
 * Ship hull: particulars, resistance, propulsion factors, added masses and manoeuvring derivatives.
 *
 *  Resistance  ITTC-1957 friction × (1 + k) + correlation allowance + residuary CR (user value)
 *              form factor k: Watanabe (1 + k = 1 + 25.6 Cb / ((L/B)² √(B/T)) − 0.095)
 *              wetted surface: Mumford S = 1.7 L T + ∇/T
 *  Wake: Taylor (w = 0.5 Cb − 0.05); thrust deduction and ηR: Holtrop (1984, 1988), single screw
 *  Added masses: Clarke et al. (1983) for m'y, J'z; m'x ≈ 0.08 m'
 *  Hull derivatives: Yoshimura & Masumoto (2011), k = 2d/L; MMG form (Yasukawa & Yoshimura 2015)
 */
export const RHO = 1025, NU = 1.188e-6, G = 9.81, KN = 0.5144;

export interface Hull {
  name: string; L: number; B: number; T: number; Cb: number;
  /** service / approach speed, knots */
  V: number;
  /** propeller */
  D: number; Z: number; AeA0: number; PD: number;
  /** rudder area (m²) and height (m) */
  AR: number; HR: number;
  /** residuary resistance coefficient (wave + other), ×10³ */
  CR3: number;
  /** stern shape: −2 U-shaped, 0 normal, +2 V-shaped */
  Fa: number;
  /** longitudinal centre of buoyancy, % L from midship, + forward */
  lcb: number;
  /** number of propellers (each with its own rudder and engine) */
  screws: 1 | 2;
  /** engine per shaft: MCR kW at rpm (direct drive: propeller rpm), gear ratio, shaft efficiency */
  MCR: number; rpmMCR: number; gear: number; etaS: number;
}

export const vol = (h: Hull) => h.Cb * h.L * h.B * h.T;
export const disp = (h: Hull) => vol(h) * RHO;
export const Fn = (h: Hull, vKn = h.V) => (vKn * KN) / Math.sqrt(G * h.L);
export const wetted = (h: Hull) => 1.7 * h.L * h.T + vol(h) / h.T;
export const formFactor = (h: Hull) => 1 + Math.max(0, 25.6 * h.Cb / ((h.L / h.B) ** 2 * Math.sqrt(h.B / h.T)) - 0.095);
export const CF = (h: Hull, v: number) => { const re = (v * h.L) / NU; return 0.075 / (Math.log10(re) - 2) ** 2; };
/** correlation allowance, ITTC-1978 style approximation by length */
export const CA = (h: Hull) => Math.max(-0.0001, 0.006 * (h.L + 100) ** -0.16 - 0.00205);

/** total calm-water resistance (N) at speed v (m/s) */
export function resistance(h: Hull, v: number) {
  if (v <= 0) return 0;
  const ct = formFactor(h) * CF(h, v) + CA(h) + h.CR3 / 1000;
  return 0.5 * RHO * wetted(h) * v * v * ct;
}
export const resistanceParts = (h: Hull, v: number) => {
  const q = 0.5 * RHO * wetted(h) * v * v;
  return { friction: q * CF(h, v), form: q * (formFactor(h) - 1) * CF(h, v), corr: q * CA(h), resid: q * h.CR3 / 1000 };
};

/** Taylor: w = 0.5 Cb − 0.05 (single screw), 0.55 Cb − 0.20 (twin screw) */
export const wakeFraction = (h: Hull) => Math.max(0.03, h.screws === 2 ? 0.55 * h.Cb - 0.2 : 0.5 * h.Cb - 0.05);
/** Holtrop (1984), single screw: t = 0.25014 (B/L)^0.28956 (√(BT)/D)^0.2624 / (1 − Cp + 0.0225 lcb)^0.01762 + 0.0015 Cstern */
export function thrustDeduction(h: Hull) {
  if (h.screws === 2) return Math.max(0.03, 0.325 * h.Cb - 0.1885 * h.D / Math.sqrt(h.B * h.T)); // Holtrop twin screw
  const cp = Math.min(0.99, h.Cb / 0.98), cstern = h.Fa * 5; // Cstern: −10 U-shaped … +10 V-shaped
  return 0.25014 * (h.B / h.L) ** 0.28956 * (Math.sqrt(h.B * h.T) / h.D) ** 0.2624 / Math.max(0.05, 1 - cp + 0.0225 * h.lcb) ** 0.01762 + 0.0015 * cstern;
}
/** relative rotative efficiency, Holtrop: single 0.9922 − 0.05908 Ae/A0 + 0.07424 (Cp − 0.0225 lcb); twin 0.9737 + 0.111 (Cp − 0.0225 lcb) − 0.06325 P/D; Cp ≈ Cb / 0.98 */
export const etaR = (h: Hull) => h.screws === 2 ? 0.9737 + 0.111 * (Math.min(0.99, h.Cb / 0.98) - 0.0225 * h.lcb) - 0.06325 * h.PD : 0.9922 - 0.05908 * h.AeA0 + 0.07424 * (Math.min(0.99, h.Cb / 0.98) - 0.0225 * h.lcb);

/* ───────── manoeuvring coefficients (non-dimensional, MMG) ───────── */
export interface Derivs {
  m: number; mx: number; my: number; Jz: number; Izz: number; R0: number;
  Xvv: number; Xvr: number; Xrr: number; Xvvvv: number;
  Yv: number; Yr: number; Yvvv: number; Yvvr: number; Yvrr: number; Yrrr: number;
  Nv: number; Nr: number; Nvvv: number; Nvvr: number; Nvrr: number; Nrrr: number;
  tR: number; aH: number; xH: number; xR: number; eps: number; kappa: number; gammaR: number; lR: number; xP: number; fa: number;
}
export function derivs(h: Hull): Derivs {
  const L = h.L, B = h.B, d = h.T, Cb = h.Cb, k = (2 * d) / L, cbl = (Cb * B) / L;
  const m = disp(h) / (0.5 * RHO * L * L * d);
  const my = Math.PI * (d / L) * (1 + 0.16 * Cb * B / d - 5.1 * (B / L) ** 2);
  const Jz = Math.PI * (d / L) * (1 / 12 + 0.017 * Cb * B / d - 0.33 * (B / L));
  const mx = 0.08 * m;
  const v = h.V * KN;
  const R0 = resistance(h, v) / (0.5 * RHO * L * d * v * v);
  const w = wakeFraction(h);
  const eps = 2.26 - 1.82 * (1 - w);
  const Lam = h.HR * h.HR / h.AR;
  return {
    m, mx, my, Jz, Izz: m * 0.25 * 0.25, R0,
    Xvv: 1.15 * cbl - 0.18, Xvr: my + 1.91 * cbl - 0.08, Xrr: -0.085 * cbl + 0.008, Xvvvv: -6.68 * cbl + 1.1,
    Yv: -(0.5 * Math.PI * k + 1.4 * cbl), Yr: mx + 0.5 * cbl, Yvvv: -(0.185 * L / B + 0.48), Yvvr: -0.75, Yvrr: -(0.26 * (1 - Cb) * L / B + 0.11), Yrrr: -0.051,
    Nv: -k, Nr: -0.54 * k + k * k, Nvvv: 0.69 * Cb - 0.66, Nvvr: 1.55 * cbl - 0.76, Nvrr: -(0.075 * (1 - Cb) * L / B - 0.098), Nrrr: 0.25 * cbl - 0.056,
    tR: 0.39, aH: 3.6 * cbl, xH: -0.4, xR: -0.5, eps, kappa: 0.55 / eps, gammaR: 2.06 * cbl + 0.14, lR: -0.9, xP: -0.48,
    fa: (6.13 * Lam) / (Lam + 2.25),
  };
}

/* ───────── presets: typical particulars (not a specific ship) ───────── */
/** applicability of the Yoshimura & Masumoto (2011) regressions */
export function derivRange(h: Hull) {
  const out: string[] = [];
  if (h.L / h.B < 2.6 || h.L / h.B > 7.1) out.push(`L/B ${(h.L / h.B).toFixed(1)} outside 2.6–7.1`);
  if (h.T / h.B < 0.25 || h.T / h.B > 0.46) out.push(`d/B ${(h.T / h.B).toFixed(2)} outside 0.25–0.46`);
  if (h.Cb < 0.51 || h.Cb > 0.65) out.push(`Cb ${h.Cb.toFixed(2)} outside 0.51–0.65`);
  return out;
}

export const PRESETS: Record<string, Hull> = {
  vlcc: { name: 'VLCC (KVLCC2-like)', L: 320, B: 58, T: 20.8, Cb: 0.81, V: 15.5, D: 9.86, Z: 4, AeA0: 0.43, PD: 0.72, AR: 112.5, HR: 15.8, CR3: 0.25, Fa: -2, lcb: 3.5, screws: 1, MCR: 31000, rpmMCR: 76, gear: 1, etaS: 0.99 },
  bulk: { name: 'Supramax bulk carrier', L: 192, B: 32.26, T: 12.8, Cb: 0.84, V: 14, D: 6.2, Z: 4, AeA0: 0.5, PD: 0.7, AR: 38, HR: 8.6, CR3: 0.35, Fa: -2, lcb: 2.8, screws: 1, MCR: 9480, rpmMCR: 115, gear: 1, etaS: 0.99 },
  tanker: { name: 'MR product tanker', L: 176, B: 32.2, T: 11, Cb: 0.8, V: 14.5, D: 6.1, Z: 4, AeA0: 0.5, PD: 0.68, AR: 35, HR: 8.3, CR3: 0.4, Fa: -2, lcb: 2.4, screws: 1, MCR: 8900, rpmMCR: 123, gear: 1, etaS: 0.99 },
  container: { name: '1,700 TEU feeder', L: 160, B: 27.3, T: 9.5, Cb: 0.67, V: 19, D: 5.9, Z: 5, AeA0: 0.75, PD: 1.05, AR: 30, HR: 7.6, CR3: 0.8, Fa: 0, lcb: -1.5, screws: 1, MCR: 15000, rpmMCR: 114, gear: 1, etaS: 0.99 },
  ropax: { name: 'RoPax ferry, twin screw', L: 172, B: 27.6, T: 6.6, Cb: 0.6, V: 21, D: 4.8, Z: 4, AeA0: 0.75, PD: 1.17, AR: 18, HR: 5.2, CR3: 1.6, Fa: 0, lcb: -2.5, screws: 2, MCR: 10800, rpmMCR: 500, gear: 3.4, etaS: 0.97 },
  psv: { name: 'Platform supply vessel, twin screw', L: 80, B: 18.8, T: 6.2, Cb: 0.68, V: 13, D: 3.0, Z: 4, AeA0: 0.7, PD: 0.9, AR: 6, HR: 3.4, CR3: 1.2, Fa: 0, lcb: -1, screws: 2, MCR: 2000, rpmMCR: 1000, gear: 5.5, etaS: 0.96 },
};
