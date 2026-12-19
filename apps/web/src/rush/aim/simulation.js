import { Motion } from './movement.js';
import { defaultYaw, minYaw, maxYaw } from './mouse.js';

export const carbonGrid = 4;
const TAU = Math.PI * 2,
  RAD = Math.PI / 180;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const radius = [
  0.55, 0.53, 0.52, 0.205, 0.5, 0.55, 0.41, 0.3, 0.45, 0.46, 0.48, 0.265, 0.55, 0.46, 0.49, 0.52, 0.48, 0.5,
  0.51, 0.48, 0.49, 0.43, 0.42, 0.32,
];
const track = (m) => [1, 5, 8, 11, 16, 17, 22].includes(m);
const switching = (m) => m === 2 || m === 18;
const hold = (m) => track(m) || switching(m);
const wrap = (a) => a - Math.round(a / TAU) * TAU;
const lerp = (a, b, t) => a + (b - a) * t;
const color = (c) => '#' + (c >>> 0).toString(16).padStart(6, '0');
const rgb = (c) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];

function config(input) {
  const c = {};
  function val(key, def, min, max, int = false) {
    let v = input[key];
    if (typeof v === 'string' && v.startsWith('#')) v = parseInt(v.slice(1), 16);
    v = clamp(Number.isFinite(+v) ? +v : def, min, max);
    c[key] = int ? Math.trunc(v) : v;
  }
  val('pattern', 1, 0, 2, true);
  c.shuffle = !!input.shuffle;
  val('goal', 0, 0, 9999999, true);
  val('mode', 0, 0, 23, true);
  val('arena', carbonGrid, 0, 5, true);
  val('seed', 1, 1, 2147483646, true);
  val('count', 3, 1, 12, true);
  val('secs', 60, 10, 600, true);
  val('skin', 0, 0, 2, true);
  val('cross', 0, 0, 4, true);
  val('volume', 50, 0, 100);
  val('cap', 0, 0, 1000, true);
  val('bpm', 105, 50, 220, true);
  val('size', 1, 0.4, 2);
  val('speed', 1, 0.4, 2.5);
  val('spread', 1, 0.45, 1.5);
  val('yaw', defaultYaw, minYaw, maxYaw);
  val('fov', 103, 30, 150);
  val('fovAxis', 0, 0, 3, true);
  c.indicators = input.indicators === true;
  val('cursorSpeed', 1, 0.25, 3);
  val('crossSize', 1, 0.4, 3);
  val('brightness', 1, 0.15, 1.25);
  val('life', 1, 0.4, 3);
  val('dwell', 0.32, 0.12, 1.5);
  val('color', 0xff2438, 0, 0xffffff, true);
  val('ink', 0xffffff, 0, 0xffffff, true);
  c.ghost = Array.isArray(input.ghost)
    ? input.ghost.slice(0, c.secs).map((v) => clamp(+v || 0, 0, 9999999))
    : [];
  c.adaptive = !!input.adaptive;
  c.fx = input.fx !== false && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  c.hud = input.hud !== false;
  c.direct = input.direct === true;
  c.fps = input.fps !== false;
  c.invert = !!input.invert;
  c.cells = [
    ...new Set(
      (Array.isArray(input.cells) ? input.cells : []).filter((n) => Number.isInteger(n) && n >= 0 && n < 35),
    ),
  ];
  if (track(c.mode) || [9, 12, 23, 6].includes(c.mode)) c.count = 1;
  if ([13, 14].includes(c.mode) || switching(c.mode)) c.count = Math.max(2, c.count);
  if (!c.mode && c.cells.length >= 2) c.count = Math.min(c.count, c.cells.length - 1);
  return c;
}

// MT19937 makes challenge codes and retries use reproducible target sequences.
function rng(seed) {
  const mt = new Uint32Array(624);
  mt[0] = seed;
  for (let i = 1; i < 624; i++) mt[i] = Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i;
  let k = 624;
  return () => {
    if (k === 624) {
      for (let i = 0; i < 624; i++) {
        const n = (mt[i] & 0x80000000) | (mt[(i + 1) % 624] & 0x7fffffff);
        mt[i] = mt[(i + 397) % 624] ^ (n >>> 1) ^ (n & 1 ? 0x9908b0df : 0);
      }
      k = 0;
    }
    let y = mt[k++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  };
}

function view(az, el) {
  const x = Math.cos(az),
    z = Math.sin(az),
    s = Math.sin(el),
    c = Math.cos(el);
  return { front: [z * c, s, x * c], right: [x, 0, -z], up: [-z * s, c, -x * s] };
}
const dot = (v, x, y, z) => v[0] * x + v[1] * y + v[2] * z;
function distance(a, b, r, old = false) {
  const n = Math.hypot(a.x, a.y, a.z),
    q = Math.hypot(b.x, b.y, b.z);
  return (
    Math.hypot(a.x / n - b.x / q, a.y / n - b.y / q, a.z / n - b.z / q) * 10 -
    (old ? r * 1.8 : (r * 10) / n + (b.r * 10) / q)
  );
}
// Project each drill's full target travel onto the plane at z=10. Use the
// same edges for mouse turns and the fixed camera, including moving targets.
export function aimBounds(c) {
  const m = c.mode;
  const drift = m === 19 ? 2.36 : m === 2 ? 1.1 : m === 15 ? 0.58 : 0;
  const wide = (m === 3 ? 2.8 : m === 6 ? 7 : 5.6) * c.spread;
  const high = Math.min(3.32, c.spread * (m === 3 ? 1.55 : 2.56));
  const nearest = m === 5 ? 7.58 : m === 16 ? 8.35 : m === 20 ? 6.6 : 10;
  // In the depth drill, spawn height already scales with distance. Bouncing
  // targets can rise above their starting area after hitting the floor.
  const top = m === 10 ? Math.max(high, 2.82, 4.68 - high) : m === 20 ? high : (high * 10) / nearest;
  return {
    wide,
    high,
    x: (wide * 10) / nearest + drift + 1.25 * c.size,
    y: top + drift * 0.51 + 1.18 * c.size,
  };
}

// Horizontal angles can refer to the current display or a game's reference aspect.
export function cameraFocal(c, width, height) {
  const span = [width, height, (height * 4) / 3, (height * 16) / 9][c.fovAxis ?? 0];
  return span / (2 * Math.tan((c.fov * RAD) / 2));
}

class Game {
  constructor(c, sound) {
    this.c = c;
    this.m = c.mode;
    this.random = rng(c.seed);
    this.sound = sound;
    this.az = this.el = this.t = this.score = this.on = this.held = this.error = this.off = 0;
    this.streak = this.longest = this.hits = this.misses = this.lost = this.combo = this.best = 0;
    this.uid = this.lastAdapt = this.prevHits = this.prevMiss = this.prevTime = this.prevOn = 0;
    this.lives = 5;
    this.beat = -1;
    this.tick = -1;
    this.scale = 1;
    this.down = this.contact = this.done = false;
    this.track = track(c.mode);
    this.sw = switching(c.mode);
    this.hold = this.track || this.sw;
    const bounds = aimBounds(c);
    this.wide = bounds.wide;
    this.high = bounds.high;
    this.maxAz = Math.atan(bounds.x / 10);
    this.maxEl = Math.atan(bounds.y / 10);
    this.motionClock = 0;
    this.paths = [];
    this.turns = this.turnTime = this.turnOn = this.lastDir = 0;
    this.afterTurnUntil = -1;
    this.graph = [];
    this.shots = [];
    this.bursts = [];
    this.orbs = [];
    this.events = [];
    this.frames = [];
    this.stepSize = 10 + 10 * c.count;
    for (let i = 0; i < c.count; i++) this.spawn(i, true);
    if (this.m === 12) this.beat = 0;
    this.capture();
  }
  rnd(a, b) {
    return a + ((b - a) * (this.random() >>> 8)) / 16777216;
  }
  sign() {
    return this.random() % 2 ? 1 : -1;
  }
  get speed() {
    return this.c.speed * this.scale;
  }
  get r() {
    return (radius[this.m] * this.c.size) / this.scale;
  }
  get acc() {
    return this.hold ? this.on / Math.max(this.t, 0.0001) : this.hits / Math.max(1, this.hits + this.misses);
  }
  get active() {
    let z = 0;
    for (let j = 1; j < this.orbs.length; j++) if (this.orbs[j].uid < this.orbs[z].uid) z = j;
    return z;
  }
  spawn(i, initial = false) {
    const { c, m, t, wide, high } = this,
      old = this.orbs[i];
    const ttl =
      ((m === 4 ? 1.48 : m === 9 ? 0.83 : m === 15 ? Math.max(0.62, 2.48 - t * 0.027) : 0) * c.life) /
      this.speed;
    const b = {
      uid: ++this.uid,
      born: t,
      phase: this.rnd(0, 6.28318),
      ttl,
      r: this.r,
      charge: 0,
      vx: 0,
      vy: 0,
    };
    if (initial && ttl) b.born += ttl * (i / c.count) * 0.7;
    if (m === 9) b.born += this.rnd(0.22, 0.97) / this.speed;
    if (m === 12) {
      b.ttl = 60 / c.bpm;
      b.born = (this.beat + 1) * b.ttl;
    }
    b.danger = m === 14 && i >= Math.max(1, Math.floor((c.count * 2) / 3));
    let best = -1e6;
    for (let k = 0; k < 100; k++) {
      const z = m === 20 ? this.rnd(6.6, 15.8) : 10;
      let x = this.rnd(-wide, wide),
        y = this.rnd(-high, high),
        cell = -1;
      if (m === 0) {
        cell = c.cells.length >= 2 ? c.cells[this.random() % c.cells.length] : this.random() % 35;
        if (initial && !c.pattern && !c.cells.length && c.count === 3 && !k) cell = [9, 19, 23][i];
        x = (((cell % 7) - 3) * wide) / 3.5;
        y = (2 - Math.floor(cell / 7)) * high * 0.5;
      }
      if (m === 6) x = (old?.x > 0 ? -1 : 1) * this.rnd(0.63, 1) * wide;
      if (m === 23) {
        if (b.uid % 2 === 0) x = y = 0;
        else if (Math.abs(x) < 1.5) x = 1.52 * this.sign();
      }
      if (this.track) x = y = 0;
      if (m === 10) y = this.rnd(-high, 0);
      if (m === 20) y = clamp(y * z * 0.1, -3.43, 3.43);
      const v = { x, y, z };
      let space = 100;
      for (const o of this.orbs) if (o !== old) space = Math.min(space, distance(v, o, b.r));
      if (old) space = Math.min(space, distance(v, old, b.r, true));
      if (space > best) {
        best = space;
        b.bx = b.x = x;
        b.by = b.y = y;
        b.z = z;
        b.cell = cell;
      }
      if (space > 0.24 || this.track) break;
    }
    if ([1, 17, 11, 18, 21, 22, 10].includes(m)) {
      b.vx =
        this.sign() * (m === 1 ? 6.2 : m === 17 ? 8.5 : m === 22 ? 5.75 : m === 11 ? 4.65 : this.rnd(2, 4.5));
      b.vy = m === 10 ? this.rnd(4, 7.2) : m === 22 ? this.sign() * 3.5 : 0;
      b.next = t + this.rnd(0.19, 0.6) / this.speed;
    }
    const path = (this.paths[i] ??= new Motion());
    path.init(m, c.pattern, c.seed, b.uid, wide, high, b.x, b.y, b.z);
    b.startClock = this.motionClock + (b.born - t) * this.speed;
    this.orbs[i] = b;
  }
  turn(dx, dy) {
    const step = this.c.yaw * RAD;
    this.az = clamp(this.az + dx * step, -this.maxAz, this.maxAz);
    this.el = clamp(this.el - dy * step * (this.c.invert ? -1 : 1), -this.maxEl, this.maxEl);
  }
  target() {
    const d = view(this.az, this.el).front;
    let nearest = 1e6,
      closestDist = 1e6,
      idx = -1,
      closest = -1,
      err = 1e3;
    for (let i = 0; i < this.orbs.length; i++) {
      const { x, y, z, r, born } = this.orbs[i];
      if (born > this.t) continue;
      const depth = dot(d, x, y, z);
      if (depth <= 0) continue;
      const h = (x - depth * d[0]) ** 2 + (y - depth * d[1]) ** 2 + (z - depth * d[2]) ** 2;
      const dist = h / (r * r);
      if (dist < closestDist) {
        closest = i;
        closestDist = dist;
      }
      if (dist <= 1) {
        const front = depth - Math.sqrt(Math.max(0, r * r - h));
        if (front < nearest) {
          nearest = front;
          idx = i;
          err = Math.sqrt(dist);
        }
      }
    }
    return { idx, closest, d, err: idx === -1 ? Math.sqrt(closestDist) : err };
  }
  logShot(ok, d, o, age) {
    if (this.shots.length >= (this.hold ? 12000 : 6000)) return;
    let x = 0,
      y = 0;
    if (o) {
      const len = Math.hypot(o.x, o.y, o.z),
        v = view(Math.atan2(o.x, o.z), Math.asin(o.y / len)),
        k = (100 * len) / o.r;
      x = Math.trunc(dot(v.right, ...d) * k);
      y = Math.trunc(dot(v.up, ...d) * k);
    }
    this.shots.push([
      Math.trunc(this.t * 1000),
      ok,
      x,
      y,
      Math.trunc(age * 1000),
      Math.trunc((this.az / RAD) * 10),
      Math.trunc((this.el / RAD) * 10),
    ]);
  }
  burst({ x, y, z }, kind) {
    const b = { x, y, z, t: this.t, kind };
    this.bursts.push(b);
    this.events.push(b);
    if (this.bursts.length > 48) this.bursts.shift();
  }
  fail(cost) {
    this.score = Math.max(0, this.score - cost);
    this.combo = this.streak = 0;
    if (this.m === 15 && --this.lives <= 0) this.done = true;
  }
  reward(i, value) {
    this.score += value;
    this.hits++;
    this.best = Math.max(this.best, ++this.combo);
    this.burst(this.orbs[i], 1);
    this.sound(1 + Math.min(Math.floor(this.combo / 5), 5));
    this.spawn(i);
    if (this.m === 14 && !(this.hits % 2))
      this.orbs.forEach((o, j) => {
        if (o.danger) this.spawn(j);
      });
  }
  press() {
    if (this.done || this.down) return;
    this.down = true;
    if (this.hold) return;
    const { idx, closest, err, d } = this.target();
    const ok = idx >= 0 && !this.orbs[idx].danger && (this.m !== 13 || idx === this.active);
    const o = this.orbs[idx >= 0 ? idx : closest],
      age = o ? this.t - o.born : 0;
    this.logShot(ok, d, o, age);
    if (ok) {
      this.error += err;
      const rhythm = this.m === 12 ? 50 * clamp(1 - age / o.ttl, 0, 1) : 0;
      this.reward(idx, 100 + 20 * (1 - err) + Math.min(this.combo, 20) * 0.75 + rhythm);
    } else {
      this.misses++;
      this.fail(idx >= 0 ? 65 : 35);
      this.burst({ x: d[0] * 9, y: d[1] * 9, z: d[2] * 9 }, -1);
      this.sound(0);
      if (this.m === 9 && this.t < this.orbs[0].born) this.orbs[0].born += 0.24;
    }
  }
  move(a, dt, path) {
    const { m, wide, high, speed } = this,
      u = this.motionClock,
      t = u - a.startClock,
      p = a.phase;
    if (path.active) {
      path.advance(dt * speed, a);
      return;
    }
    if (m === 5) {
      a.x = wide * 0.81 * Math.sin(u * 1.33);
      a.y = high * (0.67 * Math.sin(u * 2.08) + 0.32 * Math.sin(u * 3.41));
      a.z = 10 + 2.42 * Math.sin(0.74 * u);
    }
    if (m === 8) {
      a.x = wide * Math.sin(u * 1.09);
      a.y = high * 0.63 * Math.sin(u * 2.18);
    }
    if (m === 16) {
      a.x = wide * 0.83 * Math.cos(u * 1.49);
      a.y = high * Math.sin(u * 1.49);
      a.z = 10 + 1.65 * Math.cos(u * 1.49);
    }
    if (m === 19 || m === 2 || m === 15) {
      const r = m === 19 ? 1.18 : m === 2 ? 0.55 : 0.29;
      a.x = a.bx + r * (Math.sin(1.75 * t + p) - Math.sin(p));
      a.y = Math.max(-3.58, a.by + r * 0.51 * (Math.cos(2 * t + p) - Math.cos(p)));
    }
    if ((m === 17 || m === 18 || m === 22) && this.t >= a.next) {
      a.vx *= -1;
      if (m === 22) a.vy = this.sign() * this.rnd(2.3, 5.2);
      a.next = this.t + this.rnd(0.17, m === 18 ? 1.12 : 0.64) / speed;
    }
    if (m === 10) a.vy -= 9.2 * dt * speed;
    if (m === 11) a.y = 0.57 * Math.sin(u * 2.41);
    if (a.vx) {
      a.x += a.vx * dt * speed;
      a.y += a.vy * dt * speed;
      if (Math.abs(a.x) >= wide) {
        a.vx = -Math.sign(a.x) * Math.abs(a.vx);
        a.x = Math.sign(a.x) * wide;
      }
      if (m === 10 && a.y < -high) {
        a.y = -high;
        a.vy = this.rnd(6, 9.27);
      }
      if (m === 22 && Math.abs(a.y) >= high) {
        a.vy = -Math.sign(a.y) * Math.abs(a.vy);
        a.y = Math.sign(a.y) * high;
      }
    }
  }
  step(dt) {
    const postTurn = clamp(this.afterTurnUntil - this.t, 0, dt);
    this.t = Math.min(this.c.secs, this.t + dt);
    this.motionClock += dt * this.speed;
    const { m, c, t } = this;
    if (m === 12) {
      const b = Math.floor((t * c.bpm) / 60);
      if (b > this.beat) {
        if (this.orbs[0].born + this.orbs[0].ttl <= t + 0.0001) {
          this.lost++;
          this.fail(15);
          this.spawn(0);
        }
        this.beat = b;
        this.sound(8);
      }
    }
    for (let i = 0; i < this.orbs.length; i++) {
      const a = this.orbs[i];
      if (a.born > t) continue;
      if (m !== 12 && a.ttl && t >= a.born + a.ttl) {
        this.lost++;
        this.fail(15);
        this.burst(a, -2);
        this.spawn(i);
        if (this.done) return;
        continue;
      }
      const before = a.x;
      this.move(a, dt, this.paths[i]);
      if (this.track && this.paths[i].active && Math.abs(a.x - before) > 1e-10) {
        const dir = Math.sign(a.x - before);
        if (this.lastDir && dir !== this.lastDir) {
          this.turns++;
          this.afterTurnUntil = t + 0.25;
        }
        this.lastDir = dir;
      }
    }
    if (this.hold) {
      const { closest, idx, d, err } = this.target(),
        nearest = this.orbs[closest];
      this.contact = idx >= 0 && this.down;
      this.turnTime += postTurn;
      if (this.contact) this.turnOn += postTurn;
      if (this.down) this.held += dt;
      if (this.contact) {
        this.on += dt;
        this.streak += dt;
        this.longest = Math.max(this.longest, this.streak);
        this.off = 0;
        this.score += dt * (100 + 20 * (1 - err));
        this.error += err * dt;
        if (this.sw) {
          const o = this.orbs[idx];
          o.charge += dt / c.dwell;
          if (o.charge >= 1) this.reward(idx, 68);
        } else {
          this.hits = Math.trunc(this.on * 10 + 0.0001);
          this.combo = Math.trunc(this.streak * 10);
          this.best = Math.max(this.combo, this.best);
        }
        if (t - this.tick > 0.116) {
          this.tick = t;
          this.sound(7);
        }
      } else {
        this.off += dt;
        if (this.off > 0.055) this.combo = this.streak = 0;
      }
      if (Math.trunc(t * 20) !== Math.trunc((t - dt) * 20) && nearest)
        this.logShot(this.contact, d, nearest, 0);
    }
    if (c.adaptive && t >= this.lastAdapt + 5) {
      const a = this.hold
        ? (this.on - this.prevOn) / (t - this.prevTime)
        : (this.hits - this.prevHits) /
          Math.max(1, this.hits + this.misses + this.lost - this.prevHits - this.prevMiss);
      this.scale = clamp(
        this.scale * (a > (this.hold ? 0.64 : 0.9) ? 1.065 : a < (this.hold ? 0.38 : 0.72) ? 0.94 : 1),
        0.72,
        1.5,
      );
      this.prevHits = this.hits;
      this.prevMiss = this.misses + this.lost;
      this.prevOn = this.on;
      this.prevTime = t;
      this.lastAdapt = Math.floor(t);
      for (const o of this.orbs) o.r = this.r;
    }
    if (t >= this.graph.length + 1)
      this.graph.push([Math.trunc(this.score), Math.trunc(this.acc * 1000), Math.trunc(100 * this.scale)]);
    if (t >= this.frames.length / 30) this.capture();
    if (t >= c.secs - 1e-9) this.done = true;
  }
  advance(dt) {
    while (dt > 1e-10 && !this.done) {
      const h = Math.min(0.0025, dt, this.c.secs - this.t);
      this.step(h);
      dt -= h;
    }
  }
  capture() {
    const f = new Float32Array(this.stepSize);
    f.set([
      this.t,
      this.az,
      this.el,
      this.score,
      this.acc,
      this.scale,
      this.hits,
      this.combo,
      +this.contact,
      this.lives,
    ]);
    let j = 10;
    for (const a of this.orbs) {
      f.set([a.x, a.y, a.z, a.r, a.uid, a.charge, +a.danger, a.born, a.ttl, a.cell], j);
      j += 10;
    }
    this.frames.push(f);
  }
  frame(t) {
    const fs = this.frames;
    let i = Math.min(Math.trunc(t * 30), fs.length - 1);
    while (i > 0 && fs[i][0] > t) i--;
    while (i < fs.length - 1 && fs[i + 1][0] <= t) i++;
    const a = fs[i],
      b = fs[i + 1] || a,
      f = clamp((t - a[0]) / Math.max(1e-8, b[0] - a[0]), 0, 1),
      orbs = [];
    for (let j = 10; j < a.length; j += 10) {
      const frac = a[j + 4] === b[j + 4] ? f : 0;
      orbs.push({
        x: lerp(a[j], b[j], frac),
        y: lerp(a[j + 1], b[j + 1], frac),
        z: lerp(a[j + 2], b[j + 2], frac),
        r: a[j + 3],
        uid: a[j + 4],
        charge: lerp(a[j + 5], b[j + 5], frac),
        danger: !!a[j + 6],
        born: a[j + 7],
        ttl: a[j + 8],
        cell: a[j + 9],
      });
    }
    let n = this.events.length;
    while (n && this.events[n - 1].t > t) n--;
    return {
      c: this.c,
      m: this.m,
      t,
      az: a[1] + wrap(b[1] - a[1]) * f,
      el: lerp(a[2], b[2], f),
      score: a[3],
      acc: a[4],
      scale: a[5],
      hits: a[6],
      combo: a[7],
      contact: !!a[8],
      lives: a[9],
      track: this.track,
      hold: this.hold,
      sw: this.sw,
      orbs,
      active: orbs.reduce((q, o, j) => (o.uid < orbs[q].uid ? j : q), 0),
      bursts: this.events.slice(Math.max(0, n - 48), n),
    };
  }
  summary() {
    return {
      seed: this.c.seed,
      turns: this.turns,
      turnTime: this.turnTime,
      turnOn: this.turnOn,
      hits: this.hits,
      misses: this.misses,
      expired: this.lost,
      score: Math.trunc(this.score),
      acc: clamp(this.acc, 0, 1),
      combo: this.best,
      seconds: this.t,
      on: this.on,
      held: this.held,
      meanError: this.error / Math.max(0.0001, this.hold ? this.on : this.hits),
      bestHold: this.longest,
      finalScale: this.scale,
      lives: this.lives,
      graph: this.graph,
      shots: this.shots,
    };
  }
}

// Sample one uninterrupted target using the real movement clock. The preview
// never consumes the live game's seed, records a score, or starts an input loop.
function sampleRoute(input) {
  const g = new Game(config({ ...input, adaptive: false }), () => {});
  const orb = g.orbs[0],
    points = [];
  for (let i = 0; i <= 500; i++) {
    points.push({
      left: clamp(50 + (42 * orb.x) / 8.4, 3, 97) + '%',
      top: clamp(50 - (37 * orb.y) / 3.32, 9, 91) + '%',
      transform: 'translate(-50%,-50%) scale(' + (10 * g.c.size) / orb.z + ')',
    });
    for (let step = 0; step < 8; step++) {
      g.t += 0.0025;
      g.motionClock += 0.0025 * g.speed;
      g.move(orb, 0.0025, g.paths[0]);
    }
  }
  return points;
}

export { TAU, RAD, clamp, lerp, rgb, color, view, dot, Game, config, rng, sampleRoute };
