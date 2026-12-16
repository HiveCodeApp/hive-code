import { Parts, TAU } from './parts.js';

const ink = 0x20354a,
  steel = 0x526c7b,
  cream = 0xfff7d9,
  teal = 0x13b7a0;
const gold = 0xffbf38,
  lemon = 0xffe678,
  blue = 0x287fd9,
  ice = 0x86f8ff,
  plum = 0x67509a;
const liveries = [cream, 0x28d9ce, 0xb285ff, gold, 0xff8638, 0x338af4, 0xda5de8, 0x16707e];
const trim = (l) => liveries[l - 1];
// Cast corner bumpers, mounting screws and a recessed service hatch.
function cabinet(b, x, z, w, d, h, color) {
  b.box(ink, x, 0.31 + h / 2, z, w, h, d, 0.055);
  b.box(color, x, 0.34 + h / 2, z, w + 0.025, h * 0.75, d + 0.022, 0.047);
  b.box(steel, x, 0.32 + h, z, w + 0.04, 0.067, d + 0.04, 0.047);
  b.box(ink, x, 0.35 + h * 0.47, z + d / 2 + 0.015, w * 0.7, h * 0.48, 0.031, 0.01);
  for (let i = 0; i < 3; i++)
    b.box(0x97a9ab, x, 0.33 + h * (0.38 + i * 0.13), z + d / 2 + 0.035, w * 0.48, 0.023, 0.021);
}
function base(b, l, c) {
  b.spot(0, 0.012, 0, 2.8, 2.8);
  b.box(ink, 0, 0.11, 0, 1.89, 0.2, 1.89, 0.17);
  b.box(c, 0, 0.24, 0, 1.82, 0.12, 1.82, 0.15);
  b.box(0x53636a, 0, 0.297, 0, 1.65, 0.038, 1.65, 0.12);
  for (const x of [-0.77, 0.77])
    for (const z of [-0.77, 0.77]) {
      b.box(steel, x, 0.29, z, 0.28, 0.13, 0.29, 0.046);
      disc(b, ink, x, 0.365, z, 0.083, 0.03);
      disc(b, cream, x, 0.385, z, 0.045, 0.021);
    }
  for (const side of [-1, 1]) {
    b.box(trim(l), side * 0.914, 0.22, 0, 0.032, 0.076, 0.88);
    b.box(ink, 0, 0.23, side * 0.909, 1.39, 0.092, 0.028);
  }
  for (let i = 0; i < l; i++) b.box(cream, -0.65 + i * 0.18, 0.235, 0.912, 0.095, 0.045, 0.015);
}
function disc(b, c, x, y, z, r, h, k = 'body') {
  b.cyl(c, x, y, z, r, h, r, 12, 0, k);
}
function orchard(b, l) {
  base(b, l, 0x92774b);
  for (const [i, [x, z]] of [
    [-0.37, 0.32],
    [0.34, -0.34],
    [-0.39, -0.44],
  ].entries()) {
    if (i === 2 && l < 4) continue;
    const h = 0.85 + 0.055 * l + (i === 1 ? 0.19 : 0);
    disc(b, 0xb98a4d, x, 0.35, z, 0.37, 0.12);
    disc(b, 0x75512d, x, 0.42, z, 0.32, 0.045);
    b.pipe(0x92602c, [x, 0.4, z], [x, h, z], 0.1, 0.068);
    for (let j = 0; j < 3; j++) {
      const a = (j * TAU) / 3 + i,
        u = x + 0.2 * Math.cos(a),
        v = z + 0.2 * Math.sin(a);
      b.pipe(0x92602c, [x, h - 0.26, z], [u, h, v], 0.055, 0.028);
      b.ball([0x39ac69, 0x60cc72, 0x15976b][j], u, h + j * 0.045, v, 0.32, 0.29, 0.31, 1);
      if (j <= l) disc(b, gold, u, h - 0.04, v + 0.23, 0.085, 0.13, 'light');
    }
    b.ball(0x87d97a, x, h + 0.22, z, 0.29, 0.22, 0.27, 1);
  }
  // Harvest conveyor and sorting head.
  cabinet(b, 0.39, 0.52, 0.62, 0.49, 0.27, 0xdc9843);
  b.box(ink, 0.39, 0.63, 0.52, 0.53, 0.065, 0.41, 0.03);
  for (let i = 0; i < 4; i++) b.box(0xb9bfad, 0.2 + i * 0.125, 0.676, 0.52, 0.065, 0.044, 0.34, 0.015);
  for (let i = 0; i < Math.min(3, Math.ceil(l / 2)); i++)
    disc(b, gold, 0.25 + i * 0.13, 0.714, 0.49, 0.075, 0.052);
  for (const x of [-0.74, 0.75]) b.pipe(teal, [x, 0.38, -0.6], [x, 0.38, 0.65], 0.048);
  if (l >= 3) cabinet(b, 0.63, -0.5, 0.27, 0.42, 0.52, teal);
  if (l >= 5) {
    b.pipe(cream, [0.67, 0.51, 0.29], [0.67, 1.1, 0.29], 0.052);
    b.pipe(trim(l), [0.67, 1.1, 0.29], [0.24, 1.1, 0.29], 0.057);
    b.ball(gold, 0.24, 1.03, 0.29, 0.083, 0.083, 0.083, 1);
  }
  if (l >= 7)
    for (const x of [-0.74, 0.75]) {
      b.pipe(trim(l), [x, 0.39, -0.62], [x, 1.24, -0.62], 0.049);
      b.ball(lemon, x, 1.29, -0.62, 0.084, 0.105, 0.084, 1);
    }
  if (l >= 6) for (const x of [-0.55, 0.55]) b.box(teal, x, 0.39, 0.71, 0.52, 0.12, 0.12, 0.04);
}
function wind(b, l) {
  base(b, l, teal);
  for (const [i, [x, z]] of [
    [-0.27, 0.22],
    [0.46, -0.43],
  ].entries()) {
    if (i && l < 3) continue;
    const h = (1.27 + 0.075 * l) * (i ? 0.72 : 1),
      r = i ? 0.34 : 0.53;
    disc(b, steel, x, 0.38, z, 0.22, 0.15);
    b.cyl(cream, x, (h + 0.41) / 2, z, 0.13, h - 0.41, 0.065, 10);
    b.box(teal, x, h, z, 0.22, 0.19, 0.35, 0.06);
    const rotor = new Parts(b.mats);
    rotor.out.name = 'industryRotor';
    rotor.out.position.set(x, h, z + 0.19);
    for (let j = 0; j < 3; j++) {
      const a = (j * TAU) / 3 + 0.52,
        s = Math.sin(a),
        c = Math.cos(a);
      rotor.box(cream, -s * r * 0.54, c * r * 0.54, 0, 0.143, r, 0.058, 0.018, 0, 0, a);
      rotor.box(teal, -s * r * 0.91, c * r * 0.91, 0.035, 0.145, 0.12, 0.023, 0, 0, 0, a);
    }
    rotor.ball(steel, 0, 0, 0.04, 0.099, 0.099, 0.083, 1);
    b.out.add(rotor.finish());
  }
  cabinet(b, 0.45, 0.38, 0.57, 0.65, 0.32, teal);
  for (let i = 0; i < 3; i++) b.box(cream, 0.27 + i * 0.15, 0.69, 0.38, 0.08, 0.09, 0.49, 0.018);
  for (const x of [-0.72, 0.72]) b.pipe(steel, [x, 0.38, -0.4], [x, 0.38, 0.65], 0.062);
  disc(b, ink, -0.27, 0.51, 0.22, 0.25, 0.17);
  disc(b, trim(l), -0.27, 0.62, 0.22, 0.19, 0.07);
  if (l >= 2) cabinet(b, -0.54, -0.52, 0.46, 0.36, 0.34, 0x87b2aa);
  if (l >= 4) {
    for (const x of [-0.37, -0.72]) disc(b, teal, x, 0.91, -0.53, 0.105, 0.5);
    b.pipe(cream, [-0.37, 1.15, -0.53], [-0.72, 1.15, -0.53], 0.057);
  }
  if (l >= 7) for (const x of [-0.62, 0.11]) b.pipe(trim(l), [x, 0.38, 0.2], [-0.27, 1.24, 0.22], 0.045);
  if (l >= 6) b.box(ice, -0.48, 0.42, -0.48, 0.51, 0.18, 0.44, 0.04);
}
function reactor(b, l) {
  base(b, l, steel);
  const h = 0.68 + 0.075 * l;
  b.cyl(ink, 0, 0.48, 0, 0.68, 0.36, 0.55);
  disc(b, 0xff8134, 0, 0.64 + h / 2, 0, 0.43, h, 'light');
  for (let i = 0; i < 6; i++) {
    const a = (i * TAU) / 6,
      x = Math.sin(a),
      z = Math.cos(a);
    b.pipe(steel, [x * 0.61, 0.42, z * 0.61], [x * 0.46, h + 0.69, z * 0.46], 0.1, 0.067);
  }
  b.cyl(steel, 0, h + 0.67, 0, 0.53, 0.19, 0.61);
  disc(b, ink, 0, h + 0.775, 0, 0.45, 0.04);
  disc(b, 0xffbe49, 0, h + 0.8, 0, 0.34, 0.034, 'light');
  for (let i = 0; i < 4; i++) {
    const a = (TAU * i) / 4 + 0.79,
      x = Math.sin(a),
      z = Math.cos(a);
    disc(b, ink, x * 0.81, 0.46, z * 0.81, 0.19, 0.25);
    disc(b, 0xb45232, x * 0.81, 0.61, z * 0.81, 0.155, 0.11);
    b.pipe(trim(l), [x * 0.81, 0.65, z * 0.81], [x * 0.53, 0.89, z * 0.53], 0.087);
    if (i < Math.floor(l / 2)) {
      const y = h + 0.68;
      b.pipe(steel, [x * 0.52, y, z * 0.52], [x * 0.56, y + 0.2, z * 0.56], 0.117);
      disc(b, ink, x * 0.56, y + 0.24, z * 0.56, 0.125, 0.075);
      disc(b, gold, x * 0.56, y + 0.284, z * 0.56, 0.075, 0.024, 'light');
    }
  }
  disc(b, 0xffee8c, 0, h + 0.83, 0, 0.185, 0.041, 'light');
  if (l >= 4)
    for (let i = 0; i < 6; i++) {
      const a = (i * TAU) / 6;
      b.box(trim(l), 0.53 * Math.sin(a), h + 0.64, 0.53 * Math.cos(a), 0.18, 0.15, 0.11, 0.02, a);
    }
  for (let i = 0; i < Math.ceil(l / 2); i++) b.hoop(0xbe6231, 0, 0.77 + i * 0.18, 0, 0.46, 0.037, TAU / 4);
}
function silo(b, l) {
  base(b, l, 0xb57d3a);
  const h = 0.86 + 0.073 * l;
  b.cyl(steel, -0.17, 0.64, -0.12, 0.25, 0.6, 0.54);
  disc(b, ink, -0.17, 0.92 + h / 2, -0.12, 0.5, h);
  for (let i = 0; i < l + 2; i++)
    disc(b, i % 2 ? gold : lemon, -0.17, 0.98 + (i * (h - 0.09)) / (l + 1), -0.12, 0.512, 0.086);
  b.cyl(steel, -0.17, 0.97 + h, -0.12, 0.55, 0.19, 0.27);
  disc(b, gold, -0.17, 1.09 + h, -0.12, 0.22, 0.07);
  for (const x of [-0.6, 0.25])
    for (const z of [-0.53, 0.3]) {
      b.pipe(steel, [x, 0.32, z], [x, 0.99, z], 0.077);
      disc(b, trim(l), x, 0.4, z, 0.099, 0.094);
    }
  cabinet(b, 0.48, 0.42, 0.59, 0.54, 0.22, 0xd39739);
  b.pipe(steel, [-0.14, 0.67, 0.12], [0.36, 0.62, 0.41], 0.15);
  disc(b, ink, -0.17, 1.137 + h, -0.12, 0.16, 0.025);
  b.box(lemon, -0.17, 1.16 + h, -0.12, 0.17, 0.028, 0.13, 0.01, 0.78);
  if (l >= 2) for (const x of [-0.33, -0.02]) b.pipe(cream, [x, 0.35, 0.41], [x, 1.02 + h, 0.41], 0.029);
  if (l >= 2)
    for (let i = 0; i < 5 + l; i++)
      b.pipe(steel, [-0.33, 0.4 + i * 0.13, 0.42], [-0.02, 0.4 + i * 0.13, 0.42], 0.021);
  if (l >= 4) cabinet(b, 0.57, -0.45, 0.42, 0.51, 0.63, trim(l));
  if (l >= 6) b.pipe(steel, [0.57, 0.94, -0.45], [0.57, 1.39 + h * 0.25, -0.45], 0.12);
  if (l >= 7) b.pipe(trim(l), [0.57, 1.39 + h * 0.25, -0.45], [0.25, 1.39 + h * 0.25, -0.32], 0.11);
  for (let i = 0; i < 2 + Math.floor(l / 2); i++) disc(b, gold, 0.5, 0.6 + i * 0.092, 0.4, 0.245, 0.083);
}
function capacitor(b, l) {
  base(b, l, blue);
  b.box(ink, 0, 0.36, 0, 1.53, 0.14, 1.43, 0.14);
  for (const x of [-0.73, 0.73]) {
    b.box(trim(l), x, 0.47, 0, 0.12, 0.2, 1.26, 0.052);
    for (const z of [-0.42, 0, 0.42]) b.box(steel, x, 0.57, z, 0.17, 0.09, 0.15, 0.025);
  }
  cabinet(b, 0, 0.67, 0.85, 0.24, 0.29, blue);
  b.box(ice, 0, 0.55, 0.817, 0.31, 0.055, 0.021);
  if (l >= 4)
    for (const x of [-0.59, 0.59]) {
      b.pipe(steel, [x, 0.48, -0.64], [x, 1.1, -0.64], 0.055);
      disc(b, trim(l), x, 1.13, -0.64, 0.093, 0.064);
    }
  if (l >= 7) b.pipe(gold, [-0.59, 1.14, -0.64], [0.59, 1.14, -0.64], 0.047);
  for (const [i, [x, z]] of [
    [-0.34, 0.33],
    [0.34, -0.33],
    [-0.34, -0.35],
    [0.35, 0.34],
  ].entries()) {
    if (i >= 2 && l < (i === 2 ? 3 : 6)) continue;
    const h = 0.69 + 0.09 * l + (i % 2) * 0.17;
    disc(b, ink, x, 0.38, z, 0.3, 0.14);
    disc(b, blue, x, 0.45 + h / 2, z, 0.245, h);
    for (let j = 0; j < 2 + Math.floor(l / 2); j++)
      disc(b, ice, x, 0.55 + (j * (h - 0.2)) / (1 + Math.floor(l / 2)), z, 0.252, 0.042, 'light');
    disc(b, steel, x, h + 0.48, z, 0.27, 0.13);
    disc(b, lemon, x, h + 0.6, z, 0.115, 0.13);
    b.box(cream, x - 0.07, h + 0.16, z + 0.22, 0.057, 0.37, 0.045, 0.012);
    if (l >= 2) disc(b, trim(l), x, h + 0.4, z, 0.267, 0.071);
    if (l >= 5) b.box(ink, x, h + 0.67, z, 0.095, 0.022, 0.04);
  }
}
function archive(b, l) {
  base(b, l, plum);
  const h = 0.7 + l * 0.078;
  b.box(0x483866, 0, 0.31 + h / 2, 0, 1.51, h, 1.16, 0.11);
  for (const x of [-0.4, 0.4]) {
    const c = x < 0 ? gold : ice;
    for (let j = 0; j < 2 + Math.floor(l / 2); j++) {
      const y = 0.46 + (j * (h - 0.24)) / (1 + Math.floor(l / 2));
      b.box(c, x, y, 0.595, 0.49, 0.077, 0.055, 0.012, 0, 0, 0, 'light');
    }
    b.cyl(x < 0 ? gold : blue, x, 0.38 + h, 0, 0.28, 0.14, 0.22);
    b.ball(c, x, 0.5 + h, 0, 0.18, 0.19, 0.18, 1);
  }
  for (const x of [-0.72, 0, 0.72]) b.box(plum, x, 0.34 + h / 2, 0.59, 0.1, h, 0.13, 0.02);
  b.box(0xa384d1, 0, 0.33 + h, 0, 1.63, 0.12, 1.25, 0.12);
  for (const x of [-0.75, 0.75]) {
    for (const z of [-0.43, 0.43]) {
      b.box(cream, x, 0.33 + h / 2, z, 0.135, h + 0.05, 0.13, 0.022);
      b.box(trim(l), x, 0.43, z, 0.18, 0.21, 0.2, 0.025);
    }
    b.box(ink, x, 0.35 + h * 0.52, 0, 0.068, h * 0.56, 0.54, 0.019);
    for (let j = 0; j < 3; j++) b.box(0xae83cc, x * 1.055, 0.42 + h * 0.19 + j * 0.13, 0, 0.065, 0.061, 0.41);
  }
  for (const x of [-0.4, 0.4]) {
    const c = x < 0 ? gold : ice;
    disc(b, ink, x, 0.4 + h, 0, 0.34, 0.09);
    disc(b, x < 0 ? 0xb27727 : blue, x, 0.48 + h, 0, 0.29, 0.1);
    disc(b, c, x, 0.55 + h, 0, 0.23, 0.06, 'light');
    b.box(cream, x, 0.6 + h, 0, 0.16, 0.042, 0.16, 0.018, 0.78);
  }
  cabinet(b, 0, 0.72, 0.4, 0.26, 0.26, plum);
  if (l >= 2) b.box(trim(l), 0, 0.35 + h, 0.6, 1.52, 0.087, 0.11, 0.016);
  if (l >= 4) for (const x of [-0.69, 0.69]) disc(b, gold, x, 0.48 + h, -0.47, 0.105, 0.23);
  if (l >= 6) {
    b.box(ink, 0, 0.53 + h, -0.43, 1.35, 0.34, 0.3, 0.048);
    for (let j = 0; j < 7; j++)
      b.box(j % 2 ? cream : trim(l), -0.54 + j * 0.18, 0.55 + h, -0.26, 0.109, 0.25, 0.053, 0.016);
  }
  if (l >= 7) b.box(trim(l), 0, 0.74 + h, -0.43, 1.53, 0.12, 0.43, 0.075);
  if (l >= 5) b.box(cream, 0, 0.43 + h, -0.43, 1.33, 0.12, 0.15, 0.04);
}
export const industryModels = { orchard, wind, reactor, silo, capacitor, archive };
export const industryHeights = {
  orchard: (l) => 1.48 + 0.055 * l,
  wind: (l) => 1.82 + 0.075 * l,
  reactor: (l) => 1.66 + 0.075 * l,
  silo: (l) => 1.99 + 0.073 * l,
  capacitor: (l) => 1.53 + 0.09 * l,
  archive: (l) => (l >= 7 ? 1.52 : 1.4) + 0.078 * l,
};
