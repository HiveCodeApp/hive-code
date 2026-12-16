import { terraces } from './terraces';
import { speedways } from './speedways';

// Simulation coordinates are metres, with +z forward and +y up.
export type Deck = {
  left: number;
  right: number;
  start: number;
  end: number;
  height: number;
  rise: number;
  slide: number;
  bend: number;
  bank: number;
  sweep?: number;
  ring?: { z: number; inner: number; outer: number };
  surface?: 'ice' | 'boost';
  danger?: [number, number];
  target?: { x: number; z: number };
  lip?: { x: number; z: number; dx: number; dz: number };
};
const deck = (
  left: number,
  right: number,
  start: number,
  end: number,
  height = 0,
  rise = 0,
  slide = 0,
  bend = 0,
  bank = 0,
): Deck => ({ left, right, start, end, height, rise, slide, bend, bank });
const angularSpeed = 1.25;
export const slidePeriod = (2 * Math.PI) / angularSpeed;
export function shift(d: Deck, time: number) {
  return d.slide * Math.sin(time * angularSpeed);
}
function slideSpeed(d: Deck, time: number) {
  return d.slide * angularSpeed * Math.cos(time * angularSpeed);
}
// Ease both the centre line and the raised shoulders to zero at the seams.
function profile(d: Deck, z: number) {
  return Math.sin((Math.PI * (z - d.start)) / (d.end - d.start)) ** 2;
}
export function bend(d: Deck, z: number) {
  const t = (z - d.start) / (d.end - d.start);
  return d.bend * profile(d, z) + (d.sweep ?? 0) * t * t * (3 - 2 * t);
}
export function contains(d: Deck, x: number, z: number) {
  if (z < d.start || z > d.end) return false;
  // Keep a rider exactly on the rim through floating-point roundoff.
  const epsilon = 1e-8;
  if (d.ring) {
    const r = Math.hypot(x, z - d.ring.z);
    return r >= d.ring.inner - epsilon && r <= d.ring.outer + epsilon;
  }
  const local = x - bend(d, z);
  return local >= d.left - epsilon && local <= d.right + epsilon;
}
export function elevation(d: Deck, z: number, localX: number) {
  const u = (2 * (localX - bend(d, z)) - d.left - d.right) / (d.right - d.left);
  return d.height + (d.rise * (z - d.start)) / (d.end - d.start) + d.bank * profile(d, z) * u * u;
}
export function slopeAt(d: Deck, z: number, x: number) {
  return {
    x: (elevation(d, z, x + 0.01) - elevation(d, z, x - 0.01)) / 0.02,
    z: (elevation(d, z + 0.01, x) - elevation(d, z - 0.01, x)) / 0.02,
  };
}
function route(
  name: string,
  limit: number,
  decks: Deck[],
  trail: [number, number][],
  colors: [string, string],
  hint = 'Tilt or drag to reach the green gate',
  group: 'Classic' | 'Precision drops' | 'Speedway' | 'Glacier' | 'Hazards' = 'Classic',
) {
  const last = decks.at(-1)!;
  const goal = { x: (last.left + last.right) / 2, z: last.end - 3, y: last.height, halfWidth: 1.8 };
  const precision = group === 'Precision drops';
  let ceiling = Infinity;
  const tokens = trail.map(([base, z]) => {
    const floor = decks.find(
      (d) => d.height <= ceiling && z >= d.start && z <= d.end && base >= d.left && base <= d.right,
    )!;
    if (precision) ceiling = floor.height;
    const x = base + bend(floor, z);
    return { x, z, y: elevation(floor, z, x), floor };
  });
  const bottom = Math.min(...decks.map((d) => d.height + Math.min(0, d.rise)));
  return { name, limit, decks, tokens, goal, colors, hint, group, precision, bottom };
}

function tower({ name, colors, hint, slabs, trail }: (typeof terraces)[number]) {
  const decks = slabs.map(([left, right, start, end, height, feature]) => {
    const d = deck(left, right, start, end, height);
    if (feature === 'ice') d.surface = 'ice';
    else if (feature === 'ring') d.ring = { z: (start + end) / 2, inner: right - 4, outer: right };
    else if (Array.isArray(feature)) d.danger = feature;
    else if (feature) {
      d.bend = feature.bow ?? 0;
      d.sweep = feature.sweep;
    }
    return d;
  });
  const course = route(name, 60 + trail.length * 2, decks, trail, colors, hint, 'Precision drops');
  for (const [i, gem] of course.tokens.entries()) {
    const prior = course.tokens[i - 1];
    if (!prior || prior.y === gem.y) continue;
    const dx = Math.sign(gem.x - prior.x),
      dz = Math.sign(gem.z - prior.z);
    prior.floor.lip = { x: prior.x, z: prior.z, dx, dz };
    gem.floor.target = { x: gem.x, z: gem.z };
  }
  return course;
}

function speedway({ name, colors, hint, pieces }: (typeof speedways)[number], index: number) {
  const decks = [deck(-2, 2, -3, 6)];
  const trail: [number, number][] = [[0, 4]];
  let x = 0,
    y = 0,
    z = 6;
  for (const [index, piece] of pieces.entries()) {
    const { length, width, rise = 0, to = x, gap = 0, danger, surface } = piece;
    z += gap;
    if (gap) y -= 1;
    const d = deck(x - width / 2, x + width / 2, z, z + length, y, rise);
    d.sweep = to - x;
    d.bank = d.sweep ? width * 0.21 : 0;
    d.surface = surface;
    if (danger) d.danger = [x + danger[0], x + danger[1]];
    decks.push(d);
    // Keep gems in the clear lanes. Ease across the neutral space between gates.
    const from = piece.line ?? pieces[index - 1]?.line ?? 0;
    const toward = piece.line ?? pieces[index + 1]?.line ?? 0;
    const count = Math.ceil(length / 5);
    for (let j = 0; j < count; j++) {
      const t = (j + 0.5) / count;
      trail.push([x + from + (toward - from) * t, z + length * t]);
    }
    x = to;
    y += rise;
    z += length;
  }
  decks.push(deck(x - 2, x + 2, z, z + 9, y));
  return route(
    name,
    30 + 5 * Math.ceil(z / 10),
    decks,
    trail,
    colors,
    hint,
    index < 6 ? 'Speedway' : index < 12 ? 'Glacier' : 'Hazards',
  );
}

export const routes = [
  route(
    'Cold Start',
    45,
    [
      deck(-5, 5, -4, 7),
      deck(-3, 3, 7, 15, 0, 0, 0, -0.95, 0.68),
      deck(-4, 11, 15, 23),
      deck(4, 10, 23, 34, 0, 1.4, 0, 1.8, 1.12),
      deck(2, 12, 34, 43, 1.4),
    ],
    [
      [0, 5],
      [0, 10],
      [0, 15],
      [3, 19],
      [7, 19],
      [7, 25],
      [7, 30],
      [7, 35],
      [-3, 21],
    ],
    ['#53ba56', '#80d757'],
  ),
  route(
    'Branch Point',
    50,
    [
      deck(-5, 5, -4, 7),
      deck(-10, 6, 7, 14),
      deck(-9, -4, 14, 27, 0, -2, 0, -2, 1),
      deck(3, 5.8, 14, 27, 0, -2, 0, 1.1, 0.32),
      deck(-10, 7, 27, 34, -2),
      deck(-3, 1, 34, 42, -2),
      deck(-6, 4, 42, 51, -2),
    ],
    [
      [0, 5],
      [-3, 10],
      [-6.5, 14],
      [-6.5, 20],
      [-6.5, 26],
      [-5, 30],
      [-1, 31],
      [-1, 38],
      [-1, 43],
      [4.4, 16],
      [4.4, 19],
      [4.4, 22],
      [4.4, 25],
    ],
    ['#38bcad', '#72dcbb'],
  ),
  route(
    'Stack Trace',
    55,
    [
      deck(-5, 5, -4, 6),
      deck(-2, 2, 6, 15, 0, 1, 0, 1, 0.72),
      deck(-3, 11, 15, 21, 1),
      deck(6, 10, 21, 29, 1, -2, 0, 1, 0.8),
      deck(-9, 11, 29, 35, -1),
      deck(-8, -4.5, 35, 46, -1),
      deck(-11, -1.5, 46, 55, -1),
    ],
    [
      [0, 5],
      [0, 10],
      [0, 16],
      [4, 18],
      [8, 18],
      [8, 24],
      [8, 30],
      [4, 32],
      [0, 32],
      [-6, 32],
      [-6, 38],
      [-6, 43],
      [-6, 48],
    ],
    ['#679de2', '#92c2fb'],
  ),
  route(
    'Load Balancer',
    60,
    [
      deck(-5, 5, -4, 7),
      deck(-2.2, 2.2, 7, 17, 0, 0, 2.7),
      deck(-9, 5, 17, 24),
      deck(-8, -4.4, 24, 33, 0, 0, 0, -1.25, 0.52),
      deck(-9, 6, 33, 39),
      deck(-1, 3, 39, 48, 0, 0, -3),
      deck(-4, 6, 48, 57),
    ],
    [
      [0, 5],
      [0, 10],
      [0, 14],
      [0, 20],
      [-5, 20],
      [-6, 25],
      [-6, 30],
      [-6, 36],
      [0, 36],
      [1, 42],
      [1, 46],
      [1, 50],
    ],
    ['#2fb799', '#63d2ae'],
  ),
  route(
    'Recursion',
    65,
    [
      deck(-5, 5, -4, 6),
      deck(-11, 3, 6, 11),
      deck(-10, -7, 11, 23, 0, 1),
      deck(-11, 2, 23, 28, 1),
      deck(-1.5, 1.5, 17, 23, 1),
      deck(-2, 11, 12, 17, 1),
      deck(7, 10, 17, 34, 1, -2, 0, 2.5, 0.62),
      deck(4, 13, 34, 43, -1),
    ],
    [
      [0, 4],
      [-2, 8],
      [-8.5, 8],
      [-8.5, 14],
      [-8.5, 20],
      [-8, 25],
      [-4, 25],
      [0, 25],
      [0, 20],
      [0, 14],
      [4, 14],
      [8.5, 14],
      [8.5, 21],
      [8.5, 28],
      [8.5, 35],
    ],
    ['#c57ade', '#ed9fdb'],
  ),
  route(
    'Merge Queue',
    75,
    [
      deck(-5, 5, -4, 6),
      deck(-1.5, 1.5, 6, 14, 0, 0, 0, -1, 0.48),
      deck(-11, 3, 14, 19),
      deck(-8, -4.6, 19, 28, 0, 0, 2.6),
      deck(-10.6, 9, 28, 33),
      deck(5.5, 8, 33, 42, 0, 1),
      deck(-5, 9, 42, 47, 1),
      deck(-2, 1, 47, 56, 1, 0, -2.8),
      deck(-5, 4, 56, 65, 1),
    ],
    [
      [0, 5],
      [0, 10],
      [0, 16],
      [-6, 16],
      [-6.3, 22],
      [-6.3, 26],
      [-6, 30],
      [0, 30],
      [6.75, 30],
      [6.75, 36],
      [6.75, 43],
      [4, 44],
      [-0.5, 44],
      [-0.5, 50],
      [-0.5, 54],
      [-0.5, 59],
    ],
    ['#677ee8', '#8ba5ff'],
  ),
  ...terraces.map(tower),
  ...speedways.map(speedway),
];
export const radius = 0.8;
// A level launch covers ~20% more ground before touchdown. Keep ramp
// launches on their tuned arc so boost pads still hit their landing decks.
const gravity = 26;
const dropGravity = 18;
export const deckDepth = 0.61;
export class Run {
  x = 0;
  y = radius;
  z = 0;
  vx = 0;
  vz = 0;
  vy = 0;
  tiltX = 0;
  tiltZ = 0;
  elapsed = 0;
  falls = 0;
  hitTile = false;
  private fallFrom = 0;
  private flightGravity = gravity;
  taken = new Set<number>();
  phase: 'ready' | 'rolling' | 'falling' | 'timeout' | 'finished' = 'ready';
  route;
  floor: Deck | undefined;
  private launchDeck: Deck | undefined;
  constructor(public level = 0) {
    this.route = routes[level];
    this.floor = this.route.decks[0];
  }
  get remaining() {
    return Math.max(0, this.route.limit - this.elapsed);
  }
  step(dt: number, side: number, forward: number, brake: boolean) {
    if (this.phase === 'finished' || this.phase === 'timeout') return;
    if (this.phase === 'ready') {
      if (!side && !forward) return;
      this.phase = 'rolling';
    }
    const startTime = this.elapsed;
    this.elapsed += dt;
    if (this.phase === 'falling') {
      this.vy -= this.flightGravity * dt;
      this.y += this.vy * dt;
      this.x += this.vx * dt;
      this.z += this.vz * dt;
      if (this.y < this.fallFrom - 9) {
        const falls = this.falls;
        Object.assign(this, new Run(this.level));
        this.falls = falls;
      }
      return;
    }
    if (!this.remaining) {
      this.phase = 'timeout';
      return;
    }
    // Ease digital input into a bounded two-axis tilt. Reverse tilt counters momentum.
    const magnitude = Math.max(1, Math.hypot(side, forward));
    const response = 1 - Math.exp(-11 * dt);
    this.tiltX += ((brake ? 0 : side / magnitude) - this.tiltX) * response;
    this.tiltZ += ((brake ? 0 : forward / magnitude) - this.tiltZ) * response;
    const previousZ = this.z;
    const previousFloor = this.floor;
    if (this.floor) this.roll(this.floor, startTime, dt, brake);
    else this.fly(startTime, dt, brake);
    if (!this.floor) {
      // A lower deck can still catch the ball until its entire sphere is below the course.
      if (this.y + radius < this.route.bottom) {
        this.fallFrom = this.route.bottom;
        this.phase = 'falling';
        this.falls++;
      }
      return;
    }
    const { danger, surface } = this.floor;
    if (danger && this.x >= danger[0] && this.x <= danger[1]) {
      this.hitTile = true;
      this.fallFrom = this.floor.height;
      this.phase = 'falling';
      this.floor = undefined;
      this.falls++;
      return;
    }
    if (surface === 'ice' && previousFloor?.surface !== 'ice') {
      this.vx *= 0.72;
      this.vz *= 0.72;
    }
    if (surface === 'boost' && previousFloor !== this.floor && this.vz > 0 && !brake) {
      this.vz = Math.max(16, this.vz);
    }
    this.route.tokens.forEach(({ x, z, floor }, i) => {
      if (this.route.precision && this.floor!.height !== floor.height) return;
      if ((x + shift(floor, this.elapsed) - this.x) ** 2 + (z - this.z) ** 2 < 1.1 ** 2) this.taken.add(i);
    });
    const g = this.route.goal;
    if (
      this.floor === this.route.decks.at(-1) &&
      previousZ < g.z &&
      this.z >= g.z &&
      Math.abs(this.x - g.x) <= g.halfWidth
    ) {
      this.phase = 'finished';
      this.vx = this.vz = 0;
    }
  }
  private roll(floor: Deck, startTime: number, dt: number, brake: boolean) {
    const slope = slopeAt(floor, this.z, this.x - shift(floor, startTime));
    const icy = floor.surface === 'ice';
    const grip = icy ? 4.5 : 12;
    const drag = Math.exp(-(icy ? (brake ? 1.8 : 0.26) : brake ? 4.8 : 0.84) * dt);
    this.vx = (this.vx + (grip * this.tiltX - 16 * slope.x) * dt) * drag;
    this.vz = (this.vz + (grip * this.tiltZ - 16 * slope.z) * dt) * drag;
    const previousZ = this.z;
    this.z += this.vz * dt;
    // Split lateral carry at the seam. A rider leaves the old deck at its
    // crossing position and follows the new one for the rest of this step.
    const seam = Math.max(floor.start, Math.min(floor.end, this.z));
    const transfer = seam === this.z || !this.vz ? this.elapsed : startTime + (seam - previousZ) / this.vz;
    this.x += this.vx * dt + shift(floor, transfer) - shift(floor, startTime);
    const supports = (d: Deck) => {
      const local = this.x - shift(d, transfer);
      return contains(d, local, this.z) && Math.abs(elevation(d, this.z, local) + radius - this.y) < 0.24;
    };
    // Both decks include their shared edge. Waiting there must not switch
    // the supporting floor just because another deck appears first.
    this.floor = supports(floor) ? floor : this.route.decks.find(supports);
    if (!this.floor) {
      // Ground velocity is deck-relative. Launch along its tangent in world space.
      this.launchDeck = floor;
      this.vy = slope.z * this.vz + slope.x * this.vx;
      this.flightGravity = floor.rise || floor.bank ? gravity : dropGravity;
      this.vx += slideSpeed(floor, transfer);
      return;
    }
    this.x += shift(this.floor, this.elapsed) - shift(this.floor, transfer);
    this.y = elevation(this.floor, this.z, this.x - shift(this.floor, this.elapsed)) + radius;
  }
  private fly(startTime: number, dt: number, brake: boolean) {
    // Limit penetration so a fast grazing hit retains the angle of first contact.
    const steps = Math.max(1, Math.ceil((Math.hypot(this.vx, this.vy, this.vz) * dt) / (radius / 12)));
    const h = dt / steps;
    for (let i = 1; i <= steps; i++) {
      const time = startTime + i * h;
      this.x += this.vx * h;
      this.z += this.vz * h;
      this.y += (this.vy - (this.flightGravity * h) / 2) * h;
      this.vy -= this.flightGravity * h;
      for (const d of this.route.decks) {
        let z = Math.max(d.start, Math.min(d.end, this.z));
        const local = this.x - shift(d, time);
        const centre = bend(d, z);
        let x = Math.max(d.left + centre, Math.min(d.right + centre, local));
        if (d.ring && !contains(d, local, this.z)) {
          const { inner, outer, z: centreZ } = d.ring;
          const distance = Math.hypot(local, this.z - centreZ);
          if (!distance) continue;
          const scale = Math.max(inner, Math.min(outer, distance)) / distance;
          x = local * scale;
          z = centreZ + (this.z - centreZ) * scale;
        }
        const dx = local - x,
          dz = this.z - z;
        // Clear the takeoff rim before it can catch us again. Otherwise a gap
        // narrower than the ball can pin it between the two facing edges.
        if (dx * dx + dz * dz >= radius * radius) {
          if (d === this.launchDeck) this.launchDeck = undefined;
          continue;
        }
        const top = elevation(d, z, x);
        const dy = this.y - top;
        if (d === this.launchDeck) {
          // A jump above the surface can still land back on the same bank.
          if (dy > radius) this.launchDeck = undefined;
          continue;
        }
        if (dy > radius || dy < -deckDepth - radius) continue;
        const carry = slideSpeed(d, time);
        if (!dx && !dz) {
          if (dy <= 0) continue;
          const slope = slopeAt(d, z, x);
          if (this.vy > slope.x * (this.vx - carry) + slope.z * this.vz) continue;
          this.floor = d;
          this.launchDeck = undefined;
          this.vx -= carry;
          this.vy = 0;
          this.y = top + radius;
          if (i < steps) this.roll(d, time, (steps - i) * h, brake);
          return;
        }
        // Closest point on the lip or vertical face. Keep tangential momentum:
        // an upper hit converts inward speed into lift, a low hit kicks down.
        const vertical = dy > 0 ? dy : Math.min(0, dy + deckDepth);
        const distance = Math.hypot(dx, vertical, dz);
        if (distance >= radius) continue;
        const nx = dx / distance,
          ny = vertical / distance,
          nz = dz / distance;
        const closing = -((this.vx - carry) * nx + this.vy * ny + this.vz * nz);
        if (closing <= 0) continue;
        this.x += nx * (radius - distance);
        this.y += ny * (radius - distance);
        this.z += nz * (radius - distance);
        const impulse = closing * (ny > 0 ? 1 : 1.05);
        this.vx += impulse * nx;
        this.vy += impulse * ny;
        this.vz += impulse * nz;
        if (ny === 0) this.vy -= closing * 0.35;
      }
    }
  }
}
export const formatTime = (seconds: number) =>
  Math.floor(seconds / 60) +
  ':' +
  String(Math.floor(seconds) % 60).padStart(2, '0') +
  '.' +
  (Math.floor(seconds * 10) % 10);
