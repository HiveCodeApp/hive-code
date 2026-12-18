import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Canyon, birdX } from '../apps/web/src/rush/canyon.ts';

test('a clear scores only once and the first collision ends the flight', () => {
  const run = new Canyon();
  run.flap();
  const cues: string[] = [];
  const tick = () => run.advance(0.01, (cue) => cues.push(cue));
  const gate = run.gates[0];
  gate.x = birdX - 40;
  tick();
  tick();
  assert.equal(run.score, 1);
  run.gates[1].x = birdX;
  run.y = run.gates[1].y + 100;
  tick();
  assert.deepEqual(cues, ['pass', 'crash']);
  run.flap();
  assert.equal(run.best, 1);
  assert.equal(run.score, 0);
});

test('each gate increases scroll speed without changing flap physics, including beyond gate 23', () => {
  const run = new Canyon();
  function sample() {
    run.y = 250;
    run.flap();
    const start = run.distance;
    run.advance(0.005, assert.fail);
    return run.distance - start;
  }
  const initial = sample();
  const height = run.y;
  let previous = initial;
  for (let score = 1; score <= 100; score++) {
    run.score = score;
    const distance = sample();
    assert.ok(distance > previous && distance < 2.215);
    assert.equal(run.y, height);
    previous = distance;
  }
  run.reset();
  assert.equal(sample(), initial);
});
