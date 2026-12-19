import assert from 'node:assert/strict';
import test from 'node:test';
import type { Direction, Lane, Run } from '../apps/web/src/rush/honey/model.ts';
import { advance, centers, createRun, HOP, jets, move } from '../apps/web/src/rush/honey/simulation.ts';

function lane(run: Run, row: number) {
  return run.lanes.find((lane) => lane.row === row)!;
}

function hop(run: Run, direction: Direction = 'up') {
  move(run, direction);
  advance(run, HOP);
}

test('a gentle opening, one buffered move and no repeat points or nectar for backtracking', () => {
  for (let seed = 0; seed < 50; seed++) {
    const run = createRun(seed);
    move(run, 'down');
    assert.equal(run.hop, null);
    move(run, 'up');
    advance(run, HOP / 2);
    assert.equal(run.score, 0);
    move(run, 'down');
    advance(run, HOP * 1.5);
    assert.equal(run.row, 0);
    assert.equal(run.score, 1);
    assert.equal(run.nectar, 1);
    hop(run);
    assert.equal(run.nectar, 1);
    hop(run);
    hop(run);
    hop(run);
    assert.equal(run.score, 4);
    assert.equal(run.loss, null);
  }
});

test('bushes, edges and the backtracking limit stop hops', () => {
  const run = createRun(9);
  for (let i = 0; i < 3; i++) hop(run, 'right');
  move(run, 'up');
  assert.equal(run.hop, null);
  hop(run, 'right');
  assert.equal(run.x, 4);
  move(run, 'right');
  assert.equal(run.hop, null);
  for (let row = 1; row <= 5; row++) {
    Object.assign(lane(run, row), { kind: 'grass', bushes: [] });
    hop(run);
  }
  for (let i = 0; i < 4; i++) hop(run, 'down');
  assert.equal(run.row, 2);
  assert.equal(run.score, 5);
});

test('raft motion, a lateral hop with momentum and landing back on the grid', () => {
  const run = createRun(1);
  Object.assign(lane(run, 1), { kind: 'water', speed: 1, offset: 0, width: 2.8, spacing: 5 });
  lane(run, 2).kind = 'grass';
  hop(run);
  advance(run, 0.55);
  assert.ok(Math.abs(run.x - 0.55) < 1e-8);
  hop(run, 'right');
  assert.ok(Math.abs(run.x - (1.55 + HOP)) < 1e-8);
  hop(run);
  assert.equal(run.x, 2);
  assert.equal(run.score, 2);
});

test('a shield cannot save a missed landing or a rider carried out of bounds', () => {
  for (const offset of [0, 2.5]) {
    const run = createRun(5);
    run.nectar = 3;
    Object.assign(lane(run, 1), { kind: 'water', speed: -1, offset, width: 2.8, spacing: 5 });
    move(run, 'up');
    if (offset) move(run, 'up');
    advance(run, 6);
    assert.equal(run.loss, offset ? 'water' : 'drift');
    assert.equal(run.score, offset ? 0 : 1);
    assert.equal(run.nectar, 3);
    const final = structuredClone(run);
    move(run, 'left');
    advance(run, 3);
    assert.deepEqual(run, final);
  }
});

test('a cart passing between frames or through a sideways hop still hits', () => {
  for (const moving of [false, true]) {
    const run = createRun(7);
    const cart = lane(run, 0);
    Object.assign(cart, { kind: 'cart', speed: -4, offset: 2, width: 1.3, spacing: 6 });
    assert.ok(centers(cart, 0.5).includes(0));
    if (moving) move(run, 'right');
    advance(run, 1);
    assert.equal(run.loss, 'cart');
    assert.ok(run.time < (moving ? HOP : 0.5));
  }
});

test('three nectar absorb one hit with time to leave, then protection expires', () => {
  const run = createRun(5);
  for (let row = 1; row <= 3; row++) {
    Object.assign(lane(run, row), { kind: 'grass', nectar: 0 });
    hop(run);
  }
  assert.equal(run.nectar, 3);
  const sprinkler = lane(run, 4);
  Object.assign(sprinkler, { kind: 'sprinkler', offset: 0, spacing: 4 });
  assert.equal(jets(sprinkler, 1), 'off');
  assert.equal(jets(sprinkler, 2.5), 'warning');
  assert.equal(jets(sprinkler, 3.5), 'on');
  advance(run, 3.5 - run.time);
  hop(run);
  assert.equal(run.nectar, 0);
  assert.ok(run.immunity > 0);
  assert.equal(run.loss, null);
  advance(run, 4);
  assert.equal(run.loss, 'sprinkler');
});

test('the seeded course streams indefinitely with clear banks and rising, bounded difficulty', () => {
  const run = createRun(127);
  assert.deepEqual(run.lanes, createRun(127).lanes);
  assert.notDeepEqual(run.lanes, createRun(128).lanes);
  const size = run.lanes.length;
  const course: Lane[] = [];
  for (let row = 1; row <= 1000; row++) {
    // Clear only the landing tile's lane. Generation happens far ahead of it.
    const next = lane(run, row);
    course.push({ ...next });
    Object.assign(next, { kind: 'grass', bushes: [] });
    hop(run);
    assert.equal(run.lanes.length, size);
    assert.equal(run.score, row);
  }
  for (const [i, current] of course.entries()) {
    if (current.bushes.length && i > 0) {
      assert.equal(course[i - 1].kind, 'grass');
      if (course[i + 1]) assert.equal(course[i + 1].kind, 'grass');
      assert.ok(current.bushes.length < 9);
    }
    if (current.kind === 'water') {
      assert.ok(current.width >= 2);
      assert.ok(Math.abs(current.speed) <= 2);
    }
    if (current.kind === 'cart') {
      assert.ok(Math.abs(current.speed) <= 4);
      assert.ok(current.spacing - current.width > 3.5);
    }
  }
  const late = course.slice(500);
  assert.ok(late.some((lane, i) => lane.kind === 'water' && late[i + 1]?.kind === 'water'));
  assert.ok(late.some((lane, i) => lane.kind === 'cart' && late[i + 1]?.kind === 'cart'));
  for (const kind of ['cart', 'water', 'sprinkler'] as const) {
    const first = course.find((lane) => lane.kind === kind)!;
    const last = late.find((lane) => lane.kind === kind)!;
    assert.ok(last.spacing < first.spacing);
    if (kind !== 'sprinkler') assert.ok(Math.abs(last.speed) > Math.abs(first.speed));
  }
});
