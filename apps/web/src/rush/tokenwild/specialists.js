import { TAU } from './parts.js';

const ink = 0x13263a,
  steel = 0x43556a,
  silver = 0xa9c6d5,
  ivory = 0xfff9df;
const gold = 0xffb532,
  sun = 0xffd946,
  leaf = 0x98ee50,
  rose = 0xff88bd;
const sides = [-1, 1];
const glow = (b, c, x, y, z, w, h, d, tilt = 0) => b.box(c, x, y, z, w, h, d, 0, 0, 0, tilt, 'light');
function eyes(b, c) {
  for (const s of sides) {
    b.box(c, s * 0.114, 0.114, 0.296, 0.091, 0.027, 0.149, 0.039, 0, TAU / 4, 0, 'light');
    glow(b, ivory, s * 0.114, 0.149, 0.313, 0.044, 0.044, 0.01);
  }
}
function volt(b, [c, mid, lo, lamp]) {
  b.box(lo, 0, -0.137, 0, 0.415, 0.221, 0.354, 0.07);
  b.box(c, 0, -0.136, 0.168, 0.31, 0.111, 0.126, 0.044);
  // Swept lightning fins with a bright edge running along the upper spine.
  for (const s of sides) {
    glow(b, lamp, s * 0.115, 0.114, 0.299, 0.15, 0.079, 0.03, s * 0.41);
    const p = [
      [s * 0.16, 0.32, 0.09],
      [s * 0.291, 0.484, -0.211],
      [s * 0.195, 0.437, -0.197],
      [s * 0.344, 0.581, -0.534],
    ];
    for (let j = 1; j < p.length; j++) {
      b.pipe(j === 2 ? mid : c, p[j - 1], p[j], [0.116, 0.09, 0.077][j - 1], [0.074, 0.081, 0.004][j - 1], 4);
    }
    b.pipe(lamp, [s * 0.205, 0.4, 0.092], [s * 0.29, 0.529, -0.239], 0.032, 0.008, 4, 'light');
    b.pipe(lamp, [s * 0.2, 0.483, -0.203], p[3], 0.032, 0.004, 4, 'light');
    // Magnetic skates, short exhaust streamers and charged boxing gloves.
    const x = s * 0.139;
    b.box(ink, x, -0.291, 0.001, 0.193, 0.202, 0.441, 0.054);
    b.box(mid, x, -0.279, 0.132, 0.206, 0.117, 0.222, 0.042);
    glow(b, lamp, x, -0.333, 0, 0.2, 0.034, 0.426);
    b.pipe(lamp, [x, -0.295, -0.214], [x, -0.237, -0.514 + s * 0.066], 0.058, 0.002, 5, 'light');
    b.pipe(lo, [s * 0.187, -0.158, 0], [s * 0.312, -0.093, 0.26], 0.078);
    b.box(mid, s * 0.319, -0.099, 0.215, 0.203, 0.198, 0.185, 0.053);
    b.box(c, s * 0.319, -0.081, 0.316, 0.22, 0.205, 0.173, 0.053);
    glow(b, lamp, s * 0.319, -0.074, 0.409, 0.143, 0.081, 0.021);
  }
  b.box(lo, 0, 0.369, 0.015, 0.128, 0.026, 0.386, 0.018);
  glow(b, lamp, 0, 0.385, 0.034, 0.056, 0.016, 0.294);
}
function glitch(b, [c, mid, lo, lamp], element) {
  const hot = 0xff38b1;
  b.cyl(lo, 0, -0.159, 0, 0.185, 0.193, 0.29, 6);
  b.cyl(mid, 0, -0.267, 0, 0.147, 0.084, 0.203, 6);
  b.cyl(lamp, 0, -0.321, 0, 0.092, 0.053, 0.141, 6, 0, 'light');
  b.pipe(hot, [0, -0.355, 0], [0, -0.484, 0], 0.076, 0.004, 4, 'light');
  for (const s of sides) {
    const light = s < 0 ? lamp : hot;
    if (s < 0) {
      for (const r of sides) glow(b, light, -0.117, 0.111, 0.296, 0.046, 0.188, 0.024, r * 0.785);
    } else {
      for (const i of sides) {
        glow(b, lamp, 0.117 + i * 0.059, 0.111, 0.295, 0.038, 0.141, 0.024);
        glow(b, lamp, 0.117, 0.111 + i * 0.058, 0.296, 0.104, 0.036, 0.026);
      }
    }
    const y = s < 0 ? 0.492 : 0.593;
    b.box(lo, s * 0.206, 0.397, -0.078, 0.092, 0.139, 0.118);
    b.box(ink, s * 0.206, y - 0.091, -0.078, 0.042, 0.187, 0.05);
    b.box(mid, s * 0.206, y, -0.078, 0.138, 0.138, 0.138);
    glow(b, light, s * 0.206, y, -0.074, 0.098, 0.098, 0.154);
    glow(b, light, s * 0.206, y + 0.076, -0.078, 0.095, 0.016, 0.096);
    b.box(lo, s * 0.365, -0.107, 0.154, 0.184, 0.187, 0.253, 0.04);
    b.box(c, s * 0.387, -0.061, 0.144, 0.191, 0.118, 0.211, 0.033);
    glow(b, light, s * 0.365, -0.112, 0.299, 0.12, 0.111, 0.069);
    b.box(mid, s * 0.187, 0.31, 0.227, 0.245, 0.094, 0.107);
  }
  // Offset scan lines and drifting pixels break up the silhouette from all angles.
  for (let i = 0; i < 3; i++)
    glow(b, i === 1 ? lamp : lo, (i - 1) * 0.056, 0.373, 0.112 - i * 0.091, 0.191, 0.019, 0.052);
  const pixels = element(b, 'orbit', 0);
  for (let j = 0; j < 9; j++) {
    const a = (j * TAU) / 9,
      r = 0.514 + 0.063 * (j % 2),
      w = 0.051 + 0.023 * (j % 3);
    glow(
      pixels,
      [hot, lamp, ivory][j % 3],
      Math.cos(a) * r,
      ((j * 5) % 9) * 0.082 - 0.232,
      Math.sin(a) * r,
      w,
      w,
      w,
    );
  }
  pixels.finish();
}
function mortar(b, [c, mid, lo, lamp], element) {
  b.box(lo, 0, -0.157, -0.064, 0.804, 0.268, 0.635, 0.099);
  b.box(c, 0, -0.146, 0.251, 0.638, 0.149, 0.138, 0.054);
  b.box(ink, 0, 0.216, 0.284, 0.467, 0.065, 0.065);
  for (const s of sides) {
    glow(b, lamp, s * 0.112, 0.117, 0.298, 0.149, 0.082, 0.026, s * 0.21);
    const x = s * 0.324;
    b.box(ink, x, -0.269, -0.047, 0.273, 0.235, 0.764, 0.075);
    for (let j = -2; j <= 2; j++) {
      b.box(steel, s * 0.458, -0.27, j * 0.133 - 0.047, 0.048, 0.174, 0.094);
    }
    b.box(mid, x, -0.092, -0.061, 0.305, 0.207, 0.761, 0.066);
    b.box(c, x, -0.006, -0.051, 0.312, 0.138, 0.696, 0.065);
    b.box(ivory, x, 0.046, -0.283, 0.319, 0.049, 0.079);
    b.box(gold, x, -0.083, 0.323, 0.15, 0.067, 0.043);
    for (let i = 0; i < 3; i++) b.box(ink, s * (0.146 - i * 0.062), -0.139, 0.327, 0.038, 0.096, 0.02);
  }
  const barrel = element(b, 'launcher', 0.25);
  barrel.out.position.z = -0.14;
  const at = (t) => [0, t * 0.57, t * 0.29];
  const band = (color, start, end, r, top = r, kind = 'body') =>
    barrel.pipe(color, at(start), at(end), r, top, 12, kind);
  band(lo, 0, 0.32, 0.274, 0.245);
  band(steel, 0.31, 0.79, 0.242, 0.195);
  band(silver, 0.372, 0.442, 0.245);
  band(mid, 0.61, 0.74, 0.218);
  band(ink, 0.74, 0.98, 0.253);
  band(c, 0.784, 0.896, 0.259);
  band(silver, 0.98, 1, 0.246);
  band(ink, 1, 1.01, 0.194);
  band(gold, 1.01, 1.02, 0.141, 0.141, 'light');
  band(0x251b2d, 1.02, 1.03, 0.102);
  barrel.finish();
}
// Small satellites remain visible on both sides of the hero as it turns.
function satellites(b, element, color) {
  const sparks = element(b, 'orbit', 0);
  for (let j = 0; j < 6; j++) {
    const a = (TAU * j) / 6,
      r = 0.646;
    sparks.ball(
      j % 2 ? color : ivory,
      r * Math.sin(a),
      0.13 + 0.241 * Math.cos(a * 2),
      r * Math.cos(a),
      0.033,
      0.076,
      0.033,
      0,
      0,
      'light',
    );
  }
  sparks.finish();
}
function nova(b, [c, mid, lo, lamp], element) {
  eyes(b, lamp);
  b.box(lo, 0, -0.172, 0, 0.489, 0.241, 0.367, 0.079);
  b.box(mid, 0, -0.074, 0, 0.609, 0.116, 0.562, 0.114);
  b.box(gold, 0, -0.115, 0.297, 0.138, 0.138, 0.061, 0, 0, 0, 0.785);
  glow(b, lamp, 0, -0.115, 0.333, 0.092, 0.092, 0.023, 0.785);
  // A flared mantle and radiant, faceted eclipse behind the helmet.
  b.pipe(lo, [0, 0.13, -0.24], [0, 0.13, -0.314], 0.403, 0.364, 16);
  b.pipe(mid, [0, 0.13, -0.314], [0, 0.13, -0.329], 0.329, 0.329, 16);
  b.hoop(sun, 0, 0.13, -0.288, 0.407, 0.035, 0, 0, 'light');
  b.pipe(sun, [0, 0.13, -0.329], [0, 0.13, -0.349], 0.199, 0.165, 12, 'light');
  for (let j = -5; j <= 5; j++) {
    const a = (j * TAU) / 16;
    const ray = (r, z) => [r * Math.sin(a), 0.13 + r * Math.cos(a), z];
    const length = j % 2 ? 0.518 : 0.628;
    b.pipe(j % 2 ? mid : c, ray(0.327, -0.274), ray(length, -0.311), 0.116, 0.002, 5);
    b.pipe(sun, ray(0.39, -0.213), ray(length, -0.308), 0.072, 0.003, 4, 'light');
  }
  for (const s of sides) {
    b.box(mid, s * 0.149, -0.281, 0.028, 0.248, 0.218, 0.341, 0.069);
    b.box(gold, s * 0.149, -0.271, 0.096, 0.25, 0.082, 0.256, 0.044);
    b.box(lo, s * 0.145, -0.098, -0.355, 0.311, 0.475, 0.077, 0, -s * 0.194, 0.377, s * 0.21);
    b.pipe(gold, [s * 0.256, 0.259, 0.267], [0, 0.33, 0.269], 0.038, 0.057, 4);
    b.ball(mid, s * 0.319, -0.092, 0.031, 0.154, 0.141, 0.151, 1);
    b.pipe(gold, [s * 0.321, -0.123, 0.138], [s * 0.382, -0.067, 0.283], 0.128, 0.101);
    b.ball(c, s * 0.399, -0.056, 0.327, 0.119, 0.132, 0.118, 1);
    b.ball(lamp, s * 0.399, -0.044, 0.37, 0.093, 0.105, 0.091, 1, 0, 'light');
    b.pipe(sun, [s * 0.396, 0.006, 0.349], [s * 0.446, 0.174, 0.291], 0.069, 0.002, 5, 'light');
  }
  b.box(mid, 0, 0.334, 0.25, 0.197, 0.197, 0.055, 0, 0, 0, 0.785);
  glow(b, lamp, 0, 0.345, 0.288, 0.119, 0.119, 0.034, 0.785);
  satellites(b, element, sun);
}
function sage(b, [c, mid, lo, lamp], element) {
  eyes(b, lamp);
  b.cyl(lo, 0, -0.199, 0, 0.314, 0.278, 0.194, 10);
  b.cyl(gold, 0, -0.34, 0, 0.334, 0.046, 0.312, 10);
  b.cyl(lamp, 0, -0.38, 0, 0.201, 0.042, 0.248, 10, 0, 'light');
  // Each leaf has a folded ridge and a tapered tip.
  const sprig = (a, m, t, color) => {
    b.pipe(color, a, m, 0.037, 0.117, 4);
    b.pipe(color, m, t, 0.118, 0.002, 4);
    b.pipe(0xf1ff9c, [m[0], m[1] + 0.029, m[2] + 0.081], t, 0.023, 0.002, 4, 'light');
  };
  for (const s of sides) {
    glow(b, rose, s * 0.187, 0.041, 0.295, 0.072, 0.032, 0.018);
    b.ball(mid, s * 0.313, -0.13, 0.06, 0.137, 0.148, 0.131, 1);
    b.pipe(ivory, [s * 0.323, -0.148, 0.077], [s * 0.38, -0.113, 0.249], 0.105, 0.081);
    b.ball(gold, s * 0.38, -0.108, 0.249, 0.091);
    sprig([s * 0.067, 0.328, 0.005], [s * 0.206, 0.466, -0.059], [s * 0.407, 0.547, -0.268], leaf);
    sprig([s * 0.186, 0.282, 0.051], [s * 0.355, 0.322, 0.034], [s * 0.521, 0.412, -0.036], mid);
    sprig([s * 0.112, -0.066, -0.197], [s * 0.232, -0.147, -0.374], [s * 0.379, -0.332, -0.541], c);
    sprig([0, -0.058, 0.206], [s * 0.113, -0.155, 0.229], [s * 0.251, -0.302, 0.199], leaf);
  }
  sprig([0, 0.346, 0], [0, 0.524, 0.011], [0, 0.73, -0.089], c);
  b.box(gold, 0, 0.317, 0.254, 0.171, 0.171, 0.053, 0, 0, 0, 0.785);
  glow(b, ivory, 0, 0.317, 0.284, 0.106, 0.106, 0.018, 0.785);
  const bloom = [0.514, 0.364, 0.296];
  b.pipe(lo, [0.31, -0.448, 0.208], bloom, 0.033, 0.048);
  b.pipe(gold, [0.472, 0.186, 0.276], bloom, 0.056, 0.069);
  for (let i = 0; i < 5; i++) {
    const a = (i * TAU) / 5;
    b.ball(
      rose,
      bloom[0] + 0.118 * Math.sin(a),
      bloom[1] + 0.106 * Math.cos(a),
      bloom[2] - 0.064 * Math.cos(a),
      0.097,
      0.093,
      0.086,
      1,
    );
  }
  b.ball(0xffee68, 0.514, 0.391, 0.357, 0.095, 0.095, 0.095, 1, 0, 'light');
  satellites(b, element, leaf);
}

export const specialists = {
  volt: { paint: [0xffe332, 0xf79521, 0x28435c, 0x48ffff], scale: 0.935, draw: volt },
  glitch: { paint: [0xff56c8, 0x843dbb, 0x392457, 0x56f9ff], scale: 0.974, hover: true, draw: glitch },
  mortar: { paint: [0xed5044, 0xad3642, 0x552941, 0xffdd6b], scale: 1.135, draw: mortar },
  nova: { paint: [0xff8130, 0xe44822, 0x87223c, 0xfff580], scale: 1.304, draw: nova },
  sage: { paint: [0x50e8ad, 0x11ab70, 0x105b51, 0xdaff82], scale: 1.245, hover: true, draw: sage },
};
