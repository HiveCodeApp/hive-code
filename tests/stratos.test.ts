import assert from 'node:assert/strict';
import { test } from 'node:test';

const simulation = new URL('../apps/web/src/rush/stratos/simulation.js', import.meta.url);
const { Game, config } = await import(simulation.href);

function game(mode: number, pattern = 1, seed = 2337, adaptive = false) {
  return new Game(config({ mode, pattern, seed, adaptive, secs: 30 }), () => {});
}

test('Stratos movement depends on the seed and elapsed time, independent of frame or input rate', () => {
  for (const mode of [1, 2, 5, 10, 11, 15, 17, 18, 19, 21, 22]) {
    for (const style of [1, 2]) {
      const slow = game(mode, style);
      const fast = game(mode, style);
      // A short interval also covers Last Stand before the first expiry.
      for (let i = 0; i < 100; i++) {
        slow.advance(1 / 60);
        for (let j = 0; j < 4; j++) fast.advance(1 / 240);
        const a = slow.orbs[0],
          b = fast.orbs[0];
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-7);
        assert.ok(Math.abs(a.x) <= slow.wide && Math.abs(a.y) <= slow.high);
      }
      const fresh = game(mode, style, 2338);
      fresh.advance(100 / 60);
      assert.notEqual(slow.orbs[0].x, fresh.orbs[0].x);
    }
  }
});

test('Juke mixes short and long runs, while Slipstream keeps longer spans with interior turns', () => {
  const juke = game(17),
    sweep = game(1),
    classic = game(1, 0);
  let interior = false,
    wall = false,
    last = 0;
  const gaps: number[] = [];
  for (let n = 1; n <= 3000; n++) {
    const j = juke.turns,
      s = sweep.turns;
    juke.advance(0.01);
    sweep.advance(0.01);
    classic.advance(0.01);
    if (juke.turns > j) {
      if (last) gaps.push(n - last);
      last = n;
    }
    if (sweep.turns > s && Math.abs(sweep.orbs[0].x) < sweep.wide * 0.65) interior = true;
    if (Math.abs(classic.orbs[0].x) > 0.99 * classic.wide) wall = true;
  }
  assert.ok(Math.min(...gaps) < 40 && Math.max(...gaps) > 65);
  assert.ok(interior && wall);
  assert.ok(juke.turns > sweep.turns);
  assert.ok(juke.turnTime > 0 && juke.turnTime < juke.t && juke.turnOn === 0);
});

test('Adaptive speed changes do not rephase a continuous path', () => {
  for (const mode of [1, 5, 8, 11, 16, 17, 22]) {
    const g = game(mode, 1, 12, true);
    g.advance(4.999);
    const { x, y, z } = g.orbs[0];
    g.advance(0.004);
    const b = g.orbs[0];
    assert.ok(g.scale < 1);
    assert.ok(Math.hypot(x - b.x, y - b.y, z - b.z) < 0.08);
  }
});

test('Grid Rush shuffles its opening by default and preserves the Classic start', () => {
  const cells = (style: number, seed: number) =>
    game(0, style, seed).orbs.map((a: { cell: number }) => a.cell);
  assert.deepEqual(cells(0, 42), [9, 19, 23]);
  assert.deepEqual(cells(1, 42), cells(1, 42));
  assert.notDeepEqual(cells(1, 42), cells(1, 43));
});
