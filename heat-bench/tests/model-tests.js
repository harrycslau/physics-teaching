/*
 * Reproducible model tests for Heat Bench.
 *
 *   node heat-bench/tests/model-tests.js
 *
 * These tests exercise the DOM-free thermal and bench model directly: heating,
 * phase plateaus, cold ice, mixing, metering, parallel heater branches, tare,
 * multiple apparatus instances, vessel compatibility/placement mechanics and
 * the wiring plan.
 */
'use strict';

const HB = require('../js/thermal.js');

const C = HB.CONST;
const G = C.G;
const GEOM = HB.GEOM;

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('ok - ' + name);
  } catch (err) {
    failed += 1;
    failures.push({ name: name, message: err.message });
    console.error('not ok - ' + name);
    console.error('    ' + err.message);
  }
}

function approx(actual, expected, tol, label) {
  const t = tol === undefined ? 1e-6 : tol;
  if (typeof actual !== 'number' || !isFinite(actual)) {
    throw new Error((label || 'value') + ': expected ' + expected + ', got ' + actual);
  }
  if (Math.abs(actual - expected) > t) {
    throw new Error((label || 'value') + ': expected ' + expected + ' ± ' + t + ', got ' + actual);
  }
}

function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error((label || 'value') + ': expected ' + expected + ', got ' + actual);
  }
}

function ok(cond, label) {
  if (!cond) throw new Error(label || 'assertion failed');
}

function add(b, type) {
  const res = b.addApparatus(type);
  ok(res.ok, 'add ' + type + ': ' + (res.reason || 'failed'));
  return res.id;
}

function electrical(b) {
  const supply = add(b, 'supply');
  const meter = add(b, 'joulemeter');
  b.connectMeter(meter);
  return { supply: supply, meter: meter };
}

function waterEnergy(grams, temp) {
  return grams * G * C.C_WATER * temp;
}

test('realistic phases exchange gradually and funnel drains warm liquid', function () {
  const b = new HB.HeatBench('realistic');
  const c = add(b, 'beaker'), f = add(b, 'funnel');
  b.dropFunnel(f, b.item(c).x, b.item(c).baseY - GEOM.beaker.h);
  b.addIceToFunnel(f, 100, 0);
  b.addWaterToFunnel(f, 50, 20);
  const funnel = b.item(f), receiver = b.item(c);
  approx(funnel.state().waterTemp, 20, 1e-9);
  approx(funnel.state().iceMass, 100, 1e-9);
  const initial = funnel.energy;
  b.step(1);
  ok(funnel.state().waterTemp < 20 && funnel.state().waterTemp > 0);
  ok(receiver.state().waterTemp > 0);
  // Both phases started at room temperature or below, so room adds energy.
  ok(funnel.energy + receiver.energy >= initial);
  ok(funnel.state().iceMass < 100);
});

test('realistic phase exchange conserves energy and freezes against cold ice', function () {
  const b = new HB.HeatBench('realistic'), id = add(b, 'cup');
  b.addIceTo(id, 100, -18);
  b.addWaterTo(id, 50, 0);
  const body = b.item(id), energy = body.energy;
  body.exchange(1);
  ok(body.state().iceMass > 100);
  ok(body.state().iceTemp > -18);
  approx(body.energy, energy, 1e-8);
  approx(body.mass, 150, 1e-8);
  body.exchange(1e8);
  ok(body.state().iceTemp <= 0);
  ok(body.state().waterTemp >= 0);
  approx(body.energy, energy, 1e-7);
});

test('phase exchange caps at available latent heat without overshoot', function () {
  const b = new HB.HeatBench('realistic'), id = add(b, 'cup');
  b.addIceTo(id, 10, 0); b.addWaterTo(id, 100, 20);
  const body = b.item(id), initial = body.energy;
  body.exchange(1e8);
  approx(body.state().iceMass, 0, 1e-8);
  approx(body.state().waterTemp, initial / (110 * G * C.C_WATER), 1e-8);
  approx(body.energy, initial, 1e-8);
  body.empty();
  b.addIceTo(id, 100, -100); b.addWaterTo(id, 1, 0);
  const coldEnergy = body.energy;
  body.exchange(1e8);
  approx(body.state().waterMass, 0, 1e-8);
  ok(body.state().iceTemp < 0);
  approx(body.energy, coldEnergy, 1e-8);
});

test('realistic mixed funnel trajectory is similar for browser and larger steps', function () {
  function run(dt) {
    const b = new HB.HeatBench('realistic');
    const c = add(b, 'beaker'), f = add(b, 'funnel');
    b.dropFunnel(f, b.item(c).x, b.item(c).baseY - GEOM.beaker.h);
    b.addIceToFunnel(f, 100, -18);
    b.addWaterToFunnel(f, 50, 20);
    for (let t = 0; t < Math.round(20 / dt); t++) b.step(dt);
    return { f: b.item(f), c: b.item(c) };
  }
  const small = run(1 / 60), large = run(1);
  approx(large.f.state().iceMass, small.f.state().iceMass, 0.03);
  approx(large.f.state().waterTemp, small.f.state().waterTemp, 0.15);
  approx(large.c.mass, small.c.mass, 0.1);
  approx(large.c.temp(), small.c.temp(), 0.15);
  ok(large.f.draining && small.f.draining, 'drain indication persists');
});

test('realistic powered heating meters electrical energy and loses heat to room', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), h = add(b, 'coil');
  electrical(b);
  b.addWaterTo(c, 100, 20);
  b.dropImmersion(h, b.item(c).x, b.item(c).baseY - 18);
  b.connectHeater(h); b.setSupply(true);
  const start = b.item(c).energy;
  b.step(60);
  approx(b.apparatus.joulemeter.total, 24000, 1e-6);
  const gain = b.item(c).energy - start;
  ok(gain < 24000 && gain > 22000, 'room loss is separate from electrical input');
  approx(b.item(c).mass + b.item(c).boiledAway, 100, 1e-8);
});

test('realistic powered mixed sample tracks browser-step trajectory', function () {
  function run(dt) {
    const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), h = add(b, 'coil');
    electrical(b);
    b.addWaterTo(c, 100, 20); b.addIceTo(c, 50, 0);
    b.dropImmersion(h, b.item(c).x, b.item(c).baseY - 18);
    b.connectHeater(h); b.setSupply(true);
    for (let n = 0; n < Math.round(30 / dt); n++) b.step(dt);
    return { body: b.item(c), meter: b.apparatus.joulemeter.total };
  }
  const small = run(1 / 60), large = run(2);
  approx(large.meter, small.meter, 1e-6);
  approx(large.body.state().waterTemp, small.body.state().waterTemp, 0.15);
  approx(large.body.state().iceMass, small.body.state().iceMass, 0.05);
  approx(large.body.energy, small.body.energy, 10);
});

test('realistic steady boiling vaporizes at net electrical minus room power', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), h = add(b, 'coil');
  electrical(b);
  b.addWaterTo(c, 200, 100);
  b.dropImmersion(h, b.item(c).x, b.item(c).baseY - 18);
  b.connectHeater(h); b.setSupply(true);
  b.step(60);
  const body = b.item(c);
  approx(b.apparatus.joulemeter.total, 24000, 1e-6);
  // Glass room loss is approximately 0.8 W/K * 80 K.
  approx(body.boiledAway, (400 - 64) * 60 / (C.L_VAPOR * G), 0.05);
  approx(body.mass + body.boiledAway, 200, 1e-7);
  ok(body.temp() > 99.9 && body.temp() <= 100);
  // Exported steam carries both latent and 100 °C liquid-reference enthalpy.
  const steamEnergy = body.boiledAway * G * (C.L_VAPOR + C.C_WATER * 100);
  approx(body.energy + steamEnergy - waterEnergy(200, 100),
    b.apparatus.joulemeter.total - 64 * 60, 5);
});

test('realistic substeps preserve drain indication across a complete drain', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), f = add(b, 'funnel');
  b.dropFunnel(f, b.item(c).x, b.item(c).baseY - GEOM.beaker.h);
  b.addWaterToFunnel(f, 1, 20);
  b.step(5);
  approx(b.item(c).mass + b.item(c).boiledAway, 1, 1e-8);
  ok(b.item(f).draining);
  approx(b.item(f).drainRate, 0.2, 1e-8);
  b.step(1 / 60);
  eq(b.item(f).draining, false);
});

test('full funnel cube faces fit inside the cone including rotation', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker');
  for (let n = 0; n < 30; n++) {
    const f = add(b, 'funnel');
    b.dropFunnel(f, b.item(c).x, b.item(c).baseY - GEOM.beaker.h);
    b.addIceToFunnel(f, 200, 0);
    approx(b.item(f).mass, 200, 1e-9);
    for (const cube of b.funnelRenderData(f).cubes) {
      const a = cube.angle * Math.PI / 180;
      for (const [x, y] of [[-8, -5], [-4, -9], [8, -9], [8, 5], [4, 9], [-8, 9]]) {
        const px = cube.x + cube.scale * (x * Math.cos(a) - y * Math.sin(a));
        const py = cube.y + cube.scale * (x * Math.sin(a) + y * Math.cos(a));
        ok(py >= -170 - 1e-8 && py <= -44 + 1e-8,
          'cube face fits vertically: ' + cube.id + ' y=' + py);
        const width = py <= -62 ? 9 + (-62 - py) * 56 / 108 : 9;
        ok(Math.abs(px) <= width + 1e-8, 'cube face fits cone sides: ' + cube.id);
      }
    }
  }
});

test('realistic funnel contacts packed cubes, not empty cone gaps', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), f = add(b, 'funnel');
  b.dropFunnel(f, b.item(c).x, b.item(c).baseY - GEOM.beaker.h);
  b.addIceToFunnel(f, 10, 0);
  const funnel = b.item(f), cube = b.funnelRenderData(f).cubes[0];
  ok(Number.isFinite(cube.x) && Number.isFinite(cube.y) &&
    Number.isFinite(cube.angle) && cube.scale > 0, 'shared cube geometry');
  eq(b.funnelIceAtPoint(funnel.x + cube.x, funnel.baseY + cube.y), funnel);
  const packed = funnel.packedCubes();
  eq(funnel.packedCubes(), packed, 'unchanged geometry is cached');
  funnel.cubes[0].mass *= 0.99;
  ok(funnel.packedCubes() !== packed, 'mass change invalidates geometry');
  funnel.cubes[0].mass /= 0.99;
  // Search the former continuous ice envelope for a visible gap.
  let gap = null;
  for (let y = HB.funnelIceSurface(funnel) + 1; y < -62 && !gap; y += 2) {
    const width = 9 + (-62 - y) * 56 / 108;
    for (let x = -width + 2; x < width - 2; x += 2) {
      if (!b.funnelIceAtPoint(funnel.x + x, funnel.baseY + y)) { gap = { x, y }; break; }
    }
  }
  ok(gap, 'gap in old envelope is not ice contact');
  const t = add(b, 'thermometer');
  b.dropThermometer(t, funnel.x + cube.x, funnel.baseY + cube.y);
  eq(b.readThermometer(t).containerId, f);
  b.moveThermometerRaw(t, funnel.x + gap.x, funnel.baseY + gap.y);
  eq(b.readThermometer(t).immersed, false);
});

test('realistic funnel thermometer reads retained liquid in the stem', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), f = add(b, 'funnel');
  b.dropFunnel(f, b.item(c).x, b.item(c).baseY - GEOM.beaker.h);
  b.addWaterToFunnel(f, 50, 20);
  const funnel = b.item(f), t = add(b, 'thermometer');
  ok(b.dropThermometer(t, funnel.x, funnel.baseY - 50).ok);
  const reading = b.readThermometer(t);
  eq(reading.containerId, f);
  approx(reading.temp, 20, 1e-9);
});

test('realistic funnel heater stops when packed ice contact disappears', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), f = add(b, 'funnel');
  const h = add(b, 'coil'); electrical(b);
  b.dropFunnel(f, b.item(c).x, b.item(c).baseY - GEOM.beaker.h);
  b.addIceToFunnel(f, 10, 0);
  const funnel = b.item(f), cube = b.funnelRenderData(f).cubes[0];
  b.dropImmersion(h, funnel.x + cube.x, funnel.baseY + cube.y);
  b.connectHeater(h); b.setSupply(true);
  ok(b.heaterStatus(h).active);
  b.step(30);
  ok(b.apparatus.joulemeter.total > 0);
  ok(b.apparatus.joulemeter.total < 400 * 30);
  eq(b.heaterStatus(h).active, false);
  const measured = b.apparatus.joulemeter.total;
  b.step(1);
  approx(b.apparatus.joulemeter.total, measured, 1e-8);
});

test('mode defaults to realistic and changing mode clears the bench', function () {
  const b = new HB.HeatBench();
  eq(b.mode, 'realistic');
  add(b, 'beaker');
  b.setMode('ideal');
  eq(b.mode, 'ideal');
  eq(b.items().length, 0);
  add(b, 'cup');
  b.reset();
  eq(b.mode, 'ideal');
  let threw = false;
  try { b.setMode('invalid'); } catch (e) { threw = true; }
  ok(threw);
  eq(b.mode, 'ideal');
});

test('room exchange cools glass faster than foam without metering or overshoot', function () {
  const b = new HB.HeatBench();
  const glass = add(b, 'beaker');
  const foam = add(b, 'cup');
  const meter = add(b, 'joulemeter');
  b.addWaterTo(glass, 100, 80);
  b.addWaterTo(foam, 100, 80);
  b.step(300);
  const glassTemp = b.item(glass).temp();
  const foamTemp = b.item(foam).temp();
  ok(glassTemp >= 20 && glassTemp < foamTemp && foamTemp < 80);
  ok(80 - glassTemp > 3 * (80 - foamTemp));
  eq(b.item(meter).total, 0);
  // Long enough for the insulated cup to approach room temperature.
  b.step(60000);
  ok(b.item(glass).temp() > 19 && b.item(glass).temp() < 20, 'evaporative cooling');
  ok(b.item(foam).temp() > 19 && b.item(foam).temp() < 20, 'insulated evaporative cooling');
});

test('ideal mode has no ambient exchange', function () {
  const b = new HB.HeatBench('ideal');
  const id = add(b, 'beaker');
  b.addWaterTo(id, 100, 80);
  b.step(300);
  approx(b.item(id).temp(), 80, 1e-9);
});

// ---------------------------------------------------------------------------
// Empty bench and stable instances
// ---------------------------------------------------------------------------

test('a new bench is empty, and reset clears every apparatus and material', function () {
  const b = new HB.HeatBench('ideal');
  eq(b.items().length, 0, 'empty on construction');
  eq(b.thermometers.length, 0, 'no thermometers');

  const beaker = add(b, 'beaker');
  add(b, 'coil');
  add(b, 'thermometer');
  electrical(b);
  b.addWaterTo(beaker, 100, 20);
  b.setSupply(true);
  b.step(3);

  b.reset();
  eq(b.items().length, 0, 'empty after reset');
  eq(b.thermometers.length, 0, 'no thermometers after reset');
  eq(b.currentPower(), 0, 'no power after reset');
  eq(b.apparatus.supply, undefined, 'supply removed');
  eq(b.apparatus.joulemeter, undefined, 'joulemeter removed');
});

test('multiple apparatus get distinct stable ids and consistent labels', function () {
  const b = new HB.HeatBench('ideal');
  const first = add(b, 'beaker');
  eq(b.labelOf(first), 'Beaker', 'single label');
  const second = add(b, 'beaker');
  ok(first !== second, 'distinct ids');
  eq(b.labelOf(first), 'Beaker 1', 'first numbered label');
  eq(b.labelOf(second), 'Beaker 2', 'second numbered label');

  b.addWaterTo(first, 100, 20);
  b.addWaterTo(second, 50, 0);
  approx(b.item(first).state().temp, 20, 1e-9, 'first beaker independent');
  approx(b.item(second).state().temp, 0, 1e-9, 'second beaker independent');

  b.removeApparatus(first);
  eq(b.labelOf(second), 'Beaker', 'remaining instance renumbered');
  eq(b.itemsOfKind('beaker').length, 1, 'one beaker remains');

  const third = add(b, 'beaker');
  ok(third !== first && third !== second, 're-added id is distinct');
  eq(b.labelOf(second), 'Beaker 1', 'existing instance numbered consistently');
  eq(b.labelOf(third), 'Beaker 2', 'new instance numbered consistently');
});

test('supply, joulemeter and balance are singletons', function () {
  const b = new HB.HeatBench('ideal');
  add(b, 'supply');
  add(b, 'joulemeter');
  add(b, 'balance');
  eq(b.addApparatus('supply').ok, false, 'second supply rejected');
  eq(b.addApparatus('joulemeter').ok, false, 'second joulemeter rejected');
  eq(b.addApparatus('balance').ok, false, 'second balance rejected');
});

test('multiple spawned vessels and supports do not overlap on the bench', function () {
  const b = new HB.HeatBench('ideal');
  for (const type of ['beaker', 'beaker', 'funnel', 'funnel', 'plate', 'plate']) {
    add(b, type);
  }
  const bench = b.items().filter(function (item) {
    return item.kind === 'beaker' || item.kind === 'funnel' || item.kind === 'plate';
  });
  for (let i = 0; i < bench.length; i++) {
    for (let j = i + 1; j < bench.length; j++) {
      const a = bench[i];
      const c = bench[j];
      const minGap = (GEOM[a.kind].w + GEOM[c.kind].w) / 2 + 20;
      ok(Math.abs(a.x - c.x) >= minGap,
        a.kind + ' and ' + c.kind + ' spawn apart');
    }
  }
});

test('a matched two-vessel/two-heater bench plus singletons spawns without overlaps', function () {
  const b = new HB.HeatBench('ideal');
  for (const type of ['beaker', 'beaker', 'coil', 'coil',
    'funnel', 'funnel', 'supply', 'joulemeter']) {
    add(b, type);
  }
  const feet = b.items().map(function (item) { return b._benchFootprint(item); })
    .filter(Boolean);
  eq(feet.length, 8, 'all eight bench items have footprints');
  for (let i = 0; i < feet.length; i++) {
    for (let j = i + 1; j < feet.length; j++) {
      const minGap = (feet[i].w + feet[j].w) / 2;
      ok(Math.abs(feet[i].x - feet[j].x) >= minGap - 1e-9,
        'spawned items do not overlap');
    }
  }
});

// ---------------------------------------------------------------------------
// Heating, metering and power switching
// ---------------------------------------------------------------------------

test('heating water with the immersion heater follows E = mcΔT', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm = add(b, 'coil');
  electrical(b);
  b.addWaterTo(beaker, 100, C.AMBIENT);
  b.dropImmersion(imm, b.item(beaker).x, b.item(beaker).baseY - 18);
  b.connectHeater(imm);
  b.setSupply(true);
  b.setPower(imm, 400);

  b.step(10);

  approx(b.apparatus.joulemeter.total, 4000, 1e-9, 'meter total');
  approx(b.item(beaker).temp(), C.AMBIENT + 4000 / waterEnergy(100, 1), 1e-9, 'temperature');
  approx(b.currentPower(), 400, 1e-9, 'current power');
});

test('meter holds its total when the supply is switched off, and zero is separate', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm = add(b, 'coil');
  electrical(b);
  b.addWaterTo(beaker, 100, C.AMBIENT);
  b.dropImmersion(imm, b.item(beaker).x, b.item(beaker).baseY - 18);
  b.connectHeater(imm);
  b.setSupply(true);
  b.setPower(imm, 400);
  b.step(10);

  const temp = b.item(beaker).temp();
  b.setSupply(false);
  b.step(10);

  approx(b.apparatus.joulemeter.total, 4000, 1e-9, 'held total');
  approx(b.item(beaker).temp(), temp, 1e-9, 'temperature held');
  approx(b.currentPower(), 0, 1e-9, 'power off');

  b.zeroMeter();
  approx(b.apparatus.joulemeter.total, 0, 1e-9, 'zeroed total');
  b.step(5);
  approx(b.apparatus.joulemeter.total, 0, 1e-9, 'no accumulation while off');

  b.setSupply(true);
  b.step(5);
  approx(b.apparatus.joulemeter.total, 2000, 1e-9, 'accumulates after switching back on');
});

test('disconnecting one heater stops that branch and keeps the meter total', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm = add(b, 'coil');
  electrical(b);
  b.addWaterTo(beaker, 100, C.AMBIENT);
  b.dropImmersion(imm, b.item(beaker).x, b.item(beaker).baseY - 18);
  b.connectHeater(imm);
  b.setSupply(true);
  b.setPower(imm, 400);
  b.step(5);
  approx(b.apparatus.joulemeter.total, 2000, 1e-9, 'initial total');

  b.disconnectHeater(imm);
  eq(b.currentPower(), 0, 'disconnected power');
  b.step(5);
  approx(b.apparatus.joulemeter.total, 2000, 1e-9, 'total held while disconnected');

  b.connectHeater(imm);
  b.step(1);
  approx(b.apparatus.joulemeter.total, 2400, 1e-9, 'reconnected accumulation');
});

test('a dry immersion heater delivers no energy', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm = add(b, 'coil');
  electrical(b);
  b.dropImmersion(imm, b.item(beaker).x, b.item(beaker).baseY - 18);
  b.connectHeater(imm);
  b.setSupply(true);
  b.setPower(imm, 400);

  const status = b.heaterStatus(imm);
  eq(status.code, 'dry', 'dry status');
  b.step(5);

  approx(b.apparatus.joulemeter.total, 0, 1e-9, 'no meter energy');
  eq(b.item(beaker).state().temp, null, 'empty beaker has no temperature');
});

test('moving the immersion heater out of water immediately stops stale power', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm = add(b, 'coil');
  electrical(b);
  b.addWaterTo(beaker, 100, C.AMBIENT);
  b.dropImmersion(imm, b.item(beaker).x, b.item(beaker).baseY - 18);
  b.connectHeater(imm);
  b.setSupply(true);
  b.setPower(imm, 400);
  b.step(5);

  const before = b.item(beaker).temp();
  b.dropImmersion(imm, 800, 600);
  eq(b.heaterStatus(imm).code, 'not-immersed', 'not immersed status');
  approx(b.currentPower(), 0, 1e-9, 'current power');
  b.step(5);

  approx(b.apparatus.joulemeter.total, 2000, 1e-9, 'held total');
  approx(b.item(beaker).temp(), before, 1e-9, 'temperature unchanged');
});

test('two heater branches run in parallel after the joulemeter and the meter sums them', function () {
  const b = new HB.HeatBench('ideal');
  const first = add(b, 'beaker');
  const second = add(b, 'beaker');
  const imm1 = add(b, 'coil');
  const imm2 = add(b, 'coil');
  electrical(b);
  b.addWaterTo(first, 100, C.AMBIENT);
  b.addWaterTo(second, 100, C.AMBIENT);
  b.dropImmersion(imm1, b.item(first).x, b.item(first).baseY - 18);
  b.dropImmersion(imm2, b.item(second).x, b.item(second).baseY - 18);
  b.connectHeater(imm1);
  b.connectHeater(imm2);
  b.setSupply(true);
  b.setPower(imm1, 400);
  b.setPower(imm2, 600);

  const status = b.electricalStatus();
  eq(status.activeCount, 2, 'two active branches');
  approx(status.power, 1000, 1e-9, 'summed power');

  b.step(10);
  approx(b.apparatus.joulemeter.total, 10000, 1e-9, 'summed delivered energy');
  approx(b.item(first).temp(), C.AMBIENT + 4000 / waterEnergy(100, 1), 1e-9, 'first branch heating');
  approx(b.item(second).temp(), C.AMBIENT + 6000 / waterEnergy(100, 1), 1e-9, 'second branch heating');

  b.disconnectHeater(imm1);
  const after = b.apparatus.joulemeter.total;
  b.step(1);
  approx(b.apparatus.joulemeter.total - after, 600, 1e-9, 'only the connected branch continues');
});

test('two heaters in one vessel neither double-count energy nor double evaporation', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm1 = add(b, 'coil');
  const imm2 = add(b, 'coil');
  electrical(b);
  b.addWaterTo(beaker, 100, 100);
  b.dropImmersion(imm1, b.item(beaker).x - 20, b.item(beaker).baseY - 18);
  b.dropImmersion(imm2, b.item(beaker).x + 20, b.item(beaker).baseY - 18);
  b.connectHeater(imm1);
  b.connectHeater(imm2);
  b.setSupply(true);
  b.setPower(imm1, 400);
  b.setPower(imm2, 400);
  b.zeroMeter();

  b.step(1);
  approx(b.apparatus.joulemeter.total, 800, 1e-9, 'meter counts delivered energy once');
  approx(b.item(beaker).boiledAway, 800 / (C.L_VAPOR * G), 1e-6, 'mass loss matches total energy');
});

// ---------------------------------------------------------------------------
// Hot plate and compatibility
// ---------------------------------------------------------------------------

test('the hot plate heats a beaker sitting on it', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const plate = add(b, 'plate');
  electrical(b);
  b.addWaterTo(beaker, 100, C.AMBIENT);
  const res = b.dropContainer(beaker, b.item(plate).x, b.plateTop());
  ok(res.ok, 'beaker dropped on plate');

  b.setPlate(plate, true);
  b.setSupply(true);
  b.setPower(plate, 400);
  b.step(10);

  approx(b.item(beaker).temp(), C.AMBIENT + 4000 / waterEnergy(100, 1), 1e-9, 'temperature');
  approx(b.apparatus.joulemeter.total, 0, 1e-9, 'plate is not metered');
});

test('two hot plates keep their own beakers and move independently', function () {
  const b = new HB.HeatBench('ideal');
  const p1 = add(b, 'plate');
  const p2 = add(b, 'plate');
  const b1 = add(b, 'beaker');
  const b2 = add(b, 'beaker');
  ok(b.dropContainer(b1, b.item(p1).x, b.plateTop()).ok, 'first beaker on first plate');
  ok(b.dropContainer(b2, b.item(p2).x, b.plateTop()).ok, 'second beaker on second plate');
  eq(b.plateBeaker(p1).id, b1, 'first support association');
  eq(b.plateBeaker(p2).id, b2, 'second support association');

  const oldB2 = b.item(b2).x;
  b.movePlate(p1, b.item(p1).x + 35);
  approx(b.item(b1).x, b.item(p1).x, 1e-9, 'supported beaker follows');
  approx(b.item(b2).x, oldB2, 1e-9, 'other beaker stays put');
});

test('a foam cup is rejected by the hot plate and stays where it was', function () {
  const b = new HB.HeatBench('ideal');
  const cup = add(b, 'cup');
  const plate = add(b, 'plate');
  const oldX = b.item(cup).x;
  const oldY = b.item(cup).baseY;

  const res = b.dropContainer(cup, b.item(plate).x, b.plateTop());
  ok(!res.ok, 'cup drop rejected');
  ok(/foam cup/i.test(res.message), 'clear foam-cup message');
  eq(b.item(cup).x, oldX, 'cup x unchanged');
  eq(b.item(cup).baseY, oldY, 'cup y unchanged');
  eq(b.canPlaceOnPlate('cup'), false, 'cup not compatible');
  eq(b.canPlaceOnPlate('beaker'), true, 'beaker compatible');
});

test('the hot plate needs a vessel and the beaker needs contents', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const plate = add(b, 'plate');
  electrical(b);
  b.setPlate(plate, true);
  b.setSupply(true);
  eq(b.heaterStatus(plate).code, 'no-vessel', 'no beaker on plate');

  b.dropContainer(beaker, b.item(plate).x, b.plateTop());
  eq(b.heaterStatus(plate).code, 'empty', 'empty beaker on plate');
  b.step(2);
  approx(b.apparatus.joulemeter.total, 0, 1e-9, 'no energy for empty beaker');
});

// ---------------------------------------------------------------------------
// Balance and tare
// ---------------------------------------------------------------------------

test('tare makes the balance read the added water, and removing the vessel reads zero', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  add(b, 'balance');
  const res = b.dropContainer(beaker, b.apparatus.balance.x, b.balanceTop());
  ok(res.ok, 'beaker on balance');

  b.tareBalance();
  approx(b.weighing().reading, 0, 1e-9, 'tared empty beaker');

  b.addWaterTo(beaker, 100, C.AMBIENT);
  approx(b.weighing().reading, 100, 1e-9, 'water mass');

  b.dropContainer(beaker, 600, GEOM.scene.benchY);
  eq(b.weighing().present, false, 'no vessel on balance');
  approx(b.weighing().reading, 0, 1e-9, 'reading with no vessel');
});

test('taring a loaded balance and then emptying it shows the removed mass', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  add(b, 'balance');
  b.dropContainer(beaker, b.apparatus.balance.x, b.balanceTop());
  b.tareBalance();
  b.addWaterTo(beaker, 100, C.AMBIENT);
  b.tareBalance();
  approx(b.weighing().reading, 0, 1e-9, 'tared loaded beaker');

  b.emptyContainer(beaker);
  approx(b.weighing().reading, -100, 1e-9, 'empty beaker reads negative after tare');
});

// ---------------------------------------------------------------------------
// Ice, mixing and phase plateaus
// ---------------------------------------------------------------------------

test('ice–water mixture stays at 0 °C until the last ice has melted', function () {
  const b = new HB.HeatBench('ideal');
  const cup = add(b, 'cup');
  const imm = add(b, 'coil');
  electrical(b);
  b.addIceTo(cup, 20);
  b.addWaterTo(cup, 50, 0);
  b.dropImmersion(imm, b.item(cup).x, b.item(cup).baseY - 18);
  b.connectHeater(imm);
  b.setSupply(true);
  b.setPower(imm, 400);

  let st = b.item(cup).state();
  approx(st.temp, 0, 1e-9, 'initial plateau');
  approx(st.iceMass, 20, 1e-9, 'initial ice');

  b.step(16);
  st = b.item(cup).state();
  approx(st.temp, 0, 1e-9, 'plateau before last ice');
  approx(st.iceMass, (20 * C.L_FUSION * G - 6400) / (C.L_FUSION * G), 1e-6, 'remaining ice');

  b.step(0.7); // exactly 6680 J in total
  st = b.item(cup).state();
  approx(st.iceMass, 0, 1e-6, 'last ice gone');
  approx(st.temp, 0, 1e-6, 'still at 0 when last ice goes');

  b.step(1);
  st = b.item(cup).state();
  approx(st.temp, 400 / waterEnergy(70, 1), 1e-6, 'warms after melting');
});

test('mixing warm water and 0 °C ice conserves mass and energy', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  b.addWaterTo(beaker, 100, C.AMBIENT);
  b.addIceTo(beaker, 20);

  const st = b.item(beaker).state();
  approx(st.mass, 120, 1e-9, 'total mass');
  approx(st.iceMass, 0, 1e-9, 'all ice melted');
  const expectedT = (waterEnergy(100, 20) - 20 * C.L_FUSION * G) / waterEnergy(120, 1);
  approx(st.temp, expectedT, 1e-9, 'mixing temperature');

  const b2 = new HB.HeatBench('ideal');
  const beaker2 = add(b2, 'beaker');
  b2.addWaterTo(beaker2, 100, 20);
  b2.addIceTo(beaker2, 40);
  const st2 = b2.item(beaker2).state();
  approx(st2.temp, 0, 1e-9, 'excess ice plateau');
  approx(st2.iceMass * C.L_FUSION * G, 40 * C.L_FUSION * G - waterEnergy(100, 20), 1e-6, 'energy balance');
  approx(st2.waterMass + st2.iceMass, 140, 1e-9, 'mass balance');
});

test('two water samples mix to the weighted mean temperature', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  b.addWaterTo(beaker, 100, 20);
  b.addWaterTo(beaker, 100, 80);
  approx(b.item(beaker).temp(), 50, 1e-9, 'mixed temperature');
  approx(b.item(beaker).state().mass, 200, 1e-9, 'mass');
});

test('cold ice starts below zero, warms to a 0 °C plateau, then melts', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  b.addIceTo(beaker, 20, -18);

  let st = b.item(beaker).state();
  approx(st.temp, -18, 1e-9, 'sub-zero all-solid state');
  approx(st.iceMass, 20, 1e-9, 'all solid');
  approx(st.waterMass, 0, 1e-9, 'no liquid');

  const warmToZero = 20 * G * C.C_ICE * 18;
  b.item(beaker).addHeat(warmToZero);
  st = b.item(beaker).state();
  approx(st.temp, 0, 1e-9, 'warmed to 0 °C');
  approx(st.iceMass, 20, 1e-9, 'still all ice at the plateau');

  b.item(beaker).addHeat(20 * G * C.L_FUSION);
  st = b.item(beaker).state();
  approx(st.temp, 0, 1e-9, 'melted at 0 °C');
  approx(st.waterMass, 20, 1e-9, 'liquid after melting');
  approx(st.iceMass, 0, 1e-9, 'no ice after melting');
});

test('cold ice in water conserves energy and can freeze some of the water', function () {
  const b = new HB.HeatBench('ideal');
  const cup = add(b, 'cup');
  b.addIceTo(cup, 20, -18);
  b.addWaterTo(cup, 50, 0);

  const st = b.item(cup).state();
  approx(st.temp, 0, 1e-9, 'equilibrium at the plateau');
  approx(st.mass, 70, 1e-9, 'mass conserved');
  approx(st.iceMass, 20 + (50 - st.waterMass), 1e-9, 'water frozen raises retained ice');
  ok(st.iceMass > 20, 'some water froze');
  approx(b.item(cup).energy,
    -20 * G * C.L_FUSION + 20 * G * C.C_ICE * -18,
    1e-6, 'internal energy conserved on mixing');

  const b2 = new HB.HeatBench('ideal');
  const beaker = add(b2, 'beaker');
  b2.addIceTo(beaker, 230, -18);
  b2.addWaterTo(beaker, 20, 20);
  const st2 = b2.item(beaker).state();
  approx(st2.mass, 250, 1e-9, 'larger mixture mass');
  ok(st2.temp < 0, 'all-solid mixture below zero');
  approx(st2.waterMass, 0, 1e-9, 'all water frozen');
  approx(b2.item(beaker).energy,
    230 * G * (C.C_ICE * -18 - C.L_FUSION) + waterEnergy(20, 20),
    1e-6, 'energy conserved when water freezes');
});

// ---------------------------------------------------------------------------
// Boiling
// ---------------------------------------------------------------------------

test('no evaporation below 100 °C and latent-heat mass loss at the boil', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm = add(b, 'coil');
  electrical(b);
  b.addWaterTo(beaker, 100, C.AMBIENT);
  b.dropImmersion(imm, b.item(beaker).x, b.item(beaker).baseY - 18);
  b.connectHeater(imm);
  b.setSupply(true);
  b.setPower(imm, 400);

  b.step(83); // 33 200 J
  let st = b.item(beaker).state();
  ok(st.temp < 100, 'below boiling');
  approx(st.mass, 100, 1e-9, 'no sub-boil evaporation');
  approx(b.item(beaker).boiledAway, 0, 1e-9, 'no mass lost');

  b.step(1); // reaches exactly 100 °C
  st = b.item(beaker).state();
  approx(st.temp, 100, 1e-6, 'at boiling point');
  approx(st.mass, 100, 1e-9, 'still no mass lost at the point');

  const before = b.apparatus.joulemeter.total;
  b.step(10); // 4 000 J of latent heat
  st = b.item(beaker).state();
  approx(st.temp, 100, 1e-6, 'stays at 100');
  approx(b.apparatus.joulemeter.total - before, 4000, 1e-9, 'energy interval');
  approx(st.mass, 100 - 4000 / (C.L_VAPOR * G), 1e-6, 'mass lost over interval');
  approx(b.item(beaker).boiledAway, 4000 / (C.L_VAPOR * G), 1e-6, 'boiled-away total');
});

// ---------------------------------------------------------------------------
// Probe contact and dry cutoff
// ---------------------------------------------------------------------------

test('probe contact uses the drawn water line; practical quantities still work', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm = add(b, 'coil');
  const thermometer = add(b, 'thermometer');
  electrical(b);
  b.addWaterTo(beaker, 10, C.AMBIENT);
  b.dropImmersion(imm, b.item(beaker).x, b.item(beaker).baseY - 18);
  b.dropThermometer(thermometer, b.item(beaker).x, b.item(beaker).baseY - 16);
  b.connectHeater(imm);
  b.setSupply(true);
  eq(b.heaterStatus(imm).code, 'exposed', 'immersion above shallow water');
  let reading = b.readThermometer(thermometer);
  eq(reading.immersed, false, 'thermometer above shallow water');
  eq(reading.aboveLiquid, true, 'above-liquid reason');

  b.step(5);
  approx(b.apparatus.joulemeter.total, 0, 1e-9, 'no energy while exposed');

  b.addWaterTo(beaker, 50, C.AMBIENT); // the practical minimum
  eq(b.heaterStatus(imm).active, true, 'immersion immersed at 60 g');
  reading = b.readThermometer(thermometer);
  eq(reading.immersed, true, 'thermometer immersed at 60 g');
  b.step(1);
  approx(b.apparatus.joulemeter.total, 400, 1e-9, 'energy delivered once immersed');
});

test('immersion dry cutoff stops at the water line and meters only delivered energy', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const imm = add(b, 'coil');
  electrical(b);
  b.addWaterTo(beaker, 17, 100);
  b.dropImmersion(imm, b.item(beaker).x, b.item(beaker).baseY - 18);
  const minMass = b.immersionMinMass(imm, b.item(beaker));
  const expected = (17 - minMass) * C.L_VAPOR * G;
  b.connectHeater(imm);

  b.setSupply(true);
  b.setPower(imm, 600);
  b.zeroMeter();
  b.step(5); // 3 000 J requested; only the energy before exposure is delivered

  approx(b.apparatus.joulemeter.total, expected, 1e-6, 'only delivered energy metered');
  approx(b.item(beaker).state().mass, minMass, 1e-6, 'stops at the element water line');
  eq(b.heaterStatus(imm).code, 'exposed', 'element now exposed');

  b.step(5);
  approx(b.apparatus.joulemeter.total, expected, 1e-6, 'no full tick after cutoff');
});

test('hot plate dry cutoff does not increment a meter', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const plate = add(b, 'plate');
  electrical(b);
  b.addWaterTo(beaker, 2, 100);
  b.dropContainer(beaker, b.item(plate).x, b.plateTop());
  b.setPlate(plate, true);
  b.setSupply(true);
  b.setPower(plate, 600);
  b.zeroMeter();

  b.step(10); // 6 000 J requested; a 2 g boiling sample can absorb only 4 520 J
  approx(b.apparatus.joulemeter.total, 0, 1e-6, 'meter capped at absorbed energy');
  approx(b.item(beaker).state().mass, 0, 1e-9, 'beaker boiled dry');
  eq(b.heaterStatus(plate).code, 'empty', 'hot plate sees an empty beaker');

  b.step(5);
  approx(b.apparatus.joulemeter.total, 0, 1e-6, 'no energy after dry-out');
});

// ---------------------------------------------------------------------------
// Funnel / vessel collection
// ---------------------------------------------------------------------------

test('funnel heater retains melt at full receiver and conserves energy', function () {
  const b = new HB.HeatBench('ideal'), f = add(b, 'funnel'), h = add(b, 'coil'), c = add(b, 'beaker');
  electrical(b); b.dropFunnel(f, b.item(c).x, b.vesselMouthTop(b.item(c)));
  b.addWaterTo(c, 300, 0); b.addIceToFunnel(f, 100, -18);
  const funnel = b.item(f), initial = funnel.energy;
  b.dropImmersion(h, funnel.x, funnel.baseY - 80); b.connectHeater(h); b.setSupply(true);
  b.step(20);
  approx(funnel.mass, 100, 1e-8, 'melt remains in funnel');
  ok(funnel.state().waterMass > 0, 'some ice melted');
  approx(funnel.energy - initial, b.apparatus.joulemeter.total, 1e-6, 'meter matches heat');
  eq(funnel.draining, false, 'full receiver stalls');
  b.step(1000);
  eq(b.currentPower(), 0, 'heater loses contact');
  const meter = b.apparatus.joulemeter.total;
  b.step(1); approx(b.apparatus.joulemeter.total, meter, 1e-8, 'no stale power');
  approx(funnel.mass + b.item(c).mass, 400, 1e-7, 'total mass preserved');
});

test('individual small cubes drop with their cold enthalpy only when they fit', function () {
  const b = new HB.HeatBench('ideal'), f = add(b, 'funnel'), c = add(b, 'beaker');
  b.dropFunnel(f, b.item(c).x, b.vesselMouthTop(b.item(c)));
  b.addIceToFunnel(f, 11, -18); b.addWaterTo(c, 299.5, 0);
  const funnel = b.item(f), receiver = b.item(c), energy = funnel.energy + receiver.energy;
  eq(funnel.cubes.length, 2, '10 g and 1 g pieces');
  b.step(1); eq(funnel.cubes.length, 2, 'piece cannot fit');
  b.emptyContainer(c); b.addWaterTo(c, 100, 20);
  const before = funnel.energy + receiver.energy;
  b.step(1);
  eq(funnel.cubes.length, 1, 'small piece fell');
  approx(funnel.mass + receiver.mass, 111, 1e-8, 'mass conserved');
  approx(funnel.energy + receiver.energy, before, 1e-7, 'enthalpy conserved through mixing');
  ok(receiver.state().waterMass > 100, 'warm receiver melts the piece');
});

test('parallel funnel heaters recheck contact and meter actual delivered energy', function () {
  const b = new HB.HeatBench('ideal'), f = add(b, 'funnel'), c = add(b, 'beaker');
  const h1 = add(b, 'coil'), h2 = add(b, 'coil'); electrical(b);
  b.dropFunnel(f, b.item(c).x, b.vesselMouthTop(b.item(c))); b.addIceToFunnel(f, 100, 0);
  const funnel = b.item(f), initial = funnel.energy;
  b.dropImmersion(h1, funnel.x, funnel.baseY - 80); b.dropImmersion(h2, funnel.x, funnel.baseY - 80);
  b.connectHeater(h1); b.connectHeater(h2); b.setSupply(true); b.step(1000);
  approx(funnel.energy + b.item(c).energy - initial, b.apparatus.joulemeter.total, 1e-6, 'metered energy conserved');
  approx(funnel.mass + b.item(c).mass, 100, 1e-8, 'mass conserved');
  eq(b.currentPower(), 0, 'no stale parallel power');
});

test('practical 2: weigh cold ice, then heat it in 0 °C water until the last ice', function () {
  const b = new HB.HeatBench('ideal');
  const cup = add(b, 'beaker');
  const immersion = add(b, 'coil');
  add(b, 'balance');
  electrical(b);
  b.dropContainer(cup, b.apparatus.balance.x, b.balanceTop());
  b.tareBalance();
  b.addIceTo(cup, 20, -18);
  approx(b.weighing().reading, 20, 1e-9, 'ice mass before mixing');

  b.dropContainer(cup, 600, GEOM.scene.benchY);
  b.addWaterTo(cup, 50, 0);
  b.dropImmersion(immersion, b.item(cup).x, b.item(cup).baseY - 18);
  b.connectHeater(immersion);
  b.setSupply(true);
  b.setPower(immersion, 400);
  b.zeroMeter();
  const coldEnergy = 20 * G * (C.L_FUSION + C.C_ICE * 18);
  b.step(coldEnergy / 400);

  const st = b.item(cup).state();
  approx(st.temp, 0, 1e-6, 'plateau to the last ice');
  approx(st.iceMass, 0, 1e-6, 'last ice gone');
  approx(b.apparatus.joulemeter.total, coldEnergy, 1e-6, 'energy to warm and melt 20 g of cold ice');
});

test('practical 3: weigh before and after, and compare mass lost with energy', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const immersion = add(b, 'coil');
  add(b, 'balance');
  electrical(b);
  b.addWaterTo(beaker, 100, C.AMBIENT);
  b.dropImmersion(immersion, b.item(beaker).x, b.item(beaker).baseY - 18);
  b.connectHeater(immersion);
  b.setSupply(true);
  b.setPower(immersion, 400);
  b.step(84); // bring the water exactly to 100 °C
  approx(b.item(beaker).temp(), 100, 1e-6, 'at the boil');

  b.dropContainer(beaker, b.apparatus.balance.x, b.balanceTop());
  const before = b.weighing().gross;
  b.zeroMeter();
  b.step(10); // 4 000 J over a measured interval
  const after = b.weighing().gross;

  approx(b.apparatus.joulemeter.total, 4000, 1e-9, 'incremental energy');
  approx(before - after, 4000 / (C.L_VAPOR * G), 1e-6, 'mass lost over the same interval');
});

test('the standalone funnel drains water into a vessel and retains ice', function () {
  const b = new HB.HeatBench('ideal');
  const cup = add(b, 'beaker');
  const funnel = add(b, 'funnel');
  const drop = b.dropFunnel(funnel, b.item(cup).x, b.item(cup).baseY - GEOM.beaker.h);
  ok(drop.ok, 'funnel dropped over cup');
  eq(b.funnelTarget(funnel).id, cup, 'cup is the drain target');

  b.addIceToFunnel(funnel, 20);
  b.addWaterToFunnel(funnel, 50, 0);

  let cupState = b.item(cup).state();
  approx(cupState.mass, 0, 1e-9, 'water initially retained');
  approx(b.item(funnel).iceMass, 20, 1e-9, 'ice retained in funnel');

  const drained = b.addWaterToFunnel(funnel, 50, C.AMBIENT);
  ok(drained.ok, 'warm water drains');
  cupState = b.item(cup).state();
  const melted = 50 * C.AMBIENT / (C.L_FUSION / C.C_WATER);
  approx(b.item(funnel).iceMass, 20 - melted, 1e-6, 'ice melted by warm draining water');
  approx(cupState.mass + b.item(funnel).mass, 120, 1e-9, 'mass conserved');
  b.step(1);
  ok(b.item(cup).mass > 0 && b.item(funnel).state().waterMass > 0, 'gradual drainage');

  const beforeMass = b.item(cup).mass;
  const beforeIce = b.item(funnel).iceMass;
  const overflow = b.addWaterToFunnel(funnel, 200, 0);
  eq(overflow.ok, false, 'drain respects vessel capacity');
  eq(overflow.reason, 'overflow', 'overflow reason');
  approx(b.item(cup).state().mass, beforeMass, 1e-9, 'cup unchanged on overflow');
  approx(b.item(funnel).iceMass, beforeIce, 1e-9, 'funnel ice unchanged on overflow');
});

test('two funnels drain independently into their own vessels', function () {
  const b = new HB.HeatBench('ideal');
  const c1 = add(b, 'beaker');
  const c2 = add(b, 'beaker');
  const f1 = add(b, 'funnel');
  const f2 = add(b, 'funnel');
  ok(b.dropFunnel(f1, b.item(c1).x, b.item(c1).baseY - GEOM.beaker.h).ok, 'first funnel over first cup');
  ok(b.dropFunnel(f2, b.item(c2).x, b.item(c2).baseY - GEOM.beaker.h).ok, 'second funnel over second cup');
  eq(b.funnelTarget(f1).id, c1, 'first target');
  eq(b.funnelTarget(f2).id, c2, 'second target');

  b.addIceToFunnel(f1, 10);
  b.addIceToFunnel(f2, 30);
  b.addWaterToFunnel(f1, 40, 0);
  b.addWaterToFunnel(f2, 60, 0);

  b.step(1);
  ok(b.item(c1).mass > 0 && b.item(c2).mass > 0, 'both drain');
  approx(b.item(c1).mass + b.item(f1).mass, 50, 1e-9, 'first conserved');
  approx(b.item(c2).mass + b.item(f2).mass, 90, 1e-9, 'second conserved');
  approx(b.item(f1).iceMass, 10, 1e-9, 'first funnel retains its ice');
  approx(b.item(f2).iceMass, 30, 1e-9, 'second funnel retains its ice');

  b.emptyFunnel(f1);
  approx(b.item(f1).iceMass, 0, 1e-9, 'first funnel emptied');
  approx(b.item(f2).iceMass, 30, 1e-9, 'second funnel untouched');
});

test('funnel also snaps over a beaker', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const funnel = add(b, 'funnel');
  const drop = b.dropFunnel(funnel, b.item(beaker).x, b.item(beaker).baseY - GEOM.beaker.h);
  ok(drop.ok, 'funnel over beaker');
  eq(b.funnelTarget(funnel).id, beaker, 'beaker is the drain target');
});

test('funnel water needs a vessel below it', function () {
  const b = new HB.HeatBench('ideal');
  const funnel = add(b, 'funnel');
  const res = b.addWaterToFunnel(funnel, 50, 0);
  eq(res.ok, false, 'no target rejected');
  eq(res.reason, 'no-target', 'no-target reason');
});

test('loaded funnel remains mounted until explicitly emptied', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker'), cup = add(b, 'cup'), funnel = add(b, 'funnel');
  const plate = add(b, 'plate');
  eq(b.dropFunnel(funnel, b.item(plate).x, b.plateTop()).ok, false, 'plate rejected');
  eq(b.addIceToFunnel(funnel, 20, -18).reason, 'no-target', 'ice needs beaker');
  eq(b.addWaterToFunnel(funnel, 20, 0).reason, 'no-target', 'water needs beaker');
  b.dropFunnel(funnel, b.item(cup).x, b.item(cup).baseY - GEOM.cup.h);
  eq(b.addIceToFunnel(funnel, 20, -18).reason, 'no-target', 'cup rejected for ice');
  eq(b.addWaterToFunnel(funnel, 20, 0).reason, 'no-target', 'cup rejected for water');
  b.dropFunnel(funnel, b.item(beaker).x, b.item(beaker).baseY - GEOM.beaker.h);
  ok(b.addIceToFunnel(funnel, 20, -18).ok, 'cold ice added');
  const f = b.item(funnel), x = f.x, y = f.baseY;
  eq(b.moveFunnelRaw(funnel, x + 100, y), false, 'raw drag rejected');
  eq(b.dropFunnel(funnel, x + 100, y).ok, false, 'drop rejected');
  eq(b.removeApparatus(funnel), false, 'loaded funnel cannot be removed');
  eq(b.removeApparatus(beaker), false, 'receiver cannot be removed');
  eq(f.targetId, beaker, 'attachment preserved');
  b.moveContainerRaw(beaker, x + 100, b.item(beaker).baseY);
  eq(f.x, b.item(beaker).x, 'loaded funnel follows beaker');
  approx(f.state().temp, -18, 1e-9, 'cold state retained');
  ok(b.addWaterToFunnel(funnel, 50, 0).ok, 'water collects');
  approx(b.item(beaker).mass + f.mass, 70, 1e-9, 'collection conserves mass');
  b.emptyFunnel(funnel);
  ok(b.removeApparatus(beaker), 'receiver removable after emptying');
  eq(f.targetId, null, 'empty funnel detached');
});

test('the funnel follows its vessel and can be lifted off again', function () {
  const b = new HB.HeatBench('ideal');
  const cup = add(b, 'beaker');
  const funnel = add(b, 'funnel');
  add(b, 'balance');
  ok(b.dropFunnel(funnel, b.item(cup).x, b.item(cup).baseY - GEOM.beaker.h).ok, 'funnel over cup');
  const moved = b.dropContainer(cup, b.apparatus.balance.x, b.balanceTop());
  ok(moved.ok, 'cup moved to balance');
  eq(b.item(funnel).targetId, cup, 'funnel target follows');
  approx(b.item(funnel).x, b.apparatus.balance.x, 1e-9, 'funnel x follows');
  approx(b.item(funnel).baseY, b.balanceTop() - GEOM.beaker.h + 8, 1e-9, 'funnel y follows');
  approx(b.weighing().gross,
    b.item(cup).grossMass() + b.item(funnel).grossMass(), 1e-9, 'balance weighs beaker and funnel');
  b.tareBalance();

  const drained = b.addWaterToFunnel(funnel, 30, 0);
  ok(drained.ok, 'water still drains after the vessel moves');
  approx(b.item(cup).state().mass, 0, 1e-9, 'water retained initially');
  approx(b.weighing().reading, 30, 1e-9, 'drained water updates the reading');

  eq(b.dropFunnel(funnel, 800, GEOM.scene.benchY).ok, false, 'liquid locks funnel');
  b.emptyFunnel(funnel);
  const off = b.dropFunnel(funnel, 800, GEOM.scene.benchY);
  ok(off.ok, 'funnel moved off');
  eq(b.item(funnel).targetId, null, 'funnel detached');
  approx(b.item(funnel).baseY, GEOM.scene.benchY, 1e-9, 'funnel rests on bench');
});

// ---------------------------------------------------------------------------
// Multiple probes and timers
// ---------------------------------------------------------------------------

test('balance weighs cups and beakers, including a funnel mounted on a beaker', function () {
  const b = new HB.HeatBench('ideal');
  const cup = add(b, 'cup');
  const funnel = add(b, 'funnel');
  const beaker = add(b, 'beaker');
  add(b, 'balance');
  const balance = b.apparatus.balance;
  ok(b.dropContainer(cup, balance.x, b.balanceTop()).ok, 'cup accepted');
  b.tareBalance();
  b.addWaterTo(cup, 50, 20);
  approx(b.weighing().reading, 50, 1e-9, 'water in tared cup is weighed');
  eq(b.dropContainer(beaker, balance.x, b.balanceTop()).ok, false, 'cup occupies the pan');
  ok(b.dropContainer(cup, 400, GEOM.scene.benchY).ok, 'cup can be removed');
  eq(b.dropFunnel(funnel, balance.x, b.balanceTop()).ok, false, 'funnel rejected');
  ok(b.dropContainer(beaker, balance.x, b.balanceTop()).ok, 'beaker accepted');
  ok(b.dropFunnel(funnel, balance.x, b.vesselMouthTop(b.item(beaker))).ok, 'funnel over beaker');
  b.tareBalance();
  b.addIceToFunnel(funnel, 50);
  approx(b.weighing().reading, 50, 1e-9, 'retained ice is weighed');
  ok(b.addWaterToFunnel(funnel, 30, 0).ok, 'water drains into beaker');
  approx(b.weighing().reading, 80, 1e-9, 'collected water is also weighed');
});

test('multiple thermometers read their local vessels and follow moved vessels', function () {
  const b = new HB.HeatBench('ideal');
  const beaker = add(b, 'beaker');
  const cup = add(b, 'cup');
  const plate = add(b, 'plate');
  const first = add(b, 'thermometer');
  const second = add(b, 'thermometer');
  b.addWaterTo(beaker, 100, 20);
  b.addWaterTo(cup, 100, 0);

  b.dropThermometer(first, b.item(beaker).x, b.item(beaker).baseY - 16);
  b.dropThermometer(second, b.item(cup).x, b.item(cup).baseY - 16);
  approx(b.readThermometer(first).temp, 20, 1e-9, 'beaker thermometer');
  eq(b.readThermometer(first).containerId, beaker, 'beaker location');
  approx(b.readThermometer(second).temp, 0, 1e-9, 'cup thermometer');
  eq(b.readThermometer(second).containerId, cup, 'cup location');

  // Probes inserted into a moving vessel follow it and keep a valid reading.
  b.dropContainer(beaker, b.item(plate).x, b.plateTop());
  approx(b.readThermometer(first).temp, 20, 1e-9, 'reading follows moved beaker');
  eq(b.readThermometer(first).immersed, true, 'still immersed after move');

  b.moveThermometerRaw(second, 800, 400);
  eq(b.readThermometer(second).immersed, false, 'not immersed after removal');
  eq(b.readThermometer(second).temp, null, 'no stale reading');
});

test('multiple immersion heaters stay attached to their own vessels', function () {
  const b = new HB.HeatBench('ideal');
  const b1 = add(b, 'beaker');
  const b2 = add(b, 'beaker');
  const i1 = add(b, 'coil');
  const i2 = add(b, 'coil');
  b.dropImmersion(i1, b.item(b1).x, b.item(b1).baseY - 18);
  b.dropImmersion(i2, b.item(b2).x, b.item(b2).baseY - 18);
  const x2 = b.item(i2).x;

  b.moveContainerRaw(b1, b.item(b1).x + 40, b.item(b1).baseY);
  approx(b.item(i1).x, b.item(b1).x, 1e-9, 'first heater follows its vessel');
  approx(b.item(i2).x, x2, 1e-9, 'second heater stays with its vessel');
});

test('each timer runs independently', function () {
  const b = new HB.HeatBench('ideal');
  const t1 = add(b, 'timer');
  const t2 = add(b, 'timer');
  eq(b.apparatus.supply, undefined, 'timer does not require supply');
  b.startTimer(t1);
  b.step(5);
  approx(b.item(t1).elapsed, 5, 1e-9, 'first timer running');
  approx(b.item(t2).elapsed, 0, 1e-9, 'second timer unaffected');
  b.toggleTimer(t2);
  b.step(2);
  approx(b.item(t1).elapsed, 7, 1e-9, 'first timer continues');
  approx(b.item(t2).elapsed, 2, 1e-9, 'second timer starts independently');
  b.resetTimer(t1);
  approx(b.item(t1).elapsed, 0, 1e-9, 'first timer reset');
  approx(b.item(t2).elapsed, 2, 1e-9, 'second timer not reset');
});

// ---------------------------------------------------------------------------
// Wiring plan
// ---------------------------------------------------------------------------

test('wire plan has one red+black run per device pair/branch with matched endpoints', function () {
  const b = new HB.HeatBench('ideal');
  const supply = add(b, 'supply');
  const meter = add(b, 'joulemeter');
  b.connectMeter(meter);
  const beaker1 = add(b, 'beaker');
  const beaker2 = add(b, 'beaker');
  const imm1 = add(b, 'coil');
  const imm2 = add(b, 'coil');
  b.dropImmersion(imm1, b.item(beaker1).x, b.item(beaker1).baseY - 18);
  b.dropImmersion(imm2, b.item(beaker2).x, b.item(beaker2).baseY - 18);
  b.connectHeater(imm1);
  b.connectHeater(imm2);

  const runs = HB.wireRuns(b);
  eq(runs.length, 3, 'supply-meter plus two heater branches');

  const supplyMeter = runs.find(function (r) {
    return r.fromId === supply && r.toId === meter;
  });
  ok(supplyMeter, 'supply-meter run exists');
  const sTerm = HB.terminalFor(b.item(supply), b.item(meter).x);
  const mTerm = HB.meterTerminal(b.item(meter), 'input');
  eq(supplyMeter.red.from.x, sTerm.red.x, 'supply red x');
  eq(supplyMeter.red.from.y, sTerm.red.y, 'supply red y');
  eq(supplyMeter.black.from.x, sTerm.black.x, 'supply black x');
  eq(supplyMeter.black.from.y, sTerm.black.y, 'supply black y');
  eq(supplyMeter.red.to.x, mTerm.red.x, 'meter red x');
  eq(supplyMeter.red.to.y, mTerm.red.y, 'meter red y');
  eq(supplyMeter.black.to.x, mTerm.black.x, 'meter black x');
  eq(supplyMeter.black.to.y, mTerm.black.y, 'meter black y');

  const heaterRuns = runs.filter(function (r) { return r.fromId === meter; });
  eq(heaterRuns.length, 2, 'one run per connected heater branch');
  const contacts = new Set();
  for (const heaterId of [imm1, imm2]) {
    const run = heaterRuns.find(function (r) { return r.toId === heaterId; });
    ok(run, 'branch run for ' + heaterId);
    const hTerm = HB.terminalFor(b.item(heaterId), b.item(meter).x);
    eq(run.red.to.x, hTerm.red.x, 'heater red x');
    eq(run.red.to.y, hTerm.red.y, 'heater red y');
    eq(run.black.to.x, hTerm.black.x, 'heater black x');
    eq(run.black.to.y, hTerm.black.y, 'heater black y');
    ok(run.red.to.x !== run.black.to.x || run.red.to.y !== run.black.to.y,
      'red and black heater contacts are distinct');
    const key = run.red.to.x + ',' + run.red.to.y;
    ok(!contacts.has(key), 'each heater has its own red contact');
    contacts.add(key);
  }

  // A second pair is not generated for each contact: every run has exactly
  // one red and one black segment.
  for (const run of runs) {
    ok(run.red && run.black, 'run has a red and a black wire');
  }

  b.disconnectHeater(imm2);
  eq(HB.wireRuns(b).length, 2, 'disconnected branch has no cable');
});

test('hot plate cannot be wired', function () {
  const b = new HB.HeatBench('ideal'); electrical(b);
  const plate = add(b, 'plate');
  eq(b.connectHeater(plate), false, 'plate cannot connect');
  eq(HB.wireRuns(b).length, 1, 'only meter input');
});

test('meter input and output contacts stay distinct when supply and heaters share a side', function () {
  const b = new HB.HeatBench('ideal');
  const supply = add(b, 'supply');
  const meter = add(b, 'joulemeter');
  b.connectMeter(meter);
  const beaker1 = add(b, 'beaker');
  const beaker2 = add(b, 'beaker');
  const imm1 = add(b, 'coil');
  const imm2 = add(b, 'coil');
  b.dropImmersion(imm1, b.item(beaker1).x, b.item(beaker1).baseY - 18);
  b.dropImmersion(imm2, b.item(beaker2).x, b.item(beaker2).baseY - 18);
  b.connectHeater(imm1);
  b.connectHeater(imm2);

  // Put the supply and both heaters on the same side of the meter.
  b.moveInstrument(meter, 600);
  b.moveInstrument(supply, 600 + 260);
  b.moveImmersionRaw(imm1, 600 + 260, b.item(beaker1).baseY - 18);
  b.moveImmersionRaw(imm2, 600 + 420, b.item(beaker2).baseY - 18);

  const runs = HB.wireRuns(b);
  const supplyMeter = runs.find(function (r) {
    return r.fromId === supply && r.toId === meter;
  });
  ok(supplyMeter, 'supply-meter run exists');
  const branches = runs.filter(function (r) { return r.fromId === meter; });
  eq(branches.length, 2, 'two heater branch runs');

  // The meter's input pair is only ever used by the supply run.
  const inputRed = supplyMeter.red.to;
  const inputBlack = supplyMeter.black.to;
  for (const run of branches) {
    ok(run.red.from.x !== inputRed.x || run.red.from.y !== inputRed.y,
      'branch never reuses the input red contact');
    ok(run.black.from.x !== inputBlack.x || run.black.from.y !== inputBlack.y,
      'branch never reuses the input black contact');
  }

  // Input and output pairs are physically distinct even when both sides share a placement.
  const outputRed = branches[0].red.from;
  const outputBlack = branches[0].black.from;
  ok(inputRed.x !== outputRed.x || inputRed.y !== outputRed.y,
    'input and output red contacts differ');
  ok(inputBlack.x !== outputBlack.x || inputBlack.y !== outputBlack.y,
    'input and output black contacts differ');

  // Every parallel branch shares the same output contacts.
  for (const run of branches.slice(1)) {
    eq(run.red.from.x, outputRed.x, 'branches share output red x');
    eq(run.red.from.y, outputRed.y, 'branches share output red y');
    eq(run.black.from.x, outputBlack.x, 'branches share output black x');
    eq(run.black.from.y, outputBlack.y, 'branches share output black y');
  }

  // The supply terminal is fixed regardless of the meter position.
  const sTerm = HB.terminalFor(b.item(supply), b.item(meter).x);
  eq(supplyMeter.red.from.x, sTerm.red.x, 'supply terminal stays fixed');
  eq(supplyMeter.red.from.y, sTerm.red.y, 'supply terminal y');
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

test('explicit routes meter only their own delivered energy and clear on removal', function () {
  const b = new HB.HeatBench('ideal');
  add(b, 'supply');
  const heaters = ['immersion', 'coil', 'coil'].map(k => add(b, k));
  for (const h of heaters) {
    const c = add(b, 'beaker');
    b.addWaterTo(c, 100, 20);
    b.dropImmersion(h, b.item(c).x, b.item(c).baseY - 18);
  }
  ok(b.connectHeater(heaters[2]), 'direct route');
  add(b, 'kwhmeter');
  eq(b.item(heaters[2]).connection, 'supply', 'adding a meter does not rewire');
  ok(b.connectHeater(heaters[1]), 'kWh meter preferred over supply');
  add(b, 'joulemeter');
  ok(b.connectHeater(heaters[0]), 'joulemeter preferred over kWh meter');
  eq(b.connectHeater(heaters[2]), false, 'no reroute');
  b.setSupply(true); b.step(1);
  approx(b.item('joulemeter').total, 0, 1e-9, 'disconnected input');
  eq(b.currentPower(), 400, 'only direct branch powered');
  b.connectMeter('joulemeter'); b.connectMeter('kwhmeter'); b.step(2);
  approx(b.item('joulemeter').total, 80, 1e-9, 'straight branch joules');
  approx(b.item('kwhmeter').total, 800, 1e-9, 'coil branch joules');
  eq(HB.wireRuns(b).length, 5, 'two inputs and three branches');
  const supply = b.item('supply');
  b.item('joulemeter').x = supply.x - 200;
  b.item('kwhmeter').x = supply.x + 200;
  b.item(heaters[2]).x = supply.x - 100;
  const output = HB.terminalFor(supply, supply.x - 1);
  eq(output.red.x, supply.x + 76, 'fixed right output');
  for (const run of HB.wireRuns(b).filter(r => r.fromId === supply.id)) {
    eq(run.red.from.x, output.red.x, 'all supply branches share red x');
    eq(run.red.from.y, output.red.y, 'all supply branches share red y');
    eq(run.black.from.x, output.black.x, 'all supply branches share black x');
    eq(run.black.from.y, output.black.y, 'all supply branches share black y');
  }
  b.disconnectMeter('kwhmeter'); b.step(1);
  approx(b.item('kwhmeter').total, 800, 1e-9, 'disconnected meter holds');
  b.removeApparatus('joulemeter');
  eq(b.item(heaters[0]).connection, null, 'removed meter clears branch');
  b.removeApparatus('supply');
  eq(b.item(heaters[2]).connection, null, 'removed supply clears direct branch');
  eq(b.item('kwhmeter').supplyConnected, false, 'removed supply clears input');
  add(b, 'supply'); add(b, 'joulemeter');
  eq(b.item(heaters[0]).connection, null, 'no automatic reconnection');
});

test('explicit heater destination selects kWh despite joulemeter priority', function () {
  const b = new HB.HeatBench('ideal'), h = add(b, 'coil');
  add(b, 'supply'); add(b, 'joulemeter'); add(b, 'kwhmeter');
  ok(b.connectHeater(h, 'kwhmeter'), 'explicit kWh route');
  eq(b.item(h).connection, 'kwhmeter', 'chosen meter');
  eq(b.connectHeater(h, 'joulemeter'), false, 'no rerouting');
  b.disconnectHeater(h);
  eq(b.connectHeater(h, 'missing'), false, 'invalid destination');
});

test('ice obstruction slows drainage and cube identities survive melting', function () {
  const b = new HB.HeatBench('ideal'), c1 = add(b, 'beaker'), c2 = add(b, 'beaker');
  const f1 = add(b, 'funnel'), f2 = add(b, 'funnel');
  b.dropFunnel(f1, b.item(c1).x, b.vesselMouthTop(b.item(c1)));
  b.dropFunnel(f2, b.item(c2).x, b.vesselMouthTop(b.item(c2)));
  b.addIceToFunnel(f2, 50, 0); const ids = b.item(f2).cubes.map(c => c.id);
  b.addWaterToFunnel(f1, 40, 0); b.addWaterToFunnel(f2, 40, 0);
  b.step(1);
  ok(b.item(f1).drainRate > b.item(f2).drainRate, 'ice obstructs flow');
  b.addWaterToFunnel(f2, 10, 20);
  eq(b.item(f2).cubes[0].id, ids[0], 'stable id');
  ok(b.item(f2).cubes[0].mass < 10, 'warm water shrinks cubes');
});

test('water-only funnel drains completely and unlocks, unless receiver is full', function () {
  const b = new HB.HeatBench('ideal'), c = add(b, 'beaker'), f = add(b, 'funnel');
  b.dropFunnel(f, b.item(c).x, b.vesselMouthTop(b.item(c)));
  b.addWaterToFunnel(f, 30, 20);
  const initialEnergy = b.item(f).energy;
  for (let i = 0; i < 100 && b.item(f).mass > 0; i++) b.step(0.5);
  approx(b.item(f).mass, 0, 0, 'funnel completely empty');
  approx(b.item(c).mass, 30, 1e-9, 'all water collected');
  approx(b.item(c).energy, initialEnergy, 1e-7, 'energy collected');
  ok(b.dropFunnel(f, 800, GEOM.scene.benchY).ok, 'empty funnel detaches');

  b.dropFunnel(f, b.item(c).x, b.vesselMouthTop(b.item(c)));
  b.addWaterTo(c, 270, 0);
  b.addWaterToFunnel(f, 5, 20);
  const energy = b.item(f).energy;
  for (let i = 0; i < 100; i++) b.step(0.5);
  approx(b.item(f).mass, 5, 1e-9, 'full receiver strands water');
  approx(b.item(f).energy, energy, 1e-7, 'stranded water keeps energy');
  eq(b.dropFunnel(f, 800, GEOM.scene.benchY).ok, false, 'loaded funnel stays locked');
});

test('power settings and independent plate operation', function () {
  const b = new HB.HeatBench('ideal');
  const p = add(b, 'plate'), h = add(b, 'immersion'), c = add(b, 'beaker');
  eq(b.setPower(h, 80), true, 'straight 80 W');
  eq(b.setPower(h, 400), false, 'straight rejects coil power');
  eq(b.setPower(p, 1000), true, 'plate 1000 W');
  b.addWaterTo(c, 100, 20); b.dropContainer(c, b.item(p).x, b.plateTop());
  b.setPlate(p, true); b.step(1);
  approx(b.item(c).energy, waterEnergy(100, 20) + 1000, 1e-9, 'plate without supply');
  b.setPlate(p, false); b.step(1);
  approx(b.item(c).energy, waterEnergy(100, 20) + 1000, 1e-9, 'plate switched off');
});

test('realistic surface evaporation increases with temperature and carries energy', function () {
  function sample(temp) {
    const b = new HB.HeatBench('realistic'), id = add(b, 'beaker');
    b.addWaterTo(id, 100, temp);
    const c = b.item(id), before = c.energy;
    b.step(0.1);
    const dm = 100 - c.mass;
    const ambient = 100 * G * C.C_WATER * (C.AMBIENT - temp) *
      -Math.expm1(-0.8 * 0.1 / (100 * G * C.C_WATER));
    const postAmbientTemp = (before + ambient) / (100 * G * C.C_WATER);
    approx(before + ambient - c.energy,
      dm * G * (C.C_WATER * postAmbientTemp + C.L_VAPOR), 1e-7, 'vapor enthalpy');
    return dm;
  }
  const cool = sample(20), warm = sample(60), hot = sample(95);
  ok(cool > 0 && warm > cool && hot > warm * 5, 'temperature-dependent loss');
});

test('realistic evaporation cannot freeze liquid on a long unpowered step', function () {
  const b = new HB.HeatBench('realistic'), id = add(b, 'beaker');
  b.addWaterTo(id, 1, 95);
  b.step(1000);
  const st = b.item(id).state();
  ok(st.waterMass > 0 && st.iceMass === 0 && st.waterTemp >= 0, 'liquid remains physical');
});

test('mounted thermometer clears bottom and reads practical fills', function () {
  for (const kind of ['beaker', 'cup']) {
    const b = new HB.HeatBench('ideal'), id = add(b, kind), t = add(b, 'thermometer');
    b.addWaterTo(id, 50, 20);
    const c = b.item(id);
    b.dropThermometer(t, c.x, c.baseY - 16);
    ok(b.item(t).bulbY + 10 < c.baseY - 10, 'bulb clears bottom');
    ok(b.readThermometer(t).immersed, '50 g reads');
    b.emptyContainer(id); b.addWaterTo(id, 5, 20);
    ok(!b.readThermometer(t).immersed, 'shallow water not immersed');
  }
});

test('passive funnel melt presents accumulated actual drainage without changing conservation', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), f = add(b, 'funnel');
  b.dropFunnel(f, b.item(c).x, b.vesselMouthTop(b.item(c)));
  b.addIceToFunnel(f, 20, 0);
  const funnel = b.item(f);
  let emitted = false;
  for (let i = 0; i < 3600; i++) {
    b.step(1 / 60);
    emitted = emitted || funnel.dripTime > 0;
  }
  ok(emitted, 'actual collected melt eventually emits a drop');
  ok(funnel.displayDrainRate > 0, 'flow readout uses a time average');
  approx(funnel.mass + b.item(c).mass + b.item(c).boiledAway, 20, 1e-7, 'mass including vapor conserved');
});

test('shrinking funnel cubes retain horizontal placement and settle continuously', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), f = add(b, 'funnel');
  const h = add(b, 'coil'); electrical(b);
  b.dropFunnel(f, b.item(c).x, b.vesselMouthTop(b.item(c)));
  b.addIceToFunnel(f, 20, 0);
  const funnel = b.item(f);
  let prev = funnel.packedCubes().map(cube => Object.assign({}, cube));
  b.dropImmersion(h, funnel.x + prev[0].x, funnel.baseY + prev[0].y);
  b.connectHeater(h); b.setSupply(true);
  ok(b.heaterStatus(h).active, 'heater contacts a cube');
  for (let i = 0; i < 600; i++) {
    b.step(1 / 60);
    const next = funnel.packedCubes();
    next.forEach((cube, n) => {
      eq(cube.id, prev[n].id);
      approx(cube.x, prev[n].x, 1e-9, 'stable horizontal position');
      ok(Math.abs(cube.y - prev[n].y) <= 20 / 60 + 1e-8, 'bounded settling');
    });
    prev = next.map(cube => Object.assign({}, cube));
  }
  ok(b.apparatus.joulemeter.total > 0, 'powered melting occurred');
});

function lidExperiment(mode, kind, covered, temperature) {
  const b = new HB.HeatBench(mode), c = add(b, kind);
  const lid = covered ? add(b, 'lid') : null;
  const h = add(b, 'immersion');
  electrical(b);
  b.addWaterTo(c, 200, temperature);
  if (lid) ok(b.dropLid(lid, b.item(c).x, b.vesselMouthTop(b.item(c))).ok);
  b.dropImmersion(h, b.item(c).x, b.item(c).baseY - 18);
  b.connectHeater(h, 'joulemeter'); b.setSupply(true);
  return { b, c: b.item(c), lid: lid && b.item(lid) };
}

test('powered covered warmup is faster and foam remains better insulated', function () {
  const glass = lidExperiment('realistic', 'beaker', false, 60);
  const covered = lidExperiment('realistic', 'beaker', true, 60);
  const foam = lidExperiment('realistic', 'cup', true, 60);
  for (const e of [glass, covered, foam]) e.b.step(300);
  ok(covered.c.temp() > glass.c.temp(), 'covered glass warms faster');
  ok(foam.c.temp() > covered.c.temp(), 'covered foam insulates better');
  for (const e of [glass, covered, foam]) approx(e.b.apparatus.joulemeter.total, 12000, 1e-6);
});

test('lid captures bulk vapor, drains without mass loss and slows balance loss', function () {
  const open = lidExperiment('realistic', 'beaker', false, 100);
  const covered = lidExperiment('realistic', 'beaker', true, 100);
  for (const e of [open, covered]) {
    e.b.setPower('immersion', 80);
    add(e.b, 'balance');
    e.b.dropContainer(e.c.id, e.b.apparatus.balance.x, e.b.balanceTop());
    e.b.tareBalance();
    e.b.step(30);
  }
  ok(covered.lid.pendingMass > 0 && covered.lid.captureRate > 0 && covered.lid.drainRate > 0);
  ok(covered.b.weighing().reading > open.b.weighing().reading, 'less mass escaped');
  approx(covered.b.weighing().gross, covered.c.grossMass() + covered.lid.emptyMass + covered.lid.pendingMass, 1e-8);
  approx(covered.b.apparatus.joulemeter.total, 2400, 1e-6);
  // With the heater off, internal drainage alone conserves assembly mass;
  // ambient evaporation is still an external loss.
  covered.b.setSupply(false);
  const pending = covered.lid.pendingMass, mass = covered.c.mass + pending;
  covered.b.step(0.25);
  ok(covered.lid.pendingMass < pending);
  ok(mass - (covered.c.mass + covered.lid.pendingMass) < 0.001, 'only surface evaporation leaves assembly');
});

test('lid placement, packing and retention on detach and removal', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker');
  const l = add(b, 'lid'), l2 = add(b, 'lid'), f = add(b, 'funnel');
  const vessel = b.item(c), mouth = () => b.vesselMouthTop(vessel);
  ok(b.dropLid(l, vessel.x, mouth()).ok);
  eq(b.dropLid(l2, vessel.x, mouth()).ok, false);
  eq(b.dropFunnel(f, vessel.x, mouth()).ok, false);
  b.moveContainerRaw(c, 700, 600);
  eq(b.item(l).x, 700); eq(b.item(l).baseY, mouth());
  b.item(l).pendingMass = 2;
  b.addWaterTo(c, 300, 20);
  b.moveLidRaw(l, 300, 400);
  approx(b.item(l).pendingMass, 2);
  ok(b.dropFunnel(f, vessel.x, mouth()).ok);
  eq(b.dropLid(l, vessel.x, mouth()).ok, false);
  b.dropFunnel(f, 300, GEOM.scene.benchY);
  ok(b.dropLid(l, vessel.x, mouth()).ok);
  b.step(2);
  ok(b.item(l).pendingMass > 1.9999, 'only evaporated room can receive condensate');
  const retained = b.item(l).pendingMass;
  ok(b.removeApparatus(c));
  eq(b.item(l).targetId, null);
  approx(b.item(l).pendingMass, retained);
  const receiver = add(b, 'cup');
  const cup = b.item(receiver);
  ok(b.dropLid(l, cup.x, b.vesselMouthTop(cup)).ok);
  const initialMass = cup.mass + b.item(l).pendingMass;
  b.step(20);
  approx(cup.mass + b.item(l).pendingMass + cup.boiledAway, initialMass, 1e-8,
    'return conserves mass accounting for evaporation');
  eq(b.item(l).pendingMass, 0, 'last drops finish in finite time');
  ok(b.removeApparatus(l), 'drained lid can be put away');
  const wet = add(b, 'lid');
  ok(b.dropLid(wet, cup.x, b.vesselMouthTop(cup)).ok);
  b.item(wet).pendingMass = 2;
  const before = cup.mass;
  ok(b.removeApparatus(wet), 'wet lid can be put away');
  eq(b.item(wet), null);
  approx(cup.mass, before, 1e-8, 'putting away does not return condensate');
  b.reset();
  eq(b.items().length, 0);
});

test('moving a mounted lid to the bench returns condensate up to capacity', function () {
  const b = new HB.HeatBench('realistic'), c = add(b, 'beaker'), l = add(b, 'lid');
  const vessel = b.item(c), lid = b.item(l);
  b.addWaterTo(c, 100, 20);
  ok(b.dropLid(l, vessel.x, b.vesselMouthTop(vessel)).ok);
  lid.pendingMass = 2;
  const mass = vessel.mass, energy = vessel.energy;
  const result = b.dropLid(l, 80, GEOM.scene.benchY);
  ok(result.ok);
  approx(result.returnedMass, 2);
  approx(vessel.mass, mass + 2);
  approx(vessel.energy, energy + 2 * C.G * C.C_WATER * C.BOILING, 1e-6);
  approx(lid.pendingMass, 0);

  ok(b.dropLid(l, vessel.x, b.vesselMouthTop(vessel)).ok);
  b.addWaterTo(c, vessel.capacity - vessel.mass - 1, 20);
  lid.pendingMass = 2;
  const fullResult = b.dropLid(l, 80, GEOM.scene.benchY);
  approx(fullResult.returnedMass, 1);
  approx(lid.pendingMass, 1);
  approx(vessel.mass, vessel.capacity);
  ok(b.dropLid(l, vessel.x, b.vesselMouthTop(vessel)).ok);
  const fullEnergy = vessel.energy;
  const noRoom = b.dropLid(l, 80, GEOM.scene.benchY);
  approx(noRoom.returnedMass, 0);
  approx(lid.pendingMass, 1);
  approx(vessel.energy, fullEnergy);
});

test('ideal lid adds mass but has no thermal effects', function () {
  const a = lidExperiment('ideal', 'beaker', false, 100);
  const b = lidExperiment('ideal', 'beaker', true, 100);
  a.b.step(30); b.b.step(30);
  approx(a.c.mass, b.c.mass, 1e-9);
  approx(a.c.energy, b.c.energy, 1e-9);
  approx(b.lid.pendingMass, 0);
  approx(a.b.apparatus.joulemeter.total, b.b.apparatus.joulemeter.total, 1e-9);
  add(b.b, 'balance');
  b.b.dropContainer(b.c.id, b.b.apparatus.balance.x, b.b.balanceTop());
  approx(b.b.weighing().gross, b.c.grossMass() + b.lid.emptyMass, 1e-9);
});

console.log('');
console.log('Results: ' + passed + ' passed, ' + failed + ' failed');
if (failed) {
  console.log('Failures:');
  for (const f of failures) console.log('  - ' + f.name + ': ' + f.message);
  process.exitCode = 1;
}
