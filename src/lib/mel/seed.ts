/**
 * Demo fleet: six vessels of different types with complete, self-consistent electrical data.
 * Consumer ratings, generator sizes and switchboard layouts follow typical practice for each type;
 * every cable is sized by the app's own IEC 60092-352 engine (a few are then set one step small,
 * or given a falling insulation history, so the checks have something real to find).
 * Dates are generated relative to today, so maintenance and logs never go stale.
 * The vessels and IMO numbers are fictitious (numbers in the 100xxxx range carry a valid check digit
 * but are not allocated to ships).
 */
import type { Bus, Cable, CondKey, FaultEntry, Generator, Load, MaintItem, Reading, Vessel, Category, Starter, Duty, Insulation } from './model';
import { COND_DEFAULT, COND_KEYS, addDays } from './model';
import { convertV1 } from './importV1';
import { legacyDemo } from './legacyDemo';
import { autoSize, busVD, designCurrent, genPlan, I0_90, SIZES, faultLevels, K_SC } from './elec';

/* deterministic random numbers, so a demo vessel looks the same on every visit */
export function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

/** IMO number check digit: Σ dᵢ·(7−i) for the first six digits, last digit of the sum */
export function imoValid(imo: string) {
  if (!/^\d{7}$/.test(imo)) return false;
  const d = imo.split('').map(Number); return d.slice(0, 6).reduce((s, x, i) => s + x * (7 - i), 0) % 10 === d[6];
}
const imo = (six: string) => six + (six.split('').map(Number).reduce((s, x, i) => s + x * (7 - i), 0) % 10);

/* ───────── compact builders ───────── */
type BusSpec = [key: string, name: string, kind: Bus['kind'], volts: number, parent: string | null, feed: Bus['feed'], o?: { icu?: number; ratedA?: number; tx?: [number, number]; len?: number; loc?: string; ph?: 1 | 3; route?: string }];
type GenSpec = [key: string, name: string, bus: string, kind: Generator['kind'], kVA: number, make: string, model: string, rpm: number, hours: number, svcAgo: number, o?: { pf?: number; xd1?: number; xd2?: number; len?: number; volts?: number }];
interface LO { eff?: number; pf?: number; duty?: Duty; st?: Starter; ess?: boolean; len?: number; ph?: 1 | 3; nm?: boolean; note?: string; route?: string; ins?: Insulation }
type LoadSpec = [name: string, cat: Category, bus: string, kW: number, qty: number, use: string, o?: LO];
interface Spec {
  id: string; imo: string; name: string; type: Vessel['type']; flag: string; classSoc: string; callSign: string;
  grt: number; dwt: number; loa: number; built: number; yard: string; propulsion: string; notes: string;
  freq: 50 | 60; earthing: Vessel['earthing']; conds?: Partial<Record<CondKey, string>>; diversity?: Partial<Record<CondKey, number>>; genTarget?: number; minSets?: Partial<Record<CondKey, number>>;
  buses: BusSpec[]; gens: GenSpec[]; loads: LoadSpec[];
  /** load-name → defects to plant: one size smaller, insulation history, condition */
  defects?: Record<string, { small?: number; ir?: number[]; cond?: Cable['condition']; measured?: number; note?: string }>;
  faults: [hoursAgo: number, equipment: string, code: string, text: string, sev: FaultEntry['severity'], ack: boolean, resolvedAfterH: number | null, resolution: string][];
  extraMaint?: [equip: string, task: string, cat: MaintItem['category'], interval: number, lastAgo: number, notes?: string][];
  voyage: [CondKey, number][];
}

const effFor = (kW: number) => (kW >= 500 ? 0.96 : kW >= 100 ? 0.95 : kW >= 30 ? 0.93 : kW >= 7.5 ? 0.9 : 0.85);
const pfFor = (kW: number) => (kW >= 100 ? 0.88 : kW >= 30 ? 0.86 : kW >= 7.5 ? 0.84 : 0.8);
const stFor = (kW: number): Starter => (kW >= 55 ? 'SD' : 'DOL');
function parseUse(s: string): Load['use'] {
  const parts = s.trim().split(/\s+/), out: Load['use'] = {};
  COND_KEYS.forEach((c, i) => { const t = parts[i] ?? '-'; if (t === '-') { out[c] = [0, 0]; return; } const [n, lf] = t.split('/'); out[c] = [Number(n), Number(lf ?? 0.85)]; });
  return out;
}

function build(sp: Spec, today: string): Vessel {
  const rnd = prng(hash(sp.id));
  const now = new Date(today + 'T06:00:00Z').toISOString();
  const keyId = (k: string) => `${sp.id}-${k}`;
  const buses: Bus[] = sp.buses.map(([k, name, kind, volts, parent, feed, o = {}]) => ({
    id: keyId(k), name, kind, voltage: volts, phases: o.ph ?? 3, parentId: parent ? keyId(parent) : null, feed,
    txKVA: o.tx?.[0], txUk: o.tx?.[1], icuKA: o.icu, ratedA: o.ratedA, location: o.loc,
  }));
  const gens: Generator[] = sp.gens.map(([k, name, bus, kind, kVA, make, model, rpm, hours, svcAgo, o = {}]) => ({
    id: keyId(k), name, busId: keyId(bus), kind, ratedKVA: kVA, pf: o.pf ?? 0.8, voltage: o.volts ?? buses.find((b) => b.id === keyId(bus))!.voltage,
    xd1: o.xd1 ?? 0.25, xd2: o.xd2 ?? 0.15, make, model, rpm, primeMover: kind === 'shaft' ? 'Main engine PTO' : 'Diesel', runHours: hours, lastService: addDays(today, -svcAgo), available: true,
  }));
  const loads: Load[] = sp.loads.map(([name, cat, bus, kW, qty, use, o = {}], i) => {
    const nm = o.nm ?? false;
    return {
      id: `${sp.id}-l${i + 1}`, name, busId: keyId(bus), category: cat, kW, qty,
      eff: o.eff ?? (nm ? 1 : o.st === 'VFD' ? Math.min(0.96, effFor(kW) - 0.01) : effFor(kW)), pf: o.pf ?? (nm ? 1 : o.st === 'VFD' ? 0.95 : pfFor(kW)),
      phases: o.ph ?? 3, duty: o.duty ?? 'C', starter: nm ? 'none' : o.st ?? stFor(kW), essential: o.ess ?? false, use: parseUse(use), notes: o.note,
    };
  });
  const v: Vessel = {
    id: sp.id, imo: sp.imo, name: sp.name, type: sp.type, flag: sp.flag, classSoc: sp.classSoc, callSign: sp.callSign, grt: sp.grt, dwt: sp.dwt, loa: sp.loa, built: sp.built, yard: sp.yard,
    propulsion: sp.propulsion, notes: sp.notes, freq: sp.freq, earthing: sp.earthing, conds: { ...COND_DEFAULT, ...sp.conds },
    diversity: { sea: 0.5, man: 0.6, cargo: 0.6, harb: 0.5, emer: 1, ...sp.diversity }, genTarget: sp.genTarget ?? 0.85, minSets: { sea: 1, man: 2, cargo: 1, harb: 1, emer: 1, ...sp.minSets },
    buses, generators: gens, loads, cables: [], faults: [], maintenance: [], log: [], source: 'demo', createdAt: now, updatedAt: now,
  };

  /* cables: generator → bus, bus → sub-bus (cable or tie or transformer primary), bus → consumer */
  const cables: Cable[] = [];
  const tagN = new Map<string, number>();
  const tagFor = (busKey: string) => { const n = (tagN.get(busKey) ?? 0) + 1; tagN.set(busKey, n); return `${busKey.toUpperCase()}-${String(n).padStart(2, '0')}`; };
  const keyOf = (id: string) => id.slice(sp.id.length + 1);
  const add = (from: Bus, to: Cable['to'], len: number, budget: number, route: string, ins: Insulation = 'HEPR', extra: Partial<Cable> = {}) => {
    const base: Omit<Cable, 'sizeMm2' | 'parallel'> = { id: `${sp.id}-c${cables.length + 1}`, tag: tagFor(keyOf(from.id)), fromBusId: from.id, to, lengthM: len, cores: 3, insulation: ins, ambientC: 45, bunched: len < 80, route, ir: [], condition: 'Normal', ...extra };
    const { ib, pf } = designCurrent(v, { ...base, sizeMm2: 2.5, parallel: 1 } as Cable);
    let volts = from.voltage, phases: 1 | 3 = from.phases;
    if (to.kind === 'bus') { const tb = buses.find((b) => b.id === to.id)!; if (tb.feed !== 'tx') { volts = tb.voltage; phases = tb.phases; } }
    if (to.kind === 'load') phases = loads.find((l) => l.id === to.id)!.phases;
    // big feeders go as single-core runs in trefoil (one run = three single cores)
    // size for 1.15 × design current: margin for ageing, grouping changes and the protective device setting
    let size = autoSize(base, ib * 1.15, volts, pf, phases, v.freq, budget);
    if (size.sizeMm2 >= 150 || size.parallel > 1) { base.cores = 1; size = autoSize(base, ib * 1.15, volts, pf, phases, v.freq, budget); }
    const c: Cable = { ...base, ...size };
    if (volts > 1000) c.ratingA = Math.round(I0_90[SIZES.indexOf(c.sizeMm2)] * (c.cores === 1 ? 0.95 : 0.78)), c.insulation = 'EPR', c.notes = 'HV cable 6/10 kV: rating per maker’s data sheet at 45 °C';
    cables.push(c); v.cables = cables; return c;
  };
  const busDefLen = (b: Bus) => (b.kind === 'ESB' ? 18 : b.kind === 'LP' ? 35 : b.kind === 'DB' ? 25 : b.kind === 'MCC' ? 20 : 40);
  for (const g of gens) add(buses.find((b) => b.id === g.busId)!, { kind: 'gen', id: g.id }, sp.gens.find((x) => keyId(x[0]) === g.id)![10]?.len ?? (g.kind === 'emergency' ? 8 : 22), 0.6, g.kind === 'emergency' ? 'Emergency generator room' : 'Engine room — generator flat');
  // feeders in tree order so busVD of parents exists first
  const order: Bus[] = []; const top = buses.filter((b) => !b.parentId); const q = [...top];
  while (q.length) { const b = q.shift()!; order.push(b); q.push(...buses.filter((c) => c.parentId === b.id)); }
  for (const b of order) {
    if (!b.parentId) continue;
    const spec = sp.buses.find((x) => keyId(x[0]) === b.id)!, o = spec[6] ?? {};
    const parent = buses.find((x) => x.id === b.parentId)!;
    add(parent, { kind: 'bus', id: b.id }, o.len ?? (b.feed === 'tie' ? 45 : b.feed === 'tx' ? 12 : 30), b.feed === 'tx' ? 1 : 1.5, o.route ?? (b.feed === 'tie' ? 'MSB → emergency generator room' : 'Main cable tray'));
  }
  const vdCache = new Map<string, number>();
  loads.forEach((l, i) => {
    const o = sp.loads[i][6] ?? {};
    const bus = buses.find((b) => b.id === l.busId)!;
    const up = busVD(v, bus.id, vdCache);
    const len = o.len ?? busDefLen(bus);
    const budget = Math.max(1.5, Math.min(l.category === 'Lighting' ? 4 : 5, 6 - up - 0.3));
    add(bus, { kind: 'load', id: l.id }, len, budget, o.route ?? routeFor(l, bus), o.ins ?? (l.category === 'Lighting' || l.category === 'Hotel' ? 'HF85' : 'HEPR'));
  });

  /* generator cables and bus-ties carry the fault for the short-time delay (0.5 s): size them for it */
  const fl = faultLevels(v);
  for (const c of cables) {
    const tie = c.to.kind === 'bus' && buses.find((b) => b.id === (c.to as { id: string }).id)?.feed === 'tie';
    if (c.to.kind !== 'gen' && !tie) continue;
    const ik = fl.get(c.fromBusId)?.ikKA ?? 0; if (c.ratingA) continue;
    while ((K_SC * c.sizeMm2 * c.parallel) / Math.sqrt(0.5) / 1000 < ik) {
      const i = SIZES.indexOf(c.sizeMm2); if (i < SIZES.length - 1 && c.sizeMm2 < 240) c.sizeMm2 = SIZES[i + 1]; else { c.parallel++; }
    }
    if (c.sizeMm2 >= 150) c.cores = 1;
  }

  /* insulation history (yearly, last ~ 3 months ago) and planted defects */
  for (const c of cables) {
    const n = 2 + Math.floor(rnd() * 3), start = 80 + Math.round(rnd() * 700);
    const lastAgo = 40 + Math.floor(rnd() * 120);
    c.ir = Array.from({ length: n }, (_, k) => ({ date: addDays(today, -lastAgo - (n - 1 - k) * 365), mohm: Math.round(start * Math.pow(0.82 + rnd() * 0.12, k)), tempC: 30 + Math.round(rnd() * 12) }));
  }
  for (const [name, d] of Object.entries(sp.defects ?? {})) {
    const l = loads.find((x) => x.name === name); if (!l) continue;
    const c = cables.find((x) => x.to.kind === 'load' && x.to.id === l.id); if (!c) continue;
    if (d.small) { const i = SIZES.indexOf(c.sizeMm2); c.sizeMm2 = SIZES[Math.max(0, i - d.small)]; c.notes = d.note ?? 'Existing cable, smaller than the present design requires'; }
    if (d.ir) c.ir = d.ir.map((m, k) => ({ date: addDays(today, -20 - (d.ir!.length - 1 - k) * 120), mohm: m, tempC: 34 }));
    if (d.cond) c.condition = d.cond;
    if (d.measured) c.measuredA = d.measured;
    if (d.note && !d.small) c.notes = d.note;
  }

  /* alarms and faults */
  const t0 = Date.parse(today + 'T06:00:00Z');
  v.faults = sp.faults.map(([h, eq, code, text, sev, ack, resH, res], i) => ({
    id: `${sp.id}-f${i + 1}`, at: new Date(t0 - h * 3600e3).toISOString(), equipment: eq, code, description: text, severity: sev, acknowledged: ack,
    resolvedAt: resH == null ? '' : new Date(t0 - (h - resH) * 3600e3).toISOString(), resolution: res,
  }));

  /* maintenance and surveys */
  const m: MaintItem[] = [];
  const push = (equipment: string, task: string, category: MaintItem['category'], intervalDays: number, lastAgo: number, notes = '', ref?: string) => {
    const lastDone = addDays(today, -lastAgo); m.push({ id: `${sp.id}-m${m.length + 1}`, equipment, task, category, intervalDays, lastDone, nextDue: addDays(lastDone, intervalDays), notes, ref });
  };
  const jitter = (n: number) => Math.floor(rnd() * n);
  for (const g of gens) {
    if (g.kind === 'emergency') {
      push(g.name, 'Start and run on load from the emergency switchboard; check auto-start and transfer', 'Statutory', 7, jitter(8), 'SOLAS II-1/43 — weekly start, record in log book', g.id);
      push(g.name, 'Load test, battery and starting system check', 'Class', 30, jitter(34), '', g.id);
    } else {
      push(g.name, 'Insulation resistance of stator, rotor and exciter; clean windings', 'PMS', 365, jitter(420), '', g.id);
      push(g.name, 'AVR, governor and reverse-power / overcurrent relay function test', 'Class', 365, jitter(400), '', g.id);
      push(g.name, `Engine overhaul to running-hours plan (${(g.runHours % 4000).toFixed(0)} h since last)`, 'Manufacturer', 180, jitter(200), '', g.id);
    }
  }
  const msb = buses.find((b) => b.kind === 'MSB')!;
  push(msb.name, 'Infrared thermography under load, all switchboards', 'Class', 365, 120 + jitter(300), '', msb.id);
  push(msb.name, 'Preferential trip and synchronising / load-sharing test', 'Class', 365, jitter(380), '', msb.id);
  push(msb.name, 'Earth (insulation) monitor test and calibration', 'PMS', 90, jitter(100), '', msb.id);
  push('Emergency batteries (24 V DC)', 'Capacity check, electrolyte / cell voltages, charger alarm', 'Statutory', 30, jitter(36), 'Transitional source of emergency power');
  push('Emergency lighting', 'Functional test with main supply off', 'Statutory', 30, jitter(34));
  push('Navigation lights', 'Panel alarm and lamp check', 'PMS', 7, jitter(9));
  push('Steering gear', 'Test before departure incl. alternative power supply; emergency drill every 3 months', 'Statutory', 90, jitter(96), 'SOLAS V/26', loads.find((l) => l.category === 'Steering')?.id);
  push('Fire detection system', 'Detector test by zone, panel battery', 'Statutory', 90, jitter(110));
  push('Shore connection', 'Phase sequence indicator, interlock and breaker test', 'PMS', 365, jitter(400));
  push('Electrical installation', 'Class annual survey — electrical items', 'Survey', 365, 30 + jitter(330), 'Attendance by class surveyor');
  push('Electrical installation', 'Class special survey (5-yearly) — insulation records of all circuits', 'Survey', 1826, 200 + jitter(1500), 'Collect insulation records from the Cables page');
  for (const [e, t, cat, iv, ago, n] of sp.extraMaint ?? []) push(e, t, cat, iv, ago, n ?? '');
  v.maintenance = m;

  /* daily log for the last 120 days, following the vessel's trading pattern */
  const log: Reading[] = [];
  const cycle: CondKey[] = sp.voyage.flatMap(([c, n]) => Array(n).fill(c));
  const plans = Object.fromEntries(COND_KEYS.map((c) => [c, genPlan(v, c)]));
  const offset = Math.floor(rnd() * cycle.length);
  for (let d = 120; d >= 1; d--) {
    const cond = cycle[(offset + 120 - d) % cycle.length], p = plans[cond];
    const load = p.load.p * (0.9 + rnd() * 0.16);
    const date = addDays(today, -d);
    const faults = v.faults.filter((f) => f.at.slice(0, 10) === date).length + (rnd() > 0.93 ? 1 : 0);
    log.push({ date, cond, loadKW: Math.round(load), gensOnline: p.online.length, genLoadPct: Math.round((load / (p.onlineKW || 1)) * 1000) / 10, pf: Math.round((p.load.pf + (rnd() - 0.5) * 0.03) * 100) / 100, faults, freqHz: v.freq + Math.round((rnd() - 0.5) * 6) / 10, voltV: Math.round(msb.voltage * (1 + (rnd() - 0.5) * 0.02)) });
  }
  v.log = log;
  return v;
}

function routeFor(l: Load, b: Bus) {
  if (l.category === 'Deck' || l.category === 'Cargo' && !/pump|power pack|compressor|blower/i.test(l.name)) return 'Upper deck tray (port)';
  if (l.category === 'Thrusters') return 'Fore peak tray';
  if (l.category === 'Steering') return 'Aft tray to steering gear room';
  if (l.category === 'Lighting' || l.category === 'Hotel' || l.category === 'Galley' || l.category === 'HVAC') return 'Accommodation riser';
  if (l.category === 'Nautical') return 'Bridge riser';
  if (b.kind === 'ESB') return 'Emergency route (outside machinery spaces)';
  return 'Engine room tray';
}

/* ───────── the fleet ───────── */
const HOTEL_440 = (bus: string, lp: string, crew: number): LoadSpec[] => [
  ['Air-conditioning compressor', 'HVAC', bus, crew > 40 ? 90 : 45, 2, '1/.8 1/.8 1/.8 1/.8 -', { note: 'one running, one standby' }],
  ['AC air handling fan', 'HVAC', bus, crew > 40 ? 22 : 11, 1, '1/.9 1/.9 1/.9 1/.9 -'],
  ['Provision refrigeration compressor', 'HVAC', bus, 7.5, 2, '1/.7 1/.7 1/.7 1/.7 -'],
  ['Galley range', 'Galley', bus, crew > 40 ? 40 : 24, 1, '1/.5 1/.5 1/.5 1/.5 -', { nm: true, duty: 'I' }],
  ['Galley oven and boiling pan', 'Galley', bus, crew > 40 ? 30 : 15, 1, '1/.5 1/.5 1/.5 1/.5 -', { nm: true, duty: 'I' }],
  ['Laundry washer and dryer', 'Hotel', bus, crew > 40 ? 24 : 12, 1, '1/.6 - 1/.6 1/.6 -', { nm: true, duty: 'I', pf: 0.95 }],
  ['Accommodation heating', 'Hotel', bus, crew > 40 ? 60 : 30, 1, '1/.3 1/.3 1/.3 1/.4 -', { nm: true, duty: 'I' }],
  ['Accommodation lighting', 'Lighting', lp, crew > 40 ? 28 : 16, 1, '1/.7 1/.7 1/.7 1/.7 -', { nm: true, pf: 0.95 }],
  ['Engine room lighting', 'Lighting', lp, 18, 1, '1/.9 1/.9 1/.9 1/.9 -', { nm: true, pf: 0.95 }],
  ['Deck floodlights', 'Lighting', lp, 16, 1, '- 1/.8 1/1 1/.5 -', { nm: true, pf: 0.95, duty: 'I' }],
  ['Sockets and small power', 'Hotel', lp, 12, 1, '1/.4 1/.4 1/.4 1/.4 -', { nm: true, pf: 0.95, duty: 'I' }],
];
const EMERG = (esb: string, elp: string, sgKW: number, fireKW: number): LoadSpec[] => [
  ['Steering gear pump No.2', 'Steering', esb, sgKW, 1, '1/.5 1/.7 - - 1/.6', { ess: true, st: 'SD', note: 'Alternative supply from the emergency switchboard (SOLAS II-1/29.14)' }],
  ['Emergency fire pump', 'Safety', esb, fireKW, 1, '- - - - 1/.9', { ess: true, duty: 'I', st: 'SS' }],
  ['Emergency air compressor', 'Machinery', esb, 4, 1, '- - - - 1/.9', { ess: true, duty: 'I' }],
  ['Emergency lighting', 'Lighting', elp, 9, 1, '1/.9 1/.9 1/.9 1/.9 1/.9', { nm: true, pf: 0.95, ess: true }],
  ['Navigation lights and signal lamps', 'Nautical', elp, 1.5, 1, '1/1 1/1 - - 1/1', { nm: true, pf: 0.95, ess: true }],
  ['Radar, ECDIS and bridge equipment', 'Nautical', elp, 7, 1, '1/.8 1/.9 1/.3 1/.3 1/.8', { nm: true, pf: 0.9, ess: true }],
  ['GMDSS radio station and battery charger', 'Nautical', elp, 3, 1, '1/.6 1/.6 1/.6 1/.6 1/.8', { nm: true, pf: 0.9, ess: true }],
  ['Fire detection and general alarm', 'Safety', elp, 1.5, 1, '1/1 1/1 1/1 1/1 1/1', { nm: true, pf: 0.9, ess: true }],
  ['24 V battery chargers', 'Safety', esb, 6, 1, '1/.4 1/.4 1/.4 1/.4 1/.8', { nm: true, pf: 0.85, ess: true }],
  ['Watertight door hydraulic unit', 'Safety', esb, 5.5, 1, '- 1/.3 - - 1/.5', { ess: true, duty: 'I' }],
];
/** Engine room service for a two-stroke main engine of the given output (kW) */
const ER_2S = (gsp: string, mcr: number): LoadSpec[] => {
  const k = mcr / 9000;
  const r = (x: number) => [1.5, 2.2, 3, 4, 5.5, 7.5, 11, 15, 18.5, 22, 30, 37, 45, 55, 75, 90, 110, 132, 160, 200].reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
  return [
    ['Main sea-water cooling pump', 'Machinery', 'MSB', r(80 * k), 2, '1/.85 1/.85 1/.6 1/.6 -', { ess: true, len: 34 }],
    ['Central fresh-water cooling pump', 'Machinery', gsp, r(45 * k), 2, '1/.85 1/.85 1/.6 1/.6 -', { ess: true }],
    ['ME jacket cooling water pump', 'Machinery', gsp, r(30 * k), 2, '1/.85 1/.85 - - -', { ess: true }],
    ['ME lubricating oil pump', 'Machinery', 'MSB', r(95 * k), 2, '1/.85 1/.85 - - -', { ess: true, len: 28 }],
    ['ME fuel oil supply pump', 'Machinery', gsp, r(4 * k), 2, '1/.8 1/.8 1/.8 1/.8 -', { ess: true }],
    ['ME fuel oil circulating pump', 'Machinery', gsp, r(7.5 * k), 2, '1/.8 1/.8 1/.8 1/.8 -', { ess: true }],
    ['ME auxiliary blower', 'Machinery', 'MSB', r(55 * k), 2, '- 2/.9 - - -', { ess: true, len: 30, note: 'runs below about 40 % engine load' }],
    ['Main air compressor', 'Machinery', gsp, r(37 * k), 2, '1/.9 2/.9 1/.9 1/.9 -', { duty: 'I', ess: true }],
    ['Service air compressor', 'Machinery', gsp, 15, 1, '1/.8 1/.8 1/.8 1/.8 -', { duty: 'I' }],
    ['HFO purifier', 'Machinery', gsp, r(11 * k), 2, '2/.8 2/.8 1/.8 1/.8 -'],
    ['LO purifier', 'Machinery', gsp, 7.5, 1, '1/.8 1/.8 - - -'],
    ['Fuel transfer pump', 'Machinery', gsp, 7.5, 1, '1/.8 - 1/.8 1/.8 -', { duty: 'I' }],
    ['Engine room supply fan', 'Machinery', 'MSB', r(22 * k), 4, '4/.85 4/.85 2/.8 2/.8 -', { len: 38 }],
    ['Aux boiler burner fan and pump', 'Machinery', gsp, 15, 1, '- 1/.8 1/.8 1/.8 -'],
    ['Boiler feed water pump', 'Machinery', gsp, 5.5, 2, '1/.8 1/.8 1/.8 1/.8 -'],
    ['Fresh-water generator ejector pump', 'Machinery', gsp, r(22 * k), 1, '1/.85 - - - -'],
    ['Sewage treatment plant', 'Machinery', gsp, 4, 1, '1/.7 1/.7 1/.7 1/.7 -'],
    ['Oily water separator', 'Machinery', gsp, 3, 1, '1/.8 - - 1/.8 -', { duty: 'I' }],
    ['Bilge pump', 'Safety', gsp, 15, 1, '1/.8 - - 1/.8 -', { duty: 'I', ess: true }],
    ['Fire and general service pump', 'Safety', 'MSB', r(55 * k), 2, '1/.8 1/.8 1/.8 1/.8 -', { duty: 'I', ess: true, len: 30 }],
    ['ME turning gear', 'Machinery', gsp, 5.5, 1, '- - - 1/.8 -', { duty: 'I' }],
    ['Steering gear pump No.1', 'Steering', 'MSB', r(30 * k), 1, '1/.5 1/.7 - - -', { ess: true, len: 95 }],
    ['Workshop lathe, drill and welding', 'Workshop', 'MSB', 25, 1, '1/.3 - 1/.3 1/.5 -', { nm: true, duty: 'I', pf: 0.75, len: 25 }],
  ];
};

function fleetSpecs(): Spec[] {
  return [
    {
      id: 'demo-bulk', imo: imo('100012'), name: 'MV Coral Banks', type: 'bulk', flag: 'Marshall Islands', classSoc: 'NK', callSign: 'V7DM1', grt: 34_300, dwt: 61_200, loa: 199.9, built: 2016, yard: 'Japan', propulsion: 'Two-stroke diesel, 8,200 kW MCR, fixed-pitch propeller',
      notes: 'Supramax with four 30 t electro-hydraulic deck cranes. Three main sets: one carries the sea load, two or three for cargo work with cranes.', freq: 60, earthing: 'IT',
      conds: { cargo: 'Cargo work (cranes)' }, diversity: { cargo: 0.6 },
      buses: [
        ['MSB', 'Main switchboard', 'MSB', 440, null, 'cable', { icu: 50, ratedA: 3200, loc: 'Engine control room' }],
        ['ESB', 'Emergency switchboard', 'ESB', 440, 'MSB', 'tie', { icu: 25, ratedA: 800, loc: 'Emergency generator room', len: 60 }],
        ['GSP', 'Group starter panel (E/R)', 'MCC', 440, 'MSB', 'cable', { ratedA: 1000, len: 22, loc: 'Engine room 2nd deck' }],
        ['DECK', 'Deck machinery DB', 'DB', 440, 'MSB', 'cable', { len: 70, loc: 'Upper deck store' }],
        ['GAL', 'Galley and hotel DB', 'DB', 440, 'MSB', 'cable', { len: 48, loc: 'Accommodation' }],
        ['LP', '230 V lighting board', 'LP', 230, 'MSB', 'tx', { tx: [100, 4], loc: 'Engine control room' }],
        ['ELP', '230 V emergency lighting board', 'LP', 230, 'ESB', 'tx', { tx: [30, 4], loc: 'Emergency generator room' }],
      ],
      gens: [
        ['G1', 'Main generator No.1', 'MSB', 'main', 900, 'Yanmar', '6EY18ALW', 900, 38_210, 40],
        ['G2', 'Main generator No.2', 'MSB', 'main', 900, 'Yanmar', '6EY18ALW', 900, 37_480, 75],
        ['G3', 'Main generator No.3', 'MSB', 'main', 900, 'Yanmar', '6EY18ALW', 900, 29_960, 120],
        ['EG', 'Emergency generator', 'ESB', 'emergency', 150, 'Cummins', '6CTA8.3-DM', 1800, 640, 20, { xd1: 0.16, xd2: 0.11 }],
      ],
      loads: [
        ...ER_2S('GSP', 8200),
        ['Ballast pump', 'Ballast', 'MSB', 90, 2, '- - 2/.85 - -', { ess: false, len: 42 }],
        ['Ballast water treatment (UV)', 'Ballast', 'MSB', 75, 1, '- - 1/.85 - -', { nm: true, pf: 0.92, len: 40 }],
        ['Deck crane No.1', 'Cargo', 'MSB', 185, 1, '- - 1/.6 - -', { duty: 'I', st: 'SD', len: 75 }],
        ['Deck crane No.2', 'Cargo', 'MSB', 185, 1, '- - 1/.6 - -', { duty: 'I', st: 'SD', len: 105 }],
        ['Deck crane No.3', 'Cargo', 'MSB', 185, 1, '- - 1/.6 - -', { duty: 'I', st: 'SD', len: 135 }],
        ['Deck crane No.4', 'Cargo', 'MSB', 185, 1, '- - 1/.6 - -', { duty: 'I', st: 'SD', len: 165 }],
        ['Hatch cover hydraulic pump', 'Cargo', 'DECK', 37, 2, '- - 1/.8 - -', { duty: 'I', len: 40 }],
        ['Windlass and mooring winch pump', 'Deck', 'DECK', 75, 2, '- 2/.7 - - -', { duty: 'I', len: 60 }],
        ['Accommodation ladder winch', 'Deck', 'DECK', 7.5, 1, '- - 1/.6 - -', { duty: 'I', len: 35 }],
        ...HOTEL_440('GAL', 'LP', 23),
        ...EMERG('ESB', 'ELP', 30, 37),
      ],
      defects: {
        'Deck crane No.4': { small: 2, note: 'Original cable kept when the crane was re-powered from 160 to 185 kW' },
        'Ballast pump': { ir: [180, 95, 22, 3.4, 1.6], note: 'IR falling after flooding of the pump room bilge — motor terminal box being dried' },
        'Engine room supply fan': { measured: 0 },
      },
      faults: [
        [5, 'Main generator No.2', 'G2-HT-014', 'Jacket water high temperature 92 °C — load reduced, set stopped', 'Major', true, 3, 'Thermostat element replaced; temperature 78 °C on load'],
        [30, 'Ballast pump No.2 motor', 'EF-440-031', 'Low insulation alarm on 440 V network, traced to ballast pump No.2', 'Major', true, null, ''],
        [70, 'Deck crane No.4', 'CR4-OL-02', 'Crane main breaker trip on overcurrent while hoisting', 'Minor', true, 1, 'Reset; cable and breaker setting under review'],
        [150, '230 V lighting board', 'EF-230-007', 'Earth fault on accommodation lighting circuit 12', 'Minor', true, 6, 'Damp light fitting in provision store replaced'],
        [400, 'Emergency generator', 'EG-START-1', 'Failed to start on first attempt during weekly test', 'Major', true, 2, 'Starter battery replaced; three consecutive starts OK'],
      ],
      extraMaint: [['Deck cranes', 'Slip-ring, limit switch and brake test; load test record', 'Class', 365, 280], ['Ballast water treatment', 'UV lamp hours and sensor calibration', 'Manufacturer', 180, 150]],
      voyage: [['sea', 16], ['man', 1], ['cargo', 5], ['harb', 1], ['man', 1]],
    },
    {
      id: 'demo-tanker', imo: imo('100024'), name: 'MT Arabian Tern', type: 'tanker', flag: 'Liberia', classSoc: 'DNV', callSign: 'D5TN4', grt: 29_700, dwt: 49_990, loa: 183.0, built: 2019, yard: 'Korea', propulsion: 'Two-stroke diesel, 8,900 kW MCR, fixed-pitch propeller',
      notes: 'MR product / chemical tanker, IMO type 2. Twelve deepwell cargo pumps driven hydraulically from three electric power packs; discharge is the heaviest condition.', freq: 60, earthing: 'IT',
      conds: { cargo: 'Cargo discharge' }, diversity: { cargo: 0.7 },
      buses: [
        ['MSB', 'Main switchboard', 'MSB', 440, null, 'cable', { icu: 65, ratedA: 4000, loc: 'Engine control room' }],
        ['ESB', 'Emergency switchboard', 'ESB', 440, 'MSB', 'tie', { icu: 25, ratedA: 1000, loc: 'Emergency generator room', len: 55 }],
        ['GSP', 'Group starter panel (E/R)', 'MCC', 440, 'MSB', 'cable', { ratedA: 1000, len: 20 }],
        ['CCR', 'Cargo control DB', 'DB', 440, 'MSB', 'cable', { len: 62, loc: 'Cargo control room' }],
        ['GAL', 'Galley and hotel DB', 'DB', 440, 'MSB', 'cable', { len: 50 }],
        ['LP', '230 V lighting board', 'LP', 230, 'MSB', 'tx', { tx: [125, 4] }],
        ['ELP', '230 V emergency lighting board', 'LP', 230, 'ESB', 'tx', { tx: [30, 4] }],
      ],
      gens: [
        ['G1', 'Main generator No.1', 'MSB', 'main', 1200, 'HiMSEN', '6H21/32', 900, 24_410, 60],
        ['G2', 'Main generator No.2', 'MSB', 'main', 1200, 'HiMSEN', '6H21/32', 900, 23_850, 15],
        ['G3', 'Main generator No.3', 'MSB', 'main', 1200, 'HiMSEN', '6H21/32', 900, 19_120, 150],
        ['EG', 'Emergency generator', 'ESB', 'emergency', 250, 'Volvo Penta', 'D13 MG', 1800, 420, 12, { xd1: 0.16, xd2: 0.11 }],
      ],
      loads: [
        ...ER_2S('GSP', 8900),
        ['Cargo pump hydraulic power pack', 'Cargo', 'MSB', 400, 3, '- - 3/.85 - -', { st: 'SS', len: 48, note: 'Framo-type power pack; one pack per four deepwell pumps' }],
        ['Ballast pump', 'Ballast', 'MSB', 110, 2, '- - 2/.85 - -', { len: 45 }],
        ['Ballast water treatment', 'Ballast', 'MSB', 90, 1, '- - 1/.85 - -', { nm: true, pf: 0.92, len: 42 }],
        ['Inert gas blower', 'Cargo', 'MSB', 75, 2, '- - 1/.85 - -', { len: 55 }],
        ['Nitrogen generator compressor', 'Cargo', 'CCR', 55, 1, '1/.5 - 1/.85 1/.5 -', { duty: 'I', len: 35 }],
        ['Tank cleaning heater pump', 'Cargo', 'CCR', 30, 1, '- - - 1/.8 -', { duty: 'I', len: 40 }],
        ['Cargo deck hose crane', 'Deck', 'CCR', 45, 1, '- - 1/.5 1/.5 -', { duty: 'I', len: 55 }],
        ['Windlass and mooring winch pump', 'Deck', 'MSB', 90, 2, '- 2/.7 - - -', { duty: 'I', len: 150 }],
        ['Deck fog and foam pump', 'Safety', 'MSB', 75, 1, '- - - - -', { duty: 'S', len: 60, note: 'Standby — fire-fighting only' }],
        ['Gas detection and tank radar', 'Nautical', 'CCR', 3, 1, '1/1 1/1 1/1 1/1 -', { nm: true, pf: 0.9, ess: true }],
        ...HOTEL_440('GAL', 'LP', 26),
        ...EMERG('ESB', 'ELP', 37, 45),
      ],
      defects: {
        'Cargo pump hydraulic power pack': { measured: 690, note: 'Clamp reading 690 A during discharge of heavy cargo' },
        'Inert gas blower': { cond: 'Earth fault', ir: [420, 260, 0.4], note: 'Earth fault relay trip; moisture in cable gland on deck' },
        'Tank cleaning heater pump': { ir: [300, 110, 9.5, 1.8] },
      },
      faults: [
        [1, 'Inert gas blower No.1', 'EF-IGB-001', 'Earth fault relay trip on inert gas blower No.1 feeder', 'Critical', false, null, ''],
        [12, 'Cargo pump power pack No.2', 'CP2-OL-002', 'Overload trip — current 1.18 × FLC with viscous cargo', 'Major', true, 2, 'Discharge rate reduced, pack No.3 brought on line'],
        [46, 'Main generator No.3', 'G3-RP-05', 'Reverse power trip during load transfer', 'Major', true, 1, 'Governor droop setting corrected'],
        [96, 'Emergency switchboard', 'ESB-BUS-01', 'Bus-tie breaker failed to close on first attempt after blackout test', 'Minor', true, 4, 'Closing coil terminals tightened'],
      ],
      extraMaint: [['Cargo pump power packs', 'Hydraulic oil analysis and motor IR test', 'PMS', 180, 190, 'OVERDUE'], ['Cargo area equipment', 'Ex-equipment inspection (IEC 60079-17)', 'Class', 365, 250]],
      voyage: [['sea', 12], ['man', 1], ['cargo', 2], ['harb', 1], ['man', 1]],
    },
    {
      id: 'demo-feeder', imo: imo('100036'), name: 'MV Sea Lantern', type: 'container', flag: 'Singapore', classSoc: 'ABS', callSign: '9VSL7', grt: 18_300, dwt: 23_400, loa: 172.0, built: 2017, yard: 'China', propulsion: 'Two-stroke diesel, 11,600 kW MCR; bow thruster 900 kW',
      notes: '1,700 TEU feeder with 300 reefer plugs on three reefer boards. At sea two sets carry the reefers; manoeuvring with the bow thruster needs three.', freq: 60, earthing: 'IT',
      conds: { cargo: 'Port — reefers and cranes off' }, diversity: { cargo: 0.6, man: 0.6 },
      buses: [
        ['MSB', 'Main switchboard', 'MSB', 440, null, 'cable', { icu: 85, ratedA: 6300, loc: 'Engine control room' }],
        ['ESB', 'Emergency switchboard', 'ESB', 440, 'MSB', 'tie', { icu: 35, ratedA: 800, len: 65 }],
        ['GSP', 'Group starter panel (E/R)', 'MCC', 440, 'MSB', 'cable', { ratedA: 1200, len: 20 }],
        ['RDB1', 'Reefer board 1 (hold 1–2)', 'DB', 440, 'MSB', 'cable', { len: 110, route: 'Port passage tray' }],
        ['RDB2', 'Reefer board 2 (hold 3–4)', 'DB', 440, 'MSB', 'cable', { len: 80, route: 'Port passage tray' }],
        ['RDB3', 'Reefer board 3 (deck aft)', 'DB', 440, 'MSB', 'cable', { len: 45, route: 'Casing tray' }],
        ['GAL', 'Galley and hotel DB', 'DB', 440, 'MSB', 'cable', { len: 45 }],
        ['LP', '230 V lighting board', 'LP', 230, 'MSB', 'tx', { tx: [125, 4] }],
        ['ELP', '230 V emergency lighting board', 'LP', 230, 'ESB', 'tx', { tx: [30, 4] }],
      ],
      gens: [
        ['G1', 'Main generator No.1', 'MSB', 'main', 1600, 'MAN', '6L23/30H', 900, 31_720, 30],
        ['G2', 'Main generator No.2', 'MSB', 'main', 1600, 'MAN', '6L23/30H', 900, 31_050, 90],
        ['G3', 'Main generator No.3', 'MSB', 'main', 1600, 'MAN', '6L23/30H', 900, 27_480, 45],
        ['G4', 'Main generator No.4', 'MSB', 'main', 1600, 'MAN', '6L23/30H', 900, 22_930, 160],
        ['EG', 'Emergency generator', 'ESB', 'emergency', 200, 'Cummins', 'KTA19-DM', 1800, 510, 25, { xd1: 0.16, xd2: 0.11 }],
      ],
      loads: [
        ...ER_2S('GSP', 11600),
        ['Bow thruster', 'Thrusters', 'MSB', 900, 1, '- 1/.85 - - -', { st: 'SS', ess: true, len: 135, note: 'Soft starter; interlocked to start only with three sets on line' }],
        ['Reefer sockets, hold 1–2', 'Reefer', 'RDB1', 10, 100, '90/.42 90/.42 90/.5 90/.42 -', { nm: true, pf: 0.82, len: 30, note: '100 plugs × 10 kW installed; average draw ≈ 4–5 kW per running unit' }],
        ['Reefer sockets, hold 3–4', 'Reefer', 'RDB2', 10, 100, '80/.42 80/.42 80/.5 80/.42 -', { nm: true, pf: 0.82, len: 30 }],
        ['Reefer sockets, deck aft', 'Reefer', 'RDB3', 10, 100, '70/.45 70/.45 70/.5 70/.45 -', { nm: true, pf: 0.82, len: 25 }],
        ['Hold ventilation fan', 'Cargo', 'MSB', 15, 8, '8/.9 8/.9 4/.9 - -', { len: 95 }],
        ['Ballast pump', 'Ballast', 'MSB', 75, 2, '- - 2/.85 1/.5 -', { len: 40 }],
        ['Ballast water treatment', 'Ballast', 'MSB', 60, 1, '- - 1/.85 - -', { nm: true, pf: 0.92, len: 38 }],
        ['Lashing bridge and hatch lighting', 'Lighting', 'LP', 20, 1, '- - 1/1 1/.5 -', { nm: true, pf: 0.95, duty: 'I' }],
        ['Mooring winch (electric)', 'Deck', 'MSB', 55, 4, '- 4/.6 - - -', { duty: 'I', st: 'VFD', len: 150 }],
        ['Windlass (electric)', 'Deck', 'MSB', 75, 2, '- 1/.7 - - -', { duty: 'I', st: 'VFD', len: 170 }],
        ...HOTEL_440('GAL', 'LP', 22),
        ...EMERG('ESB', 'ELP', 45, 45),
      ],
      defects: {
        'Reefer sockets, hold 1–2': { ir: [65, 18, 4.1, 1.3], note: 'Socket boxes on hatch coaming — sea water ingress' },
        'Hold ventilation fan': { small: 2, note: 'Fan motors upgraded from 11 to 15 kW; cables not renewed' },
      },
      faults: [
        [3, 'Reefer board 1', 'RF1-EF-11', 'Earth fault on reefer socket 1-37; container unplugged', 'Major', true, null, ''],
        [20, 'Bow thruster', 'BT-SS-03', 'Soft starter fault: thyristor over-temperature after repeated starts', 'Major', true, 2, 'Cooling fan of starter cabinet replaced'],
        [55, 'Main generator No.4', 'G4-SYN-02', 'Auto-synchroniser timed out, set started manually', 'Minor', true, 1, 'Speed trim potentiometer cleaned'],
        [240, 'Main switchboard', 'BLK-01', 'Blackout: preferential trip did not shed reefers fast enough on loss of G2', 'Critical', true, 0.3, 'Second-stage preferential trip time reduced from 10 s to 5 s'],
      ],
      extraMaint: [['Reefer sockets', 'Socket and plug inspection, earth continuity, IR of each outlet group', 'PMS', 90, 100, 'OVERDUE — before next reefer loading'], ['Bow thruster', 'Motor IR, soft starter function and interlock test', 'Class', 365, 300]],
      voyage: [['sea', 3], ['man', 1], ['cargo', 1], ['man', 1]],
    },
    {
      id: 'demo-psv', imo: imo('100048'), name: 'Offshore Kestrel', type: 'offshore', flag: 'Norway (NIS)', classSoc: 'DNV', callSign: 'LAOK3', grt: 3_650, dwt: 4_700, loa: 87.0, built: 2014, yard: 'Norway', propulsion: 'Diesel-electric, 2 × 2,000 kW azimuth thrusters (VFD), DP2',
      notes: 'Platform supply vessel with a 690 V split main switchboard (bus-tie closed in transit, open in DP2), two 690/440 V transformers for ship service, and frequency-converter drives for all thrusters.', freq: 60, earthing: 'HRG',
      conds: { sea: 'Transit', man: 'Manoeuvring / port', cargo: 'DP2 operation', harb: 'Standby in port' }, diversity: { cargo: 0.7, man: 0.6 }, genTarget: 0.8, minSets: { sea: 2, man: 3, cargo: 4, harb: 1 },
      buses: [
        ['MSBP', 'Main switchboard 690 V — port', 'MSB', 690, null, 'cable', { icu: 65, ratedA: 4000, loc: 'Switchboard room port' }],
        ['MSBS', 'Main switchboard 690 V — starboard', 'SB', 690, 'MSBP', 'tie', { icu: 65, ratedA: 4000, len: 6, loc: 'Switchboard room starboard', route: 'Bus-tie through A60 bulkhead' }],
        ['SSP', 'Ship service 440 V — port', 'SB', 440, 'MSBP', 'tx', { icu: 35, tx: [800, 5] }],
        ['SSS', 'Ship service 440 V — starboard', 'SB', 440, 'MSBS', 'tx', { icu: 35, tx: [800, 5] }],
        ['ESB', 'Emergency switchboard 440 V', 'ESB', 440, 'SSP', 'tie', { icu: 25, len: 40 }],
        ['LP', '230 V lighting board', 'LP', 230, 'SSS', 'tx', { tx: [100, 4] }],
        ['ELP', '230 V emergency lighting board', 'LP', 230, 'ESB', 'tx', { tx: [25, 4] }],
      ],
      gens: [
        ['G1', 'Generator No.1', 'MSBP', 'main', 2000, 'Caterpillar', '3516C', 1800, 41_200, 22, { xd1: 0.22, xd2: 0.14 }],
        ['G2', 'Generator No.2', 'MSBP', 'main', 2000, 'Caterpillar', '3516C', 1800, 40_880, 70, { xd1: 0.22, xd2: 0.14 }],
        ['G3', 'Generator No.3', 'MSBS', 'main', 2000, 'Caterpillar', '3516C', 1800, 39_950, 105, { xd1: 0.22, xd2: 0.14 }],
        ['G4', 'Generator No.4', 'MSBS', 'main', 2000, 'Caterpillar', '3516C', 1800, 38_310, 140, { xd1: 0.22, xd2: 0.14 }],
        ['HG', 'Harbour generator', 'SSP', 'harbour', 340, 'Caterpillar', 'C9', 1800, 12_040, 35, { xd1: 0.2, xd2: 0.13, len: 20 }],
        ['EG', 'Emergency generator', 'ESB', 'emergency', 200, 'Caterpillar', 'C9', 1800, 360, 18, { xd1: 0.16, xd2: 0.11 }],
      ],
      loads: [
        ['Azimuth thruster port', 'Propulsion', 'MSBP', 2000, 1, '1/.8 1/.4 1/.45 - -', { st: 'VFD', ess: true, len: 55, note: 'Drive + motor efficiency ≈ 95 %' }],
        ['Azimuth thruster starboard', 'Propulsion', 'MSBS', 2000, 1, '1/.8 1/.4 1/.45 - -', { st: 'VFD', ess: true, len: 55 }],
        ['Tunnel thruster No.1', 'Thrusters', 'MSBP', 880, 1, '- 1/.6 1/.55 - -', { st: 'VFD', ess: true, len: 70 }],
        ['Tunnel thruster No.2', 'Thrusters', 'MSBS', 880, 1, '- 1/.6 1/.55 - -', { st: 'VFD', ess: true, len: 74 }],
        ['Retractable azimuth thruster', 'Thrusters', 'MSBP', 880, 1, '- - 1/.5 - -', { st: 'VFD', ess: true, len: 64 }],
        ['Liquid mud pump', 'Cargo', 'MSBS', 160, 2, '- - 2/.8 - -', { duty: 'I', st: 'VFD', len: 30 }],
        ['Base oil / fuel discharge pump', 'Cargo', 'SSP', 90, 2, '- - 1/.8 - -', { duty: 'I', len: 34 }],
        ['Drill water / fresh water discharge pump', 'Cargo', 'SSS', 75, 2, '- - 1/.8 - -', { duty: 'I', len: 34 }],
        ['Dry bulk compressor', 'Cargo', 'SSS', 132, 2, '- - 1/.9 - -', { duty: 'I', len: 40 }],
        ['Brine pump', 'Cargo', 'SSP', 55, 1, '- - 1/.8 - -', { duty: 'I', len: 32 }],
        ['FW cooling pump (thruster rooms)', 'Machinery', 'SSP', 18.5, 2, '2/.85 2/.85 2/.85 1/.6 -', { ess: true }],
        ['SW cooling pump', 'Machinery', 'SSS', 30, 3, '2/.85 2/.85 2/.85 1/.6 -', { ess: true }],
        ['Thruster and drive room fans', 'Machinery', 'SSS', 11, 6, '4/.9 4/.9 6/.9 2/.8 -'],
        ['Engine room supply fan', 'Machinery', 'SSP', 22, 4, '4/.85 4/.85 4/.85 2/.7 -'],
        ['Fuel separator', 'Machinery', 'SSP', 7.5, 2, '1/.8 1/.8 1/.8 1/.8 -'],
        ['Fuel transfer pump', 'Machinery', 'SSP', 7.5, 1, '1/.8 - 1/.8 1/.8 -', { duty: 'I' }],
        ['Starting air compressor', 'Machinery', 'SSS', 15, 2, '1/.9 1/.9 1/.9 1/.9 -', { duty: 'I', ess: true }],
        ['Fire and bilge pump', 'Safety', 'SSP', 37, 2, '1/.8 1/.8 1/.8 1/.8 -', { duty: 'I', ess: true }],
        ['Anchor windlass / mooring winch', 'Deck', 'SSS', 75, 2, '- 2/.7 - - -', { duty: 'I', st: 'VFD', len: 60 }],
        ['Deck crane (provision)', 'Deck', 'SSS', 30, 1, '- - 1/.6 1/.6 -', { duty: 'I', len: 50 }],
        ['Steering of azimuth thrusters (hydraulic)', 'Steering', 'SSP', 11, 2, '2/.7 2/.8 2/.8 - -', { ess: true }],
        ['Air-conditioning compressor', 'HVAC', 'SSS', 55, 2, '1/.8 1/.8 1/.8 1/.8 -'],
        ['AC air handling fan', 'HVAC', 'SSS', 15, 1, '1/.9 1/.9 1/.9 1/.9 -'],
        ['Galley', 'Galley', 'SSS', 45, 1, '1/.5 1/.5 1/.5 1/.5 -', { nm: true, duty: 'I' }],
        ['Laundry', 'Hotel', 'SSS', 18, 1, '1/.6 - 1/.6 1/.6 -', { nm: true, duty: 'I', pf: 0.95 }],
        ['Accommodation lighting and small power', 'Lighting', 'LP', 30, 1, '1/.7 1/.7 1/.7 1/.7 -', { nm: true, pf: 0.95 }],
        ['DP control system UPS', 'Nautical', 'ESB', 10, 2, '2/.6 2/.6 2/.8 2/.4 2/.6', { nm: true, pf: 0.9, ess: true }],
        ...EMERG('ESB', 'ELP', 11, 37).filter((l) => l[1] !== 'Steering'),
      ],
      defects: { 'Liquid mud pump': { ir: [150, 70, 12, 2.5] }, 'Brine pump': { cond: 'Monitor', note: 'Cable sheath chafed at deck penetration — temporary protection fitted' } },
      faults: [
        [8, 'Generator No.3', 'G3-LS-21', 'Load-sharing deviation 12 % in DP — set tripped by power management', 'Major', true, 2, 'Speed pick-up gap adjusted'],
        [36, 'Tunnel thruster No.2 drive', 'TT2-VFD-OT', 'Drive over-temperature warning, cooling water low flow', 'Minor', true, 4, 'Strainer cleaned'],
        [90, 'Bus-tie', 'BT-OPEN-02', 'Bus-tie opened on earth-fault discrimination test (planned)', 'Info', true, 0.2, 'Closed after test'],
      ],
      extraMaint: [['DP system', 'Annual DP trials (FMEA proving)', 'Class', 365, 330], ['Frequency converters', 'Cooling water, filters and capacitor check', 'Manufacturer', 180, 175], ['High-resistance earthing', 'Neutral resistor and earth-fault alarm test', 'PMS', 180, 60]],
      voyage: [['harb', 1], ['man', 1], ['sea', 1], ['cargo', 3], ['sea', 1], ['man', 1]],
    },
    {
      id: 'demo-ropax', imo: imo('100050'), name: 'MV Island Spirit', type: 'ropax', flag: 'Malta', classSoc: 'LR', callSign: '9HIS2', grt: 31_100, dwt: 7_200, loa: 186.0, built: 2012, yard: 'Germany', propulsion: '4 × medium-speed diesels, two CP propellers; 2 × 1,600 kW bow thrusters',
      notes: 'RoPax ferry, 1,200 passengers. 6.6 kV main switchboard with the bow thrusters on HV, two 6.6/0.44 kV transformers to the 440 V board for hotel and machinery. Ramp, door and car-deck fans in port.', freq: 60, earthing: 'HRG',
      conds: { cargo: 'Port — loading', harb: 'Lay-by' }, diversity: { cargo: 0.6, man: 0.6, sea: 0.5 }, minSets: { sea: 2, man: 3, cargo: 2 },
      buses: [
        ['HV', 'Main switchboard 6.6 kV', 'MSB', 6600, null, 'cable', { icu: 25, ratedA: 1250, loc: 'Switchboard room deck 2' }],
        ['LVP', 'Main 440 V board — port', 'SB', 440, 'HV', 'tx', { icu: 65, tx: [2500, 6], ratedA: 4000 }],
        ['LVS', 'Main 440 V board — starboard', 'SB', 440, 'HV', 'tx', { icu: 65, tx: [2500, 6], ratedA: 4000 }],
        ['ESB', 'Emergency switchboard', 'ESB', 440, 'LVP', 'tie', { icu: 35, ratedA: 1600, len: 90 }],
        ['HOT', 'Hotel distribution (decks 7–9)', 'DB', 440, 'LVS', 'cable', { len: 85, route: 'Main vertical zone 3 riser' }],
        ['LP', '230 V lighting boards (MVZ 1–5)', 'LP', 230, 'LVS', 'tx', { tx: [400, 4] }],
        ['ELP', '230 V emergency lighting', 'LP', 230, 'ESB', 'tx', { tx: [100, 4] }],
      ],
      gens: [
        ['G1', 'Main generator No.1', 'HV', 'main', 3000, 'Wärtsilä', '9L20', 1000, 52_100, 45, { xd1: 0.25, xd2: 0.16 }],
        ['G2', 'Main generator No.2', 'HV', 'main', 3000, 'Wärtsilä', '9L20', 1000, 51_300, 110, { xd1: 0.25, xd2: 0.16 }],
        ['G3', 'Main generator No.3', 'HV', 'main', 3000, 'Wärtsilä', '9L20', 1000, 49_870, 15, { xd1: 0.25, xd2: 0.16 }],
        ['G4', 'Main generator No.4', 'HV', 'main', 3000, 'Wärtsilä', '9L20', 1000, 47_650, 80, { xd1: 0.25, xd2: 0.16 }],
        ['EG', 'Emergency generator', 'ESB', 'emergency', 750, 'MTU', '12V2000', 1800, 1_210, 30, { xd1: 0.16, xd2: 0.11 }],
      ],
      loads: [
        ['Bow thruster No.1', 'Thrusters', 'HV', 1600, 1, '- 1/.8 - - -', { st: 'SS', ess: true, len: 120 }],
        ['Bow thruster No.2', 'Thrusters', 'HV', 1600, 1, '- 1/.8 - - -', { st: 'SS', ess: true, len: 124 }],
        ['Chilled water plant', 'HVAC', 'HV', 450, 2, '2/.75 2/.75 2/.6 1/.5 -', { st: 'SS', len: 60, note: 'HV chiller compressors' }],
        ['CP propeller hydraulic pump', 'Propulsion', 'LVP', 37, 4, '2/.7 4/.8 - - -', { ess: true, len: 50 }],
        ['Main engine LT/HT cooling pumps', 'Machinery', 'LVP', 45, 6, '4/.85 4/.85 2/.6 2/.6 -', { ess: true, len: 30 }],
        ['Main engine LO pumps', 'Machinery', 'LVP', 30, 4, '4/.85 4/.85 - - -', { ess: true, len: 28 }],
        ['SW cooling pump', 'Machinery', 'LVS', 75, 3, '2/.85 2/.85 1/.8 1/.8 -', { ess: true, len: 36 }],
        ['Fuel separators and booster', 'Machinery', 'LVP', 15, 4, '3/.8 3/.8 2/.8 2/.8 -'],
        ['Engine room fans', 'Machinery', 'LVP', 37, 6, '6/.85 6/.85 3/.8 3/.8 -', { len: 40 }],
        ['Compressed air', 'Machinery', 'LVS', 45, 2, '1/.9 2/.9 1/.9 1/.9 -', { duty: 'I', ess: true }],
        ['Stabiliser fin hydraulics', 'Propulsion', 'LVS', 110, 2, '2/.6 - - - -', { len: 70 }],
        ['Car deck ventilation fans', 'Cargo', 'LVS', 37, 8, '2/.6 4/.9 8/.95 - -', { len: 90, note: 'Air changes per SOLAS II-2/20' }],
        ['Bow / stern door and ramp hydraulics', 'Cargo', 'LVP', 160, 2, '- 1/.4 2/.8 - -', { duty: 'I', len: 140 }],
        ['Mooring winches', 'Deck', 'LVP', 55, 6, '- 4/.6 - - -', { duty: 'I', st: 'VFD', len: 160 }],
        ['Sprinkler / drencher pump', 'Safety', 'LVS', 160, 2, '- - - - -', { duty: 'S', len: 80, note: 'Standby — fire-fighting only' }],
        ['Fire pump', 'Safety', 'LVS', 75, 2, '1/.8 1/.8 1/.8 1/.8 -', { duty: 'I', ess: true, len: 45 }],
        ['Steering gear pump No.1', 'Steering', 'LVS', 55, 2, '2/.5 2/.7 - - -', { ess: true, len: 120 }],
        ['Galley and bakery', 'Galley', 'HOT', 320, 1, '1/.45 1/.45 1/.35 1/.2 -', { nm: true, duty: 'I' }],
        ['Restaurant and bar refrigeration', 'HVAC', 'HOT', 22, 6, '5/.7 5/.7 5/.7 3/.6 -'],
        ['Cabin heating and hot water', 'Hotel', 'HOT', 180, 1, '1/.4 1/.4 1/.3 1/.3 -', { nm: true }],
        ['Accommodation air handling units', 'HVAC', 'HOT', 30, 10, '10/.8 10/.8 10/.6 4/.6 -', { len: 60 }],
        ['Lifts and escalator', 'Hotel', 'HOT', 22, 4, '4/.4 4/.4 4/.5 1/.3 -', { duty: 'I', st: 'VFD' }],
        ['Lighting, passenger areas', 'Lighting', 'LP', 160, 1, '1/.8 1/.8 1/.8 1/.3 -', { nm: true, pf: 0.95 }],
        ['Shops, sockets and entertainment', 'Hotel', 'LP', 90, 1, '1/.5 1/.5 1/.4 1/.1 -', { nm: true, pf: 0.95, duty: 'I' }],
        ['Emergency fire pump', 'Safety', 'ESB', 90, 1, '- - - - 1/.9', { ess: true, duty: 'I', st: 'SS' }],
        ['Steering gear pump No.2', 'Steering', 'ESB', 55, 1, '- - - - 1/.6', { ess: true, st: 'SD', note: 'Normally standby; alternative supply' }],
        ['Emergency lighting and low-location lighting', 'Lighting', 'ELP', 45, 1, '1/.9 1/.9 1/.9 1/.9 1/.9', { nm: true, pf: 0.95, ess: true }],
        ['Bridge, radio and navigation', 'Nautical', 'ELP', 18, 1, '1/.8 1/.9 1/.4 1/.3 1/.8', { nm: true, pf: 0.9, ess: true }],
        ['Fire detection, PA and general alarm', 'Safety', 'ELP', 8, 1, '1/1 1/1 1/1 1/1 1/1', { nm: true, pf: 0.9, ess: true }],
        ['Fire doors, watertight doors and sprinkler control', 'Safety', 'ESB', 22, 1, '1/.3 1/.3 1/.5 1/.2 1/.8', { duty: 'I', ess: true }],
        ['Emergency bilge pump', 'Safety', 'ESB', 30, 1, '- - - - 1/.8', { ess: true, duty: 'I' }],
        ['Lifeboat / MES winches', 'Safety', 'ESB', 15, 4, '- - - - 2/.8', { ess: true, duty: 'I' }],
      ],
      defects: { 'Car deck ventilation fans': { ir: [210, 140, 48, 6.8], note: 'Fan motors in car deck exposed to washing water' }, 'Mooring winches': { small: 2 } },
      faults: [
        [2, 'Bow thruster No.2', 'BT2-HV-12', 'HV feeder relay: earth-fault alarm stage 1 (resistance earthed)', 'Major', false, null, ''],
        [26, 'Chilled water plant', 'CH1-HP-04', 'Chiller No.1 high discharge pressure trip', 'Minor', true, 3, 'Condenser tubes cleaned'],
        [72, 'Main 440 V board — starboard', 'LVS-OV-01', 'Transformer T2 winding temperature alarm 130 °C at full hotel load', 'Major', true, 5, 'Transformer room fan restarted; filters cleaned'],
        [300, 'Emergency switchboard', 'ESB-BO-03', 'Blackout recovery test: emergency generator on load in 22 s', 'Info', true, 0.1, 'Within 45 s (SOLAS II-1/42)'],
      ],
      extraMaint: [['HV switchboard', 'HV breaker maintenance, protection relay secondary injection', 'Class', 730, 600], ['HV cables', 'HV insulation test (5 kV) of all HV feeders', 'PMS', 730, 760, 'OVERDUE'], ['Low-location lighting', 'Photoluminescent / LLL test', 'Statutory', 365, 200]],
      voyage: [['sea', 1], ['man', 1], ['cargo', 1], ['man', 1], ['sea', 1], ['man', 1], ['harb', 1], ['man', 1]],
    },
    {
      id: 'demo-tug', imo: imo('100062'), name: 'Tug Bhima', type: 'tug', flag: 'India', classSoc: 'IRS', callSign: 'AVBH5', grt: 480, dwt: 210, loa: 32.0, built: 2021, yard: 'India', propulsion: '2 × 1,850 kW diesel, azimuth stern drives, 70 t bollard pull',
      notes: 'Harbour / escort tug, 400 V 50 Hz. Under 500 GT, so SOLAS II-1/41 (any one set stopped) and the emergency generator do not apply; the emergency source is the 24 V battery.', freq: 50, earthing: 'IT',
      conds: { sea: 'Transit', man: 'Ship assist', cargo: 'Towing', harb: 'Alongside' }, diversity: { cargo: 0.8, man: 0.7 }, minSets: { man: 2, cargo: 2 },
      buses: [
        ['MSB', 'Main switchboard 400 V', 'MSB', 400, null, 'cable', { icu: 25, ratedA: 630, loc: 'Engine room' }],
        ['LP', '230 V distribution', 'LP', 230, 'MSB', 'tx', { tx: [25, 4], ph: 1 }],
      ],
      gens: [
        ['G1', 'Generator No.1', 'MSB', 'main', 150, 'Volvo Penta', 'D8 MG', 1500, 9_820, 50, { xd1: 0.2, xd2: 0.13, len: 10 }],
        ['G2', 'Generator No.2', 'MSB', 'main', 150, 'Volvo Penta', 'D8 MG', 1500, 9_410, 95, { xd1: 0.2, xd2: 0.13, len: 10 }],
      ],
      loads: [
        ['Azimuth drive steering pump', 'Steering', 'MSB', 15, 2, '2/.5 2/.8 2/.8 - -', { ess: true, len: 18 }],
        ['Main engine SW / FW cooling pump', 'Machinery', 'MSB', 11, 2, '2/.85 2/.85 2/.85 - -', { ess: true, len: 12 }],
        ['Engine room fan', 'Machinery', 'MSB', 7.5, 2, '2/.85 2/.85 2/.85 1/.6 -', { len: 14 }],
        ['Towing winch (electric)', 'Deck', 'MSB', 90, 1, '- 1/.3 1/.7 - -', { duty: 'I', st: 'VFD', len: 22 }],
        ['Anchor windlass', 'Deck', 'MSB', 15, 1, '- - - 1/.5 -', { duty: 'I', len: 26 }],
        ['Fire and bilge pump', 'Safety', 'MSB', 11, 1, '1/.6 1/.6 1/.6 1/.6 -', { duty: 'I', ess: true, len: 10 }],
        ['Starting air compressor', 'Machinery', 'MSB', 5.5, 2, '1/.9 1/.9 1/.9 1/.9 -', { duty: 'I', ess: true, len: 8 }],
        ['Fuel separator and transfer', 'Machinery', 'MSB', 4, 1, '1/.7 - - 1/.7 -', { len: 9 }],
        ['Air-conditioning', 'HVAC', 'MSB', 11, 2, '2/.7 2/.7 2/.7 1/.7 -', { len: 20 }],
        ['Galley', 'Galley', 'LP', 6, 1, '1/.5 1/.5 1/.5 1/.5 -', { nm: true, duty: 'I', ph: 1 }],
        ['Lighting and searchlights', 'Lighting', 'LP', 5, 1, '1/.6 1/.8 1/.8 1/.5 -', { nm: true, pf: 0.95, ph: 1 }],
        ['Navigation, radio and AIS', 'Nautical', 'LP', 2.5, 1, '1/.8 1/.9 1/.9 1/.3 -', { nm: true, pf: 0.9, ph: 1, ess: true }],
        ['24 V battery chargers', 'Safety', 'MSB', 3, 2, '2/.5 2/.5 2/.5 2/.5 -', { nm: true, pf: 0.85, ess: true, len: 8 }],
      ],
      defects: { 'Towing winch (electric)': { ir: [60, 25, 7.2], note: 'Winch motor on open aft deck — heater supply checked' } },
      faults: [
        [14, 'Generator No.2', 'G2-UF-01', 'Under-frequency 47.8 Hz when towing winch started at full speed on one set', 'Major', true, 0.5, 'Second set started; winch ramp time increased'],
        [120, 'Towing winch', 'TW-VFD-08', 'Drive DC-link overvoltage when paying out', 'Minor', true, 1, 'Braking resistor connection repaired'],
      ],
      extraMaint: [['Towing winch', 'Brake holding test and drive parameter check', 'Class', 365, 200], ['Main engines', 'Annual class survey — machinery items', 'Survey', 365, 80]],
      voyage: [['harb', 2], ['sea', 1], ['man', 2], ['sea', 1], ['harb', 1], ['cargo', 1]],
    },
  ];
}

export function demoFleet(today: string): Vessel[] {
  const legacy = convertV1(legacyDemo(today)).map((v) => ({ ...v, id: `demo-v1-${v.imo}`, source: 'demo' as const, notes: `MarineElect v1 demo vessel, imported as v1 stored it. ${v.notes}` }));
  return [...fleetSpecs().map((s) => build(s, today)), ...legacy];
}
