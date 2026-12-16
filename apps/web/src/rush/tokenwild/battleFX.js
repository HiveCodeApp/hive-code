import { TAU } from './parts.js';

// All transient objects use the world's shared instance buffers. Position is a
// function of event age so pausing, double speed and replay use the same paths.
export function battleFX({
  fire,
  light,
  rune,
  arc,
  star,
  spot,
  ring,
  shaft,
  circlet,
  gleam,
  particle,
  smoke,
  fragments,
  turn,
  billboard,
  roofHeight,
  block3d,
  beam,
  wing,
  heading,
}) {
  const { sin, cos, PI, sqrt, min, max } = Math;
  const rightX = cos(heading),
    rightZ = -sin(heading),
    cream = 0xfff7cf,
    navy = 0x24304a;
  function plus(c, x, y, z, s) {
    rune(c, x, y, z, s, s * 0.34, 1, billboard);
    rune(c, x, y, z, s * 0.34, s, 1, billboard);
  }
  function repair(f, c, p, r, t) {
    const { x, z } = f,
      long = f.type === 'reboot',
      count = long ? 12 : 8;
    if (long && f.t > 1) return;
    const w = r * min(1, f.t * 7, ((long ? 1 : f.life) - f.t) * 9);
    spot(c, x, 0.064, z, w, 1, w);
    ring(c, x, 0.088, z, w, 1, w);
    const a = long ? f.t : p;
    for (let j = 0; j < 4; j++) {
      const angle = j * PI * 0.5 + t * 0.46;
      arc(cream, x, 0.13 + a * 0.32, z, w * (0.45 + 0.55 * a), 1, w * (0.45 + 0.55 * a), turn(angle));
      if (long) {
        const u = x + w * cos(angle),
          v = z - w * sin(angle);
        for (let k = 0; k < 2; k++) {
          const y = 0.28 + k * 0.28 + 0.1 * cos(t * 4);
          for (const s of [-1, 1])
            fire(k ? 0xe1fff5 : c, u + s * rightX * 0.21, y, v + s * rightZ * 0.21, u, y + 0.14, v, 0.05);
        }
      }
    }
    for (let i = 0; i < count; i++) {
      const q = long ? (i * 0.383 + f.t * 1.48) % 1 : (p - i * 0.025) * 1.24;
      if (q < 0 || q > 1) continue;
      const angle = i * 2.39996 + t * 0.33,
        d = w * sqrt((i + 0.5) / count);
      const u = x + d * cos(angle),
        v = z + d * sin(angle),
        y = 0.17 + 1.65 * q,
        s = 0.46 * sin(q * PI);
      plus(i % 2 ? 0xe3fff2 : c, u, y, v, s);
      light(c, u, y, v, 2 * s);
    }
  }
  function detonate(f, c, p, r, buildings) {
    const { x, z, type } = f,
      solar = type === 'supernova',
      shell = type === 'mortar';
    const q = shell ? (f.t - 0.19) / (f.life - 0.19) : solar ? min(1, f.t / 0.75) : p;
    const center = roofHeight(buildings, x, z);
    if (q < 0) {
      for (let i = 0; i < 4; i++) arc(c, x, 0.12, z, r, 1, r, turn(i * PI * 0.5 + q));
      return;
    }
    if (solar) {
      const d = r * min(1, f.t * 6, (f.life - f.t) * 5);
      spot(c, x, 0.079, z, d, 1, d);
      ring(c, x, 0.125, z, d, 1, d);
      for (let i = 0; i < 14; i++) {
        const a = (i * TAU) / 14 + p * 1.83;
        const h = 0.22 + 0.11 * sin(5 * a + p * 13);
        gleam(i % 2 ? cream : c, x + d * sin(a), h, z + d * cos(a), 0.092, h, 0.091, turn(a, 0.4));
        if (i % 2 === 0) light(c, x + d * sin(a), h, z + d * cos(a), 0.91);
      }
    }
    if (q >= 1) return;
    const d = r * min(1, sqrt(q * 1.6)),
      k = 1 - q;
    ring(c, x, 0.132, z, d, 1, d);
    if (!solar) spot(c, x, 0.078, z, d, 1, d);
    const h = solar ? center + 0.44 : 0.59;
    light(c, x, h, z, r * 2.1 * k);
    fragments(c, x, h, z, q, r * 1.3, solar ? 24 : 13);
    if (!shell) {
      shaft(c, x, h, z, 0.28 * k, 7 * k, 0.28 * k);
      fire(cream, x, 0.16, z, x, 5.4 * k + 0.16, z, 0.089 * k);
      star(cream, x, h, z, 0.69 * k, 0.69 * k, 0.69 * k, billboard);
    }
    for (let i = 0; i < 10; i++) {
      const a = (i * TAU) / 10 + q * 0.28,
        u = x + d * sin(a),
        v = z + d * cos(a);
      if (shell) {
        const s = 0.84 * k;
        smoke(i % 2 ? 0xffcc8a : 0x64506c, u, 0.282 + 0.55 * q, v, s, s, 1, billboard);
      } else {
        const hh = 0.38 + (0.39 + (i % 3) * 0.25) * sin(q * PI);
        fire(i % 2 ? cream : c, u, 0.15, v, u + d * 0.18 * sin(a), hh, v + d * 0.18 * cos(a), 0.086 * k);
      }
    }
  }
  function shock(f, c, p, r) {
    const { x, z } = f,
      d = r * min(1, p * 3);
    ring(c, x, 0.12, z, d, 1, d);
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8 + p * 0.52,
        dx = d * sin(a),
        dz = d * cos(a);
      const m = x + 0.58 * dx + 0.1 * dz,
        n = z + 0.58 * dz - 0.1 * dx,
        h = 0.65 + 0.19 * cos(i * 7 + p * 29);
      fire(c, x, 0.55, z, m, h, n, 0.064 * (1 - p));
      fire(cream, m, h, n, x + dx, 0.35, z + dz, 0.058 * (1 - p));
      light(c, x + dx, 0.37, z + dz, 0.82 * (1 - p));
    }
  }
  function glitch(f, c, p, buildings) {
    const { x, z, tx, tz } = f,
      end = roofHeight(buildings, tx, tz);
    for (let i = 0; i < 12; i++) {
      const a = min(1, max(0, 1.93 * p - i * 0.081));
      if (a === 0 || a === 1) continue;
      const u = x + (tx - x) * a,
        v = z + (tz - z) * a,
        y = 0.86 + (end - 0.86) * a + 0.18 * sin(i * 6.79);
      rune(i % 3 ? c : 0x82ffff, u, y, v, 0.32, 0.109, 1, billboard);
      light(c, u, y, v, 0.66);
    }
    for (let i = 0; i < 8; i++) {
      const u = tx + 0.57 * sin(i * 2.4 + Math.floor(p * 6)),
        v = tz + 0.57 * cos(i * 2.4);
      rune(
        i % 2 ? c : 0x8cffff,
        u,
        end + i * 0.11 - 0.37,
        v,
        (0.61 - i * 0.037) * (1 - p),
        0.087,
        1,
        billboard,
      );
    }
  }
  function shell(f, c, p, buildings) {
    const { x, z, tx, tz } = f,
      end = roofHeight(buildings, tx, tz);
    const q = f.t / 0.19;
    for (let i = 0; i < 10; i++) {
      const a = q - i * 0.042;
      if (a < 0 || a > 1) continue;
      const u = x + (tx - x) * a,
        v = z + (tz - z) * a,
        h = 1.41 + (end - 1.41) * a + 8.1 * a * (1 - a);
      const s = i === 0 ? 0.224 : 0.153 - i * 0.012;
      particle(!i ? navy : i === 1 ? cream : c, u, h, v, s, s, s);
      if (i === 1) light(c, u, h, v, 1.3);
    }
  }
  function melee(f, c, p, units) {
    const { x, z } = f,
      heavy = f.source === 'atlas' || f.source === 'tank' || f.source === 'breaker';
    const d = heavy ? 0.81 : 0.56,
      unit = units.find((u) => u.id === f.unit);
    const yaw = unit?.angle || 0;
    for (let i = 0; i < (heavy ? 2 : 1); i++) {
      const a = yaw - 2.83 + 1.55 * p + i * 0.45;
      arc(i ? cream : c, unit?.x ?? x, 0.36 + 0.43 * p + i * 0.15, unit?.z ?? z, d, 1, d, turn(a, 0.22));
    }
    fragments(c, x, 0.55, z, p, d * 1.6, heavy ? 11 : 6);
    light(c, x, 0.56, z, (1 - p) * d * 2.7);
    for (let i = 0; i < 4; i++) {
      const a = i * PI * 0.5 + 0.56,
        dx = sin(a) * d,
        dz = cos(a) * d;
      fire(
        i % 2 ? c : cream,
        x + dx * p,
        0.49,
        z + dz * p,
        x + dx * (p + 0.36),
        0.73,
        z + dz * (p + 0.36),
        0.054 * (1 - p),
      );
    }
  }
  function debris(f, c, p, r, eco) {
    const { x, z } = f;
    const count = eco ? 5 : r < 1 ? 6 : 14;
    for (let i = 0; i < count; i++) {
      const a = i * 2.4 + x * 0.2 + z * 0.32,
        d = r * (0.22 + p * (0.32 + (i % 4) * 0.16));
      const y = max(0.103, r * (0.38 + p * (1.15 + (i % 5) * 0.33) - 3.2 * p * p));
      const s = r * (0.068 + 0.026 * (i % 3)) * (1 - p * p);
      block3d(
        i % 3 === 0 ? c : i % 2 ? 0x514766 : 0xb3a0a2,
        x + d * sin(a),
        y,
        z + d * cos(a),
        s * 1.25,
        s,
        s * 1.6,
        turn(a + 5 * p, a - 8 * p),
      );
    }
  }
  function construction(x, z, height, d, t) {
    // Sagging safety tape and four striped posts outline the footprint.
    const gold = 0xffb12c,
      yellow = 0xffdc62,
      mint = 0x8efff6,
      w = d * 0.5 - 0.03;
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const u = x + w * side,
          v = z + w * end;
        beam(navy, u, 0.31, v, 0.064, 0.62, 0.064);
        beam(gold, u, 0.59, v, 0.084, 0.13, 0.084);
        beam(yellow, u, 0.29, v, 0.068, 0.119, 0.068);
      }
      for (let j = 0; j < d * 4; j++) {
        const a = j / (d * 4),
          b = (j + 1) / (d * 4);
        const u = w * (a * 2 - 1),
          v = w * (b * 2 - 1);
        const h = 0.51 - 0.115 * sin(a * PI),
          k = 0.51 - 0.115 * sin(b * PI);
        fire(j % 2 ? navy : yellow, x + u, h, z + w * side, x + v, k, z + w * side, 0.054);
        fire(j % 2 ? navy : yellow, x + w * side, h, z + u, x + w * side, k, z + v, 0.054);
      }
    }
    // The welder faces the camera, sliding back and forth above the roofline.
    const a = heading + 1.18 * sin(t * 1.38),
      u = x + sin(a) * d * 0.46,
      v = z + cos(a) * d * 0.46;
    const h = height + 0.55 + 0.103 * sin(t * 4.8);
    particle(gold, u, h, v, 0.36, 0.284, 0.326);
    particle(
      navy,
      u + 0.152 * sin(heading),
      h + 0.022,
      v + 0.152 * cos(heading),
      0.302,
      0.208,
      0.221,
      turn(heading),
    );
    beam(gold, u, h + 0.224, v, 0.315, 0.063, 0.315);
    particle(yellow, u, h + 0.229, v, 0.254, 0.157, 0.244);
    for (const side of [-1, 1]) {
      const xx = u + rightX * side * 0.104 + 0.323 * sin(heading),
        zz = v + rightZ * side * 0.104 + 0.323 * cos(heading);
      particle(mint, xx, h + 0.049, zz, 0.049, 0.083, 0.047);
      const bx = u + rightX * side * 0.384,
        bz = v + rightZ * side * 0.384;
      beam(navy, bx, h, bz, 0.115, 0.149, 0.115);
      wing(mint, bx, h + 0.103, bz, 0.215, 1, 0.055, turn(t * 14 * side));
      light(mint, bx, h - 0.081, bz, 0.37);
    }
    const q = (t * 1.67) % 1;
    if (q < 0.72) {
      const xx = x + (u - x) * 0.82,
        zz = z + (v - z) * 0.82;
      fire(mint, u, h - 0.21, v, xx, height, zz, 0.025);
      light(mint, xx, height + 0.039, zz, 0.79 + 0.33 * cos(t * 43));
      fragments(yellow, xx, height, zz, (q * 4) % 1, 0.62, 7);
    }
  }
  return { repair, detonate, shock, glitch, shell, melee, debris, construction };
}
