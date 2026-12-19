import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Orbit, center, charts } from '../apps/web/src/rush/tilt/orbit.ts';

test('every chart has safe routes to its stars and cup', () => {
  const run = new Orbit();
  for (const chart of charts) {
    run.advance();
    assert.equal(run.chart, chart);
    let start = chart.start;
    for (const goal of [...chart.stars, chart.goal]) {
      const paths = new Map([[start, [] as number[]]]);
      const seen = new Set([start]);
      for (const cell of seen) {
        const { x, y } = center(cell);
        for (const next of [cell - 1, cell + 1, cell - 10, cell + 10]) {
          const p = center(next);
          if (
            next < 0 ||
            next >= 60 ||
            Math.abs(p.x - x) > 80 ||
            chart.pits.includes(next) ||
            (goal !== chart.goal && next === chart.goal)
          )
            continue;
          const a = (x + p.x) / 160,
            b = (y + p.y) / 160;
          if (!seen.has(next) && !chart.rails.some(([l, t, r, d]) => a >= l && a <= r && b >= t && b <= d)) {
            seen.add(next);
            paths.set(next, [...paths.get(cell)!, next]);
          }
        }
      }
      assert.ok(seen.has(goal), chart.name);
      // Steer through the route with ordinary analog tilt, including braking before each turn.
      for (const cell of paths.get(goal)!) {
        const target = center(cell);
        for (let frame = 0; frame < 130; frame++) {
          run.tick(
            (target.x - run.ball.x) * (cell === chart.goal ? 0.022 : 0.04) - run.vx * 0.011,
            (target.y - run.ball.y) * (cell === chart.goal ? 0.022 : 0.04) - run.vy * 0.011,
          );
        }
      }
      assert.ok(
        Math.hypot(run.ball.x - center(goal).x, run.ball.y - center(goal).y) < 26,
        chart.name + ' ' + goal + ' ' + JSON.stringify(run.ball),
      );
      start = goal;
    }
    assert.equal(run.phase, 'won', chart.name);
    run.advance();
  }
});
test('a hard shot rebounds, a gentle shot banks the bonus once', () => {
  const run = new Orbit();
  run.advance();
  run.ball = center(3);
  assert.equal(run.tick(0, 0), 'pickup');
  run.ball = { x: 737, y: 440 };
  assert.equal(run.tick(0, 0), 'reject');
  for (const i of [27, 54]) {
    run.ball = center(i);
    assert.equal(run.tick(0, 0), 'pickup');
  }
  run.ball = { x: 735, y: 440 };
  run.vx = 340;
  assert.equal(run.tick(0, 0), 'reject');
  assert.ok(run.vx < 0);
  run.ball.x = 737;
  run.vx = 110;
  assert.equal(run.tick(0, 0), 'finish');
  assert.equal(run.bank, 1850);
  run.tick(1, 1);
  run.advance();
  assert.equal(run.bank, 1850);
  assert.equal(run.level, 1);
});
test('slow rolls fall near the rim, fast ones escape. Three misses end a run', () => {
  const run = new Orbit();
  run.advance();
  run.ball = { x: 170, y: 89 };
  run.vx = 360;
  for (let i = 0; i < 30; i++) run.tick(1, 0);
  assert.equal(run.phase, 'play');
  for (let i = 2; i >= 0; i--) {
    run.ball = { x: 200, y: 89 };
    run.vx = run.vy = 0;
    for (let j = 0; j < 100; j++) run.tick(0, 0);
    assert.equal(run.balls, i);
    run.advance();
    run.advance();
  }
  assert.equal(run.balls, 3);
});

test('bumpers kick a drifting ball and stay clear of rails', () => {
  const run = new Orbit();
  run.advance();
  run.ball = { x: 46, y: 80 };
  run.vx = 10;
  assert.equal(run.tick(0, 0), 'bounce');
  assert.ok(run.vx <= -270);
  for (const chart of charts)
    for (const [x, y] of chart.bumpers)
      for (const [a, b, d, e] of chart.rails) {
        assert.ok(
          Math.hypot(Math.max(a * 80 - x, 0, x - d * 80), Math.max(b * 80 - y, 0, y - e * 80)) >= 28,
          chart.name + ' ' + x + ' ' + y,
        );
      }
});
