/**
 * Converts MarineElect v1 data ("marineelect-v1": IMO-keyed vessels with switchboards, loads,
 * generators, cables, faults, maintenance and trends) into v2 vessels. Nothing is dropped:
 *  - each v1 switchboard becomes a bus; an "Emergency" board becomes the ESB, tied to the main board
 *  - a v1 load (running yes/no) gets the same use in every condition: qty × 0.85 if running, else 0
 *    (flagged in its notes so the load factors can be reviewed)
 *  - generator kVA, pf, make, run hours and service date carry over; x'd/x''d get typical values
 *  - cables keep the user's current rating as the maker's rating and the actual current as measured
 *  - a v1 trend point becomes a daily log reading
 */
import type { Bus, Cable, Category, FaultEntry, Generator, Insulation, Load, MaintItem, Reading, Severity, Vessel } from './model';
import { blankVessel, CATEGORIES, COND_KEYS, uid } from './model';
import { SIZES } from './elec';

/* v1 shapes (lib/types.ts of the Next.js app) */
interface V1Load { id: string; name: string; kW: number; pf: number; qty: number; running: boolean; category: string }
interface V1Board { id: string; name: string; voltage: number; loads: V1Load[] }
interface V1Gen { id: string; name: string; ratedKVA: number; voltage: number; pf: number; running: boolean; primeMover: string; engineMake: string; runHours: number; lastServiceDate: string }
interface V1Cable { id: string; tag: string; from: string; to: string; route: string; lengthM: number; conductor: string; crossSectionMm2: number; cores: number; currentRating: number; currentActual: number; insulation: string; faultCondition: string; notes: string }
interface V1Fault { id: string; timestamp: string; equipment: string; faultCode: string; description: string; severity: string; acknowledged: boolean; resolvedAt: string; resolution: string }
interface V1Maint { id: string; equipment: string; task: string; intervalDays: number; lastDone: string; nextDue: string; category: string; notes: string }
interface V1Trend { date: string; totalLoadKW: number; generatorLoadPct: number; avgPF: number; faultCount: number }
export interface V1Vessel {
  vessel: { imo: string; name: string; type: string; flag: string; grt: number; builtYear: number; voltageSystem: string; createdAt: string; updatedAt: string };
  switchboards?: V1Board[]; generators?: V1Gen[]; cables?: V1Cable[]; faultLogs?: V1Fault[]; maintenanceItems?: V1Maint[]; trendData?: V1Trend[];
}

const CAT_MAP: Record<string, Category> = { navigation: 'Nautical', accommodation: 'Hotel', safety: 'Safety', deck: 'Deck', cargo: 'Cargo', propulsion: 'Propulsion', machinery: 'Machinery', lighting: 'Lighting', hvac: 'HVAC', galley: 'Galley' };
const cat = (s: string, name: string): Category => {
  const k = (s || '').toLowerCase();
  if (CAT_MAP[k]) return k === 'propulsion' && /thruster/i.test(name) ? 'Thrusters' : CAT_MAP[k];
  const hit = CATEGORIES.find((c) => c.toLowerCase() === k); return hit ?? 'Other';
};
const typeOf = (t: string): Vessel['type'] => {
  const s = (t || '').toLowerCase();
  if (s.includes('tank')) return 'tanker'; if (s.includes('bulk')) return 'bulk'; if (s.includes('container')) return 'container';
  if (s.includes('general')) return 'general'; if (s.includes('supply') || s.includes('offshore') || s.includes('psv')) return 'offshore';
  if (s.includes('ro') || s.includes('pass') || s.includes('ferry')) return 'ropax'; if (s.includes('tug')) return 'tug';
  if (s.includes('lng') || s.includes('lpg') || s.includes('gas')) return 'lng'; return 'other';
};
const ins = (s: string): Insulation => { const k = (s || '').toUpperCase(); return k.includes('PVC') ? 'PVC' : k.includes('HEPR') ? 'HEPR' : k.includes('EPR') ? 'EPR' : 'XLPE'; };
const sev = (s: string): Severity => (['Critical', 'Major', 'Minor', 'Info'].includes(s) ? (s as Severity) : 'Minor');
const nearestSize = (mm2: number) => SIZES.find((s) => s >= mm2) ?? 300;
const num = (x: unknown, d = 0) => (typeof x === 'number' && isFinite(x) ? x : d);

export function isV1Fleet(x: unknown): x is Record<string, V1Vessel> {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const vals = Object.values(x as object);
  return vals.length > 0 && vals.every((v) => v && typeof v === 'object' && 'vessel' in v && typeof (v as V1Vessel).vessel?.imo === 'string');
}

export function convertV1(fleet: Record<string, V1Vessel>): Vessel[] {
  return Object.values(fleet).map(convertOne);
}

function convertOne(d: V1Vessel): Vessel {
  const v = blankVessel(d.vessel.name || `IMO ${d.vessel.imo}`);
  v.imo = d.vessel.imo; v.type = typeOf(d.vessel.type); v.flag = d.vessel.flag ?? ''; v.grt = num(d.vessel.grt); v.built = num(d.vessel.builtYear, v.built);
  v.createdAt = d.vessel.createdAt || v.createdAt; v.updatedAt = d.vessel.updatedAt || v.updatedAt; v.source = 'v1';
  v.notes = `Imported from MarineElect v1 (type “${d.vessel.type}”, system ${d.vessel.voltageSystem}). Load factors were set from the v1 running flag — review them on the Loads page.`;
  const sysV = parseInt(d.vessel.voltageSystem, 10) || 440;
  v.freq = sysV === 400 || sysV === 230 ? 50 : 60;

  // buses
  const boards = d.switchboards?.length ? d.switchboards : [{ id: 'msb', name: 'Main Switchboard', voltage: sysV, loads: [] }];
  const buses: Bus[] = [];
  const mainIdx = Math.max(0, boards.findIndex((b) => !/emerg/i.test(b.name)));
  const mainId = uid('b');
  boards.forEach((b, i) => {
    const isE = /emerg/i.test(b.name), isMain = i === mainIdx;
    buses.push({ id: isMain ? mainId : uid('b'), name: b.name, kind: isMain ? 'MSB' : isE ? 'ESB' : 'SB', voltage: num(b.voltage, sysV), phases: 3, parentId: isMain ? null : mainId, feed: isE ? 'tie' : 'cable', icuKA: isMain ? 50 : isE ? 25 : undefined });
  });
  v.buses = buses;
  const busOf = (i: number) => buses[i].id;
  const esb = buses.find((b) => b.kind === 'ESB');

  // loads
  const loads: Load[] = [];
  boards.forEach((b, i) => {
    for (const l of b.loads ?? []) {
      const run = l.running ? 1 : 0, q = Math.max(1, num(l.qty, 1));
      const use = Object.fromEntries(COND_KEYS.map((c) => [c, [c === 'emer' && buses[i].kind !== 'ESB' ? 0 : run * q, run ? 0.85 : 0]])) as Load['use'];
      const isMotor = !/light|instrument|gmdss|detection|galley|navigation|comms/i.test(l.name);
      loads.push({ id: uid('l'), name: l.name, busId: busOf(i), category: cat(l.category, l.name), kW: num(l.kW), eff: 1, pf: num(l.pf, 0.85) || 0.85, qty: q, phases: 3, duty: 'C', starter: isMotor ? 'DOL' : 'none', essential: /safety|navigation|propulsion|steering/i.test(l.category + l.name), use, notes: 'v1 import: kW taken as input power; use set from the running flag' });
    }
  });
  v.loads = loads;

  // generators
  v.generators = (d.generators ?? []).map((g): Generator => {
    const em = /emerg/i.test(g.name);
    return { id: uid('g'), name: g.name, busId: em && esb ? esb.id : mainId, kind: em ? 'emergency' : 'main', ratedKVA: num(g.ratedKVA), pf: num(g.pf, 0.8) || 0.8, voltage: num(g.voltage, sysV), xd1: 0.25, xd2: 0.15, make: g.engineMake ?? '', model: '', rpm: 0, primeMover: g.primeMover ?? 'Diesel', runHours: num(g.runHours), lastService: g.lastServiceDate ?? '', available: true };
  });

  // cables: match "from" to a board and "to" to a load, board or generator by name
  const byName = (n: string) => n.trim().toLowerCase();
  v.cables = (d.cables ?? []).map((c): Cable => {
    const fromBus = buses.find((b) => byName(b.name) === byName(c.from)) ?? buses[0];
    const toL = loads.find((l) => byName(c.to).startsWith(byName(l.name)) || byName(l.name).startsWith(byName(c.to).replace(/ (panel|db|control panel)$/, '')));
    const toB = buses.find((b) => byName(b.name) === byName(c.to));
    const fc = c.faultCondition;
    return {
      id: uid('c'), tag: c.tag, fromBusId: fromBus.id, to: toB ? { kind: 'bus', id: toB.id } : toL ? { kind: 'load', id: toL.id } : { kind: 'text', name: c.to },
      lengthM: num(c.lengthM, 10), sizeMm2: nearestSize(num(c.crossSectionMm2, 2.5)), cores: (Math.min(4, Math.max(1, num(c.cores, 3))) as Cable['cores']), parallel: 1,
      insulation: ins(c.insulation), ambientC: 45, bunched: false, route: c.route ?? '', ratingA: num(c.currentRating) || undefined, measuredA: num(c.currentActual) || undefined,
      ir: [], condition: fc === 'Earth Fault' ? 'Earth fault' : fc === 'Insulation Low' ? 'Insulation low' : fc === 'Open Circuit' ? 'Damaged' : 'Normal',
      notes: [c.notes, c.conductor && c.conductor !== 'Cu' ? `Conductor ${c.conductor} (ratings here assume copper)` : ''].filter(Boolean).join(' · '),
    };
  });

  v.faults = (d.faultLogs ?? []).map((f): FaultEntry => ({ id: uid('f'), at: f.timestamp, equipment: f.equipment, code: f.faultCode, description: f.description, severity: sev(f.severity), acknowledged: !!f.acknowledged, resolvedAt: f.resolvedAt ?? '', resolution: f.resolution ?? '' }));
  v.maintenance = (d.maintenanceItems ?? []).map((m): MaintItem => ({ id: uid('m'), equipment: m.equipment, task: m.task, category: (['Class', 'PMS', 'Manufacturer', 'Survey'].includes(m.category) ? m.category : 'PMS') as MaintItem['category'], intervalDays: num(m.intervalDays, 30), lastDone: m.lastDone ?? '', nextDue: m.nextDue ?? '', notes: m.notes ?? '' }));
  const online = Math.max(1, (d.generators ?? []).filter((g) => g.running && !/emerg/i.test(g.name)).length);
  v.log = (d.trendData ?? []).map((t): Reading => ({ date: t.date, cond: 'sea', loadKW: num(t.totalLoadKW), gensOnline: online, genLoadPct: num(t.generatorLoadPct), pf: num(t.avgPF, 0.85), faults: num(t.faultCount) }));
  return v;
}
