import { Parts, TAU, random } from './parts.js';
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { B } from './engine.js';
import { fortModels, fortHeights } from './fortModels.js';
import { industryModels, industryHeights } from './industryModels.js';
import { gardenModels, gardenHeights } from './gardenModels.js';
import { specialists } from './specialists.js';

const ink = 0x15273a,
  steel = 0x3f5367,
  gray = 0x7590a0,
  pearl = 0xfff9dc,
  white = 0xf5fffc;
const teal = 0x14c3a2,
  cyan = 0x7bffff,
  gold = 0xffb62c,
  honey = 0xffdf56,
  orange = 0xe16b25;
const plum = 0x6246ba,
  violet = 0xa56eff,
  pink = 0xf9aaff,
  coral = 0xee5543,
  red = 0xb53335;
const corners = (r, fn) => {
  for (const x of [-r, r]) for (const z of [-r, r]) fn(x, z);
};
const lit = (b, c, x, y, z, w, h, d, r = 0, turn = 0) => b.box(c, x, y, z, w, h, d, r, turn, 0, 0, 'light');
const halfPi = TAU / 4;
// Face the rounded side of a molded plate toward the viewer.
const plate = (b, c, x, y, z, w, h, d, r, turn = 0, k = 'body') =>
  b.box(c, x, y, z, w, d, h, r, turn, halfPi, 0, k);
// Flat enamel facets for custom markings. Wound from the visible side.
function facet(b, c, points, k = 'body') {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(points.flat(), 3));
  const indices = [];
  for (let i = 2; i < points.length; i++) indices.push(0, i - 1, i);
  g.setIndex(indices);
  g.computeVertexNormals();
  b.add(g, c, 0, 0, 0, 1, 1, 1, 0, 0, 0, k);
}
function lightning(b, x, y, z, r) {
  // Compensate for the foreshortened top surface in the isometric camera.
  const cap = (c, dy, points) =>
    facet(
      b,
      c,
      points.map(([u, v]) => [x + (0.732 * u + 0.533 * v) * r, y + dy, z + (0.846 * v - 0.461 * u) * r]),
      'light',
    );
  cap(0x168dc1, 0, [
    [-0.67, 0.29],
    [0.08, 0.29],
    [0.6, -0.76],
    [-0.08, -0.76],
  ]);
  cap(0x168dc1, 0, [
    [-0.36, 1],
    [0.8, -0.12],
    [0.056, -0.12],
  ]);
  cap(white, 0.009, [
    [-0.72, 0.2],
    [0.02, 0.2],
    [0.55, -0.88],
    [-0.13, -0.88],
  ]);
  cap(white, 0.009, [
    [-0.41, 0.91],
    [0.75, -0.21],
    [0.01, -0.21],
  ]);
}
const crown = [null, pearl, 0x29dbd4, 0xb481ff, gold, 0xff8131, 0x278cf4, 0xd15ae8, 0x005c7b];
const radiance = { 6: 0x87fffa, 7: 0xffce79, 8: 0x82ff9f };
function element(parent, name, y) {
  const child = new Parts(parent.mats);
  child.out.name = name;
  child.out.position.y = y;
  parent.out.add(child.out);
  return child;
}
const sign = (b, c, x, y, z, r) => b.ball(c, x, y, z, r, r, r, 1, 0, 'light');
function bolt(b, x, y, z, r = 0.048) {
  b.cyl(ink, x, y, z, r, 0.022, r, 8);
  b.box(gray, x, y + 0.012, z, r * 1.37, 0.009, r * 0.441, 0, 0.61);
}
function pad(b, size, level, color) {
  b.spot(0, 0.015, 0, size * 2.1, size * 2.1);
  b.box(ink, 0, 0.111, 0, size - 0.02, 0.19, size - 0.02, 0.23);
  b.box(level >= 6 ? 0x293750 : steel, 0, 0.235, 0, size - 0.08, 0.165, size - 0.08, 0.195);
  b.box(0x849196, 0, 0.331, 0, size - 0.19, 0.064, size - 0.19, 0.143);
  for (const a of [0, halfPi]) {
    const u = Math.sin(a),
      v = Math.cos(a);
    for (const s of [-1, 1]) {
      const t = (size / 2 - 0.493) * s;
      b.box(
        0x2a4151,
        u * (size / 2 - 0.035) + v * t,
        0.237,
        v * (size / 2 - 0.035) + u * t,
        0.254,
        0.108,
        0.036,
        0,
        a,
      );
      b.box(
        level >= 4 ? gold : 0x9cb2bc,
        u * (size / 2 - 0.01) + v * t,
        0.255,
        v * (size / 2 - 0.01) + u * t,
        0.181,
        0.027,
        0.024,
        0,
        a,
      );
    }
    if (level > 1)
      b.box(
        crown[level],
        u * (size / 2 - 0.023),
        0.134,
        v * (size / 2 - 0.023),
        size - 0.64,
        0.046,
        0.066,
        0,
        a,
      );
  }
  const r = size / 2 - 0.185;
  corners(r, (x, z) => {
    b.box(ink, x, 0.29, z, 0.33, 0.28, 0.33, 0.095);
    b.box(crown[level], x, 0.39, z, 0.29, 0.143, 0.29, 0.07);
    if (level > 2) {
      b.cyl(ink, x, 0.486, z, 0.093, 0.073, 0.102, 8);
      b.cyl(radiance[level] || color, x, 0.532, z, 0.066, 0.021, 0.066, 8, 0, 'light');
    } else bolt(b, x, 0.47, z, 0.065);
  });
  const step = level > 5 ? 0.101 : 0.151;
  for (let i = 0; i < level; i++) {
    const p = (i - (level - 1) * 0.5) * step;
    lit(b, color, p, 0.207, size / 2 - 0.027, step * 0.69, 0.08, 0.036);
    lit(b, color, size / 2 - 0.027, 0.207, p, 0.036, 0.08, step * 0.69);
  }
}
function visor(b, x, y, z, w, h, eye = cyan, turn = 0) {
  const a = Math.sin(turn),
    c = Math.cos(turn);
  plate(b, ink, x, y, z, w, h, 0.16, 0.088, turn);
  for (const f of [-0.18, 0.18])
    plate(
      b,
      eye,
      x + w * f * c + 0.084 * a,
      y,
      z - w * f * a + 0.084 * c,
      w * 0.11,
      h * 0.5,
      0.038,
      0.035,
      turn,
      'light',
    );
}
function core(b, level) {
  pad(b, 3, level, cyan);
  b.box(0x186763, 0, 0.716, 0, 2.48, 0.88, 2.48, 0.34);
  b.box(teal, 0, 0.931, 0, 2.65, 0.42, 2.65, 0.32);
  b.box(ink, 0, 1.315, 0, 2.48, 0.46, 2.48, 0.29);
  b.box(0x245369, 0, 1.376, 0, 2.508, 0.241, 2.508, 0.29);
  for (const d of [-0.61, -0.3, 0, 0.3, 0.61]) {
    lit(b, cyan, d, 1.39, 1.254, 0.225, 0.115, 0.032);
    lit(b, cyan, 1.254, 1.39, d, 0.032, 0.115, 0.225);
  }
  corners(0.998, (x, z) => {
    b.box(pearl, x, 0.976, z, 0.667, 1.34, 0.667, 0.207);
    b.box(teal, x, 1.623, z, 0.69, 0.244, 0.69, 0.21);
    b.box(ink, x, 1.783, z, 0.415, 0.123, 0.415, 0.115);
    lit(b, cyan, x, 1.858, z, 0.3, 0.036, 0.3, 0.09);
    for (let i = 0; i < 3; i++) {
      b.box(steel, x, 0.67 + 0.153 * i, z + Math.sign(z) * 0.334, 0.294, 0.074, 0.034);
      b.box(steel, x + Math.sign(x) * 0.334, 0.67 + 0.153 * i, z, 0.034, 0.074, 0.294);
    }
  });
  b.box(steel, 0, 1.626, 0, 2.205, 0.21, 2.205, 0.386);
  b.box(pearl, 0, 1.824, 0, 2.117, 0.258, 2.117, 0.34);
  b.cyl(0x144f55, 0, 1.969, 0, 1.012, 0.07, 1.022, 24);
  b.cyl(teal, 0, 2.033, 0, 0.987, 0.258, 0.865, 12);
  b.cyl(ink, 0, 2.19, 0, 0.738, 0.109, 0.75, 16);
  b.cyl(cyan, 0, 2.252, 0, 0.602, 0.035, 0.602, 24, 0, 'light');
  b.cyl(0x278d94, 0, 2.275, 0, 0.49, 0.043, 0.49, 24);
  for (let j = 0; j < 16; j++) {
    const a = (j * TAU) / 16;
    const u = Math.sin(a),
      v = Math.cos(a);
    b.box(0x075366, 0.921 * u, 2.071, 0.921 * v, 0.117, 0.161, 0.075, 0, a, -0.397);
    if (j % 4 === 0) b.box(gold, 0.904 * u, 2.156, 0.904 * v, 0.242, 0.073, 0.098, 0.024, a, -0.397);
    else b.box(0x83fff5, 0.954 * u, 2.084, 0.954 * v, 0.04, 0.109, 0.022, 0, a, -0.397, 0, 'light');
  }
  corners(0.782, (x, z) => bolt(b, x, 1.957, z, 0.054));
  b.spot(0, 2.31, 0, 2.67, 2.67, cyan, 'glow');
  // A floating host avatar and data packets rise from the transmission dish.
  const chip = element(b, 'hover', 3.092);
  plate(chip, 0x086673, 0, -0.019, 0, 1.556, 0.996, 0.91, 0.324);
  plate(chip, 0x2fe2ca, 0, 0.035, 0, 1.571, 0.942, 0.891, 0.324);
  plate(chip, pearl, 0, 0.018, 0.412, 1.493, 0.923, 0.299, 0.298);
  plate(chip, 0x548187, 0, -0.005, 0.553, 1.299, 0.727, 0.094, 0.233);
  plate(chip, 0x071d2c, 0, 0.005, 0.593, 1.261, 0.703, 0.123, 0.227);
  facet(chip, 0x194154, [
    [-0.573, 0.008, 0.656],
    [-0.273, 0.148, 0.656],
    [0.397, 0.252, 0.656],
    [-0.449, 0.299, 0.656],
    [-0.556, 0.216, 0.656],
  ]);
  chip.pipe(0x91bdce, [-0.51, 0.177, 0.661], [-0.414, 0.242, 0.661], 0.017, 0.019, 6);
  chip.pipe(0x91bdce, [-0.415, 0.242, 0.661], [-0.284, 0.242, 0.661], 0.019, 0.01, 6);
  plate(chip, ink, 0, 0.451, 0.45, 0.391, 0.201, 0.193, 0.078);
  plate(chip, level >= 3 ? crown[level] : teal, 0, 0.46, 0.547, 0.307, 0.148, 0.045, 0.047);
  plate(chip, cyan, 0, 0.468, 0.575, 0.192, 0.073, 0.014, 0.034, 0, 'light');
  // Red kerchief and a brass clasp, like the pilot badge.
  chip.box(red, 0, -0.508, 0, 1.023, 0.159, 0.688, 0.174);
  chip.box(coral, 0, -0.476, 0.104, 1.137, 0.137, 0.822, 0.179);
  chip.box(coral, -0.624, -0.433, 0.269, 0.472, 0.138, 0.21, 0.038, 0, 0, -0.243);
  chip.box(gold, 0.291, -0.467, 0.513, 0.142, 0.137, 0.069, 0.032);
  facet(chip, orange, [
    [-0.284, -0.466, 0.519],
    [0, -0.622, 0.522],
    [0.282, -0.466, 0.519],
  ]);
  const eyes = element(chip, 'eyes', 0.064);
  for (const s of [-1, 1]) {
    chip.box(ink, s * 0.758, 0.012, 0, 0.243, 0.589, 0.624, 0.116);
    chip.box(gold, s * 0.848, 0.037, 0.012, 0.15, 0.396, 0.476, 0.074);
    chip.pipe(orange, [s * 0.918, 0.037, 0.012], [s * 0.935, 0.037, 0.012], 0.151, 0.151, 12);
    chip.pipe(honey, [s * 0.935, 0.037, 0.012], [s * 0.965, 0.037, 0.012], 0.108, 0.092, 12);
    chip.pipe(ink, [s * 0.542, -0.275, 0.548], [s * 0.542, -0.275, 0.587], 0.043, 0.043, 8);
    chip.box(white, s * 0.539, -0.269, 0.589, 0.036, 0.013, 0.008);
    lit(eyes, cyan, s * 0.237, 0, 0.665, 0.143, 0.241, 0.045, 0.019);
    sign(eyes, white, s * 0.237, 0.117, 0.665, 0.069);
    sign(eyes, cyan, s * 0.237, -0.118, 0.665, 0.071);
    chip.box(0xff847c, s * 0.404, -0.095, 0.661, 0.132, 0.053, 0.02);
    if (level >= 3) {
      // Winged ear covers lift clear of the visor and sprout.
      const span = 0.935 + 0.045 * (level - 3);
      for (let i = 0; i < Math.ceil((level - 2) * 0.5); i++) {
        const base = [s * 0.814, 0.134 - 0.124 * i, -0.054],
          tip = [s * (span + 0.063 * i), 0.459 + 0.055 * (level - 3) - 0.203 * i, -0.097];
        chip.pipe(crown[level], base, tip, 0.115, 0.013, 4);
        chip.pipe(
          radiance[level] || pearl,
          [base[0], base[1], 0.041],
          [tip[0], tip[1], -0.078],
          0.032,
          0.016,
          5,
          'light',
        );
      }
    }
    if (level >= 5) {
      const jewel = [s * 0.398, 0.629, 0.279];
      chip.pipe(gold, [s * 0.092, 0.447, 0.474], jewel, 0.061, 0.04, 5);
      chip.pipe(gold, jewel, [s * 0.586, 0.368, 0.274], 0.04, 0.064, 5);
      chip.ball(level === 7 ? honey : crown[level], ...jewel, 0.062, 0.105, 0.062, 0);
    }
  }
  if (level >= 7) starGem(chip, 0, 0.522, 0.606, 0.159);
  eyes.finish();
  for (let i = -2; i <= 2; i++)
    lit(chip, cyan, i * 0.039, -0.161 + i * i * 0.009, 0.662, 0.045, 0.037, 0.019);
  chip.cyl(ink, 0, 0.521, -0.058, 0.131, 0.077, 0.114, 9);
  chip.cyl(0x347745, 0, 0.619, -0.058, 0.043, 0.156, 0.034, 9);
  for (const s of [-1, 1]) {
    const c = s > 0 ? 0x90ed46 : 0x41df83,
      end = s > 0 ? 1.042 : 0.917;
    const base = [0, 0.631, -0.058],
      middle = [s * 0.228, (0.631 + end) / 2, -0.058],
      tip = [s * 0.456, end, -0.058];
    chip.pipe(c, base, middle, 0.034, 0.152, 8);
    chip.pipe(c, middle, tip, 0.152, 0.008, 8);
    chip.pipe(0xd3ff7f, [s * 0.067, 0.671, 0.02], [s * 0.225, middle[1], 0.093], 0.026, 0.015, 6);
    chip.pipe(0xd3ff7f, [s * 0.225, middle[1], 0.093], [s * 0.377, end - 0.057, -0.004], 0.015, 0.01, 6);
  }
  chip.finish().rotation.order = 'YXZ';
  const halo = element(b, 'orbit', 2.347);
  halo.hoop(cyan, 0, 0, 0, 0.69, 0.023, Math.PI * 0.5, 0, 'light');
  for (let j = 0; j < 12; j++) {
    const a = (j * TAU) / 12,
      r = 0.724 + 0.239 * Math.cos(j * 2.3);
    const h = (j * 1.781) % 1;
    lit(halo, j % 4 ? cyan : white, Math.sin(a) * r, h * 0.64, Math.cos(a) * r, 0.058, 0.091, 0.058);
  }
  halo.finish();
  for (const axis of [0, Math.PI / 2]) {
    const x = Math.sin(axis),
      z = Math.cos(axis);
    b.box(pearl, 1.291 * x, 0.74, 1.291 * z, 1.119, 0.823, 0.195, 0.08, axis);
    visor(b, 1.353 * x, 0.76, 1.353 * z, 0.904, 0.602, cyan, axis);
    b.box(0x047a79, 1.339 * x, 1.129, 1.339 * z, 1.18, 0.144, 0.291, 0.07, axis);
    if (level >= 2) {
      // Drip rail over the bay and an enamel step that projects from the sill.
      b.box(crown[level], 1.487 * x, 1.136, 1.487 * z, 0.698, 0.103, 0.032, 0, axis);
      b.box(crown[level], 1.459 * x, 0.347, 1.459 * z, 0.803, 0.106, 0.108, 0, axis);
      for (const s of [-1, 1]) {
        const a = s * 0.207;
        b.box(pearl, 1.508 * x + a * z, 1.135, 1.508 * z - a * x, 0.076, 0.079, 0.018, 0, axis, 0, -s * 0.43);
      }
    }
    b.box(steel, 1.425 * x, 0.412, 1.425 * z, 1.09, 0.089, 0.147, 0.043, axis);
    for (let i = -2; i <= 2; i++)
      b.box(
        0x8fa6b5,
        1.443 * x + i * 0.181 * z,
        0.461,
        1.443 * z + i * 0.181 * x,
        0.121,
        0.016,
        0.106,
        0,
        axis,
      );
    for (const n of [-1, 1]) {
      b.box(gold, 1.489 * x + n * 0.45 * z, 1.124, 1.489 * z + n * 0.45 * x, 0.123, 0.087, 0.017, 0, axis);
    }
  }
  for (const f of [-1, 1]) {
    const h = (f > 0 ? 0.711 : 0.594) + 0.139 * (level - 1);
    const x = f * 0.998,
      z = -x;
    b.cyl(ink, x, 1.922, z, 0.148, 0.141, 0.115, 8);
    b.cyl(ink, x, 1.874 + h * 0.5, z, 0.043, h, 0.043, 7);
    b.cyl(pearl, x, 1.92 + h * 0.5, z, 0.073, h * 0.4, 0.059, 7);
    b.cyl(teal, x, 1.947 + h * 0.63, z, 0.102, 0.083, 0.1, 8);
    if (level >= 2)
      for (let i = 0; i < level - 1; i++) {
        const y = 1.969 + h * 0.55 + i * 0.081;
        b.box(crown[level], x, y, z, 0.357 - i * 0.041, 0.044, 0.077, 0, 0.66);
      }
    sign(b, 0xff7f4e, x, 1.889 + h, z, 0.107);
  }
  if (level > 1) coreUpgrades(b, level);
}
function solar(b, level) {
  pad(b, 2, level, cyan);
  b.box(gold, 0, 0.486, 0, 1.53, 0.284, 1.53, 0.15);
  b.cyl(ink, 0, 0.719, 0, 0.643, 0.34, 0.56, 12);
  b.cyl(cyan, 0, 0.79, 0, 0.608, 0.079, 0.608, 12, 0, 'light');
  b.cyl(pearl, 0, 0.949, 0, 0.462, 0.325, 0.405);
  for (const s of [-1, 1]) {
    b.pipe(steel, [s * 0.447, 0.616, s * 0.484], [s * 0.265, 1.157, 0], 0.079, 0.066);
    b.pipe(gold, [s * 0.447, 0.616, s * 0.484], [s * 0.346, 0.929, s * 0.207], 0.106, 0.089);
    b.box(steel, s * 0.778, 0.489, 0, 0.074, 0.191, 0.862, 0.033);
    for (let j = -2; j <= 2; j++)
      b.box(cyan, s * 0.821, 0.489, j * 0.145, 0.024, 0.076, 0.082, 0, 0, 0, 0, 'light');
  }
  const panel = element(b, 'panel', 1.248);
  // Raise the cradle to clear the motor as each telescoping reflector opens.
  const lift = (level - 1) * 0.037;
  panel.out.position.y += lift;
  if (level > 1) {
    b.cyl(steel, 0, 1.119 + lift / 2, 0, 0.25, 0.347 + lift, 0.191, 10);
    b.cyl(crown[level], 0, 1.128 + lift / 2, 0, 0.302, 0.14, 0.262, 10);
  }
  panel.box(ink, 0, 0, 0, 1.844, 0.158, 1.48, 0.103);
  panel.box(level >= 3 ? crown[level] : white, 0, 0.086, 0, 1.919, 0.09, 1.544, 0.079);
  panel.box(0x99bdfc, 0, 0.144, 0, 1.778, 0.05, 1.41, 0.049);
  for (const x of [-0.889, 0.889]) for (const z of [-0.719, 0.719]) bolt(panel, x, 0.161, z, 0.036);
  for (let ix = 0; ix < 4; ix++)
    for (let iz = 0; iz < 3; iz++) {
      const x = (ix - 1.5) * 0.434,
        z = (iz - 1) * 0.453;
      panel.box([0x3f39b2, 0x344eca, 0x565adc][(ix + iz) % 3], x, 0.18, z, 0.408, 0.034, 0.419, 0.043);
      for (const i of [-1, 1]) panel.box(0x788ef6, x + 0.075 * i, 0.201, z, 0.013, 0.012, 0.402);
      // One reflected band of sky clipped to the separate glass panes.
      for (const [start, end, c] of [
        [-0.27, -0.061, 0x7d9eff],
        [0.015, 0.074, 0xb6d2ff],
        [0.654, 0.752, 0x758cec],
      ]) {
        const min = x + z - 0.389,
          max = x + z + 0.389;
        if (start >= max || end <= min) continue;
        const lo = Math.max(start, min),
          hi = Math.min(end, max),
          mid = x + z;
        const edge = (k, s) => [
          x + 0.5 * (k - mid) + s * 0.5 * (0.389 - Math.abs(k - mid)),
          0.209,
          z + 0.5 * (k - mid) - s * 0.5 * (0.389 - Math.abs(k - mid)),
        ];
        const corners = lo < mid && hi > mid;
        const points = [edge(lo, -1)];
        if (corners) points.push(edge(mid, -1));
        if (hi < max) points.push(edge(hi, -1));
        points.push(edge(hi, 1));
        if (corners) points.push(edge(mid, 1));
        if (lo > min) points.push(edge(lo, 1));
        facet(panel, c, points);
      }
    }
  for (const s of [-1, 1]) {
    panel.box(ink, s * 0.763, 0.066, 0.76, 0.259, 0.148, 0.104, 0.027);
    panel.box(gold, s * 0.763, 0.099, 0.785, 0.186, 0.144, 0.082, 0.024);
    panel.box(steel, s * 0.953, 0.096, 0, 0.047, 0.104, 0.671);
    if (level >= 2) {
      // Smaller collector wings unfold above the back edge.
      const x = s * 0.492,
        y = 0.178 + 0.045 * level,
        z = -0.683,
        depth = 0.168 + 0.064 * level;
      panel.box(ink, x, y * 0.5, z, 0.266, y, 0.126, 0.042);
      panel.box(crown[level], x, y, z, 0.801, 0.078, depth, 0.037, 0, 0.697);
      for (const i of [-1, 0, 1])
        panel.box(0x4449b8, x + i * 0.238, y + 0.039, z + 0.035, 0.213, 0.018, depth * 0.733, 0, 0, 0.697);
      if (level >= 6) {
        const edge = 0.427 * depth;
        panel.box(
          radiance[level],
          x,
          y + edge * 0.64 + 0.027,
          z - edge * 0.766 + 0.028,
          0.737,
          0.028,
          0.042,
          0,
          0,
          0.697,
          0,
          'light',
        );
        lit(panel, radiance[level], s * 0.906, 0.148, 0, 0.047, 0.043, 1.103);
      }
      if (level >= 4) {
        // Articulated side petals become more upright as the flower grows.
        const a = s * (0.38 + 0.125 * (level - 4)),
          y = 0.236 + (level - 4) * 0.018;
        panel.box(ink, s * 0.934, 0.191, 0, 0.122, 0.177, 0.948, 0.036);
        panel.box(crown[level], s * 0.982, y, 0, 0.221, 0.111, 0.881, 0.038, 0, 0, a);
        for (const i of [-1, 0, 1])
          panel.box(
            0x404fb9,
            s * 0.982 - 0.06 * Math.sin(a),
            y + 0.06 * Math.cos(a),
            i * 0.268,
            0.162,
            0.022,
            0.231,
            0,
            0,
            0,
            a,
          );
      }
    }
  }
  if (level >= 3) {
    const r = 0.144 + 0.016 * level;
    panel.cyl(ink, 0, 0.237, 0, r + 0.021, 0.077, r, 8);
    panel.cyl(crown[level], 0, 0.29, 0, r, 0.048, r - 0.026, 8);
    lightning(panel, 0, 0.319, 0, r * 0.816);
    if (level >= 5) {
      const rays = level * 2;
      for (let i = 0; i < rays; i++) {
        const a = (i * TAU) / rays;
        panel.box(
          radiance[level] || honey,
          (r + 0.071) * Math.sin(a),
          0.221,
          (r + 0.071) * Math.cos(a),
          0.041,
          0.024,
          0.089,
          0,
          a,
          0,
          0,
          'light',
        );
      }
    }
  }
  panel.finish();
  for (const x of [-0.631, 0.631]) {
    b.box(pearl, x, 0.609, 0.613, 0.38, 0.481, 0.361, 0.1);
    lit(b, cyan, x, 0.669, 0.794, 0.22, 0.122, 0.022);
  }
}
function coin(b, x, y, z, r, top = true) {
  b.cyl(orange, x, y, z, r * 0.96, 0.13, r * 0.96, 10);
  b.cyl(honey, x, y + 0.033, z, r, 0.092, r, 10);
  if (!top) return;
  b.cyl(gold, x, y + 0.086, z, r * 0.791, 0.022, r * 0.791, 10);
  b.box(pearl, x, y + 0.102, z - 0.204 * r, r * 0.86, 0.022, r * 0.264, 0);
  b.box(pearl, x, y + 0.103, z + r * 0.12, r * 0.284, 0.022, r * 0.511, 0);
}
function mine(b, level) {
  pad(b, 2, level, honey);
  b.cyl(ink, 0, 0.511, 0, 0.851, 0.317, 0.818, 12);
  b.cyl(orange, 0, 0.696, 0, 0.804, 0.323, 0.763, 12);
  b.cyl(gold, 0, 0.845, 0, 0.879, 0.209, 0.902, 12);
  b.cyl(ink, 0, 0.951, 0, 0.722, 0.062, 0.728, 12);
  b.cyl(honey, 0, 1.013, 0, 0.612, 0.072, 0.612, 12, 0, 'light');
  for (const x of [-0.713, 0.713]) {
    b.box(steel, x, 0.925, 0, 0.34, 1.065, 0.5, 0.095);
    b.box(pearl, x, 1.311, 0, 0.426, 0.622, 0.64, 0.116);
    const rise = 0.08 * (level - 1);
    b.box(gold, x, 1.656 + rise, 0, 0.433, 0.156, 0.645, 0.083);
    for (const z of [-0.146, 0, 0.146]) b.box(ink, x, 1.739 + rise, z, 0.21, 0.025, 0.068);
    b.pipe(ink, [x, 1.386, 0.302], [x, 1.386, 0.348], 0.148, 0.148, 10);
    b.pipe(orange, [x, 1.386, 0.349], [x, 1.386, 0.371], 0.124, 0.124, 10);
    b.pipe(honey, [x, 1.386, 0.372], [x, 1.386, 0.38], 0.087, 0.091, 6);
    if (level > 1) {
      b.box(ink, x, 1.587 + rise / 2, 0, 0.342, rise + 0.029, 0.54, 0.069);
      for (let i = 0; i < level - 1; i++) {
        b.box(i % 2 ? steel : crown[level], x, 1.612 + i * 0.08, 0, 0.401, 0.045, 0.626, 0.041);
      }
      b.pipe(crown[level], [x, 1.242, -0.184], [x, 1.691 + rise, -0.516], 0.098, 0.111, 8);
      b.cyl(gold, x, 1.691 + rise, -0.516, 0.124, 0.154, 0.107, 8);
      b.cyl(radiance[level] || pearl, x, 1.779 + rise, -0.516, 0.071, 0.032, 0.068, 8, 0, 'light');
    }
  }
  if (level >= 3) {
    const y = 1.468 + 0.061 * level;
    b.box(steel, 0, y, -0.543, 1.429, 0.133, 0.18, 0.055);
    b.box(crown[level], 0, y + 0.095, -0.543, 1.071, 0.103, 0.183, 0.035);
    for (let j = 0; j < level; j++)
      b.box(honey, (j - 0.5 * (level - 1)) * 0.114, y + 0.149, -0.543, 0.062, 0.031, 0.153);
  }
  if (level >= 5) {
    // Second hopper elevates a stamped token above the die.
    const y = 1.495 + 0.08 * level;
    b.box(ink, 0, y, -0.587, 0.241, 0.562, 0.139);
    b.pipe(crown[level], [0, y + 0.214, -0.681], [0, y + 0.214, -0.506], 0.292, 0.292, 10);
    b.pipe(honey, [0, y + 0.214, -0.506], [0, y + 0.214, -0.469], 0.257, 0.232, 10);
    b.box(orange, 0, y + 0.292, -0.461, 0.301, 0.086, 0.024);
    b.box(orange, 0, y + 0.192, -0.46, 0.091, 0.218, 0.026);
  }
  // Exposed gear and belt turn on the right side of the press.
  const gear = element(b, 'idler', 1.33);
  gear.pipe(ink, [0.899, 0, 0], [0.954, 0, 0], 0.273, 0.273, 16);
  gear.pipe(orange, [0.954, 0, 0], [0.974, 0, 0], 0.213, 0.211, 12);
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8;
    gear.box(gold, 0.981, 0.171 * Math.cos(a), 0.171 * Math.sin(a), 0.037, 0.157, 0.078, 0, 0, a);
  }
  gear.pipe(steel, [0.968, 0, 0], [1, 0, 0], 0.133, 0.125, 8);
  gear.pipe(pearl, [1, 0, 0], [1.019, 0, 0], 0.073, 0.073, 6);
  gear.finish();
  for (let j = 0; j < 16; j++) {
    const a = (j * TAU) / 16;
    b.box(
      j % 2 ? honey : orange,
      0.86 * Math.sin(a),
      0.85,
      0.86 * Math.cos(a),
      0.087,
      0.151,
      0.065,
      0,
      a,
      0,
      0.274,
    );
  }
  const bit = element(b, 'press', 1.46);
  bit.cyl(steel, 0, 0, 0, 0.491, 0.359, 0.53, 10);
  bit.cyl(ink, 0, -0.081, 0, 0.497, 0.096, 0.53, 10);
  bit.cyl(honey, 0, -0.068, 0, 0.515, 0.042, 0.534, 10, 0, 'light');
  bit.cyl(gold, 0, 0.184, 0, 0.547, 0.18, 0.492, 10);
  bit.cyl(orange, 0, 0.188, 0, 0.333, 0.212, 0.346, 10);
  bit.cyl(honey, 0, 0.302, 0, 0.282, 0.05, 0.282, 10, 0, 'light');
  bit.box(orange, 0, 0.336, -0.094, 0.276, 0.023, 0.082, 0.02);
  bit.box(orange, 0, 0.336, 0.027, 0.084, 0.023, 0.167, 0.014);
  if (level >= 6) {
    for (let j = 0; j < 10; j++) {
      const a = (j * TAU) / 10;
      bit.box(
        radiance[level],
        0.496 * Math.sin(a),
        0.051,
        0.496 * Math.cos(a),
        0.144,
        0.083,
        0.042,
        0,
        a,
        0,
        0,
        'light',
      );
    }
  }
  for (let j = 0; j < 8; j++) {
    const a = (j * Math.PI) / 4;
    bolt(bit, 0.41 * Math.sin(a), 0.28, 0.41 * Math.cos(a), 0.034);
  }
  for (let j = 0; j < 3; j++)
    bit.cyl(orange, 0, -0.217 - j * 0.117, 0, 0.327 - j * 0.063, 0.114, 0.431 - j * 0.052, 8);
  bit.finish();
  b.box(steel, 0, 0.632, 0.772, 0.89, 0.516, 0.281, 0.084);
  b.box(ink, 0, 0.69, 0.914, 0.683, 0.26, 0.039);
  for (let i = 0; i < 3; i++) coin(b, -0.24 + i * 0.236, 0.648, 0.936, 0.141);
  for (let i = 0; i < 3; i++) coin(b, 0.625, 0.476 + i * 0.12, 0.625, 0.218, i === 2);
  if (level >= 4) for (let i = 0; i < 3; i++) coin(b, -0.624, 0.47 + i * 0.12, 0.663, 0.189, i === 2);
}
function vault(b, level) {
  pad(b, 2, level, honey);
  b.box(steel, 0, 0.778, 0, 1.684, 0.824, 1.684, 0.261);
  b.box(gold, 0, 0.728, 0, 1.719, 0.463, 1.719, 0.234);
  b.box(pearl, 0, 1.119, 0, 1.801, 0.221, 1.801, 0.246);
  b.box(ink, 0, 1.238, 0, 1.521, 0.051, 1.521, 0.205);
  corners(0.686, (x, z) => {
    b.box(steel, x, 0.936, z, 0.356, 0.817, 0.351, 0.117);
    b.box(gold, x, 1.303, z, 0.28, 0.116, 0.279, 0.076);
    bolt(b, x, 1.364, z, 0.067);
    if (level >= 2) {
      // Clasp brackets secure the two sides of the chest.
      const a = Math.atan2(x, z),
        u = Math.sin(a),
        v = Math.cos(a);
      b.box(ink, x + 0.166 * u, 0.848, z + 0.166 * v, 0.205, 0.634, 0.097, 0.033, a);
      b.box(crown[level], x + 0.201 * u, 0.876, z + 0.201 * v, 0.149, 0.476, 0.059, 0, a);
      if (level >= 4) {
        b.box(gold, x + 0.241 * u, 0.874, z + 0.241 * v, 0.167, 0.155, 0.073, 0, a, 0, TAU / 8);
        lit(b, radiance[level] || white, x + 0.281 * u, 0.874, z + 0.281 * v, 0.066, 0.066, 0.019, 0, a);
      }
    }
  });
  if (level >= 3) {
    const handleY = 1.286 + level * 0.107;
    for (const s of [-1, 1]) {
      const x = s * 0.674;
      b.cyl(ink, x, (1.311 + handleY) / 2, -0.74, 0.088, handleY - 1.31, 0.088, 8);
      b.pipe(gold, [x, handleY, -0.74], [s * 0.442, handleY + 0.187, -0.74], 0.102, 0.107);
    }
    b.pipe(steel, [-0.461, handleY + 0.187, -0.74], [0.461, handleY + 0.187, -0.74], 0.106, 0.106);
    b.pipe(crown[level], [-0.367, handleY + 0.187, -0.74], [0.367, handleY + 0.187, -0.74], 0.119, 0.119);
    if (level >= 5)
      for (const x of [-0.212, 0, 0.212]) {
        b.pipe(honey, [x - 0.033, handleY + 0.187, -0.74], [x + 0.033, handleY + 0.187, -0.74], 0.122, 0.122);
      }
  }
  for (let x = -1; x <= 1; x++)
    for (let z = -1; z <= 1; z++) {
      const center = x === 0 && z === 0;
      const n = center ? 4 + level : 2 + ((11 + x + 2 * z) % 3) + (x * z === 0 ? Math.max(0, level - 5) : 0);
      for (let i = 0; i < n; i++) coin(b, x * 0.419, 1.306 + 0.123 * i, z * 0.423, 0.218, i === n - 1);
      if (center && level >= 6) {
        const h = 1.514 + 0.123 * (n - 1);
        const sides = level - 2;
        b.cyl(crown[level], 0, h, 0, 0.075, 0.177, 0.202, sides);
        b.cyl(radiance[level], 0, h + 0.151, 0, 0.202, 0.126, 0.119, sides, 0, 'light');
        b.cyl(white, 0, h + 0.217, 0, 0.087, 0.012, 0.069, sides);
      }
    }
  for (const a of [0, Math.PI / 2]) {
    const x = Math.sin(a),
      z = Math.cos(a);
    b.box(steel, 0.858 * x, 0.781, 0.858 * z, 0.756, 0.779, 0.108, 0.051, a);
    b.pipe(ink, [x * 0.89, 0.801, z * 0.89], [x * 0.966, 0.801, z * 0.966], 0.319, 0.319, 12);
    b.pipe(gold, [x * 0.966, 0.801, z * 0.966], [x * 0.994, 0.801, z * 0.994], 0.239, 0.239, 12);
    for (let i = 0; i < 6; i++) {
      const turn = (i * TAU) / 6,
        u = Math.sin(turn),
        v = Math.cos(turn);
      b.box(
        level >= 3 ? crown[level] : pearl,
        0.977 * x + 0.275 * u * z,
        0.801 + 0.275 * v,
        0.977 * z - 0.275 * u * x,
        level >= 3 ? 0.062 : 0.026,
        0.054,
        0.038,
        0,
        a,
        0,
        -turn,
      );
    }
    b.pipe(ink, [x * 0.994, 0.831, z * 0.994], [x * 1.024, 0.831, z * 1.024], 0.106, 0.106, 10);
    b.box(ink, 1.009 * x, 0.731, 1.009 * z, 0.087, 0.16, 0.031, 0, a);
    for (const n of [-1, 1])
      b.box(gray, 0.875 * x + z * 0.452 * n, 0.818, 0.875 * z + x * 0.452 * n, 0.104, 0.485, 0.109, 0.046, a);
    for (const n of [-1, 1])
      for (const y of [0.506, 1.064]) {
        b.box(gray, x * 0.916 + z * n * 0.277, y, z * 0.916 + x * n * 0.277, 0.058, 0.058, 0.022, 0, a);
      }
  }
}
function battery(b, level) {
  const deep = 0x135f86;
  pad(b, 2, level, cyan);
  b.cyl(steel, 0, 0.46, 0, 0.906, 0.336, 0.839, 12);
  b.cyl(white, 0, 0.636, 0, 0.839, 0.161, 0.829, 12);
  b.cyl(deep, 0, 1.114, 0, 0.605, 0.892, 0.605, 20);
  b.cyl(0x37b8dd, 0, 1.114, 0, 0.773, 0.892, 0.773, 20, 0, 'glass');
  for (let j = 0; j < 6; j++) {
    b.cyl(
      [0x03679e, 0x008cb4, 0x00a4d5, 0x31c7f7, 0x57ebff, 0x98feff][j],
      0,
      0.746 + 0.104 * j,
      0,
      0.718,
      0.106,
      0.718,
      20,
      0,
      'light',
    );
  }
  const bubbles = element(b, 'bubbles', 1.115);
  for (let j = 0; j < 18; j++) {
    const a = (j * TAU) / 18;
    const r = 0.024 + 0.04 * (j % 3) * 0.5;
    bubbles.ball(
      cyan,
      0.729 * Math.sin(a),
      0.488 * Math.sin(j * 3.674) * 0.566,
      0.729 * Math.cos(a),
      r,
      r,
      r,
      0,
      0,
      'light',
    );
  }
  bubbles.finish();
  for (let j = 0; j < 4; j++) {
    const a = (j * Math.PI) / 2,
      x = 0.766 * Math.cos(a),
      z = 0.766 * Math.sin(a);
    b.box(steel, x, 1.132, z, 0.227, 0.994, 0.216, 0.066);
    b.box(pearl, x, 1.21, z, 0.24, 0.65, 0.238, 0.066);
    b.box(deep, x * 1.146, 1.193, z * 1.146, 0.129, 0.476, 0.038, 0.016, halfPi - a);
    for (let i = -1; i <= 1; i++) {
      lit(
        b,
        i === 1 ? honey : cyan,
        x * 1.174,
        1.202 + 0.118 * i,
        z * 1.174,
        0.072,
        0.081,
        0.019,
        0,
        halfPi - a,
      );
    }
    lit(b, white, 0.774 * Math.cos(a + 0.34), 1.201, 0.774 * Math.sin(a + 0.34), 0.046, 0.527, 0.041);
    lit(b, cyan, 0.774 * Math.cos(a + 0.455), 1.273, 0.774 * Math.sin(a + 0.455), 0.028, 0.363, 0.036);
    if (level > 1) {
      // Set the booster cells outside the glass, with short bus bars at the top.
      const u = Math.cos(a + Math.PI / 4) * 0.904,
        v = Math.sin(a + Math.PI / 4) * 0.904,
        h = 0.768 + level * 0.156;
      b.cyl(deep, u, 0.46 + h * 0.5, v, 0.138, h, 0.138, 8);
      b.cyl(crown[level], u, 0.581 + h * 0.5, v, 0.142, h * 0.67, 0.144, 8);
      b.cyl(pearl, u, 0.472 + h, v, 0.151, 0.082, 0.123, 8);
      b.cyl(cyan, u, 0.544 + h, v, 0.083, 0.068, 0.076, 8, 0, 'light');
      const socket = Math.min(1.667, h + 0.392);
      b.pipe(gold, [u * 0.724, socket, v * 0.724], [u, 0.39 + h, v], 0.047, 0.052, 7);
      if (level >= 4) {
        b.cyl(ink, u, 0.214 + h, v, 0.158, 0.109, 0.159, 8);
        b.cyl(cyan, u, 0.215 + h, v, 0.162, 0.046, 0.162, 8, 0, 'light');
      }
      if (level >= 6) {
        for (let i = 0; i < level - 5; i++)
          b.cyl(radiance[level], u, 0.063 + h - i * 0.166, v, 0.149, 0.058, 0.149, 8, 0, 'light');
      }
    }
  }
  b.cyl(white, 0, 1.617, 0, 0.874, 0.276, 0.788, 12);
  b.cyl(level >= 3 ? crown[level] : deep, 0, 1.778, 0, 0.653, 0.131, 0.601, 12);
  b.cyl(ink, 0, 1.867, 0, 0.509, 0.11, 0.503, 12);
  b.cyl(cyan, 0, 1.93, 0, 0.402, 0.092, 0.389, 16, 0, 'light');
  b.cyl(0x1bace4, 0, 1.976, 0, 0.338, 0.027, 0.338, 16, 0, 'light');
  lightning(b, 0, 1.995, 0, 0.353);
  for (let j = 0; j < 12; j++) {
    const a = (j * TAU) / 12;
    const large = level >= 5 && j % 3 === 0;
    b.box(
      j % 3 ? 0x698098 : gold,
      0.712 * Math.sin(a),
      1.765,
      0.712 * Math.cos(a),
      large ? 0.217 : 0.112,
      large ? 0.124 : 0.023,
      large ? 0.155 : 0.067,
      0,
      a,
    );
  }
  if (level >= 7) {
    // Conductive hoops float concentrically around the charge indicator.
    const halo = element(b, 'orbit', 2.058);
    halo.hoop(radiance[level], 0, 0, 0, 0.578, 0.022, halfPi, 0, 'light');
    for (let i = 0; i < level - 4; i++) {
      const a = (i * TAU) / (level - 4);
      halo.ball(white, 0.578 * Math.sin(a), 0, 0.578 * Math.cos(a), 0.068, 0.068, 0.068, 0, 0, 'light');
    }
    halo.finish();
  }
}

function factory(b, level) {
  pad(b, 2, level, honey);
  const lift = (level - 1) * 0.067;
  b.box(steel, 0, 0.842, 0, 1.727, 1.023, 1.727, 0.137);
  b.box(pearl, 0, 0.947, 0, 1.763, 0.749, 1.739, 0.161);
  b.box(orange, 0, 1.305, 0, 1.827, 0.257, 1.823, 0.16);
  b.box(0xff8435, 0, 1.474, 0, 1.73, 0.144, 1.711, 0.149);
  for (const a of [0, Math.PI / 2]) {
    const x = Math.sin(a),
      z = Math.cos(a);
    b.box(ink, x * 0.9, 0.732, z * 0.9, 1.114, 0.782, 0.092, 0.026, a);
    for (let j = 0; j < 3; j++)
      b.box(steel, x * 0.935, 1.057 - j * 0.112, z * 0.935, 1.02, 0.086, 0.063, 0, a);
    // A freshly assembled runner peers out from behind the door.
    if (a === 0 || level >= 3) {
      const body = a === 0 ? 0x2cd89e : level >= 6 ? violet : 0x5baaff;
      const eyes = a === 0 ? 0xc2ff71 : level >= 6 ? pink : cyan;
      plate(b, body, 0.939 * x - 0.054 * z, 0.592, 0.939 * z - 0.054 * x, 0.467, 0.322, 0.073, 0.086, a);
      visor(b, 0.926 * x - 0.054 * z, 0.592, 0.926 * z - 0.054 * x, 0.396, 0.235, eyes, a);
    } else {
      for (let i = -2; i <= 2; i++)
        lit(b, i === -2 ? honey : cyan, 0.948, 0.653, i * 0.153, 0.02, 0.048, 0.102);
    }
    b.box(gray, x * 0.933, 0.416, z * 0.933, 1.011, 0.107, 0.156, 0.028, a);
    for (let i = -2; i <= 2; i++)
      b.box(ink, x * 0.955 + z * 0.156 * i, 0.469, z * 0.955 + x * 0.156 * i, 0.096, 0.019, 0.092, 0, a);
    b.box(ink, x * 0.909, 1.298, z * 0.909, 0.773, 0.151, 0.052, 0.022, a);
    for (let i = -2; i <= 2; i++)
      b.box(
        gold,
        x * 0.937 + z * 0.141 * i,
        1.298,
        z * 0.937 + x * 0.141 * i,
        0.078,
        0.119,
        0.017,
        0,
        a,
        0,
        -0.407,
      );
    for (const s of [-1, 1]) {
      b.box(gold, x * 0.921 + z * 0.629 * s, 0.74, z * 0.921 + x * 0.629 * s, 0.121, 0.776, 0.084, 0.024, a);
      sign(b, cyan, x * 0.963 + z * 0.629 * s, 1.084, z * 0.963 + x * 0.629 * s, 0.056);
      for (let j = 0; j < 3; j++)
        b.box(
          ink,
          x * 0.968 + z * 0.629 * s,
          0.485 + j * 0.183,
          z * 0.968 + x * 0.629 * s,
          0.132,
          0.073,
          0.024,
          0,
          a,
          0,
          0.362,
        );
    }
    if (level >= 2) {
      b.box(crown[level], x * 0.899, 1.138, z * 0.899, 1.227, 0.092, 0.202, 0.033, a);
      for (const i of [-1, 1])
        lit(
          b,
          radiance[level] || cyan,
          x * 1.003 + z * 0.456 * i,
          1.135,
          z * 1.003 + x * 0.456 * i,
          0.163,
          0.046,
          0.013,
          0,
          a,
        );
    }
  }
  for (const x of [-0.49, 0.49]) {
    b.cyl(0xb24b20, x, 1.59, -0.498, 0.345, 0.117, 0.319, 8);
    b.cyl(ink, x, 1.787 + lift / 2, -0.498, 0.295, 0.575 + lift, 0.239, 8);
    b.cyl(pearl, x, 1.836 + lift, -0.498, 0.274, 0.172, 0.271, 8);
    b.cyl(coral, x, 2.039 + lift, -0.498, 0.295, 0.171, 0.322, 8);
    b.cyl(ink, x, 2.13 + lift, -0.498, 0.224, 0.041, 0.224, 8);
    b.cyl(orange, x, 2.151 + lift, -0.498, 0.161, 0.019, 0.161, 8);
    b.cyl(honey, x, 2.167 + lift, -0.498, 0.117, 0.017, 0.117, 8, 0, 'light');
    if (level > 1) {
      for (let j = 0; j < level - 1; j++) {
        const a = (j * TAU) / (level - 1);
        b.box(
          crown[level],
          x + 0.299 * Math.sin(a),
          1.965 + lift,
          -0.498 + 0.299 * Math.cos(a),
          0.092,
          0.359,
          0.094,
          0,
          a,
          0.155,
        );
      }
    }
    if (level >= 4) {
      b.cyl(crown[level], x, 1.698, -0.498, 0.309, 0.093, 0.301, 8);
      b.pipe(steel, [x, 1.695, -0.28], [x * 1.391, 1.695, 0.093], 0.054);
      b.cyl(gold, x * 1.391, 1.619, 0.093, 0.084, 0.222, 0.076, 8);
    }
    if (level >= 6) {
      b.cyl(ink, x, 2.169 + lift, -0.498, 0.322, 0.069, 0.315, 8);
      b.cyl(radiance[level], x, 2.217 + lift, -0.498, 0.286, 0.042, 0.268, 8, 0, 'light');
      b.cyl(orange, x, 2.23 + lift, -0.498, 0.18, 0.047, 0.166, 8);
    }
  }
  if (level >= 3) {
    b.cyl(steel, 0, 1.838 + lift * 0.5, -0.657, 0.084, 0.642 + lift, 0.074, 8);
    b.box(crown[level], 0, 2.152 + lift, -0.649, 0.574, 0.173, 0.133, 0.058);
    for (const x of [-0.192, 0, 0.192]) lit(b, white, x, 2.152 + lift, -0.579, 0.086, 0.071, 0.021);
  }
  const kiosk = Math.max(0, level - 4) * 0.091;
  b.box(ink, 0, 1.582 + kiosk * 0.5, 0.317, 0.994, 0.143 + kiosk, 0.669, 0.18);
  b.box(pearl, 0, 1.647 + kiosk, 0.317, 0.816, 0.1, 0.493, 0.169);
  for (const x of [-0.148, 0.148]) b.box(ink, x, 1.712 + kiosk, 0.317, 0.101, 0.05, 0.201, 0.032);
  if (level >= 5) {
    for (let i = -2; i <= 2; i++)
      lit(b, radiance[level] || honey, i * 0.148, 1.575 + kiosk * 0.5, 0.657, 0.11, kiosk * 0.73, 0.016);
    if (level >= 7)
      for (const s of [-1, 1]) {
        b.box(crown[level], s * 0.478, 1.839, 0.334, 0.104, 0.306, 0.272, 0.04, 0, 0, -s * 0.341);
        sign(b, radiance[level], s * 0.536, 2.012, 0.334, 0.066);
      }
  }
  for (const x of [-0.691, 0.691])
    for (let j = 0; j < 4; j++) b.box(0x854125, x, 1.554, 0.214 + 0.109 * j, 0.25, 0.016, 0.048);
}
function lab(b, level) {
  pad(b, 2, level, pink);
  const lift = (level - 1) * 0.048,
    neon = radiance[level] || pink;
  b.cyl(plum, 0, 0.64, 0, 0.949, 0.627, 0.796, 12);
  b.cyl(ink, 0, 0.919, 0, 0.898, 0.29, 0.894, 12);
  b.cyl(pink, 0, 0.968, 0, 0.908, 0.09, 0.908, 12, 0, 'light');
  b.cyl(pearl, 0, 1.155, 0, 0.958, 0.248, 0.835, 12);
  b.cyl(plum, 0, 1.312 + lift * 0.5, 0, 0.783, 0.17 + lift, 0.75, 16);
  if (level >= 2) {
    b.cyl(ink, 0, 1.334 + lift, 0, 0.769, 0.079, 0.782, 16);
    b.cyl(neon, 0, 1.356 + lift, 0, 0.791, 0.029, 0.791, 16, 0, 'light');
    for (let j = 0; j < level; j++) {
      const a = (j * TAU) / level;
      b.box(
        crown[level],
        0.762 * Math.sin(a),
        1.336 + lift * 0.5,
        0.762 * Math.cos(a),
        0.149,
        lift + 0.106,
        0.09,
        0,
        a,
      );
    }
  }
  // A luminous, suspended lattice under a violet observation dome.
  b.ball(level > 5 ? 0x412397 : 0x592baa, 0, 1.417 + lift, 0, 0.598, 0.593, 0.598, 3);
  b.ball(0xd998ff, 0, 1.417 + lift, 0, 0.677, 0.681, 0.677, 3, 0, 'glass');
  b.ball(0xe0bbff, -0.18, 2.02 + lift, 0.176, 0.151, 0.071, 0.161, 1);
  b.ball(0xffecff, -0.019, 1.986 + lift, 0.357, 0.046, 0.049, 0.046, 1);
  for (let j = 0; j < 12; j++) {
    const a = (j * TAU) / 12;
    b.box(steel, 0.832 * Math.sin(a), 1.224, 0.832 * Math.cos(a), 0.168, 0.101, 0.118, 0.019, a, -0.314);
  }
  const orbit = element(b, 'orbit', 1.52 + lift);
  const pole = [0, 0.558, 0];
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8,
      u = Math.sin(a),
      v = Math.cos(a);
    const middle = [u * 0.492, 0.34, v * 0.492],
      edge = [u * 0.643, 0.048, v * 0.643];
    const next = a + TAU / 8,
      other = [Math.sin(next) * 0.492, 0.34, Math.cos(next) * 0.492];
    orbit.pipe(pink, middle, other, 0.012, 0.012, 5, 'light');
    orbit.pipe(0xd1a7ff, middle, edge, 0.011, 0.011, 5, 'light');
    if (i % 2 === 0) orbit.pipe(0xd1a7ff, pole, middle, 0.012, 0.012, 5, 'light');
    orbit.ball(i % 2 ? cyan : white, ...middle, 0.04, 0.04, 0.04, 0, 0, 'light');
    orbit.ball(pink, ...edge, 0.034, 0.034, 0.034, 0, 0, 'light');
  }
  sign(orbit, white, ...pole, 0.061);
  orbit.hoop(level >= 4 ? gold : white, 0, 0, 0, 0.894, 0.043, 0.91);
  orbit.hoop(0xffceff, 0, 0, 0, 0.87, 0.02, 2.12, 0, 'light');
  sign(orbit, pink, 0.894, 0, 0, 0.112);
  sign(orbit, cyan, -0.894, 0, 0, 0.112);
  if (level >= 3) {
    for (let i = 0; i < level - 1; i++) {
      const a = (i * TAU) / (level - 1),
        x = 0.438 * Math.sin(a),
        z = 0.438 * Math.cos(a);
      orbit.cyl(crown[level], x, 0.539, z, 0.042, 0.12, 0.092, 5);
      orbit.cyl(neon, x, 0.669, z, 0.093, 0.142, 0.002, 5, 0, 'light');
    }
    if (level >= 5) orbit.hoop(neon, 0, 0.572, 0, 0.438, 0.015, halfPi, 0, 'light');
  }
  orbit.finish();
  corners(0.704, (x, z) => {
    b.box(white, x, 0.651, z, 0.259, 0.671, 0.259, 0.095);
    b.box(plum, x, 0.699, z, 0.274, 0.189, 0.277, 0.067);
    b.cyl(violet, x, 1.04, z, 0.124, 0.173, 0.1, 9);
    b.cyl(pink, x, 1.138, z, 0.092, 0.031, 0.078, 8, 0, 'light');
    if (level > 1) {
      const h = (level - 1) * 0.108;
      b.cyl(crown[level], x, 1.14 + h * 0.5, z, 0.113, h, 0.099, 6);
      b.cyl(neon, x, 1.216 + h, z, 0.098, 0.161, 0.004, 6, 0, 'light');
      if (level >= 5) b.cyl(gold, x, 1.127 + h, z, 0.136, 0.077, 0.113, 6);
    }
  });
}
function turret(b, level, pulse = false) {
  const cap = pulse ? 0xfa73b4 : coral,
    lamp = pulse ? pink : 0xff8863;
  pad(b, 2, level, lamp);
  b.cyl(steel, 0, 0.542, 0, 0.853, 0.418, 0.767, 8);
  b.cyl(ink, 0, 0.799, 0, 0.752, 0.317, 0.625, 8);
  b.cyl(cap, 0, 0.881, 0, 0.691, 0.163, 0.692, 8);
  b.cyl(pearl, 0, 1.083, 0, 0.745, 0.234, 0.625, 8);
  b.cyl(steel, 0, 1.265, 0, 0.614, 0.179, 0.614, 12);
  b.cyl(lamp, 0, 1.282, 0, 0.639, 0.066, 0.633, 16, 0, 'light');
  for (let j = 0; j < 8; j++) {
    const a = (j * TAU) / 8;
    b.box(ink, 0.702 * Math.sin(a), 0.778, 0.702 * Math.cos(a), 0.171, 0.624, 0.159, 0.052, a, -0.235);
    b.box(cap, 0.744 * Math.sin(a), 0.864, 0.744 * Math.cos(a), 0.181, 0.291, 0.139, 0.046, a, -0.235);
    b.box(pearl, 0.817 * Math.sin(a), 0.873, 0.817 * Math.cos(a), 0.087, 0.051, 0.021, 0, a, -0.235);
  }
  corners(0.626, (x, z) => {
    b.box(white, x, 0.561, z, 0.359, 0.384, 0.36, 0.083);
    b.box(cap, x, 0.771, z, 0.308, 0.128, 0.309, 0.075);
    if (level > 1) {
      const y = 0.054 + 0.047 * (level - 2),
        a = Math.atan2(x, z);
      b.box(crown[level], x, 0.822 + y / 2, z, 0.243, y, 0.243, 0.038, a);
      b.box(ink, x, 0.839 + y, z, 0.225, 0.047, 0.225, 0, a);
      lit(b, radiance[level] || lamp, x, 0.877 + y, z, 0.122, 0.039, 0.122, 0, a);
    }
  });
  const top = element(b, 'aim', 1.681);
  if (!pulse) {
    top.box(ink, 0, 0, 0, 1.196, 0.649, 1.03, 0.163);
    top.box(coral, 0, 0.209, -0.134, 1.163, 0.547, 0.919, 0.176);
    top.box(pearl, 0, 0.467, -0.126, 0.256, 0.052, 0.651);
    if (level >= 2)
      for (const s of [-1, 1]) {
        top.box(crown[level], s * 0.189, 0.486, -0.126, 0.076, 0.036, 0.657);
      }
    top.box(red, 0, 0.495, -0.314, 0.064, 0.014, 0.268);
    for (const s of [-1, 1]) {
      top.box(red, s * 0.077, 0.496, 0.021, 0.188, 0.014, 0.053, 0, 0.456 * s);
      top.box(red, s * 0.077, 0.496, 0.132, 0.188, 0.014, 0.053, 0, 0.456 * s);
    }
    // Tier-colored trim carries around the back when the head turns.
    top.box(red, 0, 0.211, -0.587, 0.77, 0.326, 0.073, 0.028);
    for (let i = 0; i < level; i++)
      lit(
        top,
        radiance[level] || crown[level],
        (i - 0.5 * (level - 1)) * (level > 5 ? 0.094 : 0.131),
        0.196,
        -0.631,
        0.071,
        0.168,
        0.028,
      );
    for (const x of [-0.331, 0.331]) {
      for (const z of [-0.371, -0.255, -0.139]) top.box(red, x, 0.491, z, 0.192, 0.025, 0.054);
      bolt(top, x, 0.498, 0.139, 0.041);
    }
    if (level >= 3) {
      const h = 0.097 + 0.041 * (level - 3);
      top.box(red, 0, 0.465 + h * 0.5, -0.365, 0.532, h, 0.309, 0.072);
      top.box(gold, 0, 0.467 + h, -0.365, 0.461, 0.054, 0.262, 0.047);
      top.box(ink, 0, 0.502 + h, -0.365, 0.381, 0.053, 0.207, 0.041);
      for (let i = 0; i < level - 2; i++) {
        const x = (i - 0.5 * (level - 3)) * 0.061;
        lit(top, radiance[level] || honey, x, 0.536 + h, -0.365, 0.037, 0.014, 0.131);
      }
    }
    for (const x of [-0.587, 0.587]) {
      top.box(red, x, 0.008, -0.015, 0.271, 0.679, 0.899, 0.129);
      top.box(white, x, 0.163, -0.01, 0.303, 0.278, 0.781, 0.14);
      for (let j = 0; j < 3; j++) {
        const xx = Math.sign(x) * (0.676 + 0.048 * j),
          z = -0.427 + 0.215 * j;
        const rise = (level - 1) * (0.075 - 0.019 * j);
        top.box(
          ink,
          xx,
          0.242 + rise * 0.5,
          z,
          0.229,
          0.508 + rise,
          0.114,
          0,
          0,
          -0.33,
          -Math.sign(x) * 0.38,
        );
        top.box(
          j < Math.floor(level / 2) ? crown[level] : coral,
          xx + Math.sign(x) * 0.078,
          0.413 + rise,
          z - 0.06,
          0.248,
          0.298,
          0.124,
          0.052,
          0,
          -0.33,
          -Math.sign(x) * 0.38,
        );
        lit(
          top,
          radiance[level] || honey,
          xx + Math.sign(x) * 0.103,
          0.544 + rise,
          z - 0.106,
          0.157,
          0.039,
          0.079,
        );
        if (level >= 6)
          top.box(
            radiance[level],
            xx + Math.sign(x) * 0.203,
            0.413 + rise,
            z - 0.061,
            0.024,
            0.169,
            0.067,
            0,
            0,
            -0.33,
            -Math.sign(x) * 0.38,
            'light',
          );
      }
      const s = Math.sign(x);
      top.pipe(ink, [s * 0.672, 0.071, 0.267], [s * 0.786, 0.071, 0.267], 0.165, 0.15, 10);
      top.pipe(crown[level], [s * 0.786, 0.071, 0.267], [s * 0.811, 0.071, 0.267], 0.103, 0.104, 6);
      top.pipe(red, [s * 0.811, 0.071, 0.267], [s * 0.817, 0.071, 0.267], 0.061, 0.061, 6);
    }
    top.pipe(steel, [0, 0, 0.222], [0, 0, 0.853], 0.362, 0.336, 12);
    top.pipe(gray, [0, 0, 0.628], [0, 0, 0.711], 0.371, 0.371, 12);
    top.pipe(ink, [0, 0, 0.779], [0, 0, 0.979], 0.399, 0.399, 12);
    top.pipe(coral, [0, 0, 0.968], [0, 0, 1.019], 0.298, 0.298, 12);
    top.pipe(0xffc087, [0, 0, 1.021], [0, 0, 1.041], 0.194, 0.194, 12, 'light');
    top.pipe(0xfff4be, [0, 0, 1.041], [0, 0, 1.056], 0.103, 0.103, 12, 'light');
    for (let j = 0; j < 8; j++) {
      const a = (j * TAU) / 8;
      top.box(
        j % 2 ? steel : orange,
        0.343 * Math.cos(a),
        0.343 * Math.sin(a),
        0.985,
        0.034,
        0.106,
        0.021,
        0,
        0,
        0,
        a,
      );
    }
  } else {
    top.cyl(ink, 0, -0.08, 0, 0.722, 0.466, 0.645, 12);
    top.hoop(level >= 2 ? crown[level] : cap, 0, 0.109, 0, 0.633, 0.102, Math.PI / 2);
    top.ball(0xff549f, 0, 0.354, 0, 0.412, 0.427, 0.412, 3);
    top.ball(0xffa6e4, 0, 0.354, 0, 0.471, 0.479, 0.471, 3, 0, 'glass');
    top.ball(0xfffaff, -0.102, 0.773, 0.151, 0.097, 0.048, 0.093, 1, 0, 'light');
    top.ball(0xfffaff, 0.031, 0.742, 0.226, 0.035, 0.035, 0.035, 0, 0, 'light');
    top.hoop(pink, 0, 0.399, 0, 0.468, 0.021, halfPi, 0, 'light');
    top.spot(0, 0.224, 0, 1.975, 1.975, 0xff4c91, 'glow');
    if (level >= 4) {
      // Suspended coronet. Its breaks leave the bright center visible.
      const y = 0.479 + 0.066 * level;
      for (let i = 0; i < level; i++) {
        const a = (i * TAU) / level;
        top.box(
          radiance[level] || honey,
          0.423 * Math.sin(a),
          y,
          0.423 * Math.cos(a),
          0.203,
          0.066,
          0.078,
          0,
          a,
          0,
          0,
          'light',
        );
      }
    }
    for (let j = 0; j < 4; j++) {
      const a = (j * TAU) / 4,
        x = Math.sin(a),
        z = Math.cos(a);
      top.box(cap, x * 0.648, 0.268, z * 0.648, 0.451, 0.653, 0.244, 0.083, a, -0.283);
      top.box(
        level >= 3 ? crown[level] : white,
        x * 0.536,
        0.611,
        z * 0.536,
        0.438,
        0.16,
        0.234,
        0.067,
        a,
        -0.283,
      );
      top.box(0x9d2e62, x * 0.765, 0.303, z * 0.765, 0.201, 0.404, 0.054, 0.026, a, -0.283);
      top.box(honey, x * 0.789, 0.306, z * 0.789, 0.087, 0.187, 0.029, 0, a, -0.283, 0, 'light');
      const u = Math.sin(a + TAU / 8),
        v = Math.cos(a + TAU / 8),
        h = 0.214 + level * 0.092;
      top.cyl(0xbc3b76, u * 0.651, 0.11 + h * 0.5, v * 0.651, 0.101, h, 0.081, 6);
      if (level >= 2) top.cyl(pearl, u * 0.651, 0.066 + h, v * 0.651, 0.124, 0.074, 0.124, 6);
      top.cyl(crown[level], u * 0.651, 0.168 + h, v * 0.651, 0.108, 0.137, 0.029, 6);
      if (level >= 6)
        top.ball(radiance[level], u * 0.651, 0.246 + h, v * 0.651, 0.083, 0.105, 0.083, 0, 0, 'light');
    }
  }
  top.finish();
}
function wall(b, level, mask = 0) {
  const band = [null, 0x3a8885, 0x0bb491, 0x509efa, violet, gold][level] || crown[level];
  const conduit = [null, 0x94fff4, 0x93ffd3, 0x8bf6ff, pink, honey][level] || radiance[level];
  const straight = mask === 5 || mask === 10;
  // All variants meet at the same beam height. Reinforcement grows above
  // the connector, so upgrading a single tile leaves a continuous rail.
  const fin = (level - 1) * 0.026;
  const skin = level >= 6 ? band : level >= 4 ? pearl : 0xb5ccc7;
  b.spot(0, 0.017, 0, 1.364, 1.364);
  for (let j = 0; j < 4; j++) {
    if (!(mask & (1 << j))) continue;
    const a = (j * TAU) / 4,
      x = Math.sin(a) * 0.25,
      z = Math.cos(a) * 0.25;
    b.box(ink, x, 0.078, z, 0.524, 0.151, 0.5, 0, a);
    b.box(steel, x, 0.286, z, 0.397, 0.324, 0.5, 0, a);
    b.box(band, x, 0.34, z, 0.402, 0.077 + 0.011 * level, 0.5, 0, a);
    b.box(skin, x, 0.487, z, 0.436, 0.137, 0.5, 0, a);
    b.box(ink, x, 0.558, z, 0.302, 0.084, 0.5, 0, a);
    lit(b, conduit, x, 0.606, z, 0.077 + level * 0.006, 0.027, 0.5, 0, a);
  }
  if (straight) {
    const a = mask === 5 ? 0 : Math.PI * 0.5;
    b.box(ink, 0, 0.299, 0, 0.459, 0.545, 0.111, 0, a);
    b.box(level >= 3 ? band : 0xcddad5, 0, 0.393, 0, 0.48, 0.23, 0.123, 0, a);
    for (const s of [-1, 1]) {
      const x = 0.167 * s * Math.cos(a),
        z = -0.167 * s * Math.sin(a);
      b.box(level >= 4 ? gold : band, x, 0.585 + fin * 0.5, z, 0.102, 0.08 + fin, 0.152, 0, a);
      if (level >= 3) b.box(band, x, 0.565 + fin * 0.5, z, 0.091, 0.084 + fin, 0.315, 0, a);
      if (level >= 5) lit(b, conduit, x, 0.644 + fin, z, 0.079, 0.037, 0.108, 0, a);
    }
    if (level === 8) b.box(pearl, 0, 0.549, 0, 0.513, 0.066, 0.083, 0, a);
  } else {
    b.box(ink, 0, 0.098, 0, 0.628, 0.189, 0.628, 0.115);
    b.box(steel, 0, 0.363, 0, 0.507, 0.431, 0.507, 0.06);
    b.box(band, 0, 0.342, 0, 0.548, 0.139, 0.548, 0.048);
    b.box(level > 3 ? gold : 0xdfebde, 0, 0.575, 0, 0.611, 0.174, 0.611, 0.071);
    b.box(ink, 0, 0.689, 0, 0.491, 0.099, 0.491, 0.066);
    const h = 0.104 + 0.027 * (level - 1);
    if (level < 3) b.box(band, 0, 0.707 + h / 2, 0, 0.342, h, 0.342, 0.059);
    else b.cyl(band, 0, 0.707 + h / 2, 0, 0.239, h, 0.189, 8, TAU / 16);
    if (level >= 6) {
      b.cyl(gold, 0, 0.697 + h, 0, 0.191, 0.048, 0.182, 8);
      b.cyl(conduit, 0, 0.733 + h, 0, 0.139, 0.139, 0.047, 4, 0, 'light');
    } else lit(b, conduit, 0, 0.719 + h, 0, 0.181, 0.031, 0.181, 0.031, TAU / 8);
    for (const s of [-1, 1]) {
      b.box(band, s * 0.271, 0.611, 0, 0.12, 0.096, 0.169);
      b.box(band, 0, 0.611, s * 0.271, 0.169, 0.096, 0.12);
    }
  }
}
// Each recipe owns its foundation, moving parts and upgrade geometry.
const recipes = {
  core,
  solar,
  mine,
  vault,
  battery,
  lab,
  factory,
  wall,
  turret: (b, l) => turret(b, l),
  pulse: (b, l) => turret(b, l, true),
  ...fortModels,
  ...industryModels,
  ...gardenModels,
};
const heights = {
  core: () => 4.07,
  solar: (l) => (l === 1 ? 1.77 : 1.88 + 0.101 * (l - 1)),
  mine: (l) => (l < 5 ? 1.89 + 0.055 * (l - 1) : 2.002 + l * 0.08),
  vault: (l) => 1.89 + 0.123 * (l - 1) + (l >= 6 ? 0.385 : 0),
  battery: (l) => Math.max(2, 0.544 + 0.768 + l * 0.156),
  lab: (l) => (l >= 3 ? 2.26 : 2.195) + 0.048 * (l - 1),
  factory: (l) => 2.177 + 0.067 * (l - 1) + (l >= 6 ? 0.063 : 0),
  turret: (l) => 2.225 + 0.075 * (l - 1),
  pulse: (l) => Math.max(2.512, 2.25 + 0.092 * l),
  wall: (l) => 0.842 + 0.027 * (l - 1) + (l >= 6 ? 0.074 : 0),
  ...fortHeights,
  ...industryHeights,
  ...gardenHeights,
};
export const buildingHeight = ({ type, level = 1 }) => heights[type]?.(level) ?? 1;
function coreUpgrades(b, level) {
  const accent = crown[level],
    y = 1.31 + (level - 2) * 0.123;
  corners(1.279, (x, z) => {
    b.cyl(ink, x, 0.3 + y * 0.5, z, 0.158, y, 0.158, 8);
    b.cyl(white, x, 0.218 + y * 0.5, z, 0.177, y * 0.64, 0.177, 8);
    b.box(accent, x, y + 0.201, z, 0.321, 0.183, 0.322, 0.061);
    b.cyl(ink, x, y + 0.314, z, 0.121, 0.062, 0.121, 8);
    b.cyl(radiance[level] || cyan, x, y + 0.358, z, 0.081, 0.029, 0.081, 8, 0, 'light');
    if (level >= 6) {
      const h = 0.167 + (level - 6) * 0.061;
      b.cyl(gold, x, y + 0.36, z, 0.121, 0.065, 0.111, 6);
      b.cyl(radiance[level], x, y + 0.39 + h * 0.5, z, 0.097, h, 0.006, 6, 0, 'light');
    } else if (level > 3) b.cyl(gold, x, y + 0.443, z, 0.097, 0.156, 0.03, 6);
  });
  for (let j = 0; j < level * 2; j++) {
    const a = (j * TAU) / (level * 2);
    b.box(accent, 0.84 * Math.sin(a), 2.169, 0.84 * Math.cos(a), 0.226, 0.193, 0.138, 0.061, a);
  }
  const orbit = element(b, 'orbit', 2.547);
  orbit.hoop(accent, 0, 0, 0, 0.832, 0.034, 1.22);
  sign(orbit, cyan, 0.832, 0, 0, 0.079);
  if (level >= 4) orbit.hoop(honey, 0, 0, 0, 0.885, 0.031, 2.18);
  orbit.finish();
  if (level >= 3)
    for (const s of [-1, 1]) {
      for (let j = 0; j < level - 1; j++) {
        const w = 0.733 + j * 0.117,
          h = 1.987 + (level - j) * 0.108;
        b.box(ink, s * w, h - 0.224, -1.186, 0.096, 0.671, 0.224, 0, 0, -0.123, -s * 0.171);
        b.box(accent, s * w + 0.046 * s, h, -1.209, 0.093, 0.271, 0.208, 0, 0, -0.123, -s * 0.171);
      }
    }
}
export function building(mats, type, level = 1, dead = false, mask = 0) {
  const b = new Parts(mats);
  if (dead) {
    const { size, color } = B[type];
    const R = random(25 + type.charCodeAt(0) + level);
    b.spot(0, 0.011, 0, size * 2.1, size * 2.1, 0x1b1311);
    const paint =
      {
        core: teal,
        solar: plum,
        mine: gold,
        vault: honey,
        battery: cyan,
        lab: violet,
        factory: orange,
        turret: coral,
        pulse: pink,
        wall: gray,
      }[type] ?? color;
    b.box(0x433e42, 0, 0.063, 0, size * 0.731, 0.116, size * 0.731, 0.119);
    for (let i = 0; i < size * 9; i++) {
      const r = R() * 0.117 * size + 0.046,
        x = (R() - 0.5) * size * 0.701,
        z = (R() - 0.5) * size * 0.701;
      if (i % 4 === 0)
        b.box(
          i % 8 ? paint : steel,
          x,
          0.096 + r * 0.28,
          z,
          r * 1.684,
          r * 0.582,
          r * 1.082,
          0,
          i,
          R() - 0.5,
          R() - 0.5,
        );
      else b.ball([ink, steel, gray, 0x704838][i % 4], x, 0.043 + r * 0.2, z, r, r * 0.76, r * 0.7, 0, i);
    }
  } else {
    recipes[type](b, level, mask);
  }
  return b.finish();
}
// Squad colors in order of enamel, secondary enamel, seal, and visor light.
const suits = {
  runner: [0x42e897, 0x13986e, 0x066553, 0xbaff58],
  tank: [0x499efa, 0x2466c5, 0x183d76, cyan],
  ranger: [0xc18bff, 0x8953d9, 0x572b93, 0xff99fa],
  breaker: [0xffb927, 0xff791e, 0xba421e, honey],
  patch: [0xf5fff4, 0x49edb5, 0x036864, 0x83ffbd],
  arc: [0x9944f2, 0x6836c1, 0x332262, 0xd6ff41],
  atlas: [0x357af3, 0x1857bb, 0x14295c, cyan],
  iris: [0xff6e86, 0xe34264, 0x7d2649, 0xffdf8d],
};
function helmet(shell, [c, mid, lo, lamp]) {
  // The split seal across the back is also visible as the squad advances.
  shell.box(lo, 0, 0.112, -0.116, 0.627, 0.407, 0.263, 0.109);
  plate(shell, c, 0, 0.132, 0.021, 0.659, 0.472, 0.424, 0.148);
  plate(shell, lo, 0, 0.106, 0.218, 0.602, 0.367, 0.085, 0.137);
  plate(shell, 0x071926, 0, 0.111, 0.25, 0.551, 0.311, 0.069, 0.111);
  shell.box(ink, 0, 0.111, -0.251, 0.345, 0.154, 0.029);
  for (const h of [0.079, 0.145]) shell.box(mid, 0, h, -0.271, 0.279, 0.028, 0.02);
  for (const s of [-1, 1]) {
    shell.box(lo, s * 0.332, 0.105, 0.027, 0.103, 0.219, 0.197, 0.043);
    shell.box(mid, s * 0.378, 0.111, 0.027, 0.059, 0.151, 0.14, 0.028);
    shell.box(lamp, s * 0.407, 0.121, 0.027, 0.016, 0.068, 0.062);
  }
}
function medic(shell) {
  const [, mint, jade, lamp] = suits.patch;
  const plus = 0x00bb70;
  // Cross on the cap as well as the forehead for the overhead view.
  shell.box(white, 0, 0.377, -0.016, 0.448, 0.051, 0.432, 0.113);
  shell.box(plus, 0, 0.409, -0.016, 0.103, 0.019, 0.34);
  shell.box(plus, 0, 0.413, -0.016, 0.34, 0.019, 0.103);
  plate(shell, white, 0, 0.312, 0.226, 0.221, 0.186, 0.06, 0.044);
  shell.box(plus, 0, 0.324, 0.262, 0.151, 0.053, 0.017);
  shell.box(plus, 0, 0.324, 0.265, 0.053, 0.151, 0.017);
  shell.cyl(jade, 0, -0.141, 0, 0.247, 0.135, 0.301, 10);
  shell.cyl(mint, 0, -0.208, 0, 0.167, 0.099, 0.238, 10);
  shell.cyl(lamp, 0, -0.277, 0, 0.094, 0.051, 0.157, 10, 0, 'light');
  for (const s of [-1, 1]) {
    plate(shell, lamp, s * 0.114, 0.109, 0.293, 0.089, 0.154, 0.023, 0.038, 0, 'light');
    lit(shell, white, s * 0.114, 0.143, 0.307, 0.041, 0.04, 0.012);
    shell.box(0xff8e94, s * 0.185, 0.038, 0.293, 0.066, 0.036, 0.019);
    const x = s * 0.493;
    shell.pipe(jade, [s * 0.177, -0.164, 0.014], [x, -0.082, -0.047], 0.062, 0.046, 7);
    shell.cyl(jade, x, -0.117, -0.062, 0.121, 0.131, 0.198, 12);
    shell.cyl(mint, x, -0.056, -0.062, 0.192, 0.083, 0.206, 12);
    shell.cyl(white, x, -0.012, -0.062, 0.201, 0.029, 0.196, 12);
    shell.cyl(ink, x, 0.001, -0.062, 0.165, 0.019, 0.165, 12);
    const fan = element(shell, s < 0 ? 'fanL' : 'fanR', 0.021);
    fan.out.position.set(x, 0.021, -0.062);
    for (let j = 0; j < 3; j++) fan.box(mint, 0, 0, 0, 0.047, 0.018, 0.289, 0, (j * TAU) / 6);
    fan.cyl(white, 0, 0.015, 0, 0.063, 0.051, 0.041, 8);
    fan.finish();
  }
}
function sparkMage(b, shell) {
  const [c, mid, lo, lime] = suits.arc,
    copper = 0xe79247;
  shell.cyl(lo, 0, -0.206, 0, 0.324, 0.232, 0.226, 8);
  shell.cyl(mid, 0, -0.288, 0, 0.351, 0.091, 0.307, 8);
  shell.cyl(lime, 0, -0.309, 0, 0.346, 0.027, 0.34, 8, 0, 'light');
  shell.cyl(ink, 0, -0.361, 0, 0.181, 0.086, 0.247, 8);
  shell.box(copper, 0, 0.111, 0.289, 0.151, 0.046, 0.042);
  for (const s of [-1, 1]) {
    const x = s * 0.13;
    shell.pipe(copper, [x, 0.11, 0.274], [x, 0.11, 0.309], 0.126, 0.121, 10);
    shell.pipe(lo, [x, 0.11, 0.309], [x, 0.11, 0.316], 0.103, 0.102, 10);
    shell.pipe(lime, [x, 0.11, 0.316], [x, 0.11, 0.327], 0.079, 0.079, 10, 'light');
    lit(shell, white, x - 0.025, 0.145, 0.337, 0.041, 0.04, 0.014);
    const joint = [s * 0.279, 0.459, -0.053],
      tip = [s * 0.236, 0.667, -0.053];
    shell.pipe(lo, [s * 0.159, 0.301, -0.053], joint, 0.107, 0.073);
    shell.pipe(copper, joint, tip, 0.059, 0.048);
    for (let j = 0; j < 3; j++)
      shell.cyl(copper, s * (0.261 + j * 0.008), 0.424 + j * 0.043, -0.053, 0.104, 0.021, 0.104, 8);
    shell.ball(copper, ...tip, 0.081, 0.081, 0.081, 1);
    shell.ball(lime, ...tip, 0.057, 0.096, 0.096, 1, 0, 'light');
    shell.ball(c, s * 0.314, -0.128, 0.054, 0.129, 0.124, 0.121, 1);
    shell.pipe(copper, [s * 0.313, -0.134, 0.104], [s * 0.347, -0.057, 0.237], 0.076, 0.113);
    sign(shell, lime, s * 0.356, -0.032, 0.283, 0.079);
  }
  const zap = [
    [-0.238, 0.667, -0.053],
    [-0.063, 0.575, -0.031],
    [0.013, 0.739, -0.028],
    [0.094, 0.601, -0.035],
    [0.238, 0.667, -0.053],
  ];
  for (let i = 1; i < zap.length; i++) shell.pipe(lime, zap[i - 1], zap[i], 0.024, 0.026, 5, 'light');
  const charge = element(b, 'orbit', 0.834);
  for (let j = 0; j < 4; j++) {
    const a = j * halfPi;
    charge.ball(
      j % 2 ? lime : white,
      0.362 * Math.cos(a),
      0.067 * (j % 2),
      0.362 * Math.sin(a),
      0.024,
      0.052,
      0.024,
      0,
      0,
      'light',
    );
  }
  charge.finish();
}
function starGem(b, x, y, z, r) {
  // Alternating facets form a four-point compass on a raised gold setting.
  b.box(gold, x, y, z, r * 1.09, r * 1.09, r * 0.267, 0, 0, 0, 0.785);
  for (let j = 0; j < 4; j++) {
    const point = (a, length) => [x + r * length * Math.cos(a), y + r * length * Math.sin(a), z + r * 0.157];
    const a = j * halfPi;
    facet(
      b,
      j % 2 ? 0xfff6b7 : honey,
      [point(a, 1.12), point(a + 0.785, 0.339), [x, y, z + r * 0.467], point(a - 0.785, 0.339)],
      'light',
    );
  }
}
function guardian(shell) {
  const [c, mid, lo, lamp] = suits.atlas;
  shell.box(lo, 0, -0.155, 0, 0.59, 0.338, 0.441, 0.093);
  shell.box(gold, 0, -0.119, -0.227, 0.607, 0.156, 0.071, 0.031);
  shell.box(c, 0, 0.373, 0, 0.471, 0.115, 0.379, 0.066);
  shell.box(gold, 0, 0.416, 0.013, 0.138, 0.063, 0.436);
  // A swept crest carries the blue and gold up over the helmet.
  shell.box(mid, 0, 0.508, -0.107, 0.084, 0.189, 0.506, 0.032, 0, 0.226);
  shell.box(0x71dcff, 0, 0.611, -0.114, 0.087, 0.068, 0.542, 0.024, 0, 0.226);
  shell.box(gold, 0, 0.299, 0.255, 0.584, 0.081, 0.083, 0.025);
  shell.box(gold, 0, 0.381, 0.243, 0.142, 0.193, 0.113, 0, 0, 0, 0.785);
  shell.box(lamp, 0, 0.373, 0.305, 0.086, 0.086, 0.018, 0, 0, 0, 0.785, 'light');
  for (const s of [-1, 1]) {
    shell.pipe(gold, [s * 0.211, 0.262, 0.211], [s * 0.379, 0.521, 0.095], 0.099, 0.019, 5);
    shell.pipe(honey, [s * 0.314, 0.421, 0.14], [s * 0.416, 0.536, 0.069], 0.046, 0.009, 5);
    shell.box(mid, s * 0.211, 0.016, 0.275, 0.153, 0.163, 0.088, 0.031, 0, 0, s * 0.11);
    shell.box(lamp, s * 0.124, 0.14, 0.292, 0.162, 0.079, 0.026, 0, 0, 0, s * 0.24, 'light');
    shell.box(ink, s * 0.141, 0.219, 0.291, 0.284, 0.067, 0.065, 0, 0, 0, s * 0.285);
    // Layered spaulders and blue greaves.
    shell.box(ink, s * 0.223, -0.29, -0.011, 0.279, 0.212, 0.488, 0.053);
    shell.box(c, s * 0.223, -0.263, 0.095, 0.254, 0.148, 0.318, 0.049);
    shell.box(mid, s * 0.37, -0.102, 0.052, 0.246, 0.243, 0.412, 0.077);
    shell.box(gold, s * 0.379, -0.051, 0.042, 0.258, 0.086, 0.421, 0.039);
    shell.box(c, s * 0.389, 0.012, 0.042, 0.238, 0.097, 0.352, 0.052);
    shell.pipe(gold, [s * 0.39, 0.043, -0.061], [s * 0.522, 0.186, -0.18], 0.072, 0.004, 5);
    shell.box(lo, s * 0.269, -0.146, 0.245, 0.191, 0.174, 0.246, 0.036);
  }
  // Wrapped edge and scored shield face, as visible from above as head-on.
  const rim = [
    [0, -0.364],
    [0.293, -0.201],
    [0.348, 0.013],
    [0, 0.083],
    [-0.348, 0.013],
    [-0.293, -0.201],
  ];
  const point = ([x, y], scale, depth) => [
    x * scale,
    (y + 0.127) * scale - 0.127,
    depth - 0.14 * Math.abs(x),
  ];
  facet(shell, lo, rim.map((p) => point(p, 1, 0.331)).reverse());
  for (let j = 0; j < rim.length; j++) {
    const u = rim[j],
      v = rim[(j + 1) % rim.length];
    facet(shell, lo, [point(u, 1, 0.427), point(u, 1, 0.331), point(v, 1, 0.331), point(v, 1, 0.427)]);
    facet(shell, gold, [
      point(u, 1, 0.427),
      point(v, 1, 0.427),
      point(v, 0.856, 0.446),
      point(u, 0.856, 0.446),
    ]);
    facet(
      shell,
      j < 3 ? 0x0b74c3 : 0x15c3e1,
      [point(u, 0.856, 0.446), point(v, 0.856, 0.446), [0, -0.116, 0.512]],
      'light',
    );
    facet(
      shell,
      lamp,
      [point(u, 0.863, 0.45), point(v, 0.863, 0.45), point(v, 0.74, 0.463), point(u, 0.74, 0.463)],
      'light',
    );
  }
  starGem(shell, 0, -0.12, 0.514, 0.098);
}
function foxCaptain(b, shell) {
  const [rose, mid, lo, lamp] = suits.iris;
  shell.box(lo, 0, -0.128, 0, 0.427, 0.224, 0.394, 0.084);
  shell.box(coral, 0, -0.086, 0.009, 0.538, 0.094, 0.547, 0.116);
  shell.box(gold, 0, -0.102, 0.294, 0.131, 0.089, 0.047, 0.021);
  shell.box(pearl, 0, 0.367, 0.018, 0.364, 0.048, 0.348, 0.095);
  shell.box(gold, 0, 0.269, 0.223, 0.547, 0.05, 0.091, 0.024);
  for (const s of [-1, 1]) {
    const apex = [s * 0.378, 0.61, -0.147];
    shell.pipe(lo, [s * 0.191, 0.272, -0.043], apex, 0.163, 0.014, 4);
    shell.pipe(pearl, [s * 0.204, 0.316, 0.024], [s * 0.377, 0.6, -0.117], 0.146, 0.012, 4);
    shell.pipe(rose, [s * 0.231, 0.33, 0.085], [s * 0.352, 0.531, -0.042], 0.082, 0.004, 4);
    shell.box(gold, s * 0.166, 0.327, 0.231, 0.22, 0.047, 0.066, 0, 0, 0, s * 0.423);
    plate(shell, lamp, s * 0.107, 0.112, 0.294, 0.086, 0.166, 0.022, 0.041, 0, 'light');
    lit(shell, white, s * 0.107, 0.149, 0.309, 0.039, 0.053, 0.014);
    shell.box(0xff828b, s * 0.18, 0.055, 0.296, 0.061, 0.021, 0.017, 0, 0, 0, s * 0.223);
    shell.pipe(pearl, [s * 0.277, -0.021, 0.154], [s * 0.436, 0.073, 0.198], 0.089, 0.002, 4);
    shell.pipe(pearl, [s * 0.264, -0.045, 0.166], [s * 0.395, -0.049, 0.194], 0.063, 0.004, 4);
    shell.box(lo, s * 0.147, -0.288, -0.041, 0.212, 0.212, 0.311, 0.072);
    shell.box(mid, s * 0.153, -0.28, 0.083, 0.189, 0.14, 0.245, 0.054);
    shell.box(gold, s * 0.149, -0.227, 0.056, 0.193, 0.064, 0.254, 0.036);
    shell.ball(pearl, s * 0.295, -0.126, 0.054, 0.115, 0.12, 0.112, 1);
    shell.pipe(rose, [s * 0.273, -0.148, 0.067], [s * 0.313, -0.098, 0.245], 0.101, 0.079, 7);
    shell.pipe(gold, [s * 0.313, -0.098, 0.245], [s * 0.31, -0.071, 0.306], 0.081, 0.094, 7);
    sign(shell, 0xffced6, s * 0.311, -0.056, 0.337, 0.082);
    // Two independently swaying, segmented tails with cream-colored tips.
    const tail = element(b, s > 0 ? 'tailL' : 'tailR', 0.351);
    tail.out.position.set(s * 0.119, 0.351, -0.114);
    tail.out.rotation.y = -s * 0.25;
    const root = [0, 0, 0],
      joint = [s * 0.036, -0.096, -0.239],
      curl = [s * 0.113, -0.017, -0.463];
    const band = [s * 0.148, 0.077, -0.581],
      end = [s * 0.187, 0.267, -0.695];
    tail.pipe(mid, root, joint, 0.064, 0.107, 6);
    tail.pipe(rose, joint, curl, 0.11, 0.152, 6);
    tail.pipe(coral, curl, band, 0.152, 0.113, 6);
    tail.pipe(pearl, band, end, 0.115, 0.006, 6);
    tail.finish();
  }
  starGem(shell, 0, 0.345, 0.302, 0.146);
  const dust = element(b, 'orbit', 0.552);
  for (let j = 0; j < 3; j++) {
    const a = (TAU * j) / 3;
    dust.ball(
      j % 2 ? lamp : pearl,
      0.48 * Math.cos(a),
      0.14 * j,
      0.48 * Math.sin(a),
      0.028,
      0.061,
      0.028,
      0,
      0,
      'light',
    );
  }
  dust.finish();
}
// Carry the squad portraits into the field. The ears, helmet, scarf and
// shield still identify the crew when the camera sees them from behind.
export function bot(mats, type) {
  if (specialists[type]) {
    const { paint, hover, scale, draw } = specialists[type];
    const b = new Parts(mats);
    b.spot(0, 0.016, 0, 1.13, 0.92);
    const shell = hover ? element(b, 'hoverbot', 0.63) : element(b, 'stride', 0.405);
    helmet(shell, paint);
    draw(shell, paint, element);
    shell.finish();
    const model = b.finish();
    model.scale.setScalar(scale);
    return model;
  }
  const runner = type === 'runner',
    tank = type === 'tank',
    ranger = type === 'ranger',
    breaker = type === 'breaker';
  const [c, mid, lo, lamp] = suits[type];
  const b = new Parts(mats);
  b.spot(0, 0.016, 0, 1.073, 0.85);
  const shell = type === 'patch' ? element(b, 'hoverbot', 0.63) : element(b, 'stride', 0.405);
  helmet(shell, suits[type]);
  if (type === 'atlas' || type === 'iris') {
    if (type === 'atlas') guardian(shell);
    else foxCaptain(b, shell);
    shell.finish();
    const body = b.finish();
    body.scale.setScalar(type === 'atlas' ? 1.367 : 1.305);
    return body;
  }
  if (type === 'patch' || type === 'arc') {
    if (type === 'patch') medic(shell);
    else sparkMage(b, shell);
    shell.finish();
    return b.finish();
  }
  shell.box(ink, 0, -0.133, 0, 0.377, 0.285, 0.379, 0.091);
  shell.box(mid, 0, -0.147, 0.082, 0.427, 0.135, 0.318, 0.052);
  facet(
    shell,
    lamp,
    [
      [-0.086, -0.116, 0.246],
      [0, -0.197, 0.246],
      [0.086, -0.116, 0.246],
    ],
    'light',
  );
  for (const s of [-1, 1]) {
    if (tank) {
      shell.box(c, s * 0.134, 0.248, 0.268, 0.301, 0.093, 0.081, 0, 0, 0, s * 0.265);
      shell.box(lamp, s * 0.11, 0.131, 0.291, 0.139, 0.081, 0.022, 0, 0, 0, s * 0.281, 'light');
      shell.box(mid, s * 0.219, 0.013, 0.28, 0.152, 0.154, 0.097, 0.037, 0, 0, s * 0.12);
      shell.box(white, s * 0.219, 0.017, 0.332, 0.053, 0.053, 0.014);
      shell.pipe(gold, [s * 0.229, 0.294, -0.087], [s * 0.382, 0.365, -0.087], 0.087, 0.061, 7);
      shell.pipe(honey, [s * 0.382, 0.365, -0.087], [s * 0.413, 0.501, -0.091], 0.061, 0.004, 7);
    } else if (!breaker) {
      plate(shell, lamp, s * 0.113, 0.113, 0.29, 0.084, 0.158, 0.019, 0.039, 0, 'light');
      lit(shell, white, s * 0.113, 0.149, 0.303, 0.042, 0.054, 0.01);
      const x = runner ? 0.407 : 0.348,
        y = runner ? 0.447 : 0.549,
        z = runner ? -0.207 : -0.067;
      shell.pipe(lo, [s * 0.192, 0.281, -0.041], [s * x, y, z], 0.141, 0.007, 4);
      shell.pipe(c, [s * 0.207, 0.312, 0.002], [s * (x - 0.019), y - 0.02, z + 0.032], 0.116, 0.006, 4);
      const p = [
        [s * 0.159, 0.352, 0.102],
        [s * 0.281, 0.314, 0.092],
        [s * (x - 0.056), y - 0.052, z + 0.069],
      ];
      facet(shell, runner ? 0xd4ff72 : pink, s === 1 ? p : p.reverse(), 'light');
    }
    if (runner) {
      const hub = (color, x0, x1, r) => shell.pipe(color, [s * x0, -0.252, 0], [s * x1, -0.252, 0], r, r, 10);
      hub(ink, 0.098, 0.252, 0.165);
      hub(mid, 0.251, 0.267, 0.123);
      hub(white, 0.265, 0.275, 0.064);
      shell.ball(c, s * 0.296, -0.117, 0.142, 0.097, 0.112, 0.105, 1);
      shell.box(mid, s * 0.186, -0.042, -0.233, 0.137, 0.112, 0.231, 0.04, 0, -0.124);
      lit(shell, lamp, s * 0.186, -0.056, -0.351, 0.081, 0.053, 0.015);
    } else if (tank) {
      shell.box(ink, s * 0.21, -0.279, 0, 0.248, 0.224, 0.59, 0.069);
      for (let i = -2; i <= 2; i++) shell.box(steel, s * 0.332, -0.277, i * 0.107, 0.048, 0.156, 0.069);
      shell.box(c, s * 0.359, -0.108, 0.001, 0.224, 0.22, 0.371, 0.065);
      shell.box(white, s * 0.436, -0.093, 0.023, 0.114, 0.155, 0.286, 0.051);
      shell.box(ink, s * 0.253, -0.137, 0.344, 0.212, 0.226, 0.111, 0.042, -s * 0.32);
      shell.box(mid, s * 0.25, -0.13, 0.379, 0.207, 0.184, 0.108, 0.036, -s * 0.32);
    } else {
      shell.box(steel, s * 0.146, -0.295, -0.021, 0.208, 0.191, 0.369, 0.063);
      shell.box(mid, s * 0.15, -0.258, 0.097, 0.198, 0.106, 0.178, 0.057);
      if (ranger) {
        shell.ball(c, s * 0.296, -0.129, 0.08, 0.119, 0.119, 0.123, 1);
        shell.pipe(lo, [s * 0.303, -0.112, 0.121], [s * 0.303, -0.112, 0.382], 0.091, 0.072);
        shell.pipe(white, [s * 0.303, -0.112, 0.332], [s * 0.303, -0.112, 0.381], 0.084, 0.084);
        sign(shell, pink, s * 0.303, -0.112, 0.397, 0.059);
      } else {
        shell.box(lo, s * 0.321, -0.077, 0.175, 0.201, 0.209, 0.339, 0.039);
        shell.box(orange, s * 0.321, -0.024, 0.14, 0.218, 0.137, 0.257, 0.044);
        shell.pipe(gray, [s * 0.321, -0.075, 0.313], [s * 0.321, -0.075, 0.47], 0.079);
        shell.box(gold, s * 0.321, -0.075, 0.483, 0.24, 0.248, 0.127, 0.039, 0, 0.179);
        for (const i of [-1, 1])
          shell.box(ink, s * 0.321 + i * 0.053, 0.054, 0.5, 0.031, 0.014, 0.108, 0, 0, 0.179);
      }
    }
  }
  if (tank) {
    shell.box(white, 0, 0.368, 0, 0.208, 0.019, 0.374);
    shell.box(mid, 0, 0.381, 0, 0.076, 0.017, 0.375);
    shell.box(c, 0, -0.138, 0.401, 0.358, 0.277, 0.169, 0.039);
    shell.box(white, 0, -0.144, 0.486, 0.109, 0.232, 0.029);
  } else if (breaker) {
    shell.box(gold, 0, 0.252, 0.021, 0.748, 0.082, 0.64, 0.126);
    shell.box(mid, 0, 0.362, 0, 0.187, 0.121, 0.437, 0.056);
    shell.pipe(ink, [0, 0.344, 0.146], [0, 0.344, 0.315], 0.129, 0.115, 12);
    shell.pipe(cyan, [0, 0.344, 0.315], [0, 0.344, 0.33], 0.076, 0.076, 12, 'light');
    for (let i = -2; i <= 2; i++)
      lit(shell, i === -1 ? pearl : honey, i * 0.078, 0.106, 0.294, 0.061, 0.104, 0.019);
  } else if (ranger) {
    facet(shell, pearl, [
      [-0.094, 0.371, 0.213],
      [0.094, 0.371, 0.213],
      [0, 0.371, 0.032],
    ]);
    shell.box(coral, 0, -0.077, 0, 0.553, 0.087, 0.567, 0.119);
    shell.box(red, -0.167, -0.032, -0.342, 0.145, 0.074, 0.435, 0, 0.429, 0.201);
    shell.box(coral, -0.241, 0.035, -0.527, 0.185, 0.082, 0.258, 0, 0.244, 0.446);
    shell.ball(gold, 0.145, -0.062, 0.279, 0.047);
  } else {
    shell.box(0xccff82, 0, 0.374, -0.04, 0.101, 0.013, 0.233);
    shell.box(0xccff82, 0, 0.377, 0.091, 0.137, 0.011, 0.074, 0, 0.785);
  }
  shell.finish();
  const g = b.finish();
  g.scale.setScalar(tank ? 1.24 : breaker ? 1.05 : 0.945);
  return g;
}
