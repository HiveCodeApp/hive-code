import * as T from 'three';
import { battleFX } from './battleFX.js';
import { landscape } from './landscape.js';
import { materials, TAU } from './parts.js';
import { building, bot, buildingHeight } from './models.js';
import { B, trap, decor, defense as isTower, info } from './engine.js';
export { buildingHeight };

const size = (b) => B[b.type].size;
const linked = (type) => type === 'wall' || type === 'path';
const wallSet = (tiles) => new Set(tiles.map((b) => b.x + 64 * b.z));
function wallMask(o, walls) {
  const center = o.x + 64 * o.z;
  return [64, 1, -64, -1].reduce((m, d, i) => (walls.has(center + d) ? m | (1 << i) : m), 0);
}
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const half = Math.PI * 0.5;
const heading = 0.738,
  pitch = 0.697;
const sin = Math.sin(heading),
  cos = Math.cos(heading),
  tilt = Math.sin(pitch),
  lift = Math.cos(pitch);
const up = new T.Vector3(0, 1, 0),
  point = new T.Vector3(),
  axis = new T.Vector3(),
  matrix = new T.Matrix4();
const rot = new T.Quaternion(),
  scale = new T.Vector3(),
  color = new T.Color();
const identity = new T.Quaternion();
const animNames = [
  'stride',
  'orbit',
  'aim',
  'panel',
  'press',
  'hover',
  'bubbles',
  'idler',
  'hoverbot',
  'tailL',
  'tailR',
  'industryRotor',
];
function instantiate(template) {
  const g = template.clone();
  g.userData.movers = g.children.filter((o) => animNames.includes(o.name));
  return g;
}
// Keep each prop's own hit geometry for picking, but draw all equal static
// components in a single instanced call. Only layout edits rebuild matrices.
function staticProps(scene) {
  const batches = new Map();
  function release(batch) {
    scene.remove(batch);
    batch.dispose();
  }
  return function refresh(placed) {
    const groups = new Map();
    for (const g of placed.values()) {
      if (!g.userData.instanced || !g.visible) continue;
      g.updateMatrixWorld(true);
      g.traverseVisible((m) => {
        if (!m.isMesh) return;
        const key = m.geometry.id + ':' + m.material.id;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(m);
      });
    }
    for (const [key, node] of batches)
      if (!groups.has(key)) {
        release(node);
        batches.delete(key);
      }
    for (const [key, meshes] of groups) {
      let node = batches.get(key);
      if (!node || node.instanceMatrix.count < meshes.length) {
        if (node) release(node);
        const m = meshes[0],
          capacity = 2 ** Math.ceil(Math.log2(meshes.length));
        node = new T.InstancedMesh(m.geometry, m.material, capacity);
        node.renderOrder = m.renderOrder;
        node.castShadow = m.castShadow;
        node.receiveShadow = m.receiveShadow;
        batches.set(key, node);
        scene.add(node);
      }
      node.count = meshes.length;
      meshes.forEach((mesh, i) => node.setMatrixAt(i, mesh.matrixWorld));
      node.instanceMatrix.needsUpdate = true;
      node.boundingSphere = null;
    }
  };
}
function isChanged(buildings, snapshot) {
  if (buildings.length !== snapshot.length) return true;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i],
      old = snapshot[i];
    if (
      b !== old.ref ||
      b.level !== old.level ||
      b.x !== old.x ||
      b.z !== old.z ||
      b.type !== old.type ||
      b.hp <= 0 !== old.dead ||
      !!b.triggered !== old.triggered
    )
      return true;
  }
  return false;
}
const modelKey = (o, mask) =>
  o.type + '-' + o.level + '-' + (o.hp <= 0) + (mask ? '-' + mask : '') + (o.triggered ? '-spent' : '');
function animate(g, t, target = null) {
  for (const o of g.userData.movers) {
    switch (o.name) {
      case 'industryRotor':
        o.rotation.z = -t * 1.47;
        break;
      case 'idler':
        o.rotation.x = t * 4.65;
        break;
      case 'hoverbot': {
        o.position.y = 0.63 + 0.07 * Math.sin(t * 4);
        o.rotation.z = 0.042 * Math.sin(t * 2.3);
        for (const side of [-1, 1]) {
          const fan = o.getObjectByName(side < 0 ? 'fanL' : 'fanR');
          if (fan) fan.rotation.y = -side * t * 9;
        }
        break;
      }
      case 'tailL':
      case 'tailR': {
        const side = o.name === 'tailL' ? -1 : 1;
        o.rotation.y = side * 0.25 + 0.15 * Math.sin(t * 5 + side * 0.57);
        o.rotation.x = 0.069 * Math.cos(t * 4.3 + side);
        break;
      }
      case 'stride':
        o.position.y = 0.412 + 0.038 * Math.sin(t * 10);
        o.rotation.z = Math.sin(t * 5) * 0.071;
        break;
      case 'orbit':
        o.rotation.y = t * 0.813;
        break;
      case 'aim':
        o.rotation.y = target ?? 0.72 + 1.32 * Math.sin(t * 0.43);
        break;
      case 'panel':
        o.rotation.x = 0.356 + 0.074 * Math.sin(t * 0.66);
        o.rotation.y = 0.26 + 0.12 * Math.sin(t * 0.427);
        break;
      case 'press':
        o.position.y = 1.441 + 0.104 * Math.sin(t * 3.8);
        o.rotation.y = t * 1.73;
        break;
      case 'hover': {
        o.position.y = 3.089 + 0.118 * Math.sin(t * 1.875);
        o.rotation.set(
          -0.343 + Math.sin(t * 0.81) * 0.083,
          0.74 + Math.sin(t * 1.195) * 0.306,
          0.044 * Math.sin(t * 1.3),
          'YXZ',
        );
        const eyes = o.getObjectByName('eyes');
        const phase = Math.abs((t % 5.12) - 3.57);
        eyes.scale.y = 0.12 + 0.88 * Math.min(1, phase / 0.103);
        break;
      }
      case 'bubbles':
        o.position.y = 1.119 + 0.093 * Math.sin(t * 1.902);
        o.rotation.y = 0.81 * t;
        break;
    }
  }
}
function effects(scene, mats) {
  const batches = [];
  function batch(geo, max, opacity = 1, onTop = false, opts = {}) {
    const mat = new T.MeshBasicMaterial({
      transparent: true,
      opacity,
      depthWrite: false,
      depthTest: !onTop,
      ...opts,
    });
    const node = new T.InstancedMesh(geo, mat, max);
    node.count = 0;
    node.frustumCulled = false;
    node.instanceMatrix.setUsage(T.DynamicDrawUsage);
    node.renderOrder = onTop ? 7 : opacity < 0.9 ? 3 : 4;
    scene.add(node);
    batches.push(node);
    return (c, x, y, z, w, h, d, q = identity) => {
      const i = node.count;
      if (i >= max) return;
      matrix.compose(point.set(x, y, z), q, scale.set(w, h, d));
      node.setMatrixAt(i, matrix);
      node.setColorAt(i, color.set(c));
      node.count++;
    };
  }
  const plane = () => new T.PlaneGeometry().rotateX(-half);
  const deployTile = batch(plane(), 1024, 0.175),
    deployEdge = batch(plane(), 1700, 0.68);
  const deployOverlay = batches.splice(0);
  let deployed = null,
    terrainKey = null;
  const block = batch(plane(), 260, 0.175),
    line = batch(plane(), 1110, 0.68);
  const bracket = batch(plane(), 2048, 0.96, true);
  const ring = batch(new T.RingGeometry(0.986, 1, 96).rotateX(-half), 72, 0.99);
  const spot = batch(new T.CircleGeometry(1, 80).rotateX(-half), 40, 0.135);
  const zone = batch(new T.CircleGeometry(1, 72).rotateX(-half), 80, 0.119);
  const perimeter = batch(new T.RingGeometry(0.988, 1, 96).rotateX(-half), 80, 0.7);
  const ranges = new Map();
  const particle = batch(new T.IcosahedronGeometry(1), 1200, 1);
  const beam = batch(new T.CylinderGeometry(1, 1, 1, 6), 1050);
  const shaft = batch(new T.CylinderGeometry(0.95, 1, 1, 32, 1, true), 40, 0.12);
  const glow = batch(new T.PlaneGeometry(), 350, 0.73, false, {
    map: mats.glow.map,
    blending: T.AdditiveBlending,
  });
  const gleam = batch(new T.OctahedronGeometry(1), 620, 0.95);
  const smoke = batch(new T.PlaneGeometry(), 145, 0.41, false, { map: mats.shade.map });
  const arc = batch(new T.RingGeometry(0.963, 1, 20, 1, 0, 1.128).rotateX(-half), 140, 0.887);
  const wing = batch(new T.CircleGeometry(1, 10).rotateX(-half), 214, 0.992, false, { side: T.DoubleSide });
  const insignia = batch(new T.RingGeometry(0.909, 1, 6).rotateX(-half), 86, 0.98);
  const circlet = batch(new T.RingGeometry(0.926, 1, 48).rotateX(-half), 85, 0.97);
  const shield = batch(new T.IcosahedronGeometry(1, 1), 70, 0.123);
  const lattice = batch(new T.IcosahedronGeometry(1, 1), 10, 0.315, false, { wireframe: true });
  const rune = batch(new T.PlaneGeometry(), 250, 0.968);
  const starShape = new T.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i * TAU) / 10,
      d = i % 2 ? 0.435 : 1;
    if (!i) starShape.moveTo(0, 1);
    else starShape.lineTo(d * Math.sin(a), d * Math.cos(a));
  }
  starShape.closePath();
  const star = batch(new T.ShapeGeometry(starShape), 150, 0.992, false, { side: T.DoubleSide });
  const billboard = new T.Quaternion().setFromEuler(new T.Euler(-pitch, heading, 0, 'YXZ'));
  const euler = new T.Euler();
  const turn = (yaw, roll = 0) => rot.setFromEuler(euler.set(0, yaw, roll, 'YXZ'));
  const light = (c, x, y, z, d) => glow(c, x, y, z, d, d, 1, billboard);
  const block3d = batch(new T.BoxGeometry(), 360, 0.99);
  const fx = battleFX({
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
  });
  function heroes(units, t) {
    for (const u of units) {
      if (u.hp <= 0) continue;
      const { type, x, z } = u,
        atlas = type === 'atlas',
        iris = type === 'iris',
        nova = type === 'nova',
        sage = type === 'sage';
      if (atlas || iris || nova || sage) {
        const c = atlas ? 0x4bdcff : iris ? 0xff88dc : nova ? 0xffc665 : 0x75efd5,
          d = (atlas ? 0.95 : 0.842) + 0.038 * Math.sin(t * 3);
        spot(c, x, 0.083, z, d, 1, d);
        circlet(c, x, 0.098, z, d, 1, d);
        if (atlas) insignia(0xf0ffff, x, 0.11, z, d * 0.878, 1, d * 0.878, turn(t * 0.31));
        const n = atlas ? 6 : nova ? 8 : sage ? 4 : 5;
        for (let j = 0; j < n; j++) {
          const a = t * (atlas ? 0.31 : -0.42) + (TAU * j) / n;
          const px = x + d * Math.cos(a),
            pz = z - d * Math.sin(a);
          if (atlas) gleam(0xe4faff, px, 0.142, pz, 0.083, 0.127, 0.083, turn(a));
          else if (nova) gleam(0xffe393, px, 0.14, pz, 0.072, 0.11, 0.194, turn(a + half));
          else if (sage) {
            rune(0xe6ffef, px, 0.18, pz, 0.214, 0.078, 1, billboard);
            rune(0xe6ffef, px, 0.18, pz, 0.078, 0.214, 1, billboard);
          } else star(0xffefad, px, 0.136, pz, 0.133, 0.133, 0.133, billboard);
        }
      }
      if (u.shield > 0) {
        const d = atlas ? 0.987 : iris || nova || sage ? 0.904 : u.type === 'tank' ? 0.731 : 0.509;
        const color = 0x7eeeff;
        shield(color, x, d * 0.884, z, d, d, d);
        insignia(color, x, 0.193, z, d * 0.941, 1, d * 0.941, turn(-t * 0.427));
      }
    }
  }
  function heal(x, z, tx, tz, c, p, start = 0.886, end = 0.886) {
    // A rising stream of green beads travels from Patch to its patient.
    for (let i = 0; i < 9; i++) {
      const a = p * 1.72 - i * 0.071;
      if (a < 0 || a > 1) continue;
      const h = start + (end - start) * a + 0.668 * Math.sin(a * Math.PI),
        r = (1 - i * 0.087) * 0.111;
      const u = x + (tx - x) * a,
        v = z + (tz - z) * a;
      particle(i === 0 ? 0xf3fff3 : c, u, h, v, r, r, r);
      if (i % 3 === 0) light(c, u, h, v, r * 6.31);
    }
    const d = 0.571 + 0.204 * Math.sin(p * Math.PI);
    circlet(c, tx, 0.119, tz, d, 1, d);
    for (let i = 0; i < 3; i++) {
      const a = p * 1.25 - 0.177 * i;
      if (a < 0 || a > 1) continue;
      const u = tx + 0.33 * Math.cos(i * 2.094),
        v = tz + 0.33 * Math.sin(i * 2.094);
      const h = end - 0.27 + 1.032 * a,
        s = 0.361 * Math.sin(Math.PI * a);
      rune(c, u, h, v, s, s * 0.326, 1, billboard);
      rune(c, u, h, v, s * 0.326, s, 1, billboard);
      light(c, u, h, v, s * 2.4);
    }
  }
  function roofHeight(buildings, x, z) {
    const b = buildings.find(
      (o) =>
        o.hp > 0 && !trap(o) && !decor(o) && x >= o.x && x < o.x + size(o) && z >= o.z && z < o.z + size(o),
    );
    return b ? buildingHeight(b) + 0.084 : 0.805;
  }
  function lightning(x, z, tx, tz, c, p, buildings) {
    // Keep the endpoints anchored while the inner segments fork and flicker.
    const dx = tx - x,
      dz = tz - z,
      length = Math.hypot(dx, dz) || 1;
    const n = Math.min(11, 3 + Math.ceil(length * 1.51));
    const seed = x * 11.1 + tz * 32.9 + Math.floor(p * 4) * 19.47;
    const start = roofHeight(buildings, x, z),
      end = roofHeight(buildings, tx, tz);
    let u = x,
      v = z,
      h = start;
    for (let i = 1; i <= n; i++) {
      const a = i / n,
        bend = Math.sin(Math.PI * a);
      const w = Math.sin(seed + i * 16.43) * 0.264 * bend;
      const xx = x + a * dx + (w * dz) / length,
        zz = z + a * dz - (w * dx) / length;
      const y = start + (end - start) * a + bend * (0.164 + 0.258 * Math.sin(i * 8.81 + seed));
      const size = 0.081 - 0.064 * p;
      fire(c, u, h, v, xx, y, zz, size);
      fire(0xfffaff, u, h + 0.028, v, xx, y + 0.028, zz, size * 0.431);
      if (i === 2 || i === n - 2) {
        const d = i === 2 ? 1 : -1;
        fire(c, xx, y, zz, xx + (d * 0.425 * dz) / length, y + 0.247, zz - (d * 0.425 * dx) / length, 0.024);
      }
      if (i % 2 === 0) light(c, xx, y, zz, 0.599);
      u = xx;
      v = zz;
      h = y;
    }
    fragments(c, tx, end, tz, p, 0.814, 8);
    light(c, tx, end, tz, 1.12 - p * 0.75);
  }
  function bastion(x, z, c, f, r, t) {
    const d = r * Math.min(1, f.t * 5, (f.life - f.t) * 4);
    const h = d * (0.62 + 0.033 * Math.cos(t * 2.42));
    shield(c, x, 0.05, z, d, h, d);
    lattice(c, x, 0.05, z, d, h, d);
    ring(0xb5f8ff, x, 0.074, z, d, 1, d);
    for (let i = 0; i < 12; i++) {
      const a = (i * TAU) / 12,
        dx = d * Math.sin(a),
        dz = d * Math.cos(a);
      const hh = 0.225 + 0.098 * Math.sin(i * 1.42 + t * 3.6);
      gleam(0xc7f9ff, x + dx, hh, z + dz, 0.065, hh, 0.065);
      if (i % 2 === 0) {
        light(c, x + dx, 0.252, z + dz, 0.924);
        arc(c, x, 0.093, z, 0.941 * d, 1, 0.941 * d, turn(a));
      }
    }
  }
  function starfall(x, z, c, p, r, buildings) {
    const extent = r * Math.min(1, p * 10, (1 - p) * 7);
    ring(c, x, 0.09, z, extent, 1, extent);
    spot(c, x, 0.082, z, extent, 1, extent);
    for (let j = 0; j < 9; j++) {
      const a = j * 2.39996,
        dx = r * 0.782 * Math.sqrt(j / 8) * Math.cos(a),
        dz = r * 0.782 * Math.sqrt(j / 8) * Math.sin(a);
      const local = (p - j * 0.047) * 1.634;
      if (local < 0 || local > 1) continue;
      const u = x + dx,
        v = z + dz,
        ground = roofHeight(buildings, u, v);
      if (local < 0.53) {
        const d = 1 - local / 0.53;
        const xx = u - 1.201 * d,
          zz = v + 0.221 * d,
          h = ground + 4.616 * d;
        const s = j === 0 ? 0.442 : 0.278;
        fire(c, xx, h, zz, xx - 0.464, h + 1.763, zz + 0.086, 0.074);
        fire(0xfff5c5, xx, h, zz, xx - 0.263, h + 1.117, zz + 0.049, 0.034);
        star(0xffefa5, xx, h, zz, s, s, s, billboard);
        light(c, xx, h, zz, s * 4.93);
      } else {
        const q = (local - 0.53) / 0.47,
          d = 0.173 + q * 0.682;
        arc(c, u, 0.121, v, d, 1, d, turn(j + q * 4));
        fragments(j % 2 ? 0xffde8f : c, u, ground, v, q, 1.23, 11);
        light(c, u, ground, v, 1.91 * (1 - q));
        star(0xfffae4, u, ground + q * 0.915, v, 0.254 * (1 - q), 0.254 * (1 - q), 0.23, billboard);
      }
    }
  }
  function fragments(c, x, y, z, t, r, n) {
    for (let i = 0; i < n; i++) {
      const a = i * 2.39996 + x * 0.61 + z * 0.347,
        dist = (0.28 + t) * r * (0.59 + 0.28 * Math.cos(i * 3.21));
      const h = 0.51 + Math.cos(i * 1.433) * 0.465;
      const dx = Math.cos(a) * dist,
        dz = Math.sin(a) * dist;
      const dy = (h * 1.65 * t - 1.03 * t * t) * r;
      const u = x + dx,
        v = z + dz,
        p = Math.max(0.073, y + dy);
      const s = (1 - t) * 0.046 * r;
      rot.setFromUnitVectors(up, axis.set(dx, dy - 0.43 * t * r, dz).normalize());
      gleam(i % 3 ? c : 0xfff7bc, u, p, v, s, s * 4.96, s, rot);
    }
  }
  function wildlife(time, quality) {
    if (quality === 'eco') return;
    const count = quality === 'ultra' ? 16 : 11;
    for (let j = 0; j < count; j++) {
      const a = (j * TAU) / count + 0.208 * Math.sin(time * 0.256 + j * 1.116);
      const r = 9.3 + 1.35 * Math.sin(time * 0.342 + j * 3.87);
      const x = 15.4 + Math.cos(a) * r,
        z = 15.4 + Math.sin(a) * r;
      const y = 0.573 + 0.201 * Math.sin(time * 2.33 + j * 4) + 0.254 * Math.sin(time * 0.79 - j);
      const c = [0x65cbff, 0xff9549, 0xfff1ab, 0xe586ed][j % 4];
      const flap = 0.513 + 0.641 * Math.sin(time * 19.4 + j * 5);
      const yaw = a + 0.931 * Math.sin(time * 0.83 + j);
      const f = Math.sin(yaw),
        l = Math.cos(yaw);
      for (const s of [-1, 1]) {
        const dx = s * Math.cos(flap) * 0.093,
          dy = 0.093 * Math.sin(flap);
        const u = x + l * dx,
          v = z - f * dx;
        wing(0x36264f, u, y + dy, v, 0.108, 1, 0.091, turn(yaw, s * flap));
        wing(c, u, y + dy + 0.006, v, 0.091, 1, 0.077, turn(yaw, s * flap));
        wing(
          c,
          x + dx * 0.61 * l - 0.096 * f,
          y + 0.601 * dy,
          z - dx * 0.61 * f - 0.096 * l,
          0.064,
          1,
          0.071,
          turn(yaw, s * flap),
        );
      }
      particle(0x352940, x, y + 0.012, z, 0.022, 0.022, 0.11, turn(yaw));
    }
    for (let i = 0; i < 86; i++) {
      const a = i * 2.39996 + time * 0.017,
        r = 7.3 + Math.sin(i * 14.37) * 3.64 + 2.28;
      const x = 15.4 + Math.cos(a) * r,
        z = 15.4 + Math.sin(a) * r;
      const phase = (i * 0.301 + time * 0.098) % 1,
        y = 0.111 + phase * 1.62;
      const s = 0.025 * Math.sin(phase * Math.PI) * (0.68 + 0.313 * Math.sin(i * 7 + time * 1.328));
      gleam(0xfff4a8, x, y, z, s, s * 1.4, s);
      if (i % 4 === 0) light(0xffef84, x, y, z, s * 12);
    }
  }
  function seasonParticles(act, t) {
    const frozen = act === 3 || act === 7,
      leaf = act === 2;
    const c = [0, 0xb8faff, 0xffba5a, 0xf0fbff, 0xffcaf9, 0xaffcff, 0xff984f, 0xe8d7ff][act];
    const count = frozen ? 120 : 68;
    for (let i = 0; i < count; i++) {
      const a = i * 2.39996 + 0.041 * Math.sin(i + t * 0.65);
      const r = 4.8 + ((i * 0.68) % 13.3);
      const x = 16 + Math.cos(a) * r,
        z = 16 + Math.sin(a) * r;
      const p = (t * (leaf ? 0.226 : 0.166) + i * 0.7823) % 1;
      const y = (leaf || frozen ? 1 - p : p) * 2.8;
      const s = Math.sin(p * Math.PI) * (leaf ? 0.079 : 0.04);
      if (act === 5) {
        particle(c, x, y, z, s, s, s);
        if (i % 4 === 0) light(c, x, y, z, s * 13);
        continue;
      }
      if (act === 7 && i % 4 === 0) light(0x9fffe2, x, y, z, s * 14);
      gleam(c, x, y, z, s, leaf ? s * 1.578 : s, s * 0.74, turn(t + i, 1.04));
      if (!frozen && !leaf && i % 3 === 0) light(c, x, y, z, s * 9.6);
    }
  }
  function fire(c, x, y, z, tx, ty, tz, r) {
    axis.set(tx - x, ty - y, tz - z);
    const l = axis.length();
    rot.setFromUnitVectors(up, axis.normalize());
    beam(c, (x + tx) * 0.5, (y + ty) * 0.5, (z + tz) * 0.5, r, l, r, rot);
  }
  function unitStatus(u, t) {
    const { x, z } = u;
    if (u.reboot > 0) {
      const p = (t * 2.4 + u.x * 0.26) % 1;
      for (const s of [-1, 1])
        fire(
          0x70ffdf,
          x + s * 0.16 * cos,
          1.09 + p * 0.49,
          z - s * 0.16 * sin,
          x,
          1.23 + p * 0.49,
          z,
          0.041 * (1 - p),
        );
    }
    if (u.slow > 0) {
      const r = 0.392;
      circlet(0x92edff, x, 0.131, z, r, 1, r);
      for (let i = 0; i < 4; i++) {
        const a = i * half + t * 0.44;
        gleam(0xbdfeff, x + r * Math.sin(a), 0.168, z + r * Math.cos(a), 0.052, 0.151, 0.052, turn(a, 0.32));
      }
    }
    if (u.stun > 0)
      for (let i = 0; i < 3; i++) {
        const a = (i * TAU) / 3 + t * 4.8;
        star(
          0xffde66,
          x + 0.327 * Math.cos(a),
          1.021 + 0.072 * Math.sin(a * 2),
          z + 0.327 * Math.sin(a),
          0.117,
          0.117,
          0.117,
          billboard,
        );
      }
    if (u.weaken > 0) {
      const h = 0.978 + 0.113 * Math.cos(t * 5);
      for (const s of [-1, 1])
        fire(0xda89ff, x + 0.133 * cos * s, h + 0.11, z - 0.133 * sin * s, x, h, z, 0.036);
    }
  }
  function defense(f, c, p, buildings) {
    const { type, x, z, tx, tz } = f,
      start = roofHeight(buildings, x, z);
    if (type === 'coil') {
      lightning(x, z, tx, tz, c, p, buildings);
      light(0xe0c6ff, x, start, z, 1 - p);
      return;
    }
    if (type === 'relay') {
      const end = roofHeight(buildings, tx, tz);
      heal(x, z, tx, tz, c, p, start, end);
      arc(c, tx, end, tz, 0.73, 1, 0.73, turn(p * 4.7));
      arc(c, tx, end, tz, 0.73, 1, 0.73, turn(p * 4.7 + Math.PI));
      return;
    }
    const dx = tx - x,
      dz = tz - z,
      h = 0.553;
    if (type === 'prism') {
      const charge = f.ramp || 1,
        w = (0.045 + 0.019 * charge) * (1 - p * 0.641);
      fire(c, x, start, z, tx, h, tz, w);
      fire(0xfffbdd, x, start + 0.027, z, tx, h + 0.027, tz, w * 0.426);
      light(c, x, start, z, 0.677 + 0.178 * charge);
      light(c, tx, h, tz, (1.062 + 0.141 * charge) * (1 - p * 0.57));
      fragments(0xffd4f4, tx, h, tz, p, 0.59 + 0.093 * charge, 8);
      return;
    }
    const r = f.radius || 1.7,
      a = Math.min(1, p * 1.81);
    const u = x + dx * a,
      v = z + dz * a,
      y = start + (h - start) * a + 0.517 * Math.sin(a * Math.PI);
    if (a < 1) {
      gleam(c, u, y, v, 0.179, 0.296, 0.179, turn(p * 6, p * 5.6));
      light(c, u, y, v, 1.09);
      for (let i = 0; i < 4; i++) {
        const q = Math.max(0, a - (i + 1) * 0.062);
        particle(
          0xdff9ff,
          x + dx * q,
          start + (h - start) * q + 0.517 * Math.sin(q * Math.PI),
          z + dz * q,
          0.082,
          0.082,
          0.082,
        );
      }
    } else {
      const d = r * Math.min(1, (p - 0.551) * 2.63);
      ring(c, tx, 0.119, tz, d, 1, d);
      spot(c, tx, 0.074, tz, d, 1, d);
      for (let i = 0; i < 12; i++) {
        const angle = (i * TAU) / 12;
        gleam(
          i % 2 ? c : 0xe4ffff,
          tx + Math.cos(angle) * d,
          0.251,
          tz + Math.sin(angle) * d,
          0.091,
          0.241,
          0.091,
          turn(angle, 0.19),
        );
      }
    }
  }
  function trigger(type, x, z, c, p, r) {
    const d = r * Math.min(1, Math.sqrt(p * 1.74)),
      fade = 1 - p;
    ring(c, x, 0.117, z, d, 1, d);
    light(c, x, 0.39, z, fade * 2.1);
    if (type === 'spark') {
      fragments(0xffc43e, x, 0.34, z, p, r * 1.29, 19);
      fragments(0xfffbaf, x, 0.467, z, p, r * 0.674, 11);
      spot(c, x, 0.071, z, d, 1, d);
    } else if (type === 'cachetrap') {
      for (let i = 0; i < 7; i++) {
        const a = (i * TAU) / 7 + 2.83 * p;
        const s = fade * 0.257;
        star(0xffdc39, x + d * Math.sin(a), 0.321 + p * 1.199, z + d * Math.cos(a), s, s, s, billboard);
      }
      insignia(c, x, 0.139, z, d, 1, d, turn(p * 2.32));
    } else if (type === 'snare') {
      const height = 0.143 + Math.sin(p * Math.PI) * 0.59;
      for (let i = 0; i < 8; i++) {
        const a = (i * TAU) / 8;
        fire(c, x, 0.113, z, x + d * Math.sin(a), height, z + d * Math.cos(a), fade * 0.031);
      }
      for (let j = 0; j < 3; j++) circlet(c, x, height, z, d * (1 - j * 0.27), 1, d * (1 - j * 0.27));
    } else {
      for (let i = 0; i < 3; i++) {
        const a = p - i * 0.132;
        if (a <= 0) continue;
        const w = a * r;
        ring(c, x, 0.22 + a * 0.671, z, w, 1, w);
        shaft(c, x, 0.134 + a * 0.21, z, w, 0.394, w);
      }
    }
  }
  function upgrade(reward, t) {
    const { x, z, d, h, start } = reward,
      p = (t - start) / 1.12;
    const r = d * 0.73 + 0.37 * Math.sin(p * half),
      lift = h * Math.min(1, p * 1.79);
    const s = Math.sin(p * Math.PI);
    const mint = 0x8affd9,
      gold = 0xffd060;
    for (let i = 0; i < 4; i++) {
      const a = half * i + p * 4.7;
      arc(i % 2 ? mint : gold, x, 0.111 + lift, z, r, 1, r, turn(a));
      const xx = x + Math.cos(a) * r,
        zz = z - Math.sin(a) * r;
      light(gold, xx, lift + 0.218, zz, 0.636 * s);
      star(0xffed91, xx, lift + 0.218, zz, 0.171 * s, 0.171 * s, 0.171 * s, billboard);
    }
    if (p < 0.63) shaft(mint, x, 0.112 + lift * 0.5, z, d * 0.706, lift, d * 0.706);
    for (let j = 0; j < 2; j++) {
      const y = h + 0.263 + p * 1.251 - j * 0.301;
      for (const a of [-1, 1])
        fire(j ? mint : gold, x + a * 0.31 * cos, y - 0.221, z - a * 0.31 * sin, x, y, z, 0.072 * s);
    }
    if (p > 0.39) fragments(0xffde70, x, h + 0.531, z, (p - 0.39) / 0.61, d * 0.811, 17);
  }
  function border(x, z, w, c, t = 0.055) {
    for (const s of [-1, 1]) {
      line(c, x + s * w * 0.5, 0.056, z, t, 1, w + t);
      line(c, x, 0.056, z + s * w * 0.5, w, 1, t);
    }
  }
  return function draw(v, t, key, quality, act, rewards) {
    for (const g of batches) g.count = 0;
    for (const event of rewards) upgrade(event, t);
    if (!v.battle && !v.grid) wildlife(t, quality);
    if (act > 0 && quality !== 'eco') seasonParticles(act, t);
    if (v.grid && !v.deploying) {
      for (let i = 0; i <= 32; i++) {
        line(0xfaffd9, i, 0.029, 16, 0.021, 1, 32);
        line(0xfaffd9, 16, 0.029, i, 32, 1, 0.021);
      }
      block(0x174b42, 16, 0.019, 16, 32, 1, 32);
      border(16, 16, 32, 0xfaffd9);
    }
    const active = v.deploying && v.canDeploy && !v.battle?.done;
    for (const g of deployOverlay) g.visible = !!active;
    if (active && (deployed !== v.battle || terrainKey !== key)) {
      deployed = v.battle;
      terrainKey = key;
      for (const g of deployOverlay) g.count = 0;
      for (let i = 0; i < 32; i++)
        for (let j = 0; j < 32; j++) {
          const x = i + 0.5,
            z = j + 0.5;
          if (!v.canDeploy(x, z)) continue;
          deployTile(0x41ffcd, x, 0.032, z, 0.98, 1, 0.98);
          for (const d of [-1, 1]) {
            if (!v.canDeploy(x + d, z)) deployEdge(0x83fff0, x + 0.5 * d, 0.036, z, 0.049, 1, 1);
            if (!v.canDeploy(x, z + d)) deployEdge(0x83fff0, x, 0.036, z + 0.5 * d, 1, 1, 0.049);
          }
        }
      for (const g of deployOverlay)
        if (g.count) {
          g.instanceMatrix.needsUpdate = true;
          g.instanceColor.needsUpdate = true;
        }
    }
    if (!v.battle) deployed = null;
    if (v.coverage && !v.battle) {
      for (const tower of v.buildings) {
        if (tower.id === v.selected || !(isTower(tower) || trap(tower))) continue;
        const key = tower.type + tower.level;
        if (!ranges.has(key)) ranges.set(key, info(null, tower.type, tower.level).range);
        const radius = ranges.get(key),
          x = tower.x + size(tower) * 0.5,
          z = tower.z + size(tower) * 0.5;
        const col = trap(tower) ? 0xff9a40 : tower.type === 'relay' ? 0x77ff95 : 0x62dcff;
        zone(col, x, 0.041, z, radius, 1, radius);
        perimeter(col, x, 0.048, z, radius, 1, radius);
      }
    }
    const b = v.ghost || v.buildings.find((o) => o.id === v.selected);
    if (b) {
      const w = size(b),
        x = b.x + w * 0.5,
        z = b.z + w * 0.5;
      for (const tile of b.tiles?.length ? b.tiles : [b]) {
        const c = v.ghost ? ((tile.valid ?? b.valid) ? 0x64ffc3 : 0xff414a) : 0xfff7a4;
        const d = tile.type ? size(tile) : w,
          px = tile.x + d * 0.5,
          pz = tile.z + d * 0.5;
        const many = b.tiles?.length > 1;
        block(c, px, 0.042, pz, d + (many ? 0.03 : 0.33), 1, d + (many ? 0.03 : 0.33));
        border(px, pz, d + (many ? 0 : 0.168 + 0.061 * Math.sin(t * 5)), c, many ? 0.035 : 0.094);
        if (v.ghost && !many) border(px, pz, d + 0.354, c, 0.032);
        const edge = d * 0.5 + (many ? 0 : 0.132),
          length = many ? 0.171 : 0.294;
        for (const i of [-1, 1])
          for (const j of [-1, 1]) {
            const u = px + i * edge,
              r = pz + j * edge;
            bracket(c, u - i * length * 0.5, 0.08, r, length + 0.073, 1, 0.093);
            bracket(c, u, 0.08, r - j * length * 0.5, 0.093, 1, length + 0.073);
          }
      }
      if (v.range > 0) {
        const c = v.ghost ? (b.valid ? 0x64ffc3 : 0xff414a) : 0xfff7a4;
        ring(c, x, 0.054, z, v.range, 1, v.range);
        spot(c, x, 0.047, z, v.range, 1, v.range);
      }
    }
    if (v.aim) {
      const { x, z, radius: r, color: c } = v.aim;
      ring(c, x, 0.085, z, r, 1, r);
      spot(c, x, 0.067, z, r, 1, r);
      ring(0xffffff, x, 0.09, z, 0.26, 1, 0.26);
      for (let j = 0; j < 20; j++) {
        const a = (j * TAU) / 20 + t * 0.22;
        particle(c, x + Math.cos(a) * r, 0.22, z + Math.sin(a) * r, 0.05, 0.11, 0.05);
      }
    }
    if (v.battle) heroes(v.units || [], t);
    for (const unit of v.units || []) if (unit.hp > 0) unitStatus(unit, t);
    for (const f of v.fx || []) {
      const { type, x, z, tx, tz } = f,
        c = f.color || 0xffd774,
        age = f.t / f.life,
        r = f.radius || 0.9;
      if (type === 'mend' || type === 'reboot') {
        fx.repair(f, c, age, r, t);
        continue;
      }
      if (type === 'surge' || type === 'mortar' || type === 'supernova') {
        fx.detonate(f, c, age, r, v.buildings);
        continue;
      }
      if (type === 'volt') {
        fx.shock(f, c, age, r);
        continue;
      }
      if (type === 'glitch') {
        fx.glitch(f, c, age, v.buildings);
        continue;
      }
      if (type === 'hit') {
        fx.melee(f, c, age, v.units || []);
        continue;
      }
      if (type === 'shot' && f.source === 'mortar') {
        fx.shell(f, c, age, v.buildings);
        continue;
      }
      if (type === 'coil' || type === 'prism' || type === 'relay' || type === 'frost') {
        defense(f, c, age, v.buildings);
        continue;
      }
      if (type === 'spark' || type === 'snare' || type === 'cachetrap' || type === 'echo') {
        trigger(type, x, z, c, age, r);
        continue;
      }
      if (type === 'heal') {
        heal(x, z, tx, tz, c, age);
        continue;
      }
      if (type === 'arc') {
        lightning(x, z, tx, tz, c, age, v.buildings);
        continue;
      }
      if (type === 'bastion') {
        bastion(x, z, c, f, r, t);
        continue;
      }
      if (type === 'starfall') {
        starfall(x, z, c, age, r, v.buildings);
        continue;
      }
      if (type === 'pulse' || type === 'shot') {
        const gun = v.buildings.find((b) => b.type === 'turret' && b.x + 1 === x && b.z + 1 === z);
        const px = x + (tx - x) * age,
          pz = z + (tz - z) * age;
        if (type === 'pulse') {
          const h = 1.85 - 1.42 * age + Math.sin(age * Math.PI) * 1.78;
          particle(c, px, h, pz, 0.191, 0.191, 0.191);
          light(c, px, h, pz, 1.243);
          for (let j = 1; j < 5; j++) {
            const d = age - 0.026 * j;
            if (d > 0)
              particle(
                0xffccf5,
                x + (tx - x) * d,
                1.85 - 1.42 * d + Math.sin(d * Math.PI) * 1.78,
                z + (tz - z) * d,
                0.075,
                0.075,
                0.075,
              );
          }
          if (age > 0.68) {
            const p = (age - 0.68) / 0.32;
            ring(c, tx, 0.1, tz, r * p, 1, r * p);
            spot(c, tx, 0.074, tz, r * p, 1, r * p);
            light(c, tx, 0.582, tz, r * 1.5);
            fragments(c, tx, 0.464, tz, p, r, 12);
          }
        } else {
          const h = gun ? 1.694 : f.source === 'sage' ? 1.039 : 0.59;
          const end = gun ? 0.406 : roofHeight(v.buildings, tx, tz);
          const y = h + (end - h) * age;
          if (f.source === 'iris') star(0xffe5a0, px, y, pz, 0.233, 0.233, 0.233, billboard);
          if (f.source === 'sage') gleam(0xbaffee, px, y, pz, 0.185, 0.315, 0.185, turn(age * 7, age * 4));
          if (f.source === 'ranger') {
            const yaw = Math.atan2(tx - x, tz - z);
            for (const side of [-1, 1]) {
              const u = x + side * 0.31 * Math.cos(yaw),
                v = z - side * 0.31 * Math.sin(yaw);
              fire(c, u, 0.36, v, px, y, pz, 0.031 * (1 - age));
            }
          }
          light(c, x, h, z, (1 - age) * 1.36);
          const w = 1 - age * 0.68;
          fire(c, x, h, z, tx, end, tz, 0.052 * w);
          fire(0xfffee2, x, h + 0.012, z, tx, end + 0.012, tz, 0.021 * w);
          light(c, px, h + (end - h) * age, pz, 0.81);
          light(c, tx, end, tz, 1.107 * w);
          fragments(c, tx, end, tz, age, 0.626, 6);
          particle(0xfffdcc, px, h + (end - h) * age, pz, 0.124, 0.124, 0.124);
        }
      } else if (type === 'freeze' || type === 'boost') {
        const radius = r * Math.min(1, f.t * 5, (f.life - f.t) * 4);
        ring(c, x, 0.066, z, radius, 1, radius);
        spot(c, x, 0.052, z, radius, 1, radius);
        shaft(c, x, 0.47, z, radius, 0.91, radius);
        for (let j = 0; j < 4; j++) {
          const a = j * half + t * 0.637;
          arc(0xeaffff, x, 0.061, z, radius * 0.944, 1, radius * 0.944, turn(a));
          const u = x + Math.sin(a) * radius,
            v = z + Math.cos(a) * radius;
          light(c, u, 0.313, v, 0.881);
        }
        for (let i = 0; i < 25; i++) {
          const a = (TAU * i) / 25 + t * 0.48;
          const u = x + Math.sin(a) * radius,
            v = z + Math.cos(a) * radius;
          const y = ((i * 0.618 + t * 0.632) % 1) * 1.4;
          if (type === 'freeze') {
            gleam(i % 3 ? c : 0xedffff, u, y, v, 0.084, 0.173, 0.079, turn(a, 0.23));
            if (i % 2 === 0) gleam(c, u, 0.127, v, 0.118, 0.274, 0.113, turn(a, -0.147));
          } else {
            gleam(i % 4 ? c : 0xe5fff9, u, y, v, 0.038, 0.134, 0.038);
            if (i % 5 === 0) light(c, u, y, v, 0.48);
          }
        }
      } else {
        const burst = type === 'burst',
          d = type === 'drop';
        const radius = r * (0.2 + Math.sqrt(age)) * (burst ? 0.85 : 0.68);
        ring(c, x, 0.085, z, radius, 1, radius);
        if (burst) {
          fx.debris(f, c, age, r, quality === 'eco');
          const kick = Math.max(0.68, r);
          fragments(0xffcc64, x, 0.631, z, age, kick * 1.33, quality === 'eco' ? 9 : 18);
          light(0xff8e34, x, 0.692, z, (1 - age) * kick * 2.49);
          for (let i = 0; i < 7; i++) {
            const a = i * 2.398,
              dist = kick * age * 0.511;
            const h = 0.432 + ((i % 4) + 1) * age * 0.413;
            const width = (1 - age) * (0.66 + age * 1.02) * kick;
            smoke(
              i % 2 ? 0x514162 : 0x645977,
              x + dist * Math.cos(a),
              h,
              z + dist * Math.sin(a),
              width,
              width,
              1,
              billboard,
            );
          }
        } else if (d) {
          const lift = v.battle ? 0.671 : 1.722;
          light(c, x, lift, z, r * 1.47 * (1 - age));
          for (let i = 0; i < 3; i++) {
            const a = (i * TAU) / 3 + age * 2.43;
            arc(c, x, 0.191 + lift * age, z, radius, 1, radius, turn(a));
          }
        } else {
          fragments(c, x, 0.573, z, age, 0.801, 7);
          light(c, x, 0.628, z, 0.953 * (1 - age));
        }
        for (let j = 0; j < (burst ? 25 : 8); j++) {
          const a = j * 2.39,
            dist = radius * (0.51 + 0.37 * Math.sin(j * 1.12));
          const h =
            ((burst ? 1.8 : 0.731) * (1 - age) * (0.52 + 0.75 * Math.sin(Math.PI * age)) * ((j % 3) + 2)) / 4;
          const s = (burst ? 0.214 : 0.113) * (1 - age);
          const drop = v.battle ? 1.48 * (1 - age) : 1.28 + Math.sin(age * 2.51) * 1.95;
          particle(
            j % 3 ? c : 0xfffcdf,
            x + dist * Math.sin(a),
            d ? drop : h,
            z + dist * Math.cos(a),
            s,
            s,
            s,
          );
        }
      }
    }
    for (const obj of v.buildings) {
      if (!v.battle && v.construction?.has(obj.id) && v.ghost?.id !== obj.id) {
        const d = size(obj);
        fx.construction(
          obj.x + d * 0.5,
          obj.z + d * 0.5,
          buildingHeight(obj),
          d,
          t + obj.x * 0.71 + obj.z * 0.49,
        );
      }
      if (trap(obj)) {
        const x = obj.x + 0.5,
          z = obj.z + 0.5;
        if (obj.triggered) {
          const y = 0.392 * buildingHeight(obj) + 0.074;
          for (const a of [-1, 1]) line(0xcbd5d9, x, y, z, 0.526, 1, 0.087, turn(a * 0.785));
        } else if (!v.ghost) {
          const c = B[obj.type].color;
          light(c, x, buildingHeight(obj), z, 0.433 + 0.167 * Math.sin(t * 3.2 + x));
        }
      }
      if (obj.type === 'prism' && obj.ramp > 0 && obj.hp > 0 && !obj.freeze) {
        for (let j = 0; j < obj.ramp; j++) {
          const a = j * half + t * 2;
          gleam(
            0xffc9f0,
            obj.x + 1 + 0.369 * Math.sin(a),
            buildingHeight(obj) + 0.061,
            obj.z + 1 + 0.369 * Math.cos(a),
            0.074,
            0.142,
            0.074,
          );
        }
      }
      if (obj.type === 'pond' && obj.level > 1 && !v.ghost) {
        const h = buildingHeight(obj);
        for (let j = 0; j < 6; j++) {
          const p = (t * 0.65 + 0.171 * j) % 1,
            a = j * 2.408;
          particle(
            0xacfcff,
            obj.x + 1 + p * 0.594 * Math.sin(a),
            h - (h - 0.236) * p * p,
            obj.z + 1 + p * 0.594 * Math.cos(a),
            0.033,
            0.049,
            0.033,
          );
        }
      }
      if (obj.suppressed > 0 && obj.hp > 0) {
        const d = size(obj),
          x = obj.x + d * 0.5,
          z = obj.z + d * 0.5,
          y = buildingHeight(obj);
        for (let i = 0; i < 6; i++) {
          const a = (i * TAU) / 6 + t * 1.3;
          rune(
            i % 2 ? 0xfd84d6 : 0xa5ffff,
            x + d * 0.51 * Math.sin(a),
            y * 0.75 + 0.24 * Math.cos(a * 3),
            z + d * 0.51 * Math.cos(a),
            0.39,
            0.087,
            1,
            billboard,
          );
        }
        for (const s of [-1, 1])
          fire(
            0xff80cb,
            x - 0.19 * cos,
            y + 0.28 + s * 0.19,
            z + 0.19 * sin,
            x + 0.19 * cos,
            y + 0.28 - s * 0.19,
            z - 0.19 * sin,
            0.054,
          );
      } else if (obj.freeze > 0 && obj.hp > 0) {
        const d = size(obj),
          x = obj.x + d / 2,
          z = obj.z + d / 2;
        shaft(0x95fcff, x, 1.2, z, d * 0.65, 2.4, d * 0.65);
        ring(0x86fbff, x, 2.38, z, d * 0.614, 1, d * 0.614);
        for (let i = 0; i < 7; i++) {
          const a = (i * TAU) / 7;
          gleam(
            i % 3 ? 0x80ecff : 0xd0ffff,
            x + Math.sin(a) * d * 0.54,
            0.343,
            z + Math.cos(a) * d * 0.54,
            0.204,
            0.595,
            0.164,
            turn(a, 0.27),
          );
        }
      }
      if (obj.hp > 0 && obj.hp < obj.maxHp * 0.4 && obj.type !== 'wall') {
        const d = size(obj) / 2;
        for (let j = 0; j < 3; j++) {
          const p = (t * 0.613 + j / 3) % 1,
            s = 0.25 + 0.574 * Math.sin(Math.PI * p);
          smoke(
            0x373447,
            obj.x + d + 0.4 * p,
            buildingHeight(obj) * 0.83 + p * 1.241,
            obj.z + d + 0.189,
            s,
            s,
            1,
            billboard,
          );
        }
      }
      if (obj.type === 'factory' && obj.hp > 0) {
        for (let i = 0; i < 8; i++) {
          const k = (t * 0.354 + i * 0.251) % 1,
            s = 0.081 + 0.068 * Math.sin(k * Math.PI);
          particle(
            i % 2 ? 0xffcd5e : 0xffffef,
            obj.x + (i % 2 ? 0.51 : 1.49) + Math.cos(t + i) * 0.09,
            2.15 + 0.067 * (obj.level - 1) + k * 0.818,
            obj.z + 0.5 + k * 0.211,
            s * 0.39,
            s * 0.39,
            s * 0.39,
          );
        }
      }
    }
    for (const g of batches) {
      g.visible = g.count > 0;
      if (g.visible) {
        g.instanceMatrix.needsUpdate = true;
        g.instanceColor.needsUpdate = true;
      }
    }
  };
}
export function createWorld(canvas) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-10, 10, 10, -10, 0.4, 140);
  scene.background = new T.Color(0x2b99bb);
  const hemi = new T.HemisphereLight(0xe1efff, 0xffdfc2, 1.51);
  const sun = new T.DirectionalLight(0xfff3df, 2.36);
  const rim = new T.DirectionalLight(0x98ceff, 0.93);
  sun.position.set(7.7, 12.8, 21.5);
  sun.target.position.set(16, 0, 16);
  rim.position.set(5, 4, -7);
  scene.add(hemi, sun, sun.target, rim);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -16.6,
    right: 16.6,
    top: 16.6,
    bottom: -16.6,
    near: 0.1,
    far: 39,
  });
  sun.shadow.normalBias = 0.018;
  sun.shadow.bias = -0.00021;
  const mats = materials();
  const land = landscape(mats);
  scene.add(land.group);
  const drawFX = effects(scene, mats);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const templates = new Map(),
    placed = new Map(),
    units = new Map();
  const refreshProps = staticProps(scene),
    rewards = [],
    falling = [],
    attacks = new Map();
  let snapshot = [],
    visibleBuildings = [],
    conceal = false;
  const picks = [],
    caster = new T.Raycaster();
  const ghosts = [];
  mats.valid = mats.body.clone();
  mats.valid.emissive.set(0x00a881);
  mats.invalid = mats.body.clone();
  mats.invalid.emissive.set(0xe02819);
  mats.spent = mats.body.clone();
  mats.spent.color.set(0x616771);
  mats.off = mats.light.clone();
  mats.off.color.set(0x5c6570);
  let shadowKey = 0,
    lastShadow = -1,
    now = 0,
    elapsed = 0,
    destination = null,
    hiddenGroves = null;
  let w = 1,
    h = 1,
    cx = 14.95,
    cz = 14.95,
    x0 = 0,
    y0 = 0,
    pixels = 1,
    factor = 1,
    focus = null,
    battle = false;
  let quality = 'auto';
  const gl = renderer.getContext();
  const [maxW, maxH] = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const maxSide = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), renderer.capabilities.maxTextureSize);
  function setQuality(mode = 'auto') {
    quality = mode === 'eco' || mode === 'ultra' ? mode : 'auto';
    resize();
    return quality;
  }
  function frame() {
    const width = focus?.w || w,
      height = focus?.h || h;
    x0 = (focus?.x || 0) + width * 0.5;
    y0 = (focus?.y || 0) + height * 0.5;
    const span = battle ? 18.8 : 16.9;
    pixels = Math.min(height / span, width / (battle ? 23 : 20.8)) * factor;
    camera.left = -x0 / pixels;
    camera.right = (w - x0) / pixels;
    camera.top = y0 / pixels;
    camera.bottom = (y0 - h) / pixels;
    camera.position.set(cx + sin * lift * 56, tilt * 56, cz + cos * lift * 56);
    camera.lookAt(cx, 0, cz);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const breadth = pixels < h / 21 ? 31 : pixels > h / 7 ? 8 : 18;
    const sx = breadth > 20 ? 16 : Math.floor(cx / 4) * 4 + 2,
      sz = breadth > 20 ? 16 : Math.floor(cz / 4) * 4 + 2;
    if (sun.target.position.x !== sx || sun.target.position.z !== sz || sun.shadow.camera.right !== breadth) {
      sun.position.set(sx - 16.6, 25.6, sz + 11);
      sun.target.position.set(sx, 0, sz);
      Object.assign(sun.shadow.camera, {
        left: -breadth,
        right: breadth,
        top: breadth,
        bottom: -breadth,
        far: 76,
      });
      sun.shadow.camera.updateProjectionMatrix();
      renderer.shadowMap.needsUpdate = true;
    }
  }
  function resize() {
    w = Math.max(1, canvas.clientWidth);
    h = Math.max(1, canvas.clientHeight);
    const small = Math.min(w, h) < 688;
    const dpr = window.devicePixelRatio || 1;
    const eco = quality === 'eco',
      ultra = quality === 'ultra';
    // Caps are in actual backing pixels, independent of the OS display scale.
    const budget = small
      ? eco
        ? 1050000
        : ultra
          ? 4300000
          : 2500000
      : eco
        ? 3200000
        : ultra
          ? 13200000
          : 8800000;
    const ideal = eco
      ? small
        ? 1.4
        : 1
      : ultra
        ? Math.max(dpr, 2)
        : Math.max(dpr, small ? 2 : w >= 2900 ? 1 : 1.6);
    const scale = Math.min(
      ideal,
      small ? 3 : 2.5,
      Math.sqrt(budget / (w * h)),
      Math.min(maxW, maxSide) / w,
      Math.min(maxH, maxSide) / h,
    );
    renderer.setDrawingBufferSize(w, h, scale);
    const shadowSize = Math.min(maxSide, eco ? 1024 : ultra ? (small ? 2048 : 4096) : small ? 1536 : 2560);
    if (sun.shadow.mapSize.x !== shadowSize) {
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      sun.shadow.mapSize.set(shadowSize, shadowSize);
    }
    renderer.shadowMap.needsUpdate = true;
    frame();
  }
  function project(x, z, height = 0) {
    return {
      x: x0 + ((x - cx) * cos - (z - cz) * sin) * pixels,
      y: y0 + (((x - cx) * sin + (z - cz) * cos) * tilt - height * lift) * pixels,
    };
  }
  function ground(x, y) {
    const a = (x - x0) / pixels,
      b = (y - y0) / (pixels * tilt);
    return { x: cx + a * cos + b * sin, z: cz - a * sin + b * cos };
  }
  function pan(dx, dy) {
    destination = null;
    const p = ground(x0 - dx, y0 - dy);
    cx = clamp(p.x, 0, 32);
    cz = clamp(p.z, 0, 32);
    frame();
  }
  function zoom(k, x = x0, y = y0) {
    const anchor = ground(x, y);
    factor = clamp(factor * k, (Math.min(w / 58, h / 42) * factor) / pixels, 5);
    frame();
    const point = project(anchor.x, anchor.z);
    pan(x - point.x, y - point.y);
  }
  function reset() {
    destination = null;
    cx = cz = battle ? 16 : 14.95;
    factor = 1;
    frame();
  }
  function overview() {
    destination = { x: 16, z: 16, f: (Math.min(w / 58, h / 42) * factor) / pixels };
  }
  function frameBounds(x1, z1, x2, z2, safe = null) {
    const dx = Math.abs(x2 - x1),
      dz = Math.abs(z2 - z1);
    const available = safe ? Math.max(h * 0.52, safe.bottom - safe.top) : h;
    const fit = Math.min(
      w / (dx * cos + dz * sin + 5.8),
      available / ((dx * sin + dz * cos) * tilt + (safe ? 4.2 : 6.7)),
    );
    const f = Math.min(1, (fit * factor) / pixels);
    // Keep the deployment approaches above the deck on the larger late maps.
    const offset = safe ? (((h - safe.top - safe.bottom) * 0.5 * factor) / (pixels * f) - 0.45) / tilt : 0;
    destination = { x: (x1 + x2) * 0.5 + sin * offset, z: (z1 + z2) * 0.5 + cos * offset, f };
  }
  function travel(dt) {
    if (!destination) return;
    const { x, z, f } = destination;
    const done = motion.matches || Math.hypot(x - cx, z - cz, f - factor) < 0.001;
    const a = done ? 1 : 1 - Math.exp(-dt * 7.4);
    cx += (x - cx) * a;
    cz += (z - cz) * a;
    factor += (f - factor) * a;
    frame();
    if (done) destination = null;
  }
  function pick(x, y) {
    caster.setFromCamera({ x: (x / w) * 2 - 1, y: 1 - (y / h) * 2 }, camera);
    const hits = caster.intersectObjects(picks, false);
    return hits.find((hit) => placed.get(hit.object.userData.id)?.visible)?.object.userData.id ?? null;
  }
  function structure(o, mask = 0) {
    const key = modelKey(o, mask);
    if (!templates.has(key)) templates.set(key, building(mats, o.type, o.level, o.hp <= 0, mask));
    const g = instantiate(templates.get(key));
    g.name = key;
    if (o.triggered && trap(o)) {
      g.scale.set(1, 0.392, 1);
      g.traverse((m) => {
        if (m.material === mats.body) m.material = mats.spent;
        else if (m.material === mats.light) m.material = mats.off;
        else if (m.material === mats.glow) m.visible = false;
      });
    }
    return g;
  }
  function unit(type) {
    if (!templates.has(type)) templates.set(type, bot(mats, type));
    return instantiate(templates.get(type));
  }
  const crew = ['runner', 'ranger', 'runner'].map((type) => unit(type));
  for (const o of crew) {
    scene.add(o);
    o.traverse((child) => (child.castShadow = false));
    o.scale.multiplyScalar(0.83);
  }
  let sceneVersion = 0;
  function render(view, dt) {
    const swapped = sceneVersion !== view.sceneVersion;
    sceneVersion = view.sceneVersion;
    if (swapped) rewards.length = 0;
    if (Number.isFinite(dt)) {
      elapsed += dt;
      if (!motion.matches) now += dt;
    }
    if (view.focus !== focus) {
      focus = view.focus;
      frame();
    }
    const switching = !!view.battle !== battle;
    if (switching) {
      for (const item of falling) scene.remove(item.g);
      falling.length = 0;
      const next = destination;
      battle = !!view.battle;
      reset();
      destination = next;
    }
    travel(dt);
    const concealTraps = view.battle?.index >= 0;
    const layoutChanged = switching || concealTraps !== conceal || isChanged(view.buildings, snapshot);
    if (layoutChanged) {
      conceal = concealTraps;
      snapshot = view.buildings.map((b) => ({
        ref: b,
        type: b.type,
        x: b.x,
        z: b.z,
        level: b.level,
        dead: b.hp <= 0,
        triggered: !!b.triggered,
      }));
      visibleBuildings = conceal ? view.buildings.filter((b) => !trap(b) || b.triggered) : view.buildings;
      shadowKey++;
      if (switching) rewards.length = 0;
    }
    // Unrevealed traps must not affect selection, terrain, shadows, or FX.
    const buildings = visibleBuildings;
    if (conceal) view = { ...view, buildings };
    const hide = battle || view.grid;
    if (hiddenGroves !== hide) {
      hiddenGroves = hide;
      renderer.shadowMap.needsUpdate = true;
    }
    const index = view.battle?.index;
    const act = !view.battle?.friendly && index >= 0 && index < 32 ? Math.floor(index / 4) : 0;
    land.update(buildings, now, hide, quality, act, shadowKey);
    let dirtyProps = layoutChanged;
    if (layoutChanged) {
      const settle = !swapped && shadowKey > 1 && !switching && !battle && !motion.matches;
      const remain = new Set(buildings.map((o) => o.id));
      for (const [id, g] of placed)
        if (!remain.has(id)) {
          scene.remove(g);
          placed.delete(id);
        }
      picks.length = 0;
      const links = {
        wall: wallSet(buildings.filter((b) => b.type === 'wall' && b.hp > 0)),
        path: wallSet(buildings.filter((b) => b.type === 'path' && b.hp > 0)),
      };
      for (const o of buildings) {
        const mask = linked(o.type) && o.hp > 0 ? wallMask(o, links[o.type]) : 0;
        const key = modelKey(o, mask);
        let g = placed.get(o.id);
        const changed =
          !g ||
          g.name !== key ||
          g.position.x !== o.x + size(o) * 0.5 ||
          g.position.z !== o.z + size(o) * 0.5;
        const upgraded = settle && g && g.userData.kind === o.type && o.level > g.userData.level;
        if (!g || g.name !== key) {
          if (
            g &&
            battle &&
            !switching &&
            !motion.matches &&
            o.hp <= 0 &&
            g.userData.hp > 0 &&
            !g.userData.instanced
          ) {
            falling.push({ g, start: now, direction: o.x % 2 ? 1 : -1 });
          } else if (g) scene.remove(g);
          g = structure(o, mask);
          placed.set(o.id, g);
          g.userData.level = o.level;
          g.userData.kind = o.type;
          g.userData.instanced = size(o) === 1 && !g.userData.movers.length;
          if (!g.userData.instanced) scene.add(g);
        }
        g.position.set(o.x + size(o) * 0.5, 0, o.z + size(o) * 0.5);
        if (changed && settle && !g.userData.instanced) g.userData.born = now;
        if (upgraded)
          rewards.push({ x: g.position.x, z: g.position.z, h: buildingHeight(o), d: size(o), start: now });
        if (o.hp > 0 && (!battle || !decor(o)))
          g.traverse((m) => {
            if (m.isMesh && m.material !== mats.shade && m.material !== mats.glow) {
              m.userData.id = o.id;
              picks.push(m);
            }
          });
      }
      renderer.shadowMap.needsUpdate = true;
    }
    for (let i = falling.length - 1; i >= 0; i--) {
      const { g, start, direction } = falling[i],
        p = (now - start) / 0.28;
      if (motion.matches || p >= 1) {
        scene.remove(g);
        falling.splice(i, 1);
        renderer.shadowMap.needsUpdate = true;
      } else {
        g.rotation.z = direction * 0.34 * p * p;
        g.rotation.x = -0.18 * p;
        g.scale.set(1 - 0.29 * p * p, 1 - 0.94 * p * p, 1 - 0.29 * p * p);
        g.position.y = -p * p * 0.34;
      }
    }
    const living = view.units || [];
    attacks.clear();
    if (!motion.matches)
      for (const f of view.fx || []) {
        if (f.unit != null && f.t < 0.32) attacks.set(f.unit, f);
        else if (f.type === 'heal' && f.t < 0.32) {
          const medic = living.find((u) => u.type === 'patch' && Math.hypot(u.x - f.x, u.z - f.z) < 0.05);
          if (medic) attacks.set(medic.id, f);
        }
      }
    const o = view.ghost,
      tiles = o?.tiles?.length ? o.tiles : o ? [o] : [];
    const moving = o ? new Set(tiles.map((tile) => tile.id).filter((id) => id != null)) : null;
    if (o?.id != null) moving.add(o.id);
    for (const b of buildings) {
      const g = placed.get(b.id);
      const shown = !moving?.has(b.id);
      if (shown !== g.visible) {
        g.visible = shown;
        if (g.userData.instanced) dirtyProps = true;
        renderer.shadowMap.needsUpdate = true;
      }
      if (g.userData.instanced || !shown) continue;
      const state = g.userData;
      if (battle && b.hp > 0 && b.hp < state.hp) state.hit = now;
      state.hp = b.hp;
      if (state.hit != null) {
        const p = motion.matches || !battle ? 1 : Math.min(1, (now - state.hit) / 0.19);
        const kick = Math.sin(p * Math.PI * 2) * (1 - p);
        g.rotation.z = 0.052 * kick;
        g.scale.set(1 + 0.048 * kick, 1 - 0.068 * kick, 1 + 0.048 * kick);
        if (p >= 1) delete state.hit;
      }
      if (g.userData.born != null) {
        const t = motion.matches ? 1 : Math.min(1, (now - g.userData.born) / 0.29);
        const wobble = Math.cos(t * Math.PI * 2.5) * (1 - t) ** 2;
        g.scale.set(1 + 0.15 * wobble, 1 - 0.55 * wobble, 1 + 0.15 * wobble);
        if (t >= 1) delete g.userData.born;
      }
      const shot =
        battle &&
        (b.type === 'turret' || b.type === 'pulse') &&
        view.fx?.find((f) => f.x === g.position.x && f.z === g.position.z && f.tx != null);
      if (shot) g.userData.aim = Math.atan2(shot.tx - shot.x, shot.tz - shot.z);
      else if (!battle) g.userData.aim = null;
      if (!b.freeze) animate(g, now + b.x * 0.926 + b.z * 0.292, g.userData.aim);
    }
    if (dirtyProps) refreshProps(placed);
    for (const [id, g] of units)
      if (!living.some((u) => u.id === id && u.hp > 0)) {
        scene.remove(g);
        units.delete(id);
      }
    for (const o of living) {
      if (o.hp <= 0) continue;
      let g = units.get(o.id);
      if (!g || g.userData.type !== o.type) {
        if (g) scene.remove(g);
        g = unit(o.type);
        units.set(o.id, g);
        scene.add(g);
        Object.assign(g.userData, {
          type: o.type,
          phase: o.x * 0.5 + o.z,
          clock: now,
          hp: o.hp,
          born: now,
          shell: g.userData.movers.find((m) => m.name === 'stride' || m.name === 'hoverbot'),
          launcher: g.getObjectByName('launcher'),
        });
        g.position.set(o.x, 0, o.z);
        g.rotation.y = o.angle || 0;
      }
      const state = g.userData,
        shell = state.shell,
        attack = attacks.get(o.id);
      const delta = now - state.clock;
      state.clock = now;
      if (Math.hypot(o.x - g.position.x, o.z - g.position.z) > 0.001) state.step = now;
      const moving = !motion.matches && !attack && !o.stun && now - (state.step ?? -1) < 0.105;
      g.position.set(o.x, 0, o.z);
      const yaw = (o.angle || 0) - g.rotation.y;
      g.rotation.y +=
        Math.atan2(Math.sin(yaw), Math.cos(yaw)) * (motion.matches || attack ? 1 : 1 - Math.exp(-delta * 23));
      if (o.hp < state.hp) state.hit = now;
      state.hp = o.hp;
      if (!o.stun) state.phase += delta * (o.slow > 0 ? 0.54 : o.boost > 0 ? 1.7 : 1) * (moving ? 1.5 : 0.68);
      animate(g, state.phase);
      if (!shell) continue;
      const hit = motion.matches ? 0 : Math.max(0, 1 - (now - (state.hit ?? -1)) / 0.22);
      const landing = motion.matches ? 0 : Math.max(0, 1 - (now - state.born) / 0.23);
      const q = attack ? Math.min(1, attack.t / Math.min(0.32, attack.life)) : 1;
      const kick = Math.sin(Math.PI * q) * (1 - q) * 1.52;
      const melee = attack?.type === 'hit' || attack?.type === 'volt';
      const ground = shell.name === 'stride';
      const heavy = o.type === 'tank' || o.type === 'atlas' || o.type === 'breaker';
      const lunge = melee ? (heavy ? 0.25 : 0.32) : -0.131;
      const bob = moving && ground && !heavy ? 0.058 * Math.abs(Math.sin(state.phase * 5)) : 0;
      shell.position.y += landing * landing * 0.84 + bob + kick * (melee ? 0.116 : -0.067);
      shell.position.z = lunge * kick - 0.093 * hit;
      shell.rotation.x = (melee ? 0.31 : -0.23) * kick - 0.24 * hit + (moving && ground ? 0.083 : 0);
      shell.rotation.y = melee ? 0.44 * kick : 0;
      shell.rotation.z += hit * 0.17;
      if (state.launcher) state.launcher.position.y = 0.25 - 0.1 * kick;
    }
    crew.forEach((g, i) => {
      g.visible = !battle && !view.grid;
      if (!g.visible) return;
      const p = (now * 0.692 + i * 17) % 48,
        u = (p % 12) + 9.5;
      const [x, z, yaw] = [
        [u, 9.5, half],
        [21.5, u, 0],
        [31 - u, 21.5, -half],
        [9.5, 31 - u, Math.PI],
      ][Math.floor(p / 12)];
      if (
        buildings.some(
          (o) =>
            !trap(o) &&
            !decor(o) &&
            x > o.x - 0.21 &&
            x < o.x + size(o) + 0.21 &&
            z > o.z - 0.21 &&
            z < o.z + size(o) + 0.21,
        )
      ) {
        g.visible = false;
        return;
      }
      g.position.set(x, 0, z);
      g.rotation.y = yaw;
      animate(g, now + i * 2.39);
    });
    const previewLinks = {};
    while (ghosts.length > tiles.length) scene.remove(ghosts.pop());
    tiles.forEach((tile, j) => {
      let ghost = ghosts[j];
      const model = { ...tile, type: tile.type ?? o.type, level: tile.level ?? o.level ?? 1 };
      const { type } = model;
      if (linked(type) && !previewLinks[type]) {
        previewLinks[type] = wallSet([
          ...tiles.filter((b) => (b.type ?? o.type) === type),
          ...buildings.filter((b) => b.type === type && !moving.has(b.id)),
        ]);
      }
      const mask = linked(type) ? wallMask(model, previewLinks[type]) : 0;
      if (!ghost || ghost.name !== modelKey(model, mask)) {
        if (ghost) scene.remove(ghost);
        ghost = structure(model, mask);
        scene.add(ghost);
        ghosts[j] = ghost;
      }
      const valid = tile.valid ?? o.valid;
      if (ghost.userData.valid !== valid) {
        ghost.userData.valid = valid;
        ghost.traverse((m) => {
          m.castShadow = false;
          if (m.material === mats.body || m.material === mats.valid || m.material === mats.invalid)
            m.material = valid ? mats.valid : mats.invalid;
        });
      }
      ghost.position.set(
        tile.x + size(model) * 0.5,
        0.127 + 0.043 * Math.sin(now * 4),
        tile.z + size(model) * 0.5,
      );
      animate(ghost, now);
    });
    if (motion.matches) rewards.length = 0;
    while (rewards.length && now - rewards[0].start > 1.12) rewards.shift();
    drawFX(view, now, shadowKey, quality, act, rewards);
    const shadowInterval = quality === 'eco' ? (battle ? 0.227 : 0.622) : battle ? 0.113 : 0.314;
    if ((!motion.matches || battle) && elapsed - lastShadow > shadowInterval) {
      renderer.shadowMap.needsUpdate = true;
      lastShadow = elapsed;
    }
    renderer.render(scene, camera);
  }
  function dispose() {
    const geometries = new Set(),
      all = new Set(Object.values(mats));
    function collect(g) {
      if (g.geometry) geometries.add(g.geometry);
      if (g.material) all.add(g.material);
      if (g.isInstancedMesh) g.dispose();
    }
    scene.traverse(collect);
    templates.forEach((g) => g.traverse(collect));
    geometries.forEach((g) => g.dispose());
    all.forEach((m) => {
      m.aoMap?.dispose();
      m.map?.dispose();
      m.dispose();
    });
    sun.shadow.dispose();
    renderer.dispose();
  }
  resize();
  return {
    resize,
    setQuality,
    render,
    project,
    ground,
    pick,
    pan,
    zoom,
    reset,
    overview,
    frameBounds,
    dispose,
    buildingHeight,
  };
}
