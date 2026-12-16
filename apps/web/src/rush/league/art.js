import * as T from './engine.js';
export const pi = Math.PI,
  tau = pi * 2,
  { sin, cos } = Math;
export function put(parent, obj, x = 0, y = 0, z = 0) {
  parent.add(obj);
  obj.position.set(x, y, z);
  return obj;
}
export const group = (...a) => put(a[0], new T.Group(), ...a.slice(1));
let geometries = new Map(),
  materials = new Map();
export function cached(k, fn) {
  if (!geometries.has(k)) geometries.set(k, fn());
  return geometries.get(k);
}
export function paint(c) {
  if (c.isMaterial) return c;
  if (!materials.has(c)) {
    const m =
      c[0] === '!'
        ? new T.MeshBasicMaterial({ color: c.slice(1) })
        : new T.MeshPhongMaterial({ color: c, shininess: 24, specular: 0x252539 });
    materials.set(c, m);
  }
  return materials.get(c);
}
export function mesh(g, geo, c, x, y, z) {
  return put(g, new T.Mesh(geo, paint(c)), x, y, z);
}
export function box(g, c, w, h, d, x, y, z, r = 0) {
  const q = mesh(
    g,
    r
      ? cached([w, h, d, r].join(), () => new T.RoundedBoxGeometry(w, h, d, 1, r))
      : cached('b', () => new T.BoxGeometry()),
    c,
    x,
    y,
    z,
  );
  if (!r) q.scale.set(w, h, d);
  return q;
}
export function orb(g, c, w, h, d, x, y, z) {
  const q = mesh(
    g,
    cached('s', () => new T.SphereGeometry(1, 16, 12)),
    c,
    x,
    y,
    z,
  );
  q.scale.set(w, h, d);
  return q;
}
export function cyl(g, c, t, b, h, x, y, z, n = 16) {
  return mesh(
    g,
    cached('c' + [t, b, h, n].join(), () => new T.CylinderGeometry(t, b, h, n)),
    c,
    x,
    y,
    z,
  );
}
export function ring(g, c, r, t, x, y, z) {
  return mesh(
    g,
    cached('r' + [r, t].join(), () => new T.TorusGeometry(r, t, 7, 32)),
    c,
    x,
    y,
    z,
  );
}
export function path(g, c, r, pts, n = 10) {
  return mesh(
    g,
    new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((v) => new T.Vector3(...v))), n, r, 6),
    c,
    0,
    0,
    0,
  );
}
export function bar(g, c, r, a, b) {
  const u = new T.Vector3(...a),
    v = new T.Vector3(...b),
    m = u.clone().lerp(v, 0.5);
  let q = cyl(g, c, r, r, u.distanceTo(v), m.x, m.y, m.z, 8);
  q.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.sub(u).normalize());
  return q;
}
export function canvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
export function flat(map, opt = {}) {
  return new T.MeshBasicMaterial({ map, ...opt });
}
export function panel(g, c, w, h, x, y, z) {
  let q = mesh(
    g,
    cached('p', () => new T.PlaneGeometry()),
    c,
    x,
    y,
    z,
  );
  q.scale.set(w, h, 1);
  return q;
}
export function radial(color, mode = false) {
  const tex = canvas(128, 128, (q, w) => {
    const gr = q.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'white');
    gr.addColorStop(0.48, '#ffffff66');
    gr.addColorStop(1, '#ffffff00');
    q.fillStyle = gr;
    q.fillRect(0, 0, w, w);
  });
  return flat(tex, {
    transparent: true,
    depthWrite: false,
    color,
    ...(mode ? { blending: T.AdditiveBlending } : {}),
  });
}
export function shade(g, m, w, d, x = 0, z = 0) {
  let a = panel(g, m, w, d, x, 0.018, z);
  a.rotation.x = -pi / 2;
  return a;
}
// Collapse stationary parts into vertex-coloured batches. Articulated joints stay independent.
export function batch(g) {
  g.updateWorldMatrix(true, true);
  const inv = g.matrixWorld.clone().invert(),
    parts = new Map();
  g.traverse((m) => {
    if (!m.isMesh) return;
    const a = m.material,
      solid = !a.map && !a.transparent;
    const k = solid ? a.type : a;
    if (!parts.has(k)) parts.set(k, []);
    const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    geo.applyMatrix4(new T.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    if (solid) {
      let arr = new Float32Array(geo.attributes.position.count * 3);
      for (let i = 0; i < arr.length; i += 3) a.color.toArray(arr, i);
      geo.setAttribute('color', new T.Float32BufferAttribute(arr, 3));
    }
    parts.get(k).push(geo);
  });
  g.clear();
  for (let [key, arr] of parts) {
    const mat =
      typeof key === 'string'
        ? key === 'MeshBasicMaterial'
          ? new T.MeshBasicMaterial({ vertexColors: true })
          : new T.MeshPhongMaterial({ vertexColors: true, shininess: 27, specular: 0x20202d })
        : key;
    mesh(g, merge(arr), mat, 0, 0, 0);
  }
  return g;
}
function merge(arr) {
  return arr.length === 1 ? arr[0] : T.mergeGeometries(arr);
}
export function dispose(objects) {
  const s = new Set();
  for (const obj of objects)
    obj.traverse((m) => {
      if (m.isInstancedMesh) s.add(m);
      if (m.geometry) s.add(m.geometry);
      if (m.material) {
        s.add(m.material);
        if (m.material.map) s.add(m.material.map);
      }
    });
  s.forEach((m) => m.dispose());
  geometries.clear();
  materials.clear();
}
export function text(q, words, x, y, size, color, limit = 2000) {
  q.fillStyle = color;
  q.font = size + 'px Anton,Impact,sans-serif';
  q.textAlign = 'center';
  q.textBaseline = 'middle';
  q.fillText(words, x, y, limit);
}
export function bolt(q, x, y, s, c) {
  q.save();
  q.translate(x, y);
  q.scale(s, s);
  q.fillStyle = c;
  q.fill(new Path2D('M-2 -12H8L-1 -2H6L-9 12L-4 2H-10Z'));
  q.restore();
}
