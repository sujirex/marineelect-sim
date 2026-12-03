/**
 * MarineElect data model (v2). One JSON document in localStorage ("marineelect-v2"), a fleet of vessels.
 * Each vessel holds its electrical system as a tree: generators and feeders onto buses (switchboards,
 * section boards, distribution boards, MCCs), consumers on buses, and the cables between them.
 */

export type ShipType = 'bulk' | 'tanker' | 'container' | 'general' | 'offshore' | 'ropax' | 'tug' | 'lng' | 'other';
export const SHIP_TYPES: Record<ShipType, string> = {
  bulk: 'Bulk carrier', tanker: 'Oil / chemical tanker', container: 'Container ship', general: 'General cargo',
  offshore: 'Offshore support (PSV)', ropax: 'RoPax / passenger', tug: 'Tug', lng: 'Gas carrier', other: 'Other',
};

/** Operating conditions of the load analysis. Keys are fixed, labels can be renamed per vessel. */
export const COND_KEYS = ['sea', 'man', 'cargo', 'harb', 'emer'] as const;
export type CondKey = (typeof COND_KEYS)[number];
export const COND_DEFAULT: Record<CondKey, string> = { sea: 'At sea', man: 'Manoeuvring', cargo: 'Cargo work', harb: 'In harbour', emer: 'Emergency' };

export type BusKind = 'MSB' | 'ESB' | 'SB' | 'MCC' | 'DB' | 'LP';
export const BUS_KINDS: Record<BusKind, string> = {
  MSB: 'Main switchboard', ESB: 'Emergency switchboard', SB: 'Section board', MCC: 'Motor control centre', DB: 'Distribution board', LP: 'Lighting panel',
};
/** How a bus is supplied from its parent bus */
export type Feed = 'cable' | 'tx' | 'tie';

export interface Bus {
  id: string; name: string; kind: BusKind; voltage: number; phases: 3 | 1;
  parentId: string | null; feed: Feed;
  /** transformer data when feed = 'tx' */
  txKVA?: number; txUk?: number;
  /** busbar rated current (A) and the switchboard's breaking capacity Icu (kA rms) */
  ratedA?: number; icuKA?: number;
  location?: string;
}

export type GenKind = 'main' | 'emergency' | 'shaft' | 'harbour';
export interface Generator {
  id: string; name: string; busId: string; kind: GenKind;
  ratedKVA: number; pf: number; voltage: number;
  /** transient and sub-transient reactance in per unit of the generator rating */
  xd1: number; xd2: number;
  make: string; model: string; rpm: number; primeMover: string;
  runHours: number; lastService: string; available: boolean;
}

export type Category = 'Propulsion' | 'Steering' | 'Machinery' | 'Cargo' | 'Deck' | 'Ballast' | 'Thrusters' | 'HVAC' | 'Galley' | 'Lighting' | 'Nautical' | 'Safety' | 'Reefer' | 'Hotel' | 'Workshop' | 'Other';
export const CATEGORIES: Category[] = ['Propulsion', 'Thrusters', 'Steering', 'Machinery', 'Cargo', 'Ballast', 'Deck', 'Reefer', 'HVAC', 'Galley', 'Hotel', 'Lighting', 'Nautical', 'Safety', 'Workshop', 'Other'];

/** C = continuous, I = intermittent (diversity applies), S = standby (installed, not counted) */
export type Duty = 'C' | 'I' | 'S';
export type Starter = 'DOL' | 'SD' | 'SS' | 'VFD' | 'none';
export const STARTERS: Record<Starter, string> = { DOL: 'Direct on line', SD: 'Star-delta', SS: 'Soft starter', VFD: 'Frequency converter', none: 'Not a motor' };
/** Starting current as a multiple of rated current, typical values */
export const START_MULT: Record<Starter, number> = { DOL: 6.5, SD: 2.2, SS: 3, VFD: 1.1, none: 1 };

/** Use in one condition: number of units running and load factor of each (0–1) */
export type Use = [n: number, lf: number];

export interface Load {
  id: string; name: string; busId: string; category: Category;
  /** rated output per unit (kW shaft for motors, kW input for heaters/lighting) */
  kW: number; eff: number; pf: number; qty: number; phases: 3 | 1;
  duty: Duty; starter: Starter; essential: boolean;
  use: Partial<Record<CondKey, Use>>;
  notes?: string;
}

export type Insulation = 'HEPR' | 'XLPE' | 'EPR' | 'HF85' | 'PVC';
export const INSULATION: Record<Insulation, { label: string; tmax: number }> = {
  HEPR: { label: 'HEPR, 90 °C', tmax: 90 }, XLPE: { label: 'XLPE, 90 °C', tmax: 90 }, EPR: { label: 'EPR, 85 °C', tmax: 85 },
  HF85: { label: 'Halogen-free SHF2, 85 °C', tmax: 85 }, PVC: { label: 'PVC, 70 °C', tmax: 70 },
};
export type CableTo = { kind: 'load' | 'bus' | 'gen'; id: string } | { kind: 'text'; name: string };
export interface IRReading { date: string; mohm: number; tempC?: number; by?: string }
export interface Cable {
  id: string; tag: string; fromBusId: string; to: CableTo;
  lengthM: number; sizeMm2: number; cores: 1 | 2 | 3 | 4; parallel: number;
  insulation: Insulation; ambientC: number; bunched: boolean;
  route: string;
  /** manufacturer's rating (A) at the installation conditions; required for HV cables */
  ratingA?: number;
  /** measured running current (A), optional */
  measuredA?: number;
  ir: IRReading[];
  condition: 'Normal' | 'Monitor' | 'Insulation low' | 'Earth fault' | 'Damaged' | 'Replaced';
  notes?: string;
}

export type Severity = 'Critical' | 'Major' | 'Minor' | 'Info';
export interface FaultEntry {
  id: string; at: string; equipment: string; code: string; description: string; severity: Severity;
  acknowledged: boolean; resolvedAt: string; resolution: string;
}

export type MaintCat = 'Class' | 'PMS' | 'Manufacturer' | 'Survey' | 'Statutory';
export interface MaintItem {
  id: string; equipment: string; task: string; category: MaintCat; intervalDays: number; lastDone: string; nextDue: string; notes: string;
  /** optional link to a load, generator or bus id */
  ref?: string;
}

/** Daily log reading — one row per day, entered by the crew or imported */
export interface Reading { date: string; cond: CondKey; loadKW: number; gensOnline: number; genLoadPct: number; pf: number; faults: number; freqHz?: number; voltV?: number; note?: string }

export interface Vessel {
  id: string; imo: string; name: string; type: ShipType; flag: string; classSoc: string; callSign: string;
  grt: number; dwt: number; loa: number; built: number; yard: string;
  propulsion: string; notes: string;
  freq: 50 | 60; earthing: 'IT' | 'TN' | 'HRG';
  conds: Record<CondKey, string>;
  /** diversity factor applied to intermittent loads, per condition */
  diversity: Record<CondKey, number>;
  /** target maximum loading of running generators (fraction) */
  genTarget: number;
  /** minimum number of sets on line per condition (e.g. two for manoeuvring, redundancy for DP) */
  minSets: Record<CondKey, number>;
  buses: Bus[]; generators: Generator[]; loads: Load[]; cables: Cable[];
  faults: FaultEntry[]; maintenance: MaintItem[]; log: Reading[];
  source?: 'demo' | 'v1' | 'user';
  createdAt: string; updatedAt: string;
}

export interface Db {
  version: 2;
  fleet: Vessel[];
  activeId: string | null;
  demo: { seeded: string; touched: boolean };
  importedV1?: string;
}

export const uid = (p = 'x') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const todayIso = () => new Date().toISOString().slice(0, 10);
export const addDays = (iso: string, d: number) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

export function blankVessel(name = 'New vessel'): Vessel {
  const now = new Date().toISOString(), msb = uid('b');
  return {
    id: uid('v'), imo: '', name, type: 'general', flag: '', classSoc: '', callSign: '', grt: 0, dwt: 0, loa: 0, built: new Date().getFullYear(), yard: '',
    propulsion: '', notes: '', freq: 60, earthing: 'IT', conds: { ...COND_DEFAULT }, diversity: { sea: 0.5, man: 0.5, cargo: 0.5, harb: 0.5, emer: 1 }, genTarget: 0.85, minSets: { sea: 1, man: 2, cargo: 1, harb: 1, emer: 1 },
    buses: [{ id: msb, name: 'Main switchboard', kind: 'MSB', voltage: 440, phases: 3, parentId: null, feed: 'cable', icuKA: 50 }],
    generators: [], loads: [], cables: [], faults: [], maintenance: [], log: [], source: 'user', createdAt: now, updatedAt: now,
  };
}
