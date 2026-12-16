import * as T from 'three';

export const TAU = 2 * Math.PI;
export function random(seed = 32) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
}

const palette = new Map();
const tint = (c) => {
  if (c.isColor) return c;
  if (!palette.has(c)) palette.set(c, new T.Color(c));
  return palette.get(c);
};
export const shade = (c, n) => tint(c).clone().multiplyScalar(n);
const m = new T.Matrix4(),
  q = new T.Quaternion(),
  e = new T.Euler();
const p = new T.Vector3(),
  s = new T.Vector3(),
  v = new T.Vector3();
const up = new T.Vector3(0, 1, 0);
const shapes = new Map();
function cached(key, create) {
  if (!shapes.has(key)) shapes.set(key, create());
  return shapes.get(key);
}
function ringGeometry(rings, n, get, smooth) {
  const points = [],
    indices = [],
    colors = [];
  rings.forEach(([y, r, val = 1], layer) => {
    for (let i = 0; i < n; i++) {
      const a = points.length / 3;
      const [x, z, dy = 0, t = 1] = get(i, r, layer);
      points.push(x, y + dy, z);
      colors.push(val * t, val * t, val * t);
      if (layer) {
        const b = ((i + 1) % n) - i + a;
        indices.push(a - n, b - n, b, a - n, b, a);
      }
    }
  });
  const last = points.length / 3 - n;
  for (let i = 2; i < n; i++) indices.push(0, i, i - 1, last, last + i - 1, last + i);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  if (smooth) {
    g.computeVertexNormals();
    return g;
  }
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}
function roundBox(w, h, d, r) {
  const b = Math.min(h * 0.24, r * 0.48, 0.065);
  const steps = r > 0.12 ? 4 : 2;
  const n = 4 * (steps + 1);
  return ringGeometry(
    [
      [-h / 2, r - b, 0.72],
      [-h / 2 + b, r, 0.9],
      [h / 2 - b, r],
      [h / 2, r - b, 1.04],
    ],
    n,
    (i, rad) => {
      const quadrant = Math.floor(i / (steps + 1)),
        a = ((quadrant + (i % (steps + 1)) / steps) * Math.PI) / 2;
      return [
        (quadrant < 2 ? 1 : -1) * (w / 2 - r) + rad * Math.sin(a),
        (quadrant === 0 || quadrant === 3 ? 1 : -1) * (d / 2 - r) + rad * Math.cos(a),
      ];
    },
    false,
  );
}
function radialMap() {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const ctx = c.getContext('2d'),
    g = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  for (const [t, a] of [
    [0, 1],
    [0.38, 0.78],
    [0.65, 0.42],
    [0.86, 0.1],
    [1, 0],
  ])
    g.addColorStop(t, 'rgba(255,255,255,' + a + ')');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);
  return new T.CanvasTexture(c);
}
// One tiled enamel finish for all rigid parts. Lightly scuffed paint stays
// almost uniform at play distance and resolves into broad streaks up close.
function enamel() {
  const canvas = document.createElement('canvas'),
    R = random(901);
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fcfcfc';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 135; i++) {
    const x = R() * 256,
      y = R() * 256;
    ctx.fillStyle = i % 2 ? '#6c68740d' : '#fff8ec18';
    ctx.beginPath();
    ctx.ellipse(x, y, 10 + R() * 33, 3 + R() * 6, -0.53, 0, TAU);
    ctx.fill();
  }
  for (let i = 0; i < 670; i++) {
    const x = R() * 256,
      y = R() * 256,
      d = i % 27 === 0 ? R() * 11 : 1;
    ctx.strokeStyle = i % 3 ? '#3142592b' : '#fff9cf40';
    ctx.lineWidth = 0.6 + R() * 0.9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + d, y - d * 0.42);
    ctx.stroke();
  }
  const map = new T.CanvasTexture(canvas);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  return map;
}
function mottled() {
  const canvas = document.createElement('canvas'),
    R = random(818);
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ebf0ed';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1700; i++) {
    const x = R() * 256,
      y = R() * 256,
      r = R() ** 2 * 7 + 1;
    ctx.fillStyle = i % 3 ? '#71867848' : '#ffffd888';
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.24 + R() * 0.53), R() * 3, 0, TAU);
    ctx.fill();
  }
  const map = new T.CanvasTexture(canvas);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  return map;
}
export function materials() {
  const map = radialMap();
  return {
    body: new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.445,
      metalness: 0.074,
      map: enamel(),
    }),
    land: new T.MeshLambertMaterial({ vertexColors: true, map: mottled() }),
    light: new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    glass: new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.244,
      depthWrite: false,
    }),
    shade: new T.MeshBasicMaterial({
      map,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      opacity: 0.745,
    }),
    glow: new T.MeshBasicMaterial({
      map,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      opacity: 0.55,
    }),
  };
}
class Buffer {
  constructor() {
    this.pos = [];
    this.col = [];
    this.norm = [];
    this.uv = [];
    this.idx = [];
  }
  finish() {
    const g = new T.BufferGeometry();
    for (const [name, data, stride] of [
      ['position', this.pos, 3],
      ['normal', this.norm, 3],
      ['color', this.col, 3],
      ['uv', this.uv, 2],
    ]) {
      if (data.length) g.setAttribute(name, new T.Float32BufferAttribute(data, stride));
    }
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
const normal = new T.Matrix3();
export class Parts {
  constructor(mats, kind = 'body') {
    this.mats = mats;
    this.kind = kind;
    this.out = new T.Group();
    this.layers = {};
  }
  // Keep each set of short plants together so it can be lowered as one
  // object whenever a road or foundation crosses this patch.
  plant(x, z) {
    if ((this.layers.land?.pos.length || 0) > 214000) this.flush('land');
    const b = (this.layers.land ??= new Buffer());
    b.plants ??= [];
    b.plants.push({ x, z, start: b.pos.length, hidden: false });
  }
  add(g, c, x, y, z, w, h, d, ry = 0, rx = 0, rz = 0, kind = this.kind) {
    const b = (this.layers[kind] ??= new Buffer());
    const color = tint(c),
      a = g.attributes;
    if (typeof ry === 'number') q.setFromEuler(e.set(rx, ry, rz, 'YXZ'));
    else q.copy(ry);
    m.compose(p.set(x, y, z), q, s.set(w, h, d));
    normal.getNormalMatrix(m);
    const off = b.pos.length / 3;
    for (let i = 0; i < a.position.count; i++) {
      v.fromBufferAttribute(a.position, i).applyMatrix4(m);
      b.pos.push(v.x, v.y, v.z);
      let t = a.color ? a.color.getX(i) : 1;
      if (kind === 'land' || kind === 'body') {
        const x = v.x,
          y = v.y,
          z = v.z;
        v.fromBufferAttribute(a.normal, i).applyNormalMatrix(normal);
        b.norm.push(v.x, v.y, v.z);
        if (kind === 'land') {
          b.uv.push((x - 0.74 * z) * 0.52, (y - 0.56 * x - 0.52 * z) * 0.52);
          t *= 0.945 + v.y * 0.104;
        } else {
          const top = Math.abs(v.y) > 0.62;
          b.uv.push(top ? x : Math.abs(v.x) > 0.7 ? z : x, top ? z : y);
          // Darker lower facets ground each distinct mechanical assembly.
          t *= 0.982 + 0.054 * v.y - 0.143 * Math.max(0, 1 - Math.abs(y) * 2.6);
        }
      }
      if (kind === 'shade' || kind === 'glow') b.uv.push(a.uv.getX(i), a.uv.getY(i));
      b.col.push(color.r * t, color.g * t, color.b * t);
    }
    if (g.index) {
      const idx = g.index.array;
      for (let i = 0; i < idx.length; i++) b.idx.push(off + idx[i]);
    } else for (let i = 0; i < a.position.count; i++) b.idx.push(off + i);
    if (b.pos.length > 220000) this.flush(kind);
    return this;
  }
  box(c, x, y, z, w, h, d, r = 0, ry = 0, rx = 0, rz = 0, k = this.kind) {
    if (r > 0) {
      r = Math.min(r, w / 2, d / 2);
      return this.add(
        cached([w, h, d, r].join(','), () => roundBox(w, h, d, r)),
        c,
        x,
        y,
        z,
        1,
        1,
        1,
        ry,
        rx,
        rz,
        k,
      );
    }
    return this.add(
      cached('box', () => new T.BoxGeometry()),
      c,
      x,
      y,
      z,
      w,
      h,
      d,
      ry,
      rx,
      rz,
      k,
    );
  }
  ball(c, x, y, z, w, h = w, d = w, l = 0, ry = 0, k = this.kind) {
    return this.add(
      cached('ball' + l, () => (l === 3 ? new T.SphereGeometry(1, 16, 10) : new T.IcosahedronGeometry(1, l))),
      c,
      x,
      y,
      z,
      w,
      h,
      d,
      ry,
      0,
      0,
      k,
    );
  }
  cyl(c, x, y, z, r, h, top = r, n = 12, ry = 0, k = this.kind) {
    const ratio = Math.round((top / r) * 500) / 500;
    return this.add(
      cached('c' + n + '-' + ratio, () => new T.CylinderGeometry(ratio, 1, 1, n)),
      c,
      x,
      y,
      z,
      r,
      h,
      r,
      ry,
      0,
      0,
      k,
    );
  }
  pipe(c, a, b, r, t = r, n = 8, k = this.kind) {
    const length = v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    q.setFromUnitVectors(up, v.normalize());
    return this.cyl(c, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, r, length, t, n, q, k);
  }
  hoop(c, x, y, z, r, t, rx = 0, ry = 0, k = this.kind) {
    return this.add(
      cached('tor' + t / r, () => new T.TorusGeometry(1, t / r, 6, 28)),
      c,
      x,
      y,
      z,
      r,
      r,
      r,
      ry,
      rx,
      0,
      k,
    );
  }
  spot(x, y, z, w, d, c = 0x172a29, k = 'shade', ry = 0) {
    return this.add(
      cached('pl', () => new T.PlaneGeometry()),
      c,
      x,
      y,
      z,
      w,
      d,
      1,
      ry,
      -Math.PI / 2,
      0,
      k,
    );
  }
  foliage(c, x, y, z, r, h, n = 9, ry = 0) {
    n = n > 6 ? 16 : n;
    const g = cached('fol' + n, () =>
      ringGeometry(
        [
          [0, 0.848, 0.41],
          [0.086, 1, 0.77],
          [0.238, 0.827, 0.96],
          [0.99, 0.063, 1.23],
        ],
        n,
        (i, f, l) => {
          const a = (TAU * i) / n;
          const trimmed = n > 6 && i % 2 === 0 && l < 3;
          const r = f * (trimmed ? 0.83 : 1);
          return [Math.sin(a) * r, Math.cos(a) * r, trimmed ? 0.066 : 0, trimmed ? 0.92 : 1.06];
        },
        false,
      ),
    );
    return this.add(g, c, x, y, z, r, h, r, ry);
  }
  flush(k) {
    const b = this.layers[k];
    if (!b) return;
    const mesh = new T.Mesh(b.finish(), this.mats[k]);
    if (b.plants) mesh.userData.plants = b.plants;
    mesh.castShadow = mesh.receiveShadow = k === 'body' || k === 'land';
    if (k === 'shade' || k === 'glow') mesh.renderOrder = k === 'shade' ? 1 : 2;
    this.out.add(mesh);
    delete this.layers[k];
  }
  finish() {
    Object.keys(this.layers).forEach((k) => this.flush(k));
    return this.out;
  }
}
