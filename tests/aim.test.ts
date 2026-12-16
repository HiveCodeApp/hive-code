import assert from 'node:assert/strict';
import test from 'node:test';
import { mouseScale, validMouse } from '../apps/web/src/rush/aim/sensitivity.ts';
import { center, look } from '../apps/web/src/rush/aim/stage.ts';
import { AimRun, type Mode } from '../apps/web/src/rush/aim/run.ts';

function play(mode: Mode) {
  let seed = 42;
  const run = new AimRun(() => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  run.start(mode);
  return run;
}

function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} vs ${expected}`);
}

test('Clicks reward speed and streaks, and misses keep the same reaction clock running', () => {
  const run = play('click');
  assert.deepEqual(run.target, { id: 1, x: 0, y: 0, z: -10, gold: false });
  run.step(0.2, true);
  assert.equal(run.hits, 0);
  run.click(true);
  const first = run.score;
  run.step(0.2, false);
  run.click(true);
  assert.ok(run.score - first > first);
  const before = run.score;
  const id = run.target.id;
  run.step(0.3, false);
  run.click(false);
  assert.equal(run.target.id, id);
  assert.equal(run.streak, 0);
  assert.equal(run.bestStreak, 2);
  run.step(0.5, false);
  run.click(true);
  assert.ok(run.score > before && run.score - before < first);
  assert.equal(run.streak, 1);
  assert.equal(run.hits, 3);
  assert.equal(run.shots, 4);
  assert.equal(run.meanMs, 400);
  assert.equal(run.tracking, 0);
});

test('Relay alternates five successful clicks with one gold drill, ignoring clicks during gold', () => {
  const run = play('relay');
  for (let round = 0; round < 2; round++) {
    run.click(false);
    for (let i = 0; i < 5; i++) {
      assert.equal(run.target.gold, false);
      run.step(0.25, false);
      run.click(true);
    }
    assert.equal(run.target.gold, true);
    const score = run.score;
    const shots = run.shots;
    run.click(true);
    run.click(false);
    assert.equal(run.shots, shots);
    assert.equal(run.streak, 5);
    run.step(0.65, true);
    assert.ok(run.score > score);
    assert.equal(run.streak, 6);
    assert.equal(run.target.gold, false);
    assert.equal(run.meanMs, 250);
  }
  assert.equal(run.hits, 12);
  assert.equal(run.shots, 14);
  assert.equal(run.tracking, 1);
});

test('Gold charge survives short gaps and tracking measures time on target, including gaps', () => {
  const run = play('track');
  const id = run.target.id;
  assert.deepEqual(run.target, { id, x: 0, y: 0, z: -10, gold: true });
  run.step(0.4, true);
  assert.notEqual(run.target.x, 0);
  close(run.charge, 0.4 / 0.65);
  run.step(0.2, false);
  close(run.charge, 0.35 / 0.65);
  close(run.tracking, 2 / 3);
  run.step(0.3, true);
  assert.equal(run.target.id, id + 1);
  assert.equal(run.target.gold, true);
  assert.equal(run.charge, 0);
  assert.equal(run.hits, 1);
  assert.equal(run.shots, 1);
  assert.equal(run.meanMs, 0);
  close(run.tracking, 0.7 / 0.9);
});

test('Gold timeout breaks a streak and returns relay to coral without carrying over contact', () => {
  const run = play('relay');
  for (let i = 0; i < 5; i++) run.click(true);
  const score = run.score;
  run.step(3.9, false);
  assert.equal(run.target.gold, true);
  run.step(0.3, true);
  assert.equal(run.target.gold, false);
  assert.equal(run.charge, 0);
  assert.equal(run.streak, 0);
  assert.equal(run.bestStreak, 5);
  assert.equal(run.shots, 6);
  assert.equal(run.hits, 5);
  assert.equal(run.score, score);
  close(run.tracking, 0.1 / 4);
  run.click(true);
  assert.equal(run.meanMs, 33);
});

test('Finishing a lock on the deadline counts at different refresh rates', () => {
  for (const fps of [60, 120]) {
    const run = play('track');
    for (let frame = 0; frame < 4 * fps; frame++) {
      run.step(1 / fps, frame >= 3.35 * fps);
      assert.ok(Math.abs(run.target.x) <= 6.4);
    }
    assert.equal(run.hits, 1);
    assert.equal(run.streak, 1);
    close(run.tracking, 0.65 / 4);
  }
});

test('Slow frames respect the lock and round deadlines, and restarting clears all results', () => {
  const run = play('track');
  run.step(0.5, false);
  run.step(1, true);
  assert.equal(run.hits, 1);
  assert.equal(run.charge, 0);
  close(run.tracking, 0.65 / 1.5);
  run.step(43, false);
  run.step(2, true);
  assert.equal(run.remaining, 0);
  assert.equal(run.hits, 1);
  close(run.charge, 0.5 / 0.65);
  close(run.tracking, 1.15 / 45);
  const id = run.target.id;
  run.step(1, true);
  assert.equal(run.target.id, id);
  run.start('click');
  assert.equal(run.remaining, 45);
  assert.equal(run.target.gold, false);
  assert.equal(run.target.x, 0);
  assert.equal(run.score + run.shots + run.hits + run.streak + run.bestStreak, 0);
  assert.equal(run.charge + run.tracking + run.meanMs, 0);
  for (let frame = 0; frame < 45 * 60; frame++) run.step(1 / 60, false);
  assert.equal(run.remaining, 0);
  run.click(true);
  assert.equal(run.shots, 0);
});

test('Click drills mix small adjustments, wide flicks and strafes within the range', () => {
  const run = play('click');
  let small = 0;
  let wide = 0;
  let moving = 0;
  const depths = new Set<number>();
  for (let i = 0; i < 160; i++) {
    const previous = Math.atan2(run.target.x, -run.target.z);
    run.click(true);
    const { x, y, z, gold } = run.target;
    assert.equal(gold, false);
    assert.ok(Math.abs(x) <= 6.4 && Math.abs(y) <= 0.1 && z >= -15 && z <= -7);
    depths.add(Math.floor(-z));
    const degrees = (Math.abs(previous - Math.atan2(x, -z)) * 180) / Math.PI;
    if (degrees < 9) small++;
    if (degrees > 16) wide++;
    run.step(0.25, false);
    assert.ok(Math.abs(run.target.x) <= 6.4);
    if (run.target.x !== x) moving++;
  }
  assert.ok(small > 30 && wide > 30);
  assert.ok(moving > 10 && moving < 80);
  assert.ok(depths.size >= 6);
});

test('Relative aim scales with sensitivity and reverses exactly before the pitch limit', () => {
  const view = center();
  look(view, 1000, -500, 0.35);
  close(view.yaw, (-24.5 * Math.PI) / 180);
  close(view.pitch, (12.25 * Math.PI) / 180);
  look(view, -500, 250, 0.7);
  close(view.yaw, 0);
  close(view.pitch, 0);
  look(view, 0, 40000, 1);
  assert.ok(view.pitch > -Math.PI / 2 && view.pitch < 0);
});

test('Valorant 0.35 at 1600 DPI keeps the same turn distance on different mouse profiles', () => {
  const settings = { sensitivity: 0.35, dpi: 1600 };
  const scale = mouseScale(settings);
  assert.equal(scale.edpi, 560);
  assert.equal(scale.sensitivity, 0.35);
  close(scale.cmPerTurn, 23.326530612244895);
  for (const hiveDpi of [400, 800, 1600, 3200]) {
    const view = center();
    const { sensitivity } = mouseScale({ ...settings, hiveDpi });
    // One inch of physical travel, split across events.
    for (let n = 0; n < 10; n++) look(view, hiveDpi / 10, 0, sensitivity);
    close(view.yaw, (-39.2 * Math.PI) / 180);
  }
  assert.equal(mouseScale({ sensitivity: 0.35, dpi: 800 }).sensitivity, 0.35);
});

test('DPI must be a positive whole number and sensitivity must be finite and in range', () => {
  const settings = { sensitivity: 0.35, dpi: 1600 };
  assert.ok(validMouse(settings));
  for (const invalid of [0, -1, NaN, Infinity, 1600.5, 100001]) {
    assert.ok(!validMouse({ ...settings, dpi: invalid }));
    assert.ok(!validMouse({ ...settings, hiveDpi: invalid }));
    assert.ok(!validMouse({ ...settings, sensitivity: invalid }));
  }
});
