import type { Direction, Lane, Run } from './model.ts';

export const HOP = 0.16;
const behind = 10;
const ahead = 20;
const edge = 4;

function nextLane(seed: number, row: number, lanes: Lane[]): Lane {
  // Seed each row independently of frame rate and how long the player waits.
  let state = Math.imul(seed, 0x85ebca6b) ^ Math.imul(row, 0x9e3779b9);
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const lane: Lane = {
    row,
    kind: 'grass',
    bushes: [],
    nectar: null,
    speed: 0,
    spacing: 0,
    width: 0,
    offset: 0,
  };
  if (row <= 1) {
    lane.bushes = row === 1 ? [-3, 3] : row < 0 ? [-4, 4] : [];
    if (row === 1) lane.nectar = 0;
    return lane;
  }

  const last = lanes.at(-1)!;
  const prior = lanes.at(-2)!;
  const difficulty = 1 - Math.exp(-(row - 2) / 72);
  if (row <= 7) {
    if (row === 2) lane.kind = 'cart';
    if (row === 4) lane.kind = 'water';
    if (row === 6) lane.kind = 'sprinkler';
  } else if (last.kind === 'grass') {
    const roll = random();
    // A hedge always has a clear meadow on each side for choosing a route.
    if (prior.kind !== 'grass' && roll < 0.18) {
      const start = Math.floor(random() * 6) - 4;
      lane.bushes = [start, start + 1, start + 2, start + 3];
      return lane;
    }
    if (!last.bushes.length) lane.kind = roll < 0.55 ? 'cart' : roll < 0.84 ? 'water' : 'sprinkler';
  } else if (last.kind === 'cart') {
    const third = prior.kind === 'cart';
    if ((!third || (row >= 45 && lanes.at(-3)?.kind !== 'cart')) && random() < difficulty * 0.95)
      lane.kind = 'cart';
  } else if (last.kind === 'water' && prior.kind !== 'water' && row >= 20 && random() < difficulty * 0.75) {
    lane.kind = 'water';
  }

  if (lane.kind === 'grass') {
    if (row <= 5 || random() < 0.64) lane.nectar = Math.floor(random() * 7) - 3;
  } else if (lane.kind === 'sprinkler') {
    lane.spacing = 4.8 - 2.2 * difficulty; // seconds per cycle
    lane.offset = row === 6 ? 0 : random() * lane.spacing;
  } else {
    const direction = lane.kind === last.kind ? -Math.sign(last.speed) : random() < 0.5 ? -1 : 1;
    if (lane.kind === 'cart') {
      lane.width = 1.25 + random() * 0.3;
      lane.speed = direction * (1.35 + random() * 0.6 + 2.05 * difficulty);
      lane.spacing = 7.5 - 2.25 * difficulty;
    } else {
      lane.width = 2.85 - 0.8 * difficulty;
      lane.speed = direction * (0.8 + random() * 0.25 + 0.95 * difficulty);
      lane.spacing = 4.4 - 0.3 * difficulty;
    }
    lane.offset = row === 2 ? -3 * direction : row === 4 ? -lane.speed : random() * lane.spacing;
  }
  return lane;
}

export function createRun(seed: number): Run {
  const lanes: Lane[] = [];
  for (let row = -behind; row <= ahead; row++) lanes.push(nextLane(seed, row, lanes));
  return {
    seed,
    lanes,
    time: 0,
    x: 0,
    row: 0,
    direction: 'up',
    hop: null,
    score: 0,
    nectar: 0,
    immunity: 0,
    loss: null,
  };
}

function laneAt(run: Run, row: number) {
  return run.lanes[row - run.lanes[0].row];
}

function origin(lane: Lane, time: number) {
  return (lane.offset + lane.speed * time) % lane.spacing;
}

export function centers(lane: Lane, time: number): number[] {
  if (lane.kind !== 'cart' && lane.kind !== 'water') return [];
  const first = origin(lane, time);
  const result = [];
  for (let i = Math.ceil((-15 - first) / lane.spacing); first + i * lane.spacing <= 15; i++)
    result.push(first + i * lane.spacing);
  return result;
}

export function jets(lane: Lane, time: number): 'off' | 'warning' | 'on' {
  if (lane.kind !== 'sprinkler') return 'off';
  const remaining = lane.spacing - ((time + lane.offset) % lane.spacing);
  return remaining <= 0.9 ? 'on' : remaining <= 1.8 ? 'warning' : 'off';
}

export function move(run: Run, direction: Direction) {
  if (run.loss) return;
  if (run.hop) {
    run.queued = direction;
    return;
  }
  run.direction = direction;
  const row = run.row + (direction === 'up' ? 1 : direction === 'down' ? -1 : 0);
  if (row < Math.max(0, run.score - 3)) return;
  const target = laneAt(run, row);
  let x = run.x + (direction === 'left' ? -1 : direction === 'right' ? 1 : 0);
  // While hopping along a raft, keep its momentum. Return to the grid on land.
  if (target.kind !== 'water') x = Math.round(x);
  else if (row === run.row) x += target.speed * HOP;
  if (Math.abs(x) >= edge + 0.5 || target.bushes.includes(x)) return;
  run.hop = { x, row, elapsed: 0 };
}

function distance(lane: Lane, x: number, time: number) {
  const dx = x - origin(lane, time);
  return Math.abs(dx - Math.round(dx / lane.spacing) * lane.spacing);
}

function check(run: Run) {
  const { hop, time } = run;
  const progress = hop ? hop.elapsed / HOP : 0;
  const x = hop ? run.x + (hop.x - run.x) * progress : run.x;
  const row = hop ? run.row + (hop.row - run.row) * progress : run.row;
  const lane = laneAt(run, Math.round(row));
  if (lane.kind === 'water') {
    if (hop) return;
    if (Math.abs(x) >= edge + 0.5) run.loss = 'drift';
    else if (distance(lane, x, time) > lane.width / 2) run.loss = 'water';
    return;
  }
  if (run.immunity > 0 || Math.abs(row - lane.row) > 0.32) return;
  const cart = lane.kind === 'cart' && distance(lane, x, time) < lane.width / 2 + 0.15;
  if (!cart && jets(lane, time) !== 'on') return;
  if (run.nectar === 3) {
    run.nectar = 0;
    run.immunity = 1.2;
  } else {
    run.loss = cart ? 'cart' : 'sprinkler';
  }
}

function land(run: Run) {
  const lane = laneAt(run, run.row);
  if (run.row > run.score) {
    run.score = run.row;
    run.lanes.shift();
    run.lanes.push(nextLane(run.seed, run.score + ahead, run.lanes));
  }
  if (lane.nectar === run.x && run.nectar < 3) {
    lane.nectar = null;
    run.nectar++;
  }
  const queued = run.queued;
  run.queued = undefined;
  if (queued) move(run, queued);
}

export function advance(run: Run, seconds: number) {
  if (!Number.isFinite(seconds)) return;
  // Small collision steps also split exactly at landings so a buffered hop
  // can never skip a water or traffic check, even on a slow frame.
  while (seconds > 0 && !run.loss) {
    const hop = run.hop;
    const dt = Math.min(seconds, 1 / 120, hop ? HOP - hop.elapsed : Infinity);
    seconds -= dt;
    run.time += dt;
    run.immunity = Math.max(0, run.immunity - dt);
    if (hop) {
      hop.elapsed += dt;
      if (hop.elapsed >= HOP - 1e-9) {
        run.x = hop.x;
        run.row = hop.row;
        run.hop = null;
      }
    } else {
      const lane = laneAt(run, run.row);
      if (lane.kind === 'water') run.x += lane.speed * dt;
    }
    check(run);
    if (hop && !run.hop && !run.loss) land(run);
  }
}
