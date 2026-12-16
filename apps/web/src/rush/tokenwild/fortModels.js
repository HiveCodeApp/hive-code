const tau = Math.PI * 2;
const palettes = {
  coil: [0x4b367b, 0x9963ed, 0xffcaff],
  frost: [0x266d99, 0x72d7ff, 0xe7ffff],
  prism: [0x883353, 0xe84662, 0xffbe51],
  relay: [0x1c776c, 0x38cdae, 0xfffae2],
  spark: [0x863e39, 0xff7542, 0xffdc69],
  snare: [0x356453, 0x80bd44, 0xd4ff79],
  cachetrap: [0x345589, 0x568cf2, 0xabfaff],
  echo: [0x493475, 0xa060d6, 0xffabeb],
};
const traps = new Set(['spark', 'snare', 'cachetrap', 'echo']);
function spokes(n, fn) {
  for (let i = 0; i < n; i++) {
    const a = (tau * i) / n;
    fn(Math.sin(a), Math.cos(a), a, i);
  }
}
function build(key, b, l) {
  const [dark, color, lit] = palettes[key],
    small = traps.has(key),
    r = small ? 0.43 : 0.86;
  const h = small ? 0.29 + 0.023 * l : 0.73 + 0.065 * l;
  const ring = (y, rad, width, c) => b.hoop(c, 0, y, 0, rad, width, Math.PI / 2);
  const trim = [0, 0xfff0c6, 0x26d8be, 0x9769ee, 0xffbd39, 0xf0793e, 0x398df1, 0xd651a9, 0x187c88][l];
  const metal = 0x435363,
    shell = 0xdce2d4,
    black = 0x243146;
  const socket = (x, y, z, rad) => {
    b.cyl(black, x, y, z, rad, 0.057, rad, 8);
    b.cyl(lit, x, y + 0.032, z, rad * 0.56, 0.032, rad * 0.56, 6);
  };
  if (!small) {
    b.box(black, 0, 0.095, 0, 1.55, 0.18, 1.55, 0.16);
    b.box(metal, 0, 0.19, 0, 1.46, 0.095, 1.46, 0.14);
    b.cyl(dark, 0, 0.38, 0, 0.66, 0.37, 0.57, 8);
    b.cyl(trim, 0, 0.53, 0, 0.59, 0.1, 0.59, 8);
    b.cyl(black, 0, 0.61, 0, 0.55, 0.11, 0.51, 8);
    spokes(4, (x, z, a) => {
      b.box(shell, x * 0.53, 0.39, z * 0.53, 0.59, 0.32, 0.17, 0.05, a);
      b.box(dark, x * 0.625, 0.395, z * 0.625, 0.4, 0.22, 0.042, 0.014, a);
      for (let j = 0; j < 2 + (l >= 3); j++) {
        const t = (j - 1) * 0.104;
        b.box(j === 1 ? lit : color, x * 0.65 + z * t, 0.39, z * 0.65 - x * t, 0.055, 0.14, 0.035, 0.009, a);
      }
      if (l >= 3) b.box(trim, x * 0.64, 0.25, z * 0.64, 0.47, 0.07, 0.14, 0.018, a);
    });
    for (const x of [-0.59, 0.59])
      for (const z of [-0.59, 0.59]) {
        b.cyl(l >= 4 ? trim : metal, x, 0.255, z, 0.116, 0.11, 0.091, 6);
        socket(x, 0.318, z, 0.061);
        if (l >= 5) {
          b.pipe(dark, [x, 0.31, z], [x * 0.73, 0.63, z * 0.73], 0.078, 0.071);
          b.ball(shell, x * 0.73, 0.64, z * 0.73, 0.086);
        }
      }
    if (l >= 6) b.cyl(trim, 0, 0.7, 0, 0.51, 0.12, 0.45, 8);
    if (l >= 7) spokes(4, (x, z, a) => b.box(lit, x * 0.51, 0.68, z * 0.51, 0.29, 0.067, 0.08, 0.02, a));
    if (l === 8)
      spokes(4, (x, z) =>
        b.pipe(trim, [x * 0.63, 0.53, z * 0.63], [x * 0.64, 0.92, z * 0.64], 0.09, 0.026, 5),
      );
    b.cyl(dark, 0, (h + 0.51) / 2, 0, 0.41, h - 0.51, 0.29, 8);
    b.cyl(color, 0, h - 0.06, 0, 0.31, 0.14, 0.4, 8);
  } else if (key === 'spark') {
    b.cyl(black, 0, 0.12, 0, 0.41, 0.21, 0.35, 4, 0.78);
    b.cyl(dark, 0, 0.23, 0, 0.35, 0.18, 0.39, 4, 0.78);
    b.cyl(0xffa034, 0, 0.32, 0, 0.29, 0.05, 0.26, 6);
    spokes(4, (x, z, a) => {
      b.box(metal, x * 0.32, 0.18, z * 0.32, 0.19, 0.26, 0.19, 0.035, a);
      b.box(trim, x * 0.32, 0.33, z * 0.32, 0.18, 0.05, 0.17, 0.025, a);
      if (l >= 3) b.pipe(shell, [x * 0.32, 0.3, z * 0.32], [x * 0.39, 0.42, z * 0.39], 0.068, 0.045, 5);
    });
  } else if (key === 'snare') {
    b.ball(dark, 0, 0.15, 0, 0.42, 0.19, 0.37, 1);
    spokes(4 + (l >= 4), (x, z, a) => {
      b.ball(0x426752, x * 0.24, 0.17, z * 0.24, 0.135, 0.12, 0.23, 1, a);
      b.pipe(color, [x * 0.24, 0.16, z * 0.24], [x * 0.37, 0.09, z * 0.37], 0.076, 0.019, 5);
      if (l >= 3) b.ball(trim, x * 0.28, 0.29, z * 0.28, 0.058, 0.084, 0.06);
    });
  } else if (key === 'cachetrap') {
    b.box(black, 0, 0.08, 0, 0.66, 0.15, 0.54, 0.065);
    b.box(trim, 0, 0.17, 0, 0.6, 0.069, 0.49, 0.05);
    for (const x of [-0.24, 0.24]) {
      b.box(metal, x, 0.3, 0, 0.13, 0.29, 0.31, 0.038);
      b.ball(color, x, 0.42, 0, 0.108);
      if (l >= 3) b.pipe(shell, [x, 0.42, 0], [x * 0.6, h + 0.27, 0], 0.055, 0.04);
    }
  } else {
    b.box(black, 0, 0.1, 0, 0.57, 0.19, 0.66, 0.08);
    b.box(dark, 0, 0.22, 0, 0.51, 0.19, 0.6, 0.055);
    for (const x of [-0.218, 0.218]) {
      b.box(trim, x, 0.31, 0, 0.102, 0.18, 0.49, 0.033);
      if (l >= 3) b.ball(lit, x, 0.39, 0.16, 0.048);
    }
    b.ball(color, 0, 0.33, -0.07, 0.21, 0.17, 0.2, 1);
  }
  if (small && l >= 5) spokes(3, (x, z) => socket(x * 0.24, 0.28, z * 0.24, 0.052));
  if (small && l >= 7) b.cyl(trim, 0, 0.35, 0, 0.17, 0.08, 0.19, 6);
  if (key === 'coil') {
    spokes(3 + (l >= 5), (x, z) => {
      b.pipe(dark, [x * 0.44, 0.24, z * 0.44], [x * 0.32, h + 0.25, z * 0.32], 0.115, 0.076);
      for (let j = 0; j < 2 + Math.floor(l / 3); j++) {
        const f = j / (2 + Math.floor(l / 3));
        b.cyl(color, x * (0.4 - 0.08 * f), 0.44 + f * (h - 0.18), z * (0.4 - 0.08 * f), 0.15, 0.079, 0.13, 8);
      }
      b.ball(lit, x * 0.32, h + 0.28, z * 0.32, 0.115);
    });
    b.cyl(shell, 0, h + 0.15, 0, 0.17, 0.24, 0.22, 8);
    b.ball(color, 0, h + 0.37, 0, 0.22, 0.27, 0.22, 1);
    if (l >= 3) ring(h + 0.36, 0.226, 0.03, trim);
    if (l >= 6) b.ball(lit, 0, h + 0.62, 0, 0.085, 0.13, 0.085, 1);
  } else if (key === 'frost' || key === 'relay') {
    spokes(key === 'frost' ? 6 : 5, (x, z, a) => {
      b.pipe(color, [0, h - 0.08, 0], [x * 0.5, h + 0.19, z * 0.5], 0.09, 0.07, 6);
      if (key === 'frost') {
        b.pipe(dark, [x * 0.15, h - 0.04, z * 0.15], [x * 0.41, h + 0.17, z * 0.41], 0.125, 0.096, 6);
        b.pipe(color, [x * 0.41, h + 0.17, z * 0.41], [x * 0.56, h + 0.39, z * 0.56], 0.119, 0.015, 5);
        if (l >= 4) b.ball(lit, x * 0.45, h + 0.24, z * 0.45, 0.084);
        for (const s of [-1, 1])
          b.pipe(
            lit,
            [x * 0.33, h + 0.1, z * 0.33],
            [x * 0.45 + s * z * 0.12, h + 0.27, z * 0.45 - s * x * 0.12],
            0.045,
            0.011,
            4,
          );
      } else {
        b.ball(dark, x * 0.28, h + 0.085, z * 0.28, 0.18, 0.135, 0.32, 1, a);
        b.ball(lit, x * 0.39, h + 0.17, z * 0.39, 0.156, 0.112, 0.27, 1, a);
        b.ball(color, x * 0.43, h + 0.255, z * 0.43, 0.095, 0.04, 0.16, 1, a);
        if (l >= 4) b.ball(trim, x * 0.58, h + 0.24, z * 0.58, 0.069);
      }
    });
    b.ball(key === 'frost' ? lit : color, 0, h + 0.21, 0, 0.18, 0.27, 0.18, 1);
  } else if (key === 'prism') {
    b.cyl(black, 0, h + 0.03, 0, 0.46, 0.13, 0.41, 6);
    b.cyl(lit, 0, h + 0.12, 0, 0.38, 0.075, 0.34, 6);
    if (l >= 3)
      spokes(3, (x, z) =>
        b.pipe(trim, [x * 0.32, h + 0.11, z * 0.32], [x * 0.42, h + 0.48, z * 0.42], 0.09, 0.024, 5),
      );
    if (l >= 6) ring(h + 0.52, 0.28, 0.027, shell);
    b.cyl(color, 0, h + 0.18, 0, 0.075, 0.36, 0.29, 5);
    b.cyl(color, 0, h + 0.55, 0, 0.29, 0.38, 0.009, 5);
    ring(h + 0.33, 0.34, 0.042, lit);
    spokes(3, (x, z) => b.pipe(lit, [x * 0.43, 0.3, z * 0.43], [x * 0.31, h + 0.33, z * 0.31], 0.084, 0.032));
  } else if (key === 'cachetrap') {
    for (const sign of [-1, 1])
      b.cyl(color, 0, h + 0.09 + sign * 0.085, 0, sign < 0 ? 0.16 : 0.034, 0.17, sign < 0 ? 0.034 : 0.16, 6);
    b.cyl(lit, 0, h + 0.27, 0, 0.21, 0.052, 0.2, 6);
    if (l >= 4) b.ball(trim, 0, h + 0.33, 0, 0.102, 0.077, 0.102, 1);
    if (l >= 6) ring(h + 0.09, 0.204, 0.023, lit);
  } else if (key === 'echo') {
    for (let i = 0; i < 2 + Math.floor(l / 3); i++)
      b.hoop(i % 2 ? lit : color, 0, h + i * 0.065, 0, 0.12 + i * 0.04, 0.035, 1.09, 0.25);
  } else {
    spokes(3 + Math.floor(l / 3), (x, z) => {
      const vine = key === 'snare';
      b.pipe(color, [x * 0.09, 0.25, z * 0.09], [x * 0.27, h + 0.04, z * 0.27], 0.08, 0.055, 5);
      b.pipe(
        lit,
        [x * 0.27, h + 0.04, z * 0.27],
        [x * 0.23 + z * 0.08, h + (vine ? 0.19 : 0.15), z * 0.23 - x * 0.08],
        0.056,
        0.008,
        5,
      );
    });
    b.ball(color, 0, h, 0, 0.13, 0.19, 0.13, 1);
    if (l >= 4) b.ball(lit, 0, h + 0.17, 0, 0.073, 0.13, 0.073);
    if (l >= 6)
      spokes(3, (x, z) =>
        b.pipe(trim, [x * 0.16, h, z * 0.16], [x * 0.22, h + 0.27, z * 0.22], 0.068, 0.008, 5),
      );
  }
}
export const fortModels = Object.fromEntries(
  Object.keys(palettes).map((key) => [key, (b, level, mask) => build(key, b, level)]),
);
export const fortHeights = Object.fromEntries(
  Object.keys(palettes).map((key) => [
    key,
    (l) =>
      traps.has(key) ? 0.61 + 0.023 * l : (key === 'prism' ? 1.47 : key === 'coil' ? 1.36 : 1.21) + 0.065 * l,
  ]),
);
