/** Manoeuvring trials: turning circle, zig-zag 10/10 and 20/20, crash stop — against IMO MSC.137(76). */
import { KN, derivs } from '../../lib/hull';
import { turningCircle, zigzag, crashStop, imo, selfPropulsionN } from '../../lib/mmg';
import type { Turning, ZigZag, Stopping } from '../../lib/mmg';
import { trackPlot, xyChart } from '../../lib/draw/xy';
import { esc } from '../../lib/fmt';
import { $, toast } from '../ui';
import { hullForm, hullInfo, loadHull, bindHull } from '../hullform';
import { axesFigure } from '../figures';

let { key, h } = loadHull();
let rudder = 35;



function row(label: string, val: string, limit?: string, ok?: boolean) {
  return `<tr><td class="nm">${label}</td><td class="n">${val}</td><td class="n">${limit ?? '—'}</td><td>${ok == null ? '' : ok ? '<span class="chip ok">Meets</span>' : '<span class="chip bad">Exceeds</span>'}</td></tr>`;
}

function results(tc: Turning, z10: ZigZag, z20: ZigZag, cs: Stopping) {
  const c = imo(h), L = h.L;
  const tbl = `<div class="tw"><table class="t"><thead><tr><th>IMO MSC.137(76) criterion</th><th class="n">Simulated</th><th class="n">Limit</th><th>Check</th></tr></thead><tbody>
    ${row(`Advance, ${rudder}° turning`, `${(tc.advance / L).toFixed(2)} L · ${Math.round(tc.advance)} m`, `4.5 L · ${Math.round(c.advance)} m`, tc.advance <= c.advance)}
    ${row('Tactical diameter', `${(tc.tactical / L).toFixed(2)} L · ${Math.round(tc.tactical)} m`, `5.0 L · ${Math.round(c.tactical)} m`, tc.tactical <= c.tactical)}
    ${row('Initial turning: track to 10° heading change', `${(z10.reachInitial / L).toFixed(2)} L`, '2.5 L', z10.reachInitial <= c.initialReach)}
    ${row('10/10 zig-zag, first overshoot', `${z10.os1.toFixed(1)}°`, `${c.z10first.toFixed(1)}° · L/V ${c.LV.toFixed(1)} s`, z10.os1 <= c.z10first)}
    ${row('10/10 zig-zag, second overshoot', `${z10.os2.toFixed(1)}°`, `${c.z10second.toFixed(1)}°`, z10.os2 <= c.z10second)}
    ${row('20/20 zig-zag, first overshoot', `${z20.os1.toFixed(1)}°`, '25°', z20.os1 <= 25)}
    ${row('Crash stop, track reach', `${(cs.trackReach / L).toFixed(1)} L · ${Math.round(cs.trackReach)} m`, '15 L (20 L if accepted)', cs.trackReach <= c.trackReach)}
  </tbody></table></div>`;
  const tcPlot = trackPlot([{ label: `${rudder}° to starboard`, cls: 's-a', pts: tc.track }], L, h.B, `Turning circle track, ${rudder}° rudder`, Math.max(30, Math.round(tc.t90 / 3 / 10) * 10),
    [{ x: tc.advance, y: tc.transfer, label: `90°: advance ${(tc.advance / L).toFixed(1)} L` }, { x: tc.track.find((s) => Math.abs(s.deg) >= 180)?.x ?? 0, y: tc.tactical, label: `180°: tactical ${(tc.tactical / L).toFixed(1)} L` }]);
  const tcSpeed = xyChart([{ label: 'Speed (kn)', cls: 's-a', pts: tc.track.map((s) => [s.t, s.U / KN]) }, { label: 'Drift angle (°)', cls: 's-b', pts: tc.track.map((s) => [s.t, Math.atan2(-s.v, s.u) * 57.3]), axis: 'right', dash: true }],
    { label: 'Speed and drift angle in the turn', xLabel: 'time (s)', yLabel: 'speed (kn)', y2Label: 'drift (°)', yMin: 0, h: 240, fmtX: (v) => String(Math.round(v)) });
  const zz = (z: ZigZag, zd: number) => xyChart([{ label: 'Heading (°)', cls: 's-a', pts: z.track.map((s) => [s.t, s.deg]) }, { label: 'Rudder (°)', cls: 's-b', pts: z.track.map((s) => [s.t, s.dDeg]), dash: true }],
    { label: `${zd}/${zd} zig-zag heading and rudder`, xLabel: 'time (s)', yLabel: 'angle (°)', h: 260, fmtX: (v) => String(Math.round(v)), hlines: [{ y: zd, label: `+${zd}°`, cls: 'ref' }, { y: -zd, label: `−${zd}°`, cls: 'ref' }],
      tip: (x) => { const s = z.track.reduce((a, b) => (Math.abs(b.t - x) < Math.abs(a.t - x) ? b : a)); return `t ${Math.round(s.t)} s\nheading ${s.deg.toFixed(1)}°\nrudder ${s.dDeg.toFixed(1)}°`; } });
  const csPlot = xyChart([{ label: 'Speed (kn)', cls: 's-a', pts: cs.track.map((s) => [s.t, s.u / KN]) }, { label: 'Propeller rpm', cls: 's-b', pts: cs.track.map((s) => [s.t, s.rpm]), axis: 'right', dash: true }],
    { label: 'Crash stop: speed and propeller revolutions', xLabel: 'time (s)', yLabel: 'speed (kn)', y2Label: 'rpm', h: 250, fmtX: (v) => String(Math.round(v)) });
  return `<div class="card"><h2>Against the IMO standards for ship manoeuvrability</h2>${tbl}<p class="fine">Full load, deep calm water, approach speed ${h.V} kn at ${(selfPropulsionN(h) * 60).toFixed(1)} rpm (self-propulsion), rudder rate 2.32 °/s. Predictions from empirical hull coefficients typically differ from trials by 10–30 %; class and flag accept trials or model tests.</p></div>
    <div class="card"><h2>Turning circle <small>${rudder}° to starboard</small></h2>${tcPlot}
      <div class="calc"><div class="r"><span>Advance / transfer at 90°</span><b>${(tc.advance / h.L).toFixed(2)} L / ${(tc.transfer / h.L).toFixed(2)} L</b></div><div class="r"><span>Tactical diameter (180°)</span><b>${(tc.tactical / h.L).toFixed(2)} L</b></div><div class="r"><span>Steady turning diameter</span><b>${(tc.diameter / h.L).toFixed(2)} L</b></div><div class="r"><span>Time to 90° / 180°</span><b>${Math.round(tc.t90)} s / ${Math.round(tc.t180)} s</b></div><div class="r"><span>Speed in steady turn</span><b>${((1 - tc.speedLoss) * h.V).toFixed(1)} kn (−${(tc.speedLoss * 100).toFixed(0)} %)</b></div></div></div>
      <div class="card"><h2>Speed loss and drift in the turn</h2>${tcSpeed}<p class="fine">Revolutions held constant, as in a trial. Regression-based coefficients tend to over-predict the speed loss of full-bodied ships in a hard-over turn.</p></div>
    <div class="card"><h2>10/10 zig-zag</h2>${zz(z10, 10)}<p class="fine">Overshoots ${z10.os1.toFixed(1)}° and ${z10.os2.toFixed(1)}°, period ${Math.round(z10.period)} s.</p></div><div class="card"><h2>20/20 zig-zag</h2>${zz(z20, 20)}<p class="fine">First overshoot ${z20.os1.toFixed(1)}°, period ${Math.round(z20.period)} s.</p></div>
    <div class="card"><h2>Crash stop <small>full ahead → ${Math.round(cs.astern)} rpm astern</small></h2>${csPlot}<div class="calc"><div class="r"><span>Head reach / lateral</span><b>${(cs.headReach / h.L).toFixed(1)} L / ${(cs.lateral / h.L).toFixed(2)} L</b></div><div class="r"><span>Time to stop</span><b>${Math.round(cs.time)} s (${(cs.time / 60).toFixed(1)} min)</b></div><div class="r"><span>Peak astern shaft power</span><b>${Math.round(cs.peakAsternKW).toLocaleString('en-US')} kW · ${((cs.peakAsternKW / h.MCR / h.screws) * 100).toFixed(0)} % of MCR</b></div></div>
      <p class="fine">Revolutions fall to zero in 30 s and reach 70 % astern 30 s later; astern thrust from the four-quadrant B-series. Rudder amidships, so the lateral deviation here is near zero — real ships veer with the propeller's transverse force.</p></div>`;
}

function derivTable() {
  const c = derivs(h);
  const rows: [string, number][] = [["m′", c.m], ["m′x", c.mx], ["m′y", c.my], ["J′z", c.Jz], ["R′0", c.R0], ["X′vv", c.Xvv], ["X′vr", c.Xvr], ["X′rr", c.Xrr], ["X′vvvv", c.Xvvvv], ["Y′v", c.Yv], ["Y′r", c.Yr], ["Y′vvv", c.Yvvv], ["Y′vvr", c.Yvvr], ["Y′vrr", c.Yvrr], ["Y′rrr", c.Yrrr], ["N′v", c.Nv], ["N′r", c.Nr], ["N′vvv", c.Nvvv], ["N′vvr", c.Nvvr], ["N′vrr", c.Nvrr], ["N′rrr", c.Nrrr], ["t_R", c.tR], ["a_H", c.aH], ["x′H", c.xH], ["ε", c.eps], ["κ", c.kappa], ["γ_R", c.gammaR], ["ℓ′R", c.lR], ["f_α", c.fa]];
  return `<details class="card"><summary><h2 style="display:inline">Coefficients used</h2></summary><div class="coef">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v.toFixed(4)}</b></div>`).join('')}</div>
    <p class="fine">Non-dimensional on ½ρL²d (mass), ½ρLdU² (force), ½ρL²dU² (moment). Hull: Yoshimura &amp; Masumoto (2011) with k = 2d/L; added mass: Clarke et al. (1983); rudder: MMG with f_α = 6.13Λ/(Λ + 2.25).</p></details>`;
}

function render() {
  const out = $('[data-results]');
  out.innerHTML = '<p class="muted">Simulating…</p>';
  requestAnimationFrame(() => setTimeout(() => {
    try {
      const tc = turningCircle(h, rudder), z10 = zigzag(h, 10), z20 = zigzag(h, 20), cs = crashStop(h);
      out.innerHTML = results(tc, z10, z20, cs) + derivTable();
    } catch (e) { out.innerHTML = `<div class="card"><p class="err">The simulation did not converge for these inputs (${esc(String(e))}). Check the particulars.</p></div>`; }
    const info = $('[data-hullinfo]'); if (info) info.innerHTML = hullInfo(h, true);
  }, 10));
}

export function init() {
  const app = $('#app');
  app.innerHTML = `<div class="ph"><div><h1>Manoeuvring trials</h1><p>Turning circle, zig-zag and crash stop simulated in three degrees of freedom (surge, sway, yaw) with the MMG model, and checked against the IMO Standards for Ship Manoeuvrability (MSC.137(76)).</p></div>
    <div class="acts"><label class="f" style="min-width:160px">Turning rudder angle<select data-rudder>${[35, 30, 25, 20, 15].map((d) => `<option value="${d}"${d === rudder ? ' selected' : ''}>${d}°</option>`).join('')}</select></label></div></div>
    <div class="simgrid"><div data-form>${hullForm(key, h, true)}<div class="card"><h2>Axes and forces</h2>${axesFigure}</div></div><div data-results></div></div>`;
  bindHull(app, (k, nh) => {
    key = k; h = nh;
    if (k !== 'custom') { $('[data-form]').innerHTML = hullForm(key, h, true) + `<div class="card"><h2>Axes and forces</h2>${axesFigure}</div>`; toast(`${h.name} loaded`); }
    render();
  }, () => h);
  app.addEventListener('change', (e) => { const t = e.target as HTMLSelectElement; if (t.matches('[data-rudder]')) { rudder = +t.value; render(); } });
  render();
}
