/** Power plant dynamics: load acceptance, motor start, loss of a set, blackout recovery — on the MarineElect demo ships. */
import { demoFleet } from '../../lib/mel/seed';
import type { Vessel, CondKey, Load } from '../../lib/mel/model';
import { COND_KEYS, START_MULT, STARTERS, todayIso } from '../../lib/mel/model';
import { genPlan, useKW, emergencyBus, subtree, loadCurrent, busById, SQ3 } from '../../lib/mel/elec';
import { simulate, genDefaults } from '../../lib/plant';
import type { PlantCfg, PlantLoad, GenSet, Result, Event } from '../../lib/plant';
import { xyChart } from '../../lib/draw/xy';
import { esc } from '../../lib/fmt';
import { $, opt } from '../ui';

type Scenario = 'accept' | 'motor' | 'trip' | 'blackout';
const SCEN: Record<Scenario, string> = { accept: 'Load acceptance test (one set)', motor: 'Motor start', trip: 'Loss of a generator', blackout: 'Blackout and recovery' };
const fleet = demoFleet(todayIso()).filter((v) => !v.id.startsWith('demo-v1'));
const st = { ves: fleet[0].id, cond: 'sea' as CondKey, scen: 'motor' as Scenario, gen: '', motor: '', steps: '50', mode: 'droop' as 'droop' | 'iso', pt: true, standby: true };

const GROUP: Record<string, 1 | 2 | 3> = { HVAC: 1, Galley: 1, Hotel: 1, Reefer: 1, Workshop: 1, Cargo: 2, Deck: 2, Ballast: 2 };
const startTime = (l: Load) => (l.starter === 'VFD' ? 4 : Math.min(15, 2 + l.kW / 60));
const vessel = () => fleet.find((v) => v.id === st.ves)!;

function buildCfg(v: Vessel): { cfg: PlantCfg; note: string } {
  const plan = genPlan(v, st.cond), onIds = new Set(plan.online.map((g) => g.id));
  const msbV = v.buses.find((b) => !b.parentId)?.voltage ?? 440;
  const gens: GenSet[] = v.generators.filter((g) => g.available && (g.kind !== 'harbour' || st.cond === 'harb')).map((g, i) => ({
    id: g.id, name: g.name, kVA: g.ratedKVA, pf: g.pf, online: onIds.has(g.id), emergency: g.kind === 'emergency', startDelay: g.kind === 'emergency' ? 10 : i,
    ...genDefaults(g.ratedKVA, g.rpm || 900, g.kind === 'emergency'), xd1: g.xd1 || 0.22,
  }));
  const esb = emergencyBus(v), esbSet = new Set(esb ? subtree(v, esb.id) : []);
  const loads: PlantLoad[] = [];
  const esbLoads: string[] = [];
  for (const l of v.loads) {
    const kw = useKW(l, st.cond) * (l.duty === 'I' ? v.diversity[st.cond] : 1);
    const onNow = kw > 0.05;
    const emerKW = useKW(l, 'emer');
    if (!onNow && !(esbSet.has(l.busId) && emerKW > 0)) continue;
    const pl: PlantLoad = { id: l.id, name: l.name, kW: onNow ? kw : emerKW, pf: l.pf, group: l.essential ? 0 : (GROUP[l.category] ?? 3), essential: l.essential || esbSet.has(l.busId), on: onNow,
      motor: l.starter !== 'none' ? { mult: START_MULT[l.starter], startS: startTime(l) } : undefined };
    loads.push(pl);
    if (esbSet.has(l.busId)) esbLoads.push(l.id);
  }
  const events: Event[] = [];
  let note = '', tEnd = 30;
  if (st.scen === 'accept') {
    const g = gens.find((x) => x.id === st.gen) ?? gens.filter((x) => !x.emergency).sort((a, b) => b.kVA - a.kVA)[0];
    gens.forEach((x) => (x.online = x.id === g.id));
    loads.length = 0; esbLoads.length = 0;
    const rated = g.kVA * g.pf;
    if (st.steps === 'e13') { const I = 0.6 * g.kVA; events.push({ t: 1, kind: 'step', kW: I * 0.4, kVAr: I * Math.sqrt(1 - 0.16), label: `Load 60 % of rated current at pf 0.4 (${Math.round(I)} kVA)` }); tEnd = 12; }
    else { const parts = st.steps.split('+').map(Number); parts.forEach((p, i) => events.push({ t: 1 + i * 10, kind: 'step', kW: (rated * p) / 100, kVAr: (rated * p) / 100 * 0.75, label: `Load step ${p} % (${Math.round((rated * p) / 100)} kW at pf 0.8)` })); tEnd = 1 + parts.length * 10 + 8; }
    note = `${g.name} alone, no load before the test.`;
  } else if (st.scen === 'motor') {
    const m = v.loads.find((l) => l.id === st.motor) ?? motors(v)[0];
    if (m) {
      let pl = loads.find((x) => x.id === m.id);
      const unit = m.kW / m.eff, running = m.use[st.cond]?.[0] ?? 0, lf = m.use[st.cond]?.[1] || 0.85;
      if (pl && running < m.qty) { pl = { id: m.id + '-start', name: `${m.name} (one more unit)`, kW: unit * lf, pf: m.pf, group: 0, on: false, motor: { mult: START_MULT[m.starter], startS: startTime(m) } }; loads.push(pl); }
      else if (pl) { pl.on = false; pl.kW = useKW(m, st.cond) * (m.duty === 'I' ? v.diversity[st.cond] : 1); } // all units run in this condition: start them from rest
      if (pl) events.push({ t: 2, kind: 'switch', id: pl.id, on: true });
      note = `${m.name}: ${m.kW} kW, ${STARTERS[m.starter].toLowerCase()} (${START_MULT[m.starter]} × In), starting ${Math.round((SQ3 * (busById(v, m.busId)?.voltage ?? msbV) * loadCurrent(v, m) * START_MULT[m.starter]) / 1000)} kVA.`;
    }
    tEnd = 25;
  } else if (st.scen === 'trip') {
    const on = gens.filter((g) => g.online && !g.emergency).sort((a, b) => b.kVA - a.kVA);
    if (on.length) { events.push({ t: 2, kind: 'trip', gen: on[0].id }); note = `${on[0].name} trips with ${on.length} set${on.length > 1 ? 's' : ''} on line.`; }
    tEnd = 70;
  } else {
    events.push({ t: 2, kind: 'blackout' }); note = 'All main sets lost at 2 s.'; tEnd = 90;
  }
  return { cfg: { gens, loads, events, tEnd, freq: v.freq, volts: msbV, mode: st.mode, pt: { enabled: st.pt, delays: [2, 5, 10] }, pms: { standby: st.standby, startS: 25, syncS: 8 }, esbLoads }, note };
}
const motors = (v: Vessel) => v.loads.filter((l) => l.starter !== 'none' && l.duty !== 'S' && (l.use[st.cond]?.[0] ?? 0) > 0).map((l) => ({ l, s: SQ3 * (busById(v, l.busId)?.voltage ?? 440) * loadCurrent(v, l) * START_MULT[l.starter] })).sort((a, b) => b.s - a.s).map((x) => x.l);

/** governor and AVR loops */
const loops = `<svg viewBox="0 0 640 230" class="flow" role="img" aria-label="Control loops: governor with droop and power management acting on the engine and turbocharger; AVR acting on the generator field">
  <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ah" /></marker></defs>
  <rect x="10" y="20" width="110" height="44" rx="8" class="bx" /><text x="65" y="40" text-anchor="middle">Speed error</text><text x="65" y="56" text-anchor="middle" class="sm">f_ref − f</text>
  <rect x="150" y="20" width="120" height="44" rx="8" class="bx k" /><text x="210" y="40" text-anchor="middle">Governor</text><text x="210" y="56" text-anchor="middle" class="sm">droop R + PMS integral</text>
  <rect x="300" y="20" width="140" height="44" rx="8" class="bx" /><text x="370" y="40" text-anchor="middle">Engine + turbo</text><text x="370" y="56" text-anchor="middle" class="sm">T_e, step limit, T_t</text>
  <rect x="470" y="20" width="160" height="44" rx="8" class="bx" /><text x="550" y="40" text-anchor="middle">Rotor and busbar</text><text x="550" y="56" text-anchor="middle" class="sm">2H·S dω/dt = ΣP_m − P_load</text>
  <path d="M120,42 H148" class="ar" /><path d="M270,42 H298" class="ar" /><path d="M440,42 H468" class="ar" /><path d="M550,64 V86 H65 V66" class="ar" /><text x="300" y="100" class="sm">frequency feedback</text>
  <rect x="10" y="130" width="110" height="44" rx="8" class="bx" /><text x="65" y="150" text-anchor="middle">Voltage error</text><text x="65" y="166" text-anchor="middle" class="sm">V_ref − V</text>
  <rect x="150" y="130" width="120" height="44" rx="8" class="bx k" /><text x="210" y="150" text-anchor="middle">AVR (PI)</text><text x="210" y="166" text-anchor="middle" class="sm">field ceiling 3.5 pu</text>
  <rect x="300" y="130" width="140" height="44" rx="8" class="bx" /><text x="370" y="150" text-anchor="middle">Field winding</text><text x="370" y="166" text-anchor="middle" class="sm">T′d0, x_d − x′d</text>
  <rect x="470" y="130" width="160" height="44" rx="8" class="bx" /><text x="550" y="150" text-anchor="middle">Terminal voltage</text><text x="550" y="166" text-anchor="middle" class="sm">E′ behind x′d, reactive load</text>
  <path d="M120,152 H148" class="ar" /><path d="M270,152 H298" class="ar" /><path d="M440,152 H468" class="ar" /><path d="M550,174 V196 H65 V176" class="ar" /><text x="300" y="214" class="sm">voltage feedback</text></svg>`;

function charts(r: Result, cfg: PlantCfg) {
  const f0 = cfg.freq, u0 = cfg.volts;
  const fz = xyChart([{ label: 'Frequency', cls: 's-a', pts: r.trace.map((x) => [x.t, x.f]) }], { label: 'Busbar frequency', xLabel: 'time (s)', yLabel: 'Hz', h: 240, yMin: Math.min(f0 * 0.85, r.fMin - 0.5), yMax: Math.max(f0 * 1.05, r.fMax + 0.5),
    hlines: [{ y: f0 * 0.9, label: '−10 % transient', cls: 'lim' }, { y: f0, label: `${f0} Hz`, cls: 'ref' }], fmtX: (v) => String(Math.round(v)),
    tip: (x) => { const s = r.trace.reduce((a, b) => (Math.abs(b.t - x) < Math.abs(a.t - x) ? b : a)); return `t ${s.t.toFixed(1)} s\n${s.f.toFixed(2)} Hz · ${Math.round(s.v)} V\nload ${Math.round(s.pLoad)} kW · ${s.online} set(s)`; } });
  const vz = xyChart([{ label: 'Voltage', cls: 's-b', pts: r.trace.map((x) => [x.t, x.v]) }], { label: 'Busbar voltage', xLabel: 'time (s)', yLabel: 'V', h: 240, yMin: Math.min(u0 * 0.7, r.vMin - 10), yMax: u0 * 1.08,
    hlines: [{ y: u0 * 0.85, label: '−15 % transient', cls: 'lim' }, { y: u0 * 0.97, label: '−3 %', cls: 'ref' }], fmtX: (v) => String(Math.round(v)) });
  const ids = cfg.gens.map((g) => g.id), cls = ['s-c', 's-d', 's-e', 's-f', 's-g', 's-h'];
  const pz = xyChart([{ label: 'Load', cls: 's-a', pts: r.trace.map((x) => [x.t, x.pLoad]) }, ...ids.filter((id) => r.trace.some((x) => x.gens[id] != null)).map((id, i) => ({ label: cfg.gens.find((g) => g.id === id)!.name, cls: cls[i % cls.length], dash: true, pts: r.trace.map((x) => [x.t, x.gens[id] ?? 0] as [number, number]) }))],
    { label: 'Active power per set and total load', xLabel: 'time (s)', yLabel: 'kW', h: 260, yMin: 0, fmtX: (v) => String(Math.round(v)), fmtY: (v) => Math.round(v).toLocaleString('en-US') });
  return { fz, vz, pz };
}

function verdict(r: Result, cfg: PlantCfg) {
  const f0 = cfg.freq, u0 = cfg.volts;
  const dF = (1 - r.fMin / f0) * 100, dV = (1 - r.vMin / u0) * 100;
  const rows: [string, string, string, boolean | null][] = [];
  if (st.scen === 'accept') {
    if (st.steps === 'e13') {
      rows.push(['Transient voltage dip (IACS UR E13: 60 % current, pf ≤ 0.4)', `${dV.toFixed(1)} %`, '≤ 15 %', dV <= 15]);
      rows.push(['Voltage recovery to ±3 %', `${r.tRecV.toFixed(2)} s`, '≤ 1.5 s', r.tRecV <= 1.5]);
    } else {
      rows.push(['Transient frequency dip (IACS UR M3)', `${dF.toFixed(1)} %`, '≤ 10 %', dF <= 10]);
      rows.push(['Frequency recovery to ±1 % of final', `${r.tRecF.toFixed(1)} s after the first step`, '≤ 5 s per step', null]);
      rows.push(['Lowest frequency', `${r.fMin.toFixed(2)} Hz`, `${(f0 * 0.9).toFixed(1)} Hz`, r.fMin >= f0 * 0.9]);
    }
  } else {
    rows.push(['Lowest voltage', `${Math.round(r.vMin)} V (−${dV.toFixed(1)} %)`, '−15 % transient', dV <= 15]);
    rows.push(['Lowest frequency', `${r.fMin.toFixed(2)} Hz (−${dF.toFixed(1)} %)`, '−10 % transient', dF <= 10]);
    if (r.blackout) {
      const eg = r.log.find((l) => /emergency switchboard \(/.test(l.text));
      const egT = eg ? +((/\((\d+) s after/.exec(eg.text) ?? [])[1] ?? NaN) : NaN;
      rows.push(['Emergency set on load after blackout (SOLAS II-1/42–43)', isFinite(egT) ? `${egT} s` : '—', '≤ 45 s', isFinite(egT) ? egT <= 45 : null]);
      rows.push(['Main switchboard restored', r.restoredAt != null && r.blackoutAt != null ? `${Math.round(r.restoredAt - r.blackoutAt)} s after blackout` : 'not within the run', '—', null]);
    } else rows.push(['Blackout avoided', 'yes', '—', true]);
  }
  return `<div class="tw"><table class="t"><thead><tr><th>Check</th><th class="n">Simulated</th><th class="n">Limit</th><th><span class="sr-only">Result</span></th></tr></thead><tbody>${rows.map(([a, b, c, ok]) => `<tr><td class="nm">${a}</td><td class="n">${b}</td><td class="n">${c}</td><td>${ok == null ? '' : ok ? '<span class="chip ok">Meets</span>' : '<span class="chip bad">Fails</span>'}</td></tr>`).join('')}</tbody></table></div>`;
}

function controls() {
  const v = vessel(), ms = motors(v);
  const mains = v.generators.filter((g) => g.kind !== 'emergency');
  return `<form class="card hullform" data-ctl novalidate><div class="ch"><h2>Scenario</h2></div>
    <label class="f">Ship (from the MarineElect demo fleet)<select name="ves">${fleet.map((x) => opt(x.id, x.name, st.ves)).join('')}</select></label>
    <label class="f">Scenario<select name="scen">${(Object.keys(SCEN) as Scenario[]).map((k) => opt(k, SCEN[k], st.scen)).join('')}</select></label>
    ${st.scen === 'accept' ? `<label class="f">Set<select name="gen">${mains.map((g) => opt(g.id, `${g.name} — ${g.ratedKVA} kVA, ${g.rpm} rpm`, st.gen || mains.slice().sort((a, b) => b.ratedKVA - a.ratedKVA)[0]?.id)).join('')}</select></label>
      <label class="f">Test<select name="steps">${opt('33', 'One step 33 %', st.steps)}${opt('50', 'One step 50 %', st.steps)}${opt('100', 'One step 100 %', st.steps)}${opt('33+33+34', 'Three steps 33 + 33 + 34 %', st.steps)}${opt('50+50', 'Two steps 50 + 50 %', st.steps)}${opt('e13', 'Voltage: 60 % current at pf 0.4 (UR E13)', st.steps)}</select></label>`
      : `<label class="f">Operating condition<select name="cond">${COND_KEYS.filter((c) => c !== 'emer').map((c) => opt(c, v.conds[c], st.cond)).join('')}</select></label>`}
    ${st.scen === 'motor' ? `<label class="f">Motor to start<select name="motor">${ms.slice(0, 25).map((l) => opt(l.id, `${l.name} — ${l.kW} kW, ${l.starter}`, st.motor || ms[0]?.id)).join('')}</select></label>` : ''}
    <fieldset><legend>Control and protection</legend>
      <label class="f">Governors<select name="mode">${opt('droop', 'Droop 4 % with power management', st.mode)}${opt('iso', 'Isochronous load sharing', st.mode)}</select></label>
      <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="pt" ${st.pt ? 'checked' : ''} /> Preferential trip (2 / 5 / 10 s)</label>
      <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="standby" ${st.standby ? 'checked' : ''} /> Standby set auto-start (25 s + sync)</label></fieldset>
    <p class="fine">Set data from MarineElect: kVA, pf, x′d. Inertia, engine and turbo time constants and load-step capability are typical for the set's speed (medium-speed 33 % first step, high-speed 50 %).</p></form>`;
}

function render() {
  const v = vessel(), { cfg, note } = buildCfg(v);
  const r = simulate(cfg), c = charts(r, cfg);
  $('[data-results]').innerHTML = `<div class="card"><h2>${esc(SCEN[st.scen])} <small>${esc(v.name)}${st.scen !== 'accept' ? ' · ' + esc(v.conds[st.cond]) : ''}</small></h2><p class="muted" style="margin-top:0">${esc(note)} ${cfg.gens.filter((g) => g.online).map((g) => esc(g.name)).join(', ')} on line; ${Math.round(cfg.loads.filter((l) => l.on).reduce((s, l) => s + l.kW, 0)).toLocaleString('en-US')} kW running load.</p>${verdict(r, cfg)}</div>
    <div class="card"><h2>Frequency</h2>${c.fz}</div><div class="card"><h2>Voltage</h2>${c.vz}</div>
    <div class="card"><h2>Power sharing</h2>${c.pz}</div><div class="card"><h2>Event log</h2><ol class="evlog">${r.log.map((l) => `<li class="${l.level}"><b>${l.t.toFixed(1)} s</b> ${esc(l.text)}</li>`).join('') || '<li>No events</li>'}</ol></div>
    <div class="card"><h2>What is modelled</h2>${loops}</div>`;
}

export function init() {
  const app = $('#app');
  app.innerHTML = `<div class="ph"><div><h1>Power plant dynamics</h1><p>Frequency and voltage on the main switchboard, second by second, when load is thrown on, a large motor starts, a set trips or the ship blacks out — on the ships of the MarineElect demo fleet.</p></div></div>
    <div class="simgrid"><div data-form>${controls()}</div><div data-results></div></div>`;
  app.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement; if (!t.closest('form[data-ctl]')) return;
    const n = t.name as keyof typeof st;
    if (n === 'pt' || n === 'standby') (st as Record<string, unknown>)[n] = t.checked; else (st as Record<string, unknown>)[n] = t.value;
    if (n === 'ves') { st.gen = ''; st.motor = ''; }
    if (n === 'ves' || n === 'scen') $('[data-form]').innerHTML = controls();
    render();
  });
  render();
}
