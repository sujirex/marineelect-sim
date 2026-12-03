/**
 * Dynamic power-plant simulation: diesel generator sets on one busbar.
 *
 *  Frequency  Σ 2H·S dω/dt = Σ Pm − P_load·(1 + D(ω − 1))          (swing equation, ω per unit)
 *  Governor   droop: P_cmd = P_set + (ω_ref − ω)/R · P_rated; power management adds a slow integral that
 *             restores frequency and equalises loading (or a fast one for isochronous load sharing)
 *  Engine     P_m follows P_cmd with time constant Te; turbocharger lag limits it to boost + first-step
 *             capability, boost following P_m with time constant Tt (ISO 8528-5 load acceptance)
 *  Voltage    one-axis machine: T'd0 dE'/dt = E_fd − E' − (x_d − x'_d) I_q ; terminal V from E' behind x'_d
 *             with the reactive load ; PI voltage regulator with field ceiling
 *  Motors     starting as constant impedance (kVA ∝ V²) for the start time (longer at low voltage)
 * Euler integration, 10 ms step. Per-unit values on the kVA of the sets on line.
 */

export interface GenSet {
  id: string; name: string; kVA: number; pf: number;
  /** inertia constant H (s), droop R (pu), engine and turbo time constants (s), first load step capability (pu) */
  H: number; R: number; Te: number; Tt: number; step: number;
  xd: number; xd1: number; Td0: number;
  /** online at t = 0, priority for standby start (lower first) */
  online: boolean; emergency?: boolean; startDelay?: number;
}
export interface PlantLoad { id: string; name: string; kW: number; pf: number; group: 0 | 1 | 2 | 3; essential?: boolean; on: boolean; motor?: { mult: number; startS: number } }
export type Event =
  | { t: number; kind: 'switch'; id: string; on: boolean }
  | { t: number; kind: 'step'; kW: number; kVAr: number; label: string }
  | { t: number; kind: 'trip'; gen: string }
  | { t: number; kind: 'blackout' };
export interface PlantCfg {
  gens: GenSet[]; loads: PlantLoad[]; events: Event[]; tEnd: number;
  freq: number; volts: number; mode: 'droop' | 'iso';
  /** preferential trip: shed group g after overload above 100 % for delay[g] seconds */
  pt: { enabled: boolean; delays: [number, number, number] };
  /** standby start by power management on overload or set loss; blackout recovery with emergency set */
  pms: { standby: boolean; startS: number; syncS: number };
  esbLoads?: string[];
}
export interface Trace { t: number; f: number; v: number; pLoad: number; qLoad: number; gens: Record<string, number>; online: number; note?: string }
export interface Result { trace: Trace[]; log: { t: number; text: string; level: 'info' | 'warn' | 'bad' }[]; fMin: number; fMax: number; vMin: number; tRecF: number; tRecV: number; blackout: boolean; blackoutAt?: number; restoredAt?: number }

interface GS extends GenSet { tripped?: boolean; on: boolean; pm: number; pcmd: number; pset: number; boost: number; E: number; efdI: number; tOn?: number; starting?: number }
interface LS extends PlantLoad { startLeft: number; stepKW?: number; stepKVAr?: number }

export function simulate(cfg: PlantCfg): Result {
  const dt = 0.01, f0 = cfg.freq;
  const G: GS[] = cfg.gens.map((g) => ({ ...g, on: g.online && !g.emergency, pm: 0, pcmd: 0, pset: 0, boost: 0, E: 1, efdI: 1 }));
  const L: LS[] = cfg.loads.map((l) => ({ ...l, startLeft: 0 }));
  let extraP = 0, extraQ = 0;
  // initial steady state: share the running load
  const initP = L.filter((l) => l.on).reduce((s, l) => s + l.kW, 0);
  const onKVA0 = G.filter((g) => g.on).reduce((s, g) => s + g.kVA, 0) || 1;
  const initQ = L.filter((l) => l.on).reduce((s, l) => s + l.kW * Math.tan(Math.acos(l.pf)), 0), q0 = initQ / onKVA0;
  for (const g of G) if (g.on) {
    const sh = (initP * g.kVA) / onKVA0; g.pm = g.pcmd = g.pset = g.boost = sh;
    g.E = 1 + g.xd1 * q0; g.efdI = g.E + (g.xd - g.xd1) * q0; // steady state at rated voltage
  }
  let w = 1, V = 1, blackout = false, blackoutAt: number | undefined, restoredAt: number | undefined;
  const log: Result['log'] = [];
  const trace: Trace[] = [];
  const evs = [...cfg.events].sort((a, b) => a.t - b.t);
  let ei = 0, under = 0, overT = 0, shed = 0;
  const pending: { t: number; gen: GS; what: 'close' }[] = [];
  let standbyAsked = false;
  const say = (t: number, text: string, level: 'info' | 'warn' | 'bad' = 'info') => log.push({ t, text, level });
  const startStandby = (t: number, why: string) => {
    if (!cfg.pms.standby || standbyAsked) return;
    const sb = G.filter((g) => !g.on && !g.emergency && !g.tripped && g.starting == null).sort((a, b) => (a.startDelay ?? 0) - (b.startDelay ?? 0))[0];
    if (!sb) { say(t, 'No standby set available', 'warn'); return; }
    standbyAsked = true; sb.starting = t;
    say(t, `${why}: power management starts ${sb.name}`);
    pending.push({ t: t + cfg.pms.startS + (blackout ? 0 : cfg.pms.syncS), gen: sb, what: 'close' });
  };
  let fMin = 1, fMax = 1, vMin = 1, lastOutF = 0, lastOutV = 0;

  for (let k = 0, t = 0; t <= cfg.tEnd + 1e-9; k++, t = k * dt) {
    while (ei < evs.length && evs[ei].t <= t + 1e-9) {
      const e = evs[ei++];
      if (e.kind === 'switch') { const l = L.find((x) => x.id === e.id); if (l) { l.on = e.on; if (e.on && l.motor) l.startLeft = l.motor.startS; say(t, `${e.on ? 'Start' : 'Stop'} ${l.name}${e.on && l.motor ? ` (${l.motor.mult} × In)` : ''}`); } }
      if (e.kind === 'step') { extraP += e.kW; extraQ += e.kVAr; say(t, e.label); }
      if (e.kind === 'trip') { const g = G.find((x) => x.id === e.gen); if (g?.on) { g.on = false; g.tripped = true; g.pm = 0; say(t, `${g.name} trips`, 'bad'); startStandby(t, 'Set lost'); } }
      if (e.kind === 'blackout') { for (const g of G) if (g.on && !g.emergency) { g.on = false; g.pm = 0; } say(t, 'Main switchboard blackout', 'bad'); }
    }
    for (const p of pending.filter((x) => x.t <= t + 1e-9)) {
      pending.splice(pending.indexOf(p), 1);
      const g = p.gen; g.on = true; g.starting = undefined; g.tOn = t; g.pm = g.pcmd = g.pset = g.boost = 0; g.E = blackout ? 1 : V;
      if (blackout && !g.emergency) {
        blackout = false; restoredAt ??= t; w = 1; V = 1; say(t, `${g.name} closes on the dead main switchboard`, 'info');
        // essential loads restart in sequence, 3 s apart
        // essential loads restart in sequence, 3 s apart; blocks above 30 % of the set wait for more sets
        const cap = 0.3 * g.kVA * g.pf;
        const ess = L.filter((l) => l.essential && !l.on && !(cfg.esbLoads ?? []).includes(l.id));
        ess.filter((l) => l.kW <= cap).forEach((l, i) => evs.push({ t: t + 2 + i * 3, kind: 'switch', id: l.id, on: true }));
        const held = ess.filter((l) => l.kW > cap);
        if (held.length) say(t, `Held until more sets are on line: ${held.map((l) => l.name).join(', ')}`, 'warn');
        evs.sort((a, b) => a.t - b.t); ei = evs.findIndex((e) => e.t > t); if (ei < 0) ei = evs.length;
      } else if (g.emergency) say(t, `${g.name} closes on the emergency switchboard`);
      else say(t, `${g.name} synchronised and on load`);
      standbyAsked = false;
    }
    const on = G.filter((g) => g.on);
    const S = on.reduce((s, g) => s + g.kVA, 0);
    if (!on.length) {
      if (!blackout && t > 0) {
        blackout = true; blackoutAt ??= t; say(t, 'Blackout — no set on the busbar', 'bad');
        for (const l of L) { if (l.on) l.on = false; } extraP = 0; extraQ = 0;
        const eg = G.find((g) => g.emergency);
        if (eg && !eg.tripped && eg.starting == null) { eg.starting = t; say(t, `${eg.name} starts automatically`); pending.push({ t: t + (eg.startDelay ?? 10), gen: eg, what: 'close' }); }
        standbyAsked = false; startStandby(t, 'Blackout');
      }
      if (k % 10 === 0) trace.push({ t, f: 0, v: 0, pLoad: 0, qLoad: 0, gens: {}, online: 0 });
      continue;
    }
    // emergency set alone: only emergency loads are connected; the main switchboard is dead
    const egOnly = on.every((g) => g.emergency);
    if (egOnly && !blackout && t > 0) { blackout = true; blackoutAt ??= t; say(t, 'Main switchboard dead — emergency switchboard on the emergency set', 'bad'); startStandby(t, 'Blackout'); }
    if (egOnly && on[0].tOn === t) {
      say(t, `${on[0].name} on the emergency switchboard (${Math.round(t - (blackoutAt ?? 0))} s after blackout)`);
      (cfg.esbLoads ?? []).forEach((id, i) => evs.push({ t: t + 0.5 + i * 2, kind: 'switch', id, on: true }));
      evs.sort((a, b) => a.t - b.t); ei = evs.findIndex((e) => e.t > t); if (ei < 0) ei = evs.length;
    }
    // load
    let P = extraP, Q = extraQ;
    for (const l of L) {
      if (!l.on) continue;
      if (egOnly && !(cfg.esbLoads ?? []).includes(l.id)) continue;
      if (l.startLeft > 0 && l.motor) {
        const In = l.kW / l.pf, sst = In * l.motor.mult * V * V; // locked-rotor kVA at the actual voltage
        P += sst * 0.3; Q += sst * Math.sqrt(1 - 0.09);
        l.startLeft -= dt * Math.max(0.2, V * V);
      } else { P += l.kW; Q += l.kW * Math.tan(Math.acos(l.pf)); }
    }
    P *= 1 + 1.0 * (w - 1);
    // voltage: V from E' behind x'd with reactive load; field dynamics and AVR
    const x1 = on.reduce((s, g) => s + g.kVA / g.xd1, 0), xEq = S / x1;
    const Eavg = on.reduce((s, g) => s + g.E * g.kVA, 0) / S;
    const q = Q / S, disc = Eavg * Eavg - 4 * xEq * q;
    V = disc > 0 ? (Eavg + Math.sqrt(disc)) / 2 : Eavg / 2;
    const Iq = q / Math.max(0.2, V);
    for (const g of on) {
      const err = 1 - V; g.efdI += 12 * err * dt;
      const efd = Math.max(0, Math.min(3.5, g.efdI + 8 * err));
      g.efdI = Math.max(-1, Math.min(3.5, g.efdI));
      g.E += ((efd - g.E - (g.xd - g.xd1) * Iq) / g.Td0) * dt;
    }
    // frequency: governors, turbo lag, swing equation
    const loadSh = P / S;
    let Pm = 0;
    for (const g of on) {
      const rated = g.kVA * g.pf;
      const sec = cfg.mode === 'iso' ? 4 : 0.15; // power management / isochronous integral gain
      g.pset += (sec * (1 - w) * rated + 0.5 * (loadSh * g.kVA - g.pm) * (cfg.mode === 'iso' ? 1 : 0.2)) * dt;
      g.pcmd = Math.max(0, g.pset + ((1 - w) / Math.max(0.005, g.R)) * rated);
      const cap = Math.min(1.1 * rated, g.boost + g.step * rated);
      const target = Math.min(g.pcmd, cap);
      g.pm += ((target - g.pm) / g.Te) * dt;
      g.boost += ((g.pm - g.boost) / g.Tt) * dt;
      Pm += g.pm;
    }
    const twoHS = on.reduce((s, g) => s + 2 * g.H * g.kVA, 0);
    w += ((Pm - P) / twoHS) * dt;
    // protection: under-frequency and overload
    const f = w * f0;
    if (w < 0.9) {
      under += dt;
      if (under > 2) {
        const main = on.filter((g) => !g.emergency);
        if (main.length) { for (const g of main) { g.on = false; g.pm = 0; } say(t, `Under-frequency ${f.toFixed(1)} Hz for 2 s — main sets trip`, 'bad'); }
        else { for (const g of on) { g.on = false; g.pm = 0; g.tripped = true; } say(t, `Emergency set under-frequency ${f.toFixed(1)} Hz — trips`, 'bad'); }
        under = 0; continue;
      }
    } else under = 0;
    const overload = P > on.reduce((s, g) => s + g.kVA * g.pf, 0) * 1.0;
    if (overload) {
      overT += dt;
      if (!standbyAsked && overT > 1 && !egOnly) startStandby(t, 'Overload');
      if (cfg.pt.enabled && shed < 3 && overT > cfg.pt.delays[shed]) {
        shed++; let kw = 0;
        for (const l of L) if (l.on && l.group === shed) { l.on = false; kw += l.kW; }
        if (kw > 0) say(t, `Preferential trip stage ${shed}: ${Math.round(kw)} kW of non-essential load shed`, 'warn');
      }
    } else overT = 0;
    if (V < 0.5 && !egOnly) { /* deep dip: undervoltage releases would act; noted in the log by the caller */ }
    const settledF = Math.abs(w - 1) <= 0.01, settledV = Math.abs(V - 1) <= 0.03;
    if (!settledF) lastOutF = t; if (!settledV) lastOutV = t;
    fMin = Math.min(fMin, w); fMax = Math.max(fMax, w); vMin = Math.min(vMin, V);
    if (k % 10 === 0) trace.push({ t, f, v: V * cfg.volts, pLoad: P, qLoad: Q, gens: Object.fromEntries(on.map((g) => [g.id, g.pm])), online: on.length });
  }
  void lastOutF; void lastOutV;
  // recovery: last time outside ±1 % (frequency) / ±3 % (voltage) of the final value, measured from the first event
  const t0 = evs.length ? Math.min(...cfg.events.map((e) => e.t)) : 0, live = trace.filter((x) => x.f > 0), fin = live[live.length - 1];
  const lastOut = (sel: (x: Trace) => number, band: number) => { if (!fin) return 0; const ref = sel(fin); let lt = t0; for (const x of live) if (x.t >= t0 && Math.abs(sel(x) - ref) > band * ref) lt = x.t; return lt - t0; };
  return { trace, log, fMin: fMin * f0, fMax: fMax * f0, vMin: vMin * cfg.volts, tRecF: lastOut((x) => x.f, 0.01), tRecV: lastOut((x) => x.v, 0.03), blackout: blackoutAt != null, blackoutAt, restoredAt };
}

/** typical dynamic data for a set from its rating and speed */
export function genDefaults(kVA: number, rpm: number, emergency = false): Pick<GenSet, 'H' | 'R' | 'Te' | 'Tt' | 'step' | 'xd' | 'xd1' | 'Td0'> {
  const highSpeed = rpm >= 1500;
  return { H: highSpeed ? 0.9 : 1.6, R: 0.04, Te: highSpeed ? 0.25 : 0.4, Tt: highSpeed ? 1.5 : 3.5, step: emergency ? 0.8 : highSpeed ? 0.5 : 0.33, xd: 2.0, xd1: 0.22, Td0: kVA > 1500 ? 4 : 2.5 };
}
