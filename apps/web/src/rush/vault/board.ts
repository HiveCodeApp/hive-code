import { height, width, type Block, type Point } from './vaults';

export const body = 0.395;
export const orb = 0.096;
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const heading = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
export const angleDelta = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export function slide(p: Point, blocks: Block[], others: Point[]) {
  function separate(x: number, y: number, gap: number) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < gap && d > 0) {
      p.x += (p.x - x) * (gap / d - 1);
      p.y += (p.y - y) * (gap / d - 1);
    }
  }
  for (const other of others) if (p !== other) separate(other.x, other.y, body * 2);
  for (const b of blocks) {
    if (Math.abs(p.x - b.x) > 1 || Math.abs(p.y - b.y) > 1) continue;
    if (b.kind === 'o') separate(b.x, b.y, body + 0.42);
    else separate(clamp(p.x, b.x - 0.5, b.x + 0.5), clamp(p.y, b.y - 0.5, b.y + 0.5), body);
  }
  p.x = clamp(p.x, body, width - body);
  p.y = clamp(p.y, body, height - body);
}

// Sweep a disk against the rails and the expanded faces of each solid tile.
// The cursor preview, computer pilots and live orbs share the same contacts.
export function cast(blocks: Block[], p: Point, angle: number) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const xLimit = (dx > 0 ? width - orb - p.x : orb - p.x) / dx;
  const yLimit = (dy > 0 ? height - orb - p.y : orb - p.y) / dy;
  let rx = Math.abs(dx) < 1e-8 ? Infinity : xLimit;
  let ry = Math.abs(dy) < 1e-8 ? Infinity : yLimit;
  const r = 0.5 + orb;
  for (const block of blocks) {
    if (block.kind === 'o') continue;
    const x = block.x - p.x;
    const y = block.y - p.y;
    if ((dx > 0 ? x >= r : x <= -r) && Math.abs(dx) > 1e-8) {
      const t = (x - Math.sign(dx) * r) / dx;
      if (t < rx && Math.abs(y - t * dy) <= r) rx = t;
    }
    if ((dy > 0 ? y >= r : y <= -r) && Math.abs(dy) > 1e-8) {
      const t = (y - Math.sign(dy) * r) / dy;
      if (t < ry && Math.abs(x - t * dx) <= r) ry = t;
    }
  }
  const length = Math.min(rx, ry);
  const turn = Math.atan2(ry <= rx + 1e-7 ? -dy : dy, rx <= ry + 1e-7 ? -dx : dx);
  return { length, x: p.x + dx * length, y: p.y + dy * length, turn };
}

// A banker can play off a wooden block as well as a rail. Check the nearest
// face in each row and column, using the same contact points the player sees.
export function bankAim(blocks: Block[], from: Point, to: Point) {
  let best = Infinity;
  let aim: number | undefined;
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? width : height;
    for (let edge = 0; edge <= size; edge++) {
      const face = edge + Math.sign(from[axis] - edge) * orb;
      if ((from[axis] - face) * (to[axis] - face) <= 0) continue;
      const mirror = { ...to, [axis]: 2 * face - to[axis] };
      const length = distance(from, mirror);
      if (length >= best) continue;
      const angle = heading(from, mirror);
      const hit = cast(blocks, from, angle);
      if (hit.length < 0.95 || Math.abs(hit[axis] - face) > 1e-5) continue;
      if (Math.abs(angleDelta(hit.turn, heading(hit, to))) > 1e-5) continue;
      if (cast(blocks, hit, hit.turn).length < distance(hit, to)) continue;
      best = length;
      aim = angle;
    }
  }
  return aim;
}

// Shortest path on tile centers. Only used when a rover loses sight of a pilot.
export function waypoint(blocks: Block[], start: Point, goal: Point) {
  const cell = (p: Point) => Math.floor(p.y) * width + Math.floor(p.x);
  const from = cell(start);
  const to = cell(goal);
  const parent = new Int16Array(width * height).fill(-1);
  const queue = [to];
  parent[to] = to;
  for (const b of blocks) parent[cell(b)] = -2;
  for (let i = 0; i < queue.length && parent[from] === -1; i++) {
    const here = queue[i];
    for (const next of [here + 1, here - 1, here - width, here + width]) {
      if (parent[next] !== -1 || Math.abs((next % width) - (here % width)) > 1) continue;
      parent[next] = here;
      queue.push(next);
    }
  }
  const first = parent[from];
  if (first < 0 || from === to) return goal;
  return { x: (first % width) + 0.5, y: Math.floor(first / width) + 0.5 };
}
