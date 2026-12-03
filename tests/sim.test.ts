import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KT, KQ, eta0, thrustTorque } from '../src/lib/bseries';

test('B4-70, P/D 1.0 open water against published values', () => {
  const p = { Z: 4, AeA0: 0.7, PD: 1.0 };
  assert.ok(Math.abs(KT(0, p) - 0.455) < 0.01);
  assert.ok(Math.abs(KT(0.6, p) - 0.226) < 0.01);
  const best = Math.max(...Array.from({ length: 100 }, (_, i) => eta0(i / 100, p)));
  assert.ok(best > 0.67 && best < 0.71, `eta max ${best}`);
  assert.ok(KQ(0.5, p) > 0.04 && KQ(0.5, p) < 0.05);
});
test('four-quadrant model agrees with the polynomial in the first quadrant', () => {
  const p = { Z: 4, AeA0: 0.7, PD: 1.0 }, D = 6, n = 2;
  for (const J of [0.2, 0.5]) {
    const { T } = thrustTorque(p, D, J * n * D, n);
    const Tp = KT(J, p) * 1025 * n * n * D ** 4;
    assert.ok(Math.abs(T - Tp) / Tp < 0.05, `J ${J}: ${T} vs ${Tp}`);
  }
  // astern revolutions at speed ahead give negative thrust (crash stop)
  assert.ok(thrustTorque(p, D, 5, -1.5).T < 0);
});

import { PRESETS, wakeFraction, thrustDeduction, resistance, KN } from '../src/lib/hull';
import { turningCircle, zigzag, crashStop, selfPropulsionN, imo } from '../src/lib/mmg';
test('manoeuvres for every preset', () => {
  for (const [k, h] of Object.entries(PRESETS)) {
    const n = selfPropulsionN(h);
    const tc = turningCircle(h, 35);
    const z10 = zigzag(h, 10), z20 = zigzag(h, 20);
    const cs = crashStop(h);
    const c = imo(h);
    console.log(`${k}: w ${wakeFraction(h).toFixed(3)} t ${thrustDeduction(h).toFixed(3)} R ${(resistance(h, h.V * KN) / 1000).toFixed(0)} kN, n ${(n * 60).toFixed(1)} rpm
   TC35 adv ${(tc.advance / h.L).toFixed(2)}L tact ${(tc.tactical / h.L).toFixed(2)}L diam ${(tc.diameter / h.L).toFixed(2)}L t90 ${tc.t90}s loss ${(tc.speedLoss * 100).toFixed(0)}%
   Z10 os1 ${z10.os1.toFixed(1)} (≤${c.z10first.toFixed(1)}) os2 ${z10.os2.toFixed(1)} (≤${c.z10second.toFixed(1)}) reach ${(z10.reachInitial / h.L).toFixed(2)}L · Z20 os1 ${z20.os1.toFixed(1)}
   Stop track ${(cs.trackReach / h.L).toFixed(1)}L head ${(cs.headReach / h.L).toFixed(1)}L t ${cs.time}s astern ${cs.peakAsternKW.toFixed(0)} kW`);
    assert.ok(tc.tactical > 0);
  }
});

import { simulate, genDefaults } from '../src/lib/plant';
test('generator load acceptance and voltage dip within class limits for a medium-speed set', () => {
  const g = { id: 'G1', name: 'G1', kVA: 900, pf: 0.8, online: true, ...genDefaults(900, 900) };
  const base = { gens: [g], loads: [], tEnd: 15, freq: 60, volts: 440, mode: 'droop' as const, pt: { enabled: false, delays: [2, 5, 10] as [number, number, number] }, pms: { standby: false, startS: 25, syncS: 8 } };
  const m3 = simulate({ ...base, events: [{ t: 1, kind: 'step', kW: 720 * 0.33, kVAr: 0, label: '' }] });
  assert.ok(m3.fMin > 54 && m3.tRecF < 5, `M3 ${m3.fMin} ${m3.tRecF}`);
  const I = 0.6 * 900, e13 = simulate({ ...base, events: [{ t: 1, kind: 'step', kW: I * 0.4, kVAr: I * Math.sqrt(0.84), label: '' }] });
  assert.ok(1 - e13.vMin / 440 < 0.15 && e13.tRecV < 1.5, `E13 ${e13.vMin} ${e13.tRecV}`);
});
