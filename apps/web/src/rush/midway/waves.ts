import type { Crater, Stage, Target } from './tour';

const points = [200, 300, 500];
const balloonPoints = [100, 200, 100, 300, 200, 500, 100];
const paintOrder = [0, 1, 2, 3, 4, 6];
const travelTime = (t: number) => t + t ** 2 * 0.0125;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

// The back trestle approaches from the left. The front one recedes to the
// right. Project both the runner and its board through the same perspective.
export function rails({ width: w, height: h }: Stage) {
  const inset = Math.min(w * 0.24, 202);
  const floor = h - 192;
  return [
    { left: inset, right: w - inset, y: floor * 0.54, drop: floor * 0.08, near: 0.78, far: 1, thickness: 17 },
    { left: 0, right: w, y: floor, drop: -floor * 0.115, near: 1, far: 0.68, thickness: 25 },
  ];
}

export function lookouts({ width: w, height: h }: Stage) {
  const r = Math.min(32, w * 0.058);
  return [
    { x: Math.min(112, w * 0.111), y: 116 + r * 2.65, radius: r, mesa: true },
    { x: w - Math.min(104, w * 0.113), y: h * 0.364, radius: r * 1.12, mesa: false },
  ];
}
// Pass numbers come from absolute travel, so frames can be skipped without
// spawning duplicates. Each lane has its own IDs, even across a resize.
function* passes(travel: number, spacing: number, length: number) {
  const head = Math.floor(travel / spacing);
  for (let i = head; i >= 0; i--) {
    const offset = travel - i * spacing;
    if (offset > length) break;
    yield { i, offset };
  }
}

function balloons({ width, height }: Stage, time: number, reduced: boolean, rushAge: number, out: Target[]) {
  const lanes = Math.max(2, Math.min(6, Math.round(width / 265)));
  const span = width / lanes;
  const size = Math.min(45, span * 0.158);
  const spacing = size * 6.15;
  for (let lane = 0; lane < lanes; lane++) {
    const speed = 108 + ((lane * 17) % 38);
    const start = height + spacing * (1 + ((lane * 0.61) % 1));
    for (const { i, offset } of passes(start + speed * time, spacing, height + size * 3)) {
      const code = i * 7 + lane * 13;
      const id = lane * 1000 + i * 4;
      const y = height + size - offset;
      const gust = reduced ? 0 : Math.sin(time * 1.35 + y / 108);
      const x = span * (lane + 0.5 + gust * 0.18 + Math.sin(code + time) * 0.065);
      const depth = 0.18 + (code % 5) * 0.12 + 0.28 * clamp(y / height);
      const r = size * (0.77 + depth * 0.23);
      // Only promote new bouquets. A target in flight never changes value.
      const fresh = offset < speed * rushAge;
      const star = code % 3 === 0 || (fresh && code % 2 === 0);
      const count = code % 4 === 0 ? 4 : 3;
      for (let j = 0; j < count; j++) {
        const side = j === 1 ? -1 : j === 2 ? 1 : 0;
        const kind = j === 0 && star ? 5 : paintOrder[(code + j * 5) % paintOrder.length];
        const cx = x + r * (1.21 * side + (j === 0 ? 0.48 * gust : 0));
        const cy = y + r * (j === 0 ? -1.45 : j === 3 ? 2.5 : 0.5 + side * 0.26);
        const lower = height - 88 - 40 * clamp((cx / width - 0.7) * 8);
        const opacity = clamp(Math.min(cy - 92, lower - cy) / r);
        if (!opacity) continue;
        out.push({
          id: id + j,
          x: cx,
          y: cy,
          depth,
          kind,
          opacity,
          value: balloonPoints[kind],
          radius: r * (kind === 5 ? 0.84 : 1),
        });
      }
    }
  }
}

function ducks(stage: Stage, time: number, reduced: boolean, rushAge: number, out: Target[]) {
  const w = stage.width;
  rails(stage).forEach((track, row) => {
    const span = track.right - track.left;
    const size = row ? Math.min(46, (stage.height - 200) * 0.108, w * 0.084) : Math.min(34, span * 0.098);
    const step = Math.max(size * 3.34, span / 6.3);
    const speed = Math.min(253, 86 + span * 0.21) - row * 36;
    const stride = step * 3.73;
    const start = span + stride * (1 + row * 0.37);
    const roll = reduced ? 0 : step * 0.13 * Math.sin(time * 2.3 + row);
    const travel = start + speed * time + roll;
    for (const { i, offset } of passes(travel, stride, span + step * 4)) {
      const fresh = rushAge > 0 && offset < speed * rushAge + roll;
      for (let j = 0; j < 3; j++) {
        const id = 10000 + row * 1000 + i * 3 + j;
        const lead = (offset - (j + 0.5) * step) / span;
        const u = row ? 1 - lead : lead;
        if (u <= 0 || u >= 1) continue;
        const projected = (u * track.near) / ((1 - u) * track.far + u * track.near);
        const radius = size * (track.near + projected * (track.far - track.near));
        const x = track.left + projected * span;
        const rail = track.y + track.drop * projected;
        const edge = clamp(Math.min(x - track.left, track.right - x) / radius);
        const kind = fresh && j === 0 ? 2 : (i + j + row) % 3;
        const gate = 0.32 + (i % 3) * 0.16;
        const dip = i % 3 === j ? clamp(1.55 - (Math.abs(projected - gate) * span) / (radius * 1.3)) : 0;
        const opacity = edge * (1 - dip);
        if (!opacity) continue;
        out.push({
          id,
          x,
          depth: row,
          kind,
          opacity,
          radius,
          clipY: rail,
          value: points[kind],
          y: rail - radius * 1.14 + radius * 2.5 * (1 - opacity) ** 2,
        });
      }
    }
  });
  lookouts(stage).forEach(({ x, y, radius }, side) => {
    const clock = time + 0.83 + side * 1.82;
    const i = Math.floor(clock / 3.75);
    const age = clock - i * 3.75;
    const lift = clamp(Math.min(age, 3.24 - age) / 0.38);
    if (!lift) return;
    out.push({
      id: 60000 + side * 1000 + i,
      prop: 'lookout',
      value: 1000,
      kind: 2,
      depth: 0.5,
      x: x + (reduced ? 0 : radius * 0.36 * Math.sin(age * 3.4)),
      y: y - radius * 1.1 + (reduced ? 0 : radius * 3 * (1 - lift) ** 2),
      radius,
      opacity: lift,
      clipY: y,
    });
  });
}

function saucers({ width, height }: Stage, time: number, reduced: boolean, out: Target[]) {
  const rows = height >= 670 ? 3 : 2;
  const band = (height - 252) / rows;
  const step = width / (width < 680 ? 2.6 : 4.3);
  const size = Math.min(50, step * 0.3, band * 0.26);
  for (let row = 0; row < rows; row++) {
    const speed = Math.min(232, 82 + width * 0.137) * (1 - row * 0.13);
    const travel = width + step * (1.7 + row * 0.32) + time * speed;
    for (const { i, offset } of passes(travel, step, width + step * 2)) {
      const u = (offset - step) / width;
      const phase = u * Math.PI * 2.3 + row * 1.75 + Math.floor(i / 3) * 2;
      const depth = 0.5 - 0.5 * Math.cos(phase);
      const sway = reduced ? 0 : Math.sin(phase * 1.5) * step * 0.12;
      const x = (row % 2 ? u : 1 - u) * width + sway;
      const y = 86 + band * (row + 0.5 + Math.sin(phase) * (reduced ? 0.17 : 0.28));
      const end = row === rows - 1 ? width * 0.92 : width;
      const opacity = clamp(Math.min(x, end - x) / size);
      if (!opacity) continue;
      const kind = (i + row) % 3;
      out.push({
        id: 20000 + row * 1000 + i,
        x,
        y,
        depth,
        kind,
        opacity,
        radius: size * (0.69 + depth * 0.31),
        value: points[kind],
      });
    }
  }
}

// One seed per tour. Re-sampling the same instant for a late projectile or
// after a resize must give the same pop-ups, including their identities.
function variation(seed: number, i: number) {
  const n = Math.sin(seed * 437 + i * 51.7) * 17351.8;
  return n - Math.floor(n);
}

function bandits({ width, height }: Stage, time: number, reduced: boolean, seed: number, out: Target[]) {
  const slots = width > 760 ? 2 : 1;
  for (let lane = 0; lane < slots; lane++) {
    const clock = time + 0.86 + lane * 1.25;
    const i = Math.floor(clock / 2.35);
    const id = 30000 + lane * 1000 + i;
    const age = clock - i * 2.35 - variation(seed, id) * 0.42;
    const lift = clamp(Math.min(age, 2.04 - age) / 0.36);
    if (!lift) continue;
    const radius = 45 + variation(seed, id + 71) * 8;
    const drift = reduced ? 0 : 0.165 * Math.sin(age * 3.1 + id);
    const slot = 0.32 + variation(seed, id + 29) * 0.36 + drift;
    const x = width * (0.04 + (0.79 * (lane + slot)) / slots);
    out.push({
      id,
      prop: 'bandit',
      x,
      kind: 0,
      radius,
      depth: 2,
      value: 700,
      clipY: height - 50,
      opacity: lift,
      y: height - 104 + (reduced ? 0 : 156 * (1 - lift) ** 2 + Math.sin(age * 7) * 8),
    });
  }
}

// The holes belong to the terrain. A catch or a new wave never moves them.
export function craters({ width, height }: Stage): Crater[] {
  const size = Math.min(38, width / 15.7);
  return [0, 1, 2].map((lane) => {
    // Give the King a wider opening without moving the three craters between waves.
    const radius = size * (lane === 1 ? 1.24 : 1);
    return {
      lane,
      x: width * (0.47 + (lane - 1) * 0.275),
      y: height - (lane === 1 ? 100 : lane === 0 ? 111 : 102),
      radius,
      halfWidth: radius * 1.16,
      lip: radius * 0.36,
    };
  });
}

function spaceToys(stage: Stage, time: number, reduced: boolean, seed: number, out: Target[]) {
  const holes = craters(stage);
  const radius = holes[0].radius;
  for (const hole of holes) {
    const { lane } = hole;
    const clock = time + 1 + lane * 1.43;
    const i = Math.floor(clock / 3.3);
    const id = 40000 + lane * 1000 + i;
    const age = clock - i * 3.3 - variation(seed, id) * 0.38;
    const lift = clamp(Math.min(age, 2.83 - age) / 0.52);
    if (!lift) continue;
    // Lean around the mouth of the hole. Sliding the whole sprite sideways
    // lets the bottom of the neck drift across the rocks.
    const lean = reduced ? 0 : 0.23 * lift ** 2 * Math.sin(age * 4 + lane);
    const rise = radius * (reduced ? 1.8 : (2.16 + 0.27 * Math.sin(age * 6)) * lift - 1.32 * (1 - lift));
    out.push({
      id,
      prop: 'worm',
      hole,
      lean,
      depth: 2,
      kind: 0,
      value: 600,
      radius,
      opacity: clamp((lift - 0.12) * 2.6),
      x: hole.x + rise * Math.tan(lean),
      y: hole.y - rise,
    });
  }

  rockets(stage, time, reduced, out);
}

// A pad signals, raises a fresh rocket through its hatch, then fires. The
// same clock drives the beacon, the visible deck and the scoring trajectory.
export function launchPads({ width, height }: Stage, time: number) {
  const size = Math.min(117, width * 0.18);
  return [0, 1].map((side) => {
    const period = 3.95;
    const clock = time + 1.47 + (side * period) / 2;
    const i = Math.floor(clock / period);
    const age = clock - i * period;
    const direction = side ? -1 : 1;
    return {
      id: 50000 + side * 1000 + i,
      direction,
      age,
      size,
      x: side ? width - size * 1.04 : size * 1.04,
      y: height * (side ? 0.615 : 0.675) - size * 0.56,
      signal: clamp(Math.min(age, 1.48 - age) / 0.28),
    };
  });
}

function rockets(stage: Stage, time: number, reduced: boolean, out: Target[]) {
  for (const pad of launchPads(stage, time)) {
    const { id, direction, age, x, y, size } = pad;
    const lift = clamp((age - 0.36) / 0.72);
    const t = clamp((age - 1.12) / 2.06);
    if (!lift || t === 1) continue;
    const radius = size * 0.318 * (1 - 0.31 * t);
    const climb = reduced ? t : t * (0.55 + 0.45 * t);
    const travel = Math.min(stage.width * 0.32, 290);
    out.push({
      id,
      prop: 'rocket',
      kind: 0,
      value: 900,
      radius,
      depth: 1.5,
      x: x + direction * travel * climb ** 1.5,
      y: y + size * (0.4 - 0.93 * lift) - (y - size * 0.53 - 78) * climb,
      clipY: y + size * 0.06,
      opacity: clamp(Math.min(lift - 0.37, 1 - t) * 5),
    });
  }
}

export type Bonus = { start: number; end: number; caught?: boolean };
const cartSpacing = 0.6;
const ticketSpacing = 0.42;

export function bonusWave(round: number, impact: number, reduced: boolean, last?: Bonus): Bonus {
  if (round === 2) return { start: impact, end: impact + 4.8 };
  if (round === 1) {
    // Leave room on the track for all three carts in the previous train.
    const start = last ? Math.max(impact, last.start + cartSpacing * 3) : impact;
    return { start, end: start + cartSpacing * 2 + (reduced ? 2.8 : 2.35) };
  }
  return { start: impact, end: impact + ticketSpacing * 2 + (reduced ? 3.3 : 2.5) };
}

// Give the worms time to disappear before the King uses the same opening.
const handover = 0.14;

function octopus(
  { width, height }: Stage,
  age: number,
  remaining: number,
  reduced: boolean,
  index: number,
  out: Target[],
) {
  const radius = Math.min(41, width * 0.072);
  const lift = clamp((Math.min(age, remaining) - handover) / 0.26);
  if (!lift) return;
  const beat = reduced ? 0 : age;
  const nest = craters({ width, height })[1];
  const rise = reduced ? 1 : clamp(lift * 1.55);
  const base = {
    x: nest.x + nest.radius * 0.06 * Math.sin(beat * 2),
    y: nest.y + nest.radius * (1.65 * (1 - rise) ** 2 - rise * (0.72 + 0.045 * Math.sin(beat * 5))),
  };
  // Fade traffic behind the King, leaving the top and sides in play.
  for (const item of out) {
    const dx = Math.abs(item.x - base.x) / radius;
    const dy = (base.y - item.y) / radius;
    const sides = Math.max(dx - 5.2, dy - 3.6);
    const crown = Math.max(dx - 2, dy - 6);
    const outside = Math.min(sides, crown) - item.radius / radius;
    item.opacity *= 1 - lift * (1 - clamp(outside));
  }
  for (let n = 0; n < 3; n++) {
    const side = n - 1;
    const reach = reduced ? 1 : 0.42 + 0.58 * lift;
    out.push({
      id: -1 - index * 3 - n,
      prop: 'arm',
      hole: nest,
      base,
      kind: n,
      radius,
      opacity: lift,
      depth: 3,
      x: base.x + radius * reach * (side * 3.72 + 0.54 * Math.sin(beat * 4 + n * 2)),
      y: base.y - radius * reach * (4.5 - Math.abs(side) * 2.3 + 0.6 * Math.sin(beat * 5 + n * 4)),
      value: 1000 + n * 500,
    });
  }
}

export function waveTime(elapsed: number, rushTime: number) {
  // Integrate speed so the acceleration into the last five seconds never jumps.
  return travelTime(elapsed) + Math.max(0, elapsed - rushTime) ** 2 * 0.02;
}

export function waves(
  stage: Stage,
  round: number,
  elapsed: number,
  reduced: boolean,
  rushTime: number,
  seed: number,
  bonuses: Bonus[],
): Target[] {
  const time = waveTime(elapsed, rushTime);
  const rushAge = Math.max(0, time - travelTime(rushTime));
  const targets: Target[] = [];
  if (round === 0) balloons(stage, time, reduced, rushAge, targets);
  else if (round === 1) {
    ducks(stage, time, reduced, rushAge, targets);
    bandits(stage, time, reduced, seed, targets);
  } else {
    saucers(stage, time, reduced, targets);
    for (const pad of launchPads(stage, time)) {
      for (const saucer of targets) {
        const dx = Math.abs(saucer.x - pad.x) / pad.size;
        const dy = (saucer.y - pad.y) / pad.size;
        const top = -0.48 - pad.signal * 0.5;
        saucer.opacity *= clamp(Math.max(dx - 0.62, top - dy, dy - 0.68) * 2.75);
      }
    }
    spaceToys(stage, time, reduced, seed, targets);
  }
  const { width, height } = stage;
  bonuses.forEach(({ start, end, caught }, index) => {
    const age = elapsed - start;
    if (age < 0 || age >= end - start) return;
    if (round > 0) {
      // Retract the foreground toys to make space for the bonus.
      const fade = clamp(Math.min(age, end - elapsed) / (round === 2 ? handover : 0.26));
      for (const item of targets) {
        if (item.prop === 'bandit' || item.prop === 'worm') item.opacity *= 1 - fade;
      }
    }
    if (round === 2) {
      if (!caught) octopus(stage, age, end - elapsed, reduced, index, targets);
      return;
    }
    for (let n = 0; n < 3; n++) {
      const cart = round === 1;
      const delay = cart ? cartSpacing : ticketSpacing;
      const t = (age - n * delay) / (end - start - 2 * delay);
      if (t < 0 || t >= 1) continue;
      const radius = cart ? Math.min(53, width * 0.088) : Math.min(38, width * 0.059);
      const x = ((cart ? width * 0.87 : width) + radius * 2) * t - radius;
      targets.push({
        id: -1 - index * 3 - n,
        prop: cart ? 'cart' : 'ticket',
        kind: n,
        value: 1000 + n * 500,
        depth: 3,
        x: !cart && index % 2 ? width - x : x,
        y: cart
          ? height - 51 - radius
          : 135 + (height - 285) * (0.2 + n * 0.29 + (reduced ? 0 : 0.14 * Math.sin(t * 8 + n))),
        radius,
        opacity: cart
          ? clamp(Math.min(x, width * 0.87 - x) / radius)
          : reduced
            ? 1
            : Math.min(1, t * 12, (1 - t) * 12),
      });
    }
  });
  return targets.filter((t) => t.opacity > 0).sort((a, b) => a.depth - b.depth);
}
