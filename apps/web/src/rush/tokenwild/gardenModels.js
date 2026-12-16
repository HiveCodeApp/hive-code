const brass = 0xc48736,
  gold = 0xffce53,
  cream = 0xffedbd,
  ink = 0x304454;
const jade = 0x128f83,
  mint = 0x79e3a4,
  moss = 0x699d57,
  stone = 0xb8b9a6;
const tau = Math.PI * 2;

function blossom(b, x, y, z, r, c) {
  for (let i = 0; i < 5; i++) {
    const a = (i * tau) / 5;
    b.ball(c, x + Math.sin(a) * r * 0.52, y, z + Math.cos(a) * r * 0.52, r * 0.47, r * 0.36, r * 0.47, 0);
  }
  b.ball(gold, x, y + r * 0.18, z, r * 0.32, r * 0.36, r * 0.32, 1);
}
function beacon(b, l) {
  if (l > 1) b.cyl(gold, 0, 0.15, 0, 0.263, 0.042, 0.263, 8);
  if (l === 3)
    for (let i = 0; i < 4; i++) {
      const a = (i * tau) / 4;
      b.ball(mint, 0.19 * Math.cos(a), 0.17, 0.19 * Math.sin(a), 0.063, 0.05, 0.063, 1);
    }
  b.cyl(ink, 0, 0.08, 0, 0.31, 0.16, 0.27, 8);
  b.cyl(brass, 0, 0.29, 0, 0.15, 0.32, 0.09, 8);
  const y = 0.59 + (l - 1) * 0.12;
  b.cyl(brass, 0, (y + 0.18) / 2, 0, 0.075, y - 0.18, 0.075, 8);
  function lamp(x, h, r) {
    b.cyl(brass, x, h - 0.14, 0, r * 1.08, 0.08, r, 6);
    b.cyl(cream, x, h, 0, r, 0.24, r * 0.87, 6, 0, 'light');
    for (let i = 0; i < 6; i++) {
      const a = (i * tau) / 6;
      b.pipe(
        brass,
        [x + Math.sin(a) * r, h - 0.12, Math.cos(a) * r],
        [x + Math.sin(a) * r * 0.87, h + 0.12, Math.cos(a) * r * 0.87],
        0.014,
      );
    }
    b.cyl(jade, x, h + 0.18, 0, r * 1.28, 0.12, 0.04, 6);
    b.ball(gold, x, h + 0.27, 0, 0.045);
  }
  lamp(0, y, 0.16);
  for (let i = 1; i < l; i++) {
    const x = i === 1 ? 0.29 : -0.29;
    b.pipe(brass, [0, y - 0.33, 0], [x, y - 0.24, 0], 0.035);
    lamp(x, y - 0.1, 0.1);
  }
}
function grove(b, l) {
  b.box(jade, 0, 0.12, 0, 0.73, 0.22, 0.57, 0.09);
  b.box(brass, 0, 0.22, 0, 0.79, 0.07, 0.63, 0.09);
  b.ball(moss, 0, 0.26, 0, 0.34, 0.08, 0.26, 1);
  if (l > 1) {
    b.box(cream, 0, 0.12, 0.286, 0.37, 0.068, 0.015, 0.008);
    blossom(b, -0.3, 0.29, 0.19, 0.068, 0xff95b3);
  }
  if (l === 3) {
    for (const x of [-0.32, 0.32]) b.box(brass, x, 0.13, 0, 0.045, 0.19, 0.55, 0.012);
    b.pipe(brass, [0.23, 0.7, 0], [0.33, 0.45, 0], 0.014);
    b.ball(cream, 0.33, 0.42, 0, 0.066, 0.09, 0.066, 1);
  }
  let start = [0, 0.25, 0];
  for (let i = 0; i < l + 1; i++) {
    const x = i % 2 ? 0.17 : -0.17,
      y = 0.49 + i * 0.16;
    const end = [x * 0.44, y, 0];
    b.pipe(0x794d37, start, end, 0.095 - i * 0.013, 0.065 - i * 0.009);
    b.pipe(0x794d37, end, [x, y + 0.09, 0.02], 0.05, 0.029);
    b.ball(i % 2 ? 0xe86d94 : 0xff96b0, x, y + 0.14, 0, 0.245, 0.15, 0.22, 1);
    b.ball(0xffc6ce, x + 0.064, y + 0.21, 0.07, 0.13, 0.082, 0.12, 1);
    for (let j = 0; j < 3; j++) {
      const a = (j * tau) / 3 + i;
      b.ball(
        j === 0 ? mint : moss,
        x + 0.156 * Math.cos(a),
        y + 0.12,
        0.147 * Math.sin(a),
        0.084,
        0.053,
        0.066,
        1,
        a,
      );
      blossom(b, x + 0.16 * Math.cos(a), y + 0.236, 0.13 * Math.sin(a), 0.061, j % 2 ? cream : 0xffadc9);
    }
    start = end;
  }
}
function statue(b, l) {
  b.box(ink, 0, 0.08, 0, 0.71, 0.16, 0.64, 0.09);
  b.box(brass, 0, 0.18, 0, 0.61, 0.08, 0.56, 0.06);
  const y = 0.22 + (l - 1) * 0.075;
  if (l > 1) b.box(jade, 0, (y + 0.22) / 2, 0, 0.54, y - 0.22, 0.49, 0.04);
  for (const x of [-0.12, 0.12]) {
    b.box(brass, x, y + 0.07, 0.02, 0.17, 0.14, 0.2, 0.04);
    b.ball(gold, x * 1.75, y + 0.26, 0, 0.078, 0.13, 0.09, 1);
  }
  b.box(gold, 0, y + 0.24, 0, 0.34, 0.29, 0.26, 0.075);
  b.box(gold, 0, y + 0.5, 0, 0.49, 0.33, 0.37, 0.085);
  b.box(ink, 0, y + 0.51, 0.177, 0.39, 0.17, 0.03, 0.02);
  for (const x of [-0.096, 0.096]) b.ball(cream, x, y + 0.52, 0.199, 0.036, 0.043, 0.018, 1);
  b.cyl(brass, 0, y + 0.71, 0, 0.027, 0.13);
  b.ball(l > 1 ? mint : gold, 0, y + 0.79, 0, 0.069, 0.069, 0.069, 1);
  if (l > 1) {
    b.box(jade, 0, y + 0.27, 0.143, 0.14, 0.12, 0.035, 0.016, 0, 0, 0.78);
    b.ball(cream, 0, y + 0.27, 0.171, 0.036, 0.04, 0.015, 1);
  }
  if (l === 3) {
    for (const side of [-1, 1])
      for (let i = 0; i < 3; i++)
        b.ball(
          i % 2 ? brass : gold,
          side * (0.21 + 0.045 * i),
          y + 0.32 + 0.09 * i,
          -0.07,
          0.072,
          0.14,
          0.05,
          1,
        );
    b.box(cream, 0, 0.16, 0.327, 0.29, 0.07, 0.018, 0.013);
  }
  if (l === 3) for (const x of [-0.14, 0, 0.14]) b.cyl(gold, x, y + 0.72, 0.09, 0.074, 0.14, 0.012, 4);
}
function flag(b, l) {
  const h = 0.86 + l * 0.13;
  b.cyl(stone, -0.23, 0.065, 0, 0.21, 0.13, 0.16, 8);
  b.cyl(brass, -0.23, h / 2, 0, 0.036, h);
  b.ball(gold, -0.23, h + 0.02, 0, 0.062);
  const w = 0.44 + l * 0.055;
  const drop = [0, 0.34, 0.5, 0.62][l];
  const field = [0, jade, 0x167d96, 0x185f71][l];
  for (let i = 0; i < 6; i++) {
    const height = drop - i * (l === 1 ? 0.044 : 0.022),
      x = -0.22 + ((i + 0.5) * w) / 6,
      z = Math.sin(i * 0.8) * 0.039;
    b.box(field, x, h - 0.07 - height / 2, z, w / 6 + 0.013, height, 0.049, 0.01);
    b.box(l === 1 ? mint : gold, x, h - 0.07 - height, z, w / 6 + 0.014, 0.043, 0.055, 0.008);
    if (l > 1 && i % 2) {
      b.pipe(brass, [x, h - 0.1 - height, z], [x, h - 0.17 - height, z], 0.012);
      b.cyl(gold, x, h - 0.19 - height, z, 0.029, 0.067, 0.014, 6);
    }
  }
  const emblemY = h - 0.08 - drop * 0.4;
  for (const angle of [0, Math.PI / 4])
    b.box(cream, 0.012, emblemY, 0.08, 0.105, 0.105, 0.025, 0.012, 0, 0, angle);
  b.box(gold, 0.012, emblemY, 0.099, 0.055, 0.055, 0.02, 0.01, 0, 0, 0.78);
  if (l > 1) b.cyl(brass, -0.23, 0.14, 0, 0.15, 0.045, 0.13, 8);
  if (l === 3) {
    b.pipe(gold, [-0.32, h - 0.04, 0], [0.41, h - 0.04, 0], 0.025);
    b.cyl(gold, -0.23, h + 0.08, 0, 0.067, 0.17, 0.009, 4);
    b.pipe(brass, [0.33, h - 0.04, 0], [0.38, h - 0.3, 0], 0.014);
    b.ball(gold, 0.38, h - 0.32, 0, 0.036, 0.058, 0.036, 1);
  }
}
function path(b, l) {
  b.box(stone, 0, 0.029, 0, 0.995, 0.058, 0.995, 0.065);
  for (const [x, z, w, d] of [
    [-0.2, -0.22, 0.53, 0.48],
    [0.28, -0.22, 0.37, 0.48],
    [-0.31, 0.27, 0.31, 0.43],
    [0.17, 0.27, 0.59, 0.43],
  ])
    b.box(l === 1 ? 0xe9ddbd : cream, x, 0.068, z, w, 0.053, d, 0.055);
  if (l === 1) return;
  for (const side of [-1, 1]) {
    b.box(brass, side * 0.422, 0.099, 0, 0.03, 0.015, 0.87, 0.009);
    b.box(brass, 0, 0.099, side * 0.422, 0.87, 0.015, 0.03, 0.009);
  }
  const r = l === 2 ? 0.207 : 0.31;
  b.cyl(brass, 0, 0.105, 0, r, 0.022, r, 4);
  b.cyl(l === 2 ? 0x94c4ac : jade, 0, 0.119, 0, r * 0.84, 0.012, r * 0.84, 4);
  if (l === 3) {
    for (let i = 0; i < 4; i++) {
      const a = (i * tau) / 4;
      b.ball(gold, 0.14 * Math.sin(a), 0.132, 0.14 * Math.cos(a), 0.032, 0.009, 0.085, 1, a);
      b.cyl(jade, 0.375 * (i < 2 ? 1 : -1), 0.11, 0.375 * (i % 2 ? 1 : -1), 0.046, 0.023, 0.046, 4);
    }
    b.cyl(cream, 0, 0.138, 0, 0.08, 0.012, 0.08, 4);
  }
}
function pond(b, l) {
  b.cyl(stone, 0, 0.09, 0, 0.92, 0.18, 0.96, 16);
  b.cyl(0x209ca0, 0, 0.17, 0, 0.86, 0.09, 0.86, 16);
  for (let i = 0; i < 14; i++) {
    const a = (i * tau) / 14;
    b.ball(i % 3 ? 0x9eac99 : 0xded8b8, 0.88 * Math.sin(a), 0.19, 0.88 * Math.cos(a), 0.2, 0.112, 0.13, 1, a);
  }
  for (let i = 0; i < l + 1; i++) {
    const a = i * 2 + 0.4,
      x = 0.53 * Math.sin(a),
      z = 0.53 * Math.cos(a);
    b.cyl(moss, x, 0.227, z, 0.15, 0.024, 0.15, 9);
    blossom(b, x, 0.266, z, 0.091, 0xff95a8);
    b.ball(0xff953f, -x, 0.221, -z, 0.115, 0.024, 0.05, 1, a);
    b.ball(cream, -x, 0.24, -z, 0.03, 0.009, 0.044, 1, a);
  }
  if (l > 1) {
    b.cyl(stone, 0, 0.32, 0, 0.12, 0.28, 0.095, 8);
    b.cyl(brass, 0, 0.48, 0, 0.11, 0.13, 0.29, 12);
    b.cyl(0x76e7df, 0, 0.55, 0, 0.26, 0.02, 0.26, 12);
    b.ball(0xa6fff4, 0, 0.63, 0, 0.056, 0.14, 0.056, 1);
  }
  if (l === 3) {
    for (let i = 0; i < 4; i++) {
      const a = (i * tau) / 4,
        x = Math.cos(a),
        z = Math.sin(a);
      b.pipe(0x9ae9de, [0.22 * x, 0.53, 0.22 * z], [0.33 * x, 0.57, 0.33 * z], 0.023);
      b.pipe(0x83dbd9, [0.33 * x, 0.57, 0.33 * z], [0.48 * x, 0.24, 0.48 * z], 0.021, 0.015);
      b.ball(cream, 0.48 * x, 0.223, 0.48 * z, 0.075, 0.012, 0.054, 1);
      b.cyl(brass, 0.83 * x, 0.28, 0.83 * z, 0.083, 0.12, 0.073, 8);
      b.ball(cream, 0.83 * x, 0.38, 0.83 * z, 0.059, 0.076, 0.059, 1);
    }
    b.cyl(stone, 0, 0.69, 0, 0.055, 0.27, 0.055, 8);
    b.cyl(gold, 0, 0.83, 0, 0.065, 0.09, 0.16, 10);
    b.ball(0x9ffff4, 0, 0.99, 0, 0.048, 0.16, 0.048, 1);
  }
}
export const gardenModels = { beacon, grove, statue, flag, path, pond };
export const gardenHeights = {
  beacon: (l) => 0.91 + (l - 1) * 0.12,
  grove: (l) => 0.79 + l * 0.16,
  statue: (l) => 1.08 + (l - 1) * 0.075,
  flag: (l) => 1.04 + l * 0.13,
  path: () => 0.15,
  pond: (l) => [0, 0.33, 0.77, 1.15][l],
};
