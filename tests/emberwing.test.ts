import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Canyon, birdX } from '../apps/web/src/rush/canyon.ts';

test('a centered pickup protects exactly one gate and a clear scores only once', () => {
  const run = new Canyon();
  run.flap();
  const cues: string[] = [];
  const tick = () => run.advance(0.01, (cue) => cues.push(cue));
  const gate = run.gates[0];
  gate.power = 'shield';
  gate.x = birdX;
  run.y = gate.y;
  tick();
  assert.ok(run.shield);
  run.y = gate.y + 100;
  tick();
  assert.ok(!run.shield);
  gate.x = birdX - 40;
  tick();
  tick();
  assert.equal(run.score, 1);
  run.gates[1].x = birdX;
  run.y = run.gates[1].y + 100;
  tick();
  assert.deepEqual(cues, ['shield', 'break', 'pass', 'crash']);
  run.flap();
  assert.equal(run.best, 1);
  assert.equal(run.score, 0);
});

test('slow time affects the whole canyon and pauses freeze its duration', () => {
  const run = new Canyon();
  run.flap();
  const gate = run.gates[0];
  gate.power = 'slow';
  gate.x = birdX;
  run.y = gate.y;
  run.advance(0.1, () => {});
  assert.ok(run.distance < 20 && run.slow > 4.9);
  const left = run.slow;
  run.phase = 'paused';
  run.advance(1, () => {});
  assert.equal(run.slow, left);
});
