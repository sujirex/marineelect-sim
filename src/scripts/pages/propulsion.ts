/** Propulsion & engine: resistance, propulsive factors, B-series operating point, speed–power, engine layout, cavitation, bollard pull. */
import type { Hull } from '../../lib/hull';
import { KN, resistanceParts, formFactor, wetted } from '../../lib/hull';
import { curves, ctcq, q4Model } from '../../lib/bseries';
import { operatingPoint, speedPower, keller, matchPitch, bollard, layout, speedAtPower } from '../../lib/prop';
import { xyChart } from '../../lib/draw/xy';
import { $, toast } from '../ui';
import { hullForm, hullInfo, loadHull, bindHull, saveHull } from '../hullform';

let { key, h } = loadHull();
const k0 = (v: number) => Math.round(v).toLocaleString('en-US');

/** propulsion chain drawing: engine → shaft → propeller → hull, with the efficiencies */
const chain = (op: ReturnType<typeof operatingPoint>) => `<svg viewBox="0 0 700 150" class="flow" role="img" aria-label="Power flow from engine to hull with efficiencies">
  <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ah" /></marker></defs>
  ${[['Engine', `P_B ${k0(op.PB / 1000)} kW`, 6], ['Shaft' + (h.gear > 1 ? ' + gear' : ''), `η_S ${h.etaS.toFixed(3)}`, 145], ['Propeller', `P_D ${k0(op.PD / 1000)} kW · η₀ ${op.eta0.toFixed(3)}`, 284], ['Behind hull', `η_R ${op.etaR.toFixed(3)} · η_H ${op.etaH.toFixed(3)}`, 423], ['Ship', `P_E ${k0(op.PE / 1000 / op.screws)} kW${op.screws > 1 ? ' per shaft' : ''}`, 562]].map(([t, s, x], i) =>
    `<rect x="${x}" y="40" width="128" height="56" rx="10" class="bx${i === 2 ? ' k' : ''}" /><text x="${+x + 64}" y="64" text-anchor="middle">${t}</text><text x="${+x + 64}" y="82" text-anchor="middle" class="sm">${s}</text>${i < 4 ? `<path d="M${+x + 128},68 H${+x + 137}" class="ar" />` : ''}`).join('')}
  <text x="350" y="128" text-anchor="middle" class="sm">η_D = η₀ · η_H · η_R = ${op.etaD.toFixed(3)} · P_B = P_E ÷ (η_D · η_S)</text></svg>`;

function render() {
  const out = $('[data-results]'), info = $('[data-hullinfo]');
  if (info) info.innerHTML = hullInfo(h);
  const op = operatingPoint(h), sp = speedPower(h), lay = layout(h), kel = keller(h, op.T), mp = matchPitch(h), bp = bollard(h), p = { Z: h.Z, AeA0: h.AeA0, PD: h.PD };
  const ow = curves(p);
  const owChart = xyChart([{ label: 'K_T', cls: 's-a', pts: ow.map((c) => [c.J, c.KT]) }, { label: '10 K_Q', cls: 's-b', pts: ow.map((c) => [c.J, c.KQ10]) }, { label: 'η₀', cls: 's-c', pts: ow.map((c) => [c.J, c.eta]), dash: true }],
    { label: `Open-water diagram B${h.Z}-${Math.round(h.AeA0 * 100)}, P/D ${h.PD}`, xLabel: 'advance ratio J = Va / (n D)', yLabel: 'K_T · 10 K_Q · η₀', yMin: 0, h: 300,
      points: [{ x: op.J, y: op.KT, label: `J ${op.J.toFixed(3)}` }], vlines: [{ x: op.J, label: 'service', cls: 'ref' }],
      tip: (x) => { const c = ow.reduce((a, b) => (Math.abs(b.J - x) < Math.abs(a.J - x) ? b : a)); return `J ${c.J.toFixed(3)}\nK_T ${c.KT.toFixed(4)}\n10K_Q ${c.KQ10.toFixed(4)}\nη₀ ${c.eta.toFixed(3)}`; } });
  const spChart = xyChart([{ label: 'Brake power, calm water', cls: 's-a', pts: sp.map((o) => [o.vKn, (o.PB / 1000) * h.screws]) }, { label: 'With 15 % sea margin', cls: 's-b', pts: sp.map((o) => [o.vKn, (o.PB / 1000) * h.screws * 1.15]), dash: true }, { label: 'Effective power P_E', cls: 's-c', pts: sp.map((o) => [o.vKn, o.PE / 1000]) }],
    { label: 'Speed–power curve', xLabel: 'speed (kn)', yLabel: 'power (kW)', yMin: 0, h: 300, fmtY: (v) => k0(v), hlines: [{ y: h.MCR * h.screws, label: `MCR ${k0(h.MCR * h.screws)} kW`, cls: 'lim' }],
      tip: (x) => { const o = sp.reduce((a, b) => (Math.abs(b.vKn - x) < Math.abs(a.vKn - x) ? b : a)); return `${o.vKn.toFixed(1)} kn\nP_B ${k0((o.PB / 1000) * h.screws)} kW · ${k0(o.rpmEng)} rpm\nP_E ${k0(o.PE / 1000)} kW · η_D ${o.etaD.toFixed(3)}`; } });
  // engine layout: power vs rpm, % of MCR
  const rpms = Array.from({ length: 41 }, (_, i) => h.rpmMCR * (0.5 + (0.6 * i) / 40));
  const layChart = xyChart([
    { label: 'Propeller curve, calm water (light)', cls: 's-a', pts: rpms.map((n) => [n / h.rpmMCR * 100, (lay.kLight * n ** 3) / h.MCR * 100]) },
    { label: 'Propeller curve, +15 % sea margin (heavy)', cls: 's-b', pts: rpms.map((n) => [n / h.rpmMCR * 100, (lay.k * n ** 3) / h.MCR * 100]), dash: true },
    { label: 'Engine limit (torque 100 %)', cls: 's-c', pts: rpms.filter((n) => n <= h.rpmMCR).map((n) => [n / h.rpmMCR * 100, (n / h.rpmMCR) * 100]) },
  ], { label: 'Engine layout diagram', xLabel: 'engine speed (% of MCR rpm)', yLabel: 'power (% of MCR)', xMin: 50, xMax: 110, yMin: 0, yMax: 120, h: 300,
    points: [{ x: op.pctRpm * 100, y: op.pctPower * 100, label: 'service, calm' }, { x: lay.heavy.pctRpm * 100, y: lay.heavy.pctPower * 100, label: '+15 %' }, { x: 100, y: 100, label: 'MCR' }] });
  const betas = Array.from({ length: 73 }, (_, i) => i * 5), model = q4Model(p);
  const q4Chart = xyChart([{ label: 'C_T*', cls: 's-a', pts: betas.map((b) => [b, ctcq(model, (b * Math.PI) / 180).ct]) }, { label: '10 C_Q*', cls: 's-b', pts: betas.map((b) => [b, 10 * ctcq(model, (b * Math.PI) / 180).cq]), dash: true }],
    { label: `Four-quadrant characteristics, ${model.replace('_', '-').replace(/_(\d+)$/, ' P/D ')}`, xLabel: 'hydrodynamic pitch angle β (°)', yLabel: 'C_T* · 10 C_Q*', h: 260, fmtX: (v) => String(Math.round(v)),
      vlines: [{ x: 90, label: 'n = 0, ahead', cls: 'ref' }, { x: 180, label: 'astern', cls: 'ref' }, { x: 270, label: 'n = 0, astern', cls: 'ref' }] });
  const parts = resistanceParts(h, h.V * KN), Rtot = op.R;
  const engineWarn = op.pctRpm > 1 ? `<li class="bad"><span>Service point needs ${(op.pctRpm * 100).toFixed(0)} % of MCR rpm — the propeller is too heavy for the engine (reduce P/D to about ${mp.PD.toFixed(2)})</span></li>` : '';
  const powerWarn = lay.heavy.pctPower > 1 ? `<li class="bad"><span>With 15 % sea margin the service speed needs ${(lay.heavy.pctPower * 100).toFixed(0)} % MCR — the engine cannot hold ${h.V} kn in service conditions (reaches ${speedAtPower(h, h.MCR * h.screws, 0.15).toFixed(1)} kn)</span></li>` : '';
  const cavWarn = h.AeA0 < kel.min ? `<li class="warn"><span>Ae/A0 ${h.AeA0} is below the Keller minimum ${kel.min.toFixed(2)} — risk of cavitation</span></li>` : '';
  out.innerHTML = `<div class="grid g4">
      <div class="kpi"><span>Resistance</span><strong>${k0(Rtot / 1000)} kN</strong><small>P_E ${k0(op.PE / 1000)} kW at ${h.V} kn</small></div>
      <div class="kpi ${lay.heavy.pctPower > 1 ? 'bad' : ''}"><span>Brake power</span><strong>${k0((op.PB / 1000) * h.screws)} kW</strong><small>${(op.pctPower * 100).toFixed(0)} % MCR${h.screws > 1 ? ` · ${h.screws} shafts` : ''}; +15 %: ${(lay.heavy.pctPower * 100).toFixed(0)} %</small></div>
      <div class="kpi ${op.pctRpm > 1 ? 'bad' : ''}"><span>Engine speed</span><strong>${k0(op.rpmEng)} rpm</strong><small>${(op.pctRpm * 100).toFixed(0)} % of ${h.rpmMCR}${h.gear > 1 ? ` · propeller ${k0(op.rpmProp)} rpm` : ''}</small></div>
      <div class="kpi"><span>Propulsive efficiency η_D</span><strong>${op.etaD.toFixed(3)}</strong><small>η₀ ${op.eta0.toFixed(3)} · η_H ${op.etaH.toFixed(3)} · η_R ${op.etaR.toFixed(3)}</small></div></div>
    ${engineWarn || powerWarn || cavWarn ? `<ul class="alerts">${engineWarn}${powerWarn}${cavWarn}</ul>` : ''}
    <div class="card"><h2>Power flow</h2>${chain(op)}</div>
    <div class="card"><h2>Open water and service point</h2>${owChart}</div><div class="card"><h2>Service point</h2><div class="calc">
      <div class="r"><span>Wake w / thrust deduction t</span><b>${op.w.toFixed(3)} / ${op.t.toFixed(3)}</b></div>
      <div class="r"><span>Thrust per propeller</span><b>${k0(op.T / 1000)} kN</b></div><div class="r"><span>Advance speed Va</span><b>${op.Va.toFixed(2)} m/s</b></div>
      <div class="r"><span>J · K_T · K_Q</span><b>${op.J.toFixed(3)} · ${op.KT.toFixed(4)} · ${op.KQ.toFixed(5)}</b></div>
      <div class="r"><span>Torque at the propeller</span><b>${k0(op.Q / 1000)} kN·m</b></div>
      <div class="r"><span>Resistance: friction / form / correlation / residuary</span><b>${k0(parts.friction / 1000)} / ${k0(parts.form / 1000)} / ${k0(parts.corr / 1000)} / ${k0(parts.resid / 1000)} kN</b></div>
      <div class="r"><span>Wetted surface · 1 + k</span><b>${k0(wetted(h))} m² · ${formFactor(h).toFixed(3)}</b></div>
      <div class="r"><span>Keller minimum Ae/A0</span><b>${kel.min.toFixed(3)} (shaft immersion ${kel.immersion.toFixed(1)} m)</b></div>
      <div class="r"><span>P/D for ${h.rpmMCR} rpm with 5 % light running margin</span><b>${mp.PD.toFixed(3)}${mp.ok ? '' : ' (at the series limit)'} ${Math.abs(mp.PD - h.PD) > 0.01 && mp.ok ? `<button type="button" class="btn sm" data-pd="${mp.PD.toFixed(3)}">Use</button>` : ''}</b></div>
      <div class="r"><span>Bollard pull (torque-limited)</span><b>${bp.tonnes.toFixed(0)} t at ${k0(bp.rpm)} propeller rpm</b></div></div></div>
    <div class="card"><h2>Speed and power</h2>${spChart}</div><div class="card"><h2>Engine layout</h2>${layChart}<p class="fine">The engine runs on the propeller curve. The light-running margin keeps the clean-hull curve to the right of the heavy one so that fouling and weather do not push the engine into overload; layout practice uses 4–7 %.</p></div>
    <div class="card"><h2>All four quadrants</h2>${q4Chart}<p class="fine">Used for the crash stop. β = atan(Va ÷ 0.7πnD): 0–90° ahead, 90–180° propeller astern with ship ahead, 180–270° both astern, 270–360° propeller ahead with ship astern. Nearest tabulated four-quadrant propeller to the one chosen.</p></div>`;
}

export function init() {
  const app = $('#app');
  app.innerHTML = `<div class="ph"><div><h1>Propulsion &amp; engine</h1><p>Calm-water resistance, propulsive factors, the Wageningen B-series operating point, speed–power and the engine layout — for the ship on the left.</p></div></div>
    <div class="simgrid"><div data-form>${hullForm(key, h)}</div><div data-results></div></div>`;
  bindHull(app, (k, nh) => { key = k; h = nh; if (k !== 'custom') { $('[data-form]').innerHTML = hullForm(key, h); toast(`${h.name} loaded`); } render(); }, () => h);
  app.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pd]'); if (!b) return;
    h = { ...h, PD: +b.dataset.pd! }; key = 'custom'; saveHull(key, h);
    ($('[data-form]') as HTMLElement).innerHTML = hullForm(key, h); render(); toast('Pitch ratio updated');
  });
  render();
}
export type { Hull };
