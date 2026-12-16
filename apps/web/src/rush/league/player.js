import { flightPath } from './flightpath.js';
import { playPose, rimOffset, rimDepth } from './scoring.js';
import * as T from './engine.js';
import {
  group,
  orb,
  box,
  mesh,
  panel,
  ring,
  cyl,
  path,
  batch,
  flat,
  canvas,
  text,
  pi,
  tau,
  sin,
  cos,
} from './art.js';
import { kits } from './run.js';

const white = '#f6f8ff',
  ink = '#131325',
  dark = '#060816',
  skin = '#8b422c',
  hair = '#16121a';
const mix = (a, b, k) => a + (b - a) * k,
  unit = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => ((x = unit(x)), x * x * (3 - 2 * x));
const sides = [-1, 1];

// A series of elliptical sections, with offset centers for the shoulder blades,
// hips, calves and toes. The UV seam runs along the chest centerline.
function sculpt(g, c, rows, n = 32) {
  const p = [],
    uv = [],
    ix = [],
    lo = rows[0][0],
    h = rows[rows.length - 1][0] - lo;
  rows.forEach(([y, w, d, z = 0, x = 0], i) => {
    for (let j = 0; j <= n; j++) {
      const a = (tau * j) / n - pi,
        u = i * (n + 1) + j;
      p.push(sin(a) * w + x, y, cos(a) * d + z);
      uv.push(j / n, (y - lo) / h);
      if (j < n && i) ix.push(u - n - 1, u - n, u, u - n, u + 1, u);
    }
  });
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(ix);
  geo.computeVertexNormals();
  const v = geo.attributes.normal;
  for (let i = 0; i < v.count; i += n + 1) {
    const x = (v.getX(i) + v.getX(i + n)) * 0.5,
      y = (v.getY(i) + v.getY(i + n)) * 0.5,
      z = (v.getZ(i) + v.getZ(i + n)) * 0.5;
    v.setXYZ(i, x, y, z);
    v.setXYZ(i + n, x, y, z);
  }
  return mesh(g, geo, c);
}
function polygon(q, c, pts) {
  q.fillStyle = c;
  q.beginPath();
  for (let i = 0; i < pts.length; i += 2) q.lineTo(pts[i], pts[i + 1]);
  q.closePath();
  q.fill();
}
function fabric({ field, primary, trim, light, num }) {
  const map = canvas(3072, 1536, (q, w, h) => {
    q.scale(2, 2);
    w /= 2;
    h /= 2;
    q.fillStyle = primary;
    q.fillRect(0, 0, w, h);
    const fade = q.createLinearGradient(0, 0, 0, h);
    for (const [u, c] of [
      [0, '#060524aa'],
      [0.23, '#ffffff15'],
      [0.49, '#00000012'],
      [0.74, '#00000024'],
      [0.88, '#00000040'],
      [1, '#00001b99'],
    ])
      fade.addColorStop(u, c);
    q.fillStyle = fade;
    q.fillRect(0, 0, w, h);
    for (let i = 0; i < 2; i++) {
      const x = 384 + i * 768;
      polygon(q, ink + '55', [x - 90, 0, x + 90, 0, x + 131, 768, x - 131, 768]);
      polygon(q, trim, [x - 31, 0, x + 31, 0, x + 85, 768, x - 86, 768]);
      polygon(q, primary, [x - 24, 0, x + 24, 0, x + 63, 768, x - 63, 768]);
      polygon(q, white, [x - 11, 0, x + 11, 0, x + 22, 768, x - 22, 768]);
    }
    q.fillStyle = '#ffffff2a';
    q.fillRect(0, 116, w, 5);
    for (let i = 0; i < w; i += 16) {
      q.fillStyle = '#00000038';
      q.fillRect(i, 117, 9, 3);
    }
    for (let i = 0; i < 10; i++) {
      q.beginPath();
      q.lineWidth = 3;
      q.strokeStyle = '#ffffff24';
      q.moveTo(0, 613 + i * 15);
      q.bezierCurveTo(375, 521 + i * 19, 955, 763 + i * 8, 1536, 613 + i * 15);
      q.stroke();
    }
    // Top stitch, shoulder yoke and shaded stretch folds follow the UVs.
    for (const side of [-1, 1]) {
      q.save();
      q.translate(w / 2, 0);
      q.scale(side, 1);
      for (let k = 0; k < 6; k++) {
        q.fillStyle = k % 2 ? '#ffffff18' : '#04011b36';
        q.beginPath();
        q.moveTo(322, 305 + k * 51);
        q.quadraticCurveTo(250, 400 + k * 44, 61, 455 + k * 34);
        q.quadraticCurveTo(251, 421 + k * 44, 324, 355 + k * 50);
        q.fill();
      }
      q.beginPath();
      q.strokeStyle = '#f6fcff78';
      q.lineWidth = 2;
      q.setLineDash([6, 4]);
      q.moveTo(75, 79);
      q.lineTo(213, 128);
      q.lineTo(311, 277);
      q.stroke();
      q.restore();
    }
    q.textAlign = 'center';
    q.textBaseline = 'middle';
    q.lineJoin = 'round';
    for (const x of [0, w * 0.5, w]) {
      const back = x > 0 && x < w;
      const label = field ? 'STORM' : 'BLAZE';
      q.save();
      q.translate(x, 0);
      q.scale(0.95, 1);
      q.font = '90px Anton, Impact, sans-serif';
      q.strokeStyle = ink;
      q.lineWidth = 10;
      q.strokeText(label, 0, 183, 333);
      q.fillStyle = back ? white : trim;
      q.fillText(label, 0, 183, 333);
      q.font = '332px Anton, Impact, sans-serif';
      q.lineWidth = 34;
      q.strokeStyle = ink;
      q.strokeText(num, 0, 419, 291);
      q.lineWidth = 18;
      q.strokeStyle = trim;
      q.strokeText(num, 0, 419, 291);
      q.fillStyle = light ? ink : white;
      q.fillText(num, 0, 419, 291);
      q.restore();
    }
    q.fillStyle = ink;
    q.fillRect(711, 593, 114, 26);
    q.fillStyle = trim;
    q.fillRect(719, 602, 98, 7);
    q.fillStyle = '#00000028';
    for (let y = 0; y < h; y += 9) for (let x = (y % 2) * 4; x < w; x += 9) q.fillRect(x, y, 3, 4);
  });
  return new T.MeshPhongMaterial({ map, shininess: 9, specular: 0x131423 });
}
function jersey(g, kit) {
  const { field, primary, trim } = kit;
  const top = field ? 0.381 : 0.308;
  sculpt(
    g,
    fabric(kit),
    [
      [-0.057, 0.245, 0.186, 0.015],
      [0.019, 0.251, 0.17],
      [0.043, 0.238, 0.158],
      [0.068, 0.253, 0.174],
      [0.097, 0.232, 0.153],
      [0.145, 0.23, 0.154],
      [0.225, 0.246, 0.161],
      [0.326, 0.278, 0.18],
      [0.437, top * 0.94, 0.208],
      [0.505, top, 0.206],
      [0.555, top, 0.202],
      [0.608, top * 0.943, 0.18],
      [0.657, 0.233, 0.149, 0.014],
      [0.701, 0.13, 0.104],
      [0.702, 0, 0],
    ],
    64,
  );
  const extra = group(g);
  sculpt(extra, skin, [
    [0.625, 0.164, 0.12],
    [0.705, 0.117, 0.111],
    [0.81, 0.106, 0.122],
    [0.889, 0.104, 0.105],
  ]);
  sculpt(
    extra,
    trim,
    [
      [0.673, 0.193, 0.144],
      [0.699, 0.173, 0.137],
      [0.719, 0.149, 0.123],
      [0.719, 0.113, 0.109],
    ],
    32,
  );
  for (const s of sides) {
    if (!field) {
      path(extra, trim, 0.02, [
        [s * 0.24, 0.416, 0.111],
        [s * 0.228, 0.489, 0.141],
        [s * 0.216, 0.586, 0.129],
        [s * 0.217, 0.653, 0.038],
        [s * 0.222, 0.64, -0.068],
        [s * 0.225, 0.561, -0.142],
        [s * 0.268, 0.39, -0.075],
      ]);
      path(extra, white, 0.0065, [
        [s * 0.23, 0.439, 0.123],
        [s * 0.209, 0.519, 0.151],
        [s * 0.201, 0.606, 0.129],
        [s * 0.201, 0.663, 0.027],
      ]);
    }
    path(extra, primary, 0.012, [
      [s * 0.246, 0.564, 0.119],
      [s * 0.212, 0.588, 0.128],
      [s * 0.161, 0.637, 0.144],
      [s * 0.136, 0.668, 0.118],
    ]);
  }
  if (field) {
    box(extra, white, 0.295, 0.148, 0.064, 0, -0.073, 0.206, 0.022);
    box(extra, ink, 0.276, 0.131, 0.064, 0, -0.07, 0.219, 0.022);
    box(extra, trim, 0.128, 0.071, 0.015, 0, -0.071, 0.254, 0.004);
    box(extra, white, 0.108, 0.044, 0.023, 0, -0.071, 0.254, 0.004);
  }
  batch(extra);
}
function face(g) {
  sculpt(
    g,
    skin,
    [
      [-0.062, 0.038, 0.035, -0.083],
      [-0.045, 0.086, 0.108, -0.071],
      [0.018, 0.13, 0.165, -0.022],
      [0.071, 0.146, 0.176, -0.013],
      [0.134, 0.149, 0.167, -0.008],
      [0.185, 0.139, 0.157],
      [0.225, 0.089, 0.106],
      [0.232, 0, 0],
    ],
    28,
  );
  for (let s of sides) {
    orb(g, skin, 0.031, 0.057, 0.037, s * 0.142, 0.055, 0.004);
    orb(g, '#53231e', 0.009, 0.031, 0.021, s * 0.168, 0.06, 0.007);
    const eye = group(g, s * 0.063, 0.078, -0.167);
    eye.rotation.y = -s * 0.42;
    orb(eye, white, 0.039, 0.012, 0.012, 0, 0, 0);
    orb(eye, '#643123', 0.014, 0.013, 0.008, 0, 0, -0.009);
    orb(eye, dark, 0.009, 0.011, 0.006, 0, 0, -0.013);
    orb(eye, white, 0.003, 0.003, 0.002, 0.004, 0.005, -0.019);
    path(
      eye,
      '#482019',
      0.003,
      [
        [-0.04, 0.002, -0.002],
        [0.003, 0.013, -0.01],
        [0.039, 0.001, -0.003],
      ],
      6,
    );
    path(
      eye,
      hair,
      0.009,
      [
        [s * -0.038, 0.013, -0.009],
        [s * 0.018, 0.026, -0.012],
        [s * 0.043, 0.021, -0.001],
      ],
      5,
    );
  }
  orb(g, skin, 0.023, 0.031, 0.028, 0, 0.046, -0.181);
  path(
    g,
    '#4a201d',
    0.005,
    [
      [-0.044, -0.005, -0.18],
      [0, 0, -0.19],
      [0.044, -0.005, -0.18],
    ],
    6,
  );
}
function locks(head, trim) {
  const cut = group(head);
  face(cut);
  sculpt(
    cut,
    hair,
    [
      [0.016, 0.07, 0.053, 0.105],
      [0.073, 0.154, 0.097, 0.089],
      [0.114, 0.16, 0.176, 0.009],
      [0.194, 0.177, 0.182],
      [0.258, 0.157, 0.174],
      [0.327, 0.092, 0.12],
      [0.341, 0, 0],
    ],
    28,
  );
  sculpt(
    cut,
    trim,
    [
      [0.107, 0.162, 0.186],
      [0.116, 0.171, 0.192],
      [0.174, 0.182, 0.198],
      [0.183, 0.177, 0.192],
    ],
    32,
  );
  sculpt(
    cut,
    white,
    [
      [0.121, 0.174, 0.193],
      [0.131, 0.176, 0.194],
    ],
    32,
  );
  for (let i = -1; i <= 1; i++)
    box(cut, ink, 0.014, 0.032, 0.008, 0.018 * i, 0.154, 0.198).rotation.z = -0.32;
  batch(cut);
  const crown = group(head, 0, 0.204, 0);
  for (let i = 0; i < 47; i++) {
    const a = i * 2.4,
      d = 0.044 + 0.172 * Math.sqrt(i / 47),
      y = 0.179 - (0.13 * i) / 47 + 0.039 * cos(i * 7);
    const c = i % 3 ? hair : '#29212c';
    const x = sin(a + 0.22) * d,
      z = cos(a + 0.22) * d;
    path(
      crown,
      c,
      0.032 + sin(i * 4) * 0.006,
      [
        [sin(a) * 0.07, 0, cos(a) * 0.07],
        [sin(a) * d * 0.66, y * 0.75 + 0.014, cos(a) * d * 0.66],
        [x, y, z],
      ],
      6,
    );
    orb(crown, c, 0.033, 0.032, 0.033, x, y, z);
  }
  batch(crown);
  return crown;
}
function helmet(head, { primary, trim, num }) {
  const faceGuard = group(head);
  face(faceGuard);
  const shell = mesh(
    head,
    new T.SphereGeometry(1, 64, 40),
    new T.MeshPhongMaterial({ color: primary, shininess: 62, specular: 0xa6a6bb }),
    0,
    0.112,
    0.009,
  );
  shell.scale.set(0.223, 0.232, 0.256);
  const visor = mesh(
    head,
    new T.SphereGeometry(1, 32, 16),
    new T.MeshPhongMaterial({ color: 0x0d1c37, shininess: 78, specular: 0x99efff }),
    0,
    0.072,
    -0.109,
  );
  visor.scale.set(0.213, 0.113, 0.165);
  for (let s of sides) {
    orb(faceGuard, primary, 0.052, 0.131, 0.126, 0.178 * s, 0.021, 0);
    orb(faceGuard, ink, 0.014, 0.042, 0.041, 0.222 * s, 0.015, 0.005);
    path(faceGuard, white, 0.012, [
      [s * 0.215, 0.057, -0.049],
      [s * 0.21, 0.051, -0.235],
      [s * 0.15, -0.072, -0.267],
      [0, -0.078, -0.289],
    ]);
    path(faceGuard, white, 0.011, [
      [s * 0.22, -0.019, -0.017],
      [s * 0.168, -0.1, -0.164],
      [0, -0.121, -0.254],
    ]);
    path(faceGuard, white, 0.011, [
      [s * 0.191, 0.038, -0.211],
      [s * 0.102, 0.023, -0.277],
      [0, 0.022, -0.287],
    ]);
    path(faceGuard, white, 0.009, [
      [s * 0.061, 0.023, -0.286],
      [s * 0.061, -0.073, -0.284],
      [s * 0.057, -0.119, -0.25],
    ]);
    path(
      faceGuard,
      trim,
      0.013,
      [
        [s * 0.062, -0.011, 0.219],
        [s * 0.062, 0.108, 0.258],
        [s * 0.062, 0.278, 0.168],
        [s * 0.062, 0.337, 0.002],
        [s * 0.062, 0.288, -0.145],
        [s * 0.062, 0.18, -0.224],
      ],
      24,
    );
    for (let j = 0; j < 3; j++)
      orb(faceGuard, ink, 0.012, 0.028, 0.034, s * (0.089 + 0.032 * j), 0.303 - j * 0.025, 0.063 - j * 0.007);
    for (let j = 0; j < 3; j++) {
      const y = 0.13 + j * 0.034;
      orb(faceGuard, ink, 0.019, 0.009, 0.027, s * (0.197 - j * 0.008), y, 0.121);
    }
    path(faceGuard, white, 0.008, [
      [s * 0.19, -0.008, 0.115],
      [s * 0.125, -0.051, 0.196],
      [0, -0.052, 0.22],
    ]);
    orb(faceGuard, white, 0.014, 0.014, 0.007, s * 0.122, 0.044, 0.209);
    const decal = group(head, s * 0.224, 0.133, -0.015);
    decal.rotation.y = (s * pi) / 2;
    const badge = canvas(192, 192, (q, w) => {
      polygon(q, white, [5, 36, 66, 58, 71, 33, 184, 94, 65, 155, 69, 126, 6, 160, 28, 94]);
      text(q, 'ST', 87, 97, 59, '#b20919');
    });
    panel(decal, flat(badge, { transparent: true }), 0.191, 0.191, 0, 0, 0);
  }
  box(faceGuard, white, 0.213, 0.05, 0.043, 0, 0.024, 0.237, 0.012);
  box(faceGuard, ink, 0.184, 0.025, 0.006, 0, 0.025, 0.26);
  for (const s of sides) orb(faceGuard, trim, 0.012, 0.012, 0.012, s * 0.073, 0.026, 0.261);
  batch(faceGuard);
  const plate = canvas(128, 80, (q) => text(q, num, 64, 44, 69, white));
  panel(head, flat(plate, { transparent: true }), 0.135, 0.085, 0, 0.125, 0.267);
}

function sneaker(g, kit, s) {
  const { field, trim, primary } = kit;
  const body = field ? white : primary,
    sole = field ? trim : white;
  sculpt(
    g,
    ink,
    [
      [-0.109, 0, 0, -0.062],
      [-0.107, 0.095, 0.184, -0.061],
      [-0.095, 0.103, 0.193, -0.063],
      [-0.081, 0.101, 0.189, -0.061],
    ],
    24,
  );
  sculpt(g, sole, [
    [-0.092, 0.103, 0.19, -0.061],
    [-0.075, 0.106, 0.195, -0.061],
    [-0.055, 0.104, 0.19, -0.064],
    [-0.047, 0.1, 0.184, -0.062],
  ]);
  sculpt(g, body, [
    [-0.063, 0.101, 0.185, -0.061],
    [-0.02, 0.102, 0.175, -0.057],
    [0.017, 0.097, 0.139, -0.026],
    [0.052, 0.087, 0.097, 0.01],
    [0.074, 0.08, 0.085, 0.018],
    [0.083, 0.061, 0.067, 0.017],
  ]);
  sculpt(g, trim, [
    [0.036, 0.091, 0.104, 0.006],
    [0.053, 0.09, 0.098, 0.011],
    [0.065, 0.087, 0.091, 0.014],
  ]);
  box(g, trim, 0.102, 0.055, 0.024, 0, 0.005, 0.117, 0.009);
  box(g, ink, 0.071, 0.024, 0.011, 0, 0.003, 0.13);
  for (let i = 0; i < 3; i++) {
    box(
      g,
      field ? primary : white,
      0.102,
      0.014,
      0.018,
      0,
      0.052 - i * 0.02,
      -0.082 - i * 0.031,
      0.004,
    ).rotation.y = (i % 2 ? 1 : -1) * 0.14;
  }
  for (let i = 0; i < 6; i++) {
    const z = -0.193 + i * 0.051,
      w = 0.149 + 0.023 * sin(i * 0.63);
    if (field)
      for (let k of sides) cyl(g, i % 2 ? trim : white, 0.018, 0.012, 0.025, w * k * 0.35, -0.117, z, 6);
    else box(g, i % 3 === 0 ? primary : trim, w, 0.009, 0.026, 0, -0.111, z).rotation.y = s * 0.12;
  }
  path(
    g,
    trim,
    0.011,
    [
      [s * 0.096, -0.04, -0.104],
      [s * 0.103, -0.024, -0.02],
      [s * 0.087, 0.017, 0.06],
    ],
    6,
  );
  batch(g);
}
function lowerBody(hip, s, kit) {
  const { field, primary, trim } = kit;
  const leg = group(hip, s * 0.133, 0, 0),
    thigh = group(leg),
    knee = group(leg, 0, -0.454, 0),
    shin = group(knee),
    foot = group(knee, 0, -0.455, 0);
  const tight = field ? white : s > 0 ? ink : skin;
  sculpt(thigh, tight, [
    [-0.505, 0.06, 0.07, 0],
    [-0.456, 0.084, 0.101, -0.015],
    [-0.392, 0.094, 0.11, -0.006],
    [-0.326, 0.119, 0.122],
    [-0.172, 0.134, 0.146],
    [-0.092, 0.138, 0.152],
    [0, 0.123, 0.132],
  ]);
  if (field) {
    sculpt(thigh, white, [
      [-0.404, 0.102, 0.109],
      [-0.345, 0.123, 0.141],
      [-0.251, 0.136, 0.159],
      [-0.14, 0.149, 0.166],
      [-0.056, 0.148, 0.175, 0.016],
      [0.036, 0.124, 0.138],
      [0.048, 0, 0],
    ]);
    path(thigh, primary, 0.025, [
      [s * 0.136, 0.006, 0],
      [s * 0.143, -0.166, 0.011],
      [s * 0.12, -0.319, 0.014],
      [s * 0.103, -0.387, 0.015],
    ]);
    path(thigh, trim, 0.011, [
      [s * 0.137, 0.008, 0.035],
      [s * 0.14, -0.163, 0.046],
      [s * 0.12, -0.318, 0.05],
      [s * 0.094, -0.387, 0.052],
    ]);
    sculpt(thigh, primary, [
      [-0.417, 0.106, 0.121],
      [-0.392, 0.111, 0.123],
    ]);
  } else {
    sculpt(thigh, primary, [
      [-0.361, 0.11, 0.125],
      [-0.359, 0.151, 0.164],
      [-0.332, 0.147, 0.163],
      [-0.252, 0.149, 0.163],
      [-0.192, 0.148, 0.17],
      [-0.144, 0.146, 0.166],
      [-0.071, 0.149, 0.173, 0.014],
      [0.031, 0.119, 0.145],
      [0.044, 0, 0],
    ]);
    sculpt(thigh, trim, [
      [-0.361, 0.152, 0.167],
      [-0.335, 0.152, 0.168],
    ]);
    sculpt(thigh, white, [
      [-0.334, 0.152, 0.167],
      [-0.321, 0.15, 0.166],
    ]);
    for (let i of [0, 1])
      path(thigh, i === 0 ? trim : white, i === 0 ? 0.024 : 0.009, [
        [s * 0.123, 0, i * 0.033],
        [s * 0.147, -0.115, 0.013 + i * 0.033],
        [s * 0.139, -0.237, 0.031 + i * 0.033],
        [s * 0.142, -0.343, 0.02 + i * 0.033],
      ]);
    if (s > 0) {
      sculpt(thigh, white, [
        [-0.415, 0.096, 0.107, -0.013],
        [-0.401, 0.102, 0.116, -0.012],
      ]);
    }
  }
  batch(thigh);
  orb(shin, tight, 0.088, 0.102, 0.1, 0, 0.005, -0.016);
  const sock = field ? primary : white;
  sculpt(shin, tight, [
    [-0.429, 0.06, 0.062],
    [-0.343, 0.058, 0.056, 0.012],
    [-0.253, 0.073, 0.081, 0.027],
    [-0.166, 0.089, 0.097, 0.029],
    [-0.104, 0.086, 0.087, 0.014],
    [-0.031, 0.078, 0.081],
    [0.043, 0.084, 0.092, -0.009],
  ]);
  const band = field ? -0.135 : -0.22;
  sculpt(shin, sock, [
    [-0.455, 0.059, 0.068],
    [-0.373, 0.065, 0.063, 0.006],
    [-0.326, 0.063, 0.069, 0.014],
    [-0.296, 0.072, 0.077, 0.018],
    [-0.276, 0.078, 0.084, 0.019],
    [band - 0.014, 0.09, 0.099, 0.024],
    [band, 0.09, 0.102, 0.024],
    [band + 0.005, 0.075, 0.08, 0.024],
  ]);
  sculpt(shin, trim, [
    [band - 0.046, 0.092, 0.104, 0.024],
    [band - 0.021, 0.093, 0.104, 0.024],
  ]);
  sculpt(shin, field ? white : primary, [
    [band - 0.067, 0.09, 0.101, 0.024],
    [band - 0.049, 0.091, 0.104, 0.024],
  ]);
  batch(shin);
  sneaker(foot, kit, s);
  return { leg, knee, foot };
}
function upperBody(torso, s, kit) {
  const { primary, trim, field } = kit,
    shirt = field ? primary : skin,
    gloves = field ? white : skin;
  const arm = group(torso, (field ? 0.348 : 0.299) * s, 0.55, 0),
    upper = group(arm),
    elbow = group(arm, 0, -0.353, 0),
    lower = group(elbow);
  const sleeve = !field && s < 0,
    fore = sleeve ? white : skin;
  sculpt(upper, fore, [
    [-0.38, 0.069, 0.073],
    [-0.328, 0.077, 0.078],
    [-0.271, 0.083, 0.089, 0.012],
    [-0.203, 0.097, 0.107, 0.013],
    [-0.142, 0.101, 0.109],
    [-0.086, 0.099, 0.107],
    [0.014, 0.088, 0.105],
  ]);
  orb(upper, shirt, 0.12, 0.139, 0.132, 0, -0.012, 0);
  if (field) {
    sculpt(upper, primary, [
      [-0.174, 0.103, 0.119],
      [-0.116, 0.128, 0.146],
      [-0.062, 0.144, 0.168],
      [-0.025, 0.149, 0.17],
      [0.028, 0.149, 0.172],
      [0.104, 0.118, 0.141],
      [0.142, 0.064, 0.094],
      [0.152, 0, 0],
    ]);
    sculpt(upper, white, [
      [-0.142, 0.125, 0.143],
      [-0.105, 0.137, 0.156],
    ]);
    sculpt(upper, trim, [
      [-0.093, 0.144, 0.161],
      [-0.071, 0.149, 0.17],
    ]);
    sculpt(upper, ink, [
      [-0.191, 0.11, 0.113],
      [-0.169, 0.111, 0.125],
    ]);
    sculpt(upper, white, [
      [-0.319, 0.081, 0.084, 0.009],
      [-0.293, 0.09, 0.094, 0.01],
    ]);
  } else if (sleeve) {
    sculpt(upper, primary, [
      [-0.141, 0.106, 0.114],
      [-0.102, 0.108, 0.123],
    ]);
    sculpt(upper, trim, [
      [-0.163, 0.106, 0.115],
      [-0.142, 0.106, 0.115],
    ]);
  }
  if (field) {
    for (let j = 0; j < 3; j++) box(upper, white, 0.008, 0.037, 0.01, s * 0.146, -0.002, 0.022 * j, 0.002);
  } else if (s > 0) {
    for (let j = 0; j < 3; j++)
      path(
        upper,
        '#49242b',
        0.005,
        [
          [s * 0.072, -0.095 - j * 0.035, 0.08],
          [s * 0.052, -0.154 - j * 0.035, 0.106],
          [s * 0.013, -0.118 - j * 0.035, 0.121],
        ],
        8,
      );
  }
  batch(upper);
  orb(lower, fore, 0.078, 0.08, 0.079, 0, 0, 0);
  sculpt(lower, fore, [
    [-0.308, 0.048, 0.052],
    [-0.216, 0.056, 0.061],
    [-0.141, 0.073, 0.078],
    [-0.071, 0.081, 0.086],
    [-0.015, 0.079, 0.078],
  ]);
  const band = field ? white : trim;
  sculpt(lower, band, [
    [-0.29, 0.065, 0.06],
    [-0.264, 0.064, 0.061],
    [-0.257, 0.062, 0.062],
    [-0.207, 0.07, 0.071],
  ]);
  sculpt(lower, primary, [
    [-0.242, 0.071, 0.069],
    [-0.229, 0.071, 0.071],
  ]);
  orb(lower, gloves, 0.065, 0.084, 0.044, 0, -0.339, 0);
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.03;
    const finger = orb(lower, gloves, 0.018, 0.055 - i * 0.002, 0.021, x, -0.401, -0.01);
    finger.rotation.x = field ? 0.56 : 0.32;
  }
  orb(lower, gloves, 0.029, 0.057, 0.03, -s * 0.06, -0.346, -0.029).rotation.z = -s * 0.4;
  if (field) box(lower, primary, 0.058, 0.021, 0.012, 0, -0.323, 0.043, 0.005);
  batch(lower);
  return { arm, elbow };
}
export function sportsBall(g, field) {
  const leather = canvas(1024, 512, (q, w, h) => {
    q.scale(2, 2);
    w *= 0.5;
    h *= 0.5;
    q.fillStyle = field ? '#9d3418' : '#ff630a';
    q.fillRect(0, 0, w, h);
    const gradient = q.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, '#39070080');
    gradient.addColorStop(0.46, '#ffcf960f');
    gradient.addColorStop(1, '#280d108f');
    q.fillStyle = gradient;
    q.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4)
      for (let x = (y % 8) * 0.5; x < w; x += 4) {
        q.fillStyle = '#1601083d';
        q.fillRect(x, y, 2, 2);
        q.fillStyle = '#ffecce40';
        q.fillRect(x, y + 2, 2, 1);
      }
  });
  const cover = new T.MeshPhongMaterial({ map: leather, shininess: 8, specular: 0x302024 });
  const seam = group(g);
  if (field) {
    orb(g, cover, 0.146, 0.143, 0.269, 0, 0, 0);
    for (let s of sides) {
      const hoop = ring(seam, white, 0.094, 0.01, 0, 0, 0.201 * s);
      hoop.scale.y = 0.996;
      path(seam, '#4a1f18', 0.004, [
        [0, 0.006, 0.268],
        [s * 0.087, 0.011, 0.211],
        [s * 0.146, 0.013, 0],
        [s * 0.087, 0.011, -0.211],
        [0, 0.006, -0.268],
      ]);
    }
    path(seam, '#56200e', 0.012, [
      [0, 0.126, -0.115],
      [0, 0.144, 0],
      [0, 0.126, 0.115],
    ]);
    for (let i = -4; i <= 4; i++) box(seam, white, 0.059, 0.012, 0.011, 0, 0.149 - 0.0008 * i * i, i * 0.021);
  } else {
    orb(g, cover, 0.178, 0.178, 0.178, 0, 0, 0);
    for (let i = 0; i < 2; i++) ring(seam, '#341714', 0.178, 0.005, 0, 0, 0).rotation.y = (i * pi) / 2;
    for (let s of sides) {
      const pts = [];
      for (let i = 0; i <= 32; i++) {
        const a = (i * tau) / 32,
          b = s * (0.48 + 0.227 * cos(2 * a));
        pts.push([0.178 * cos(a) * cos(b), 0.178 * sin(b), 0.178 * sin(a) * cos(b)]);
      }
      path(seam, '#341714', 0.005, pts, 32);
    }
  }
  batch(seam);
}

function powers(root, torso) {
  // Split the shield into orbiting rails. Keep the athlete's silhouette
  // and the lane immediately ahead completely visible.
  const shell = group(root);
  const rails = [];
  const glow = new T.MeshBasicMaterial({
    color: '#2ddfff',
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  for (let j = 0; j < 3; j++) {
    const arc = group(shell);
    mesh(arc, new T.TorusGeometry(0.66, 0.019, 6, 23, 1.53), glow, 0, 0, 0);
    mesh(arc, new T.TorusGeometry(0.63, 0.008, 5, 16, 1.28), '!#e5ffff', 0, 0, 0);
    orb(arc, '!#d3ffff', 0.033, 0.033, 0.033, 0.66, 0, 0);
    rails.push(arc);
  }
  const wingL = group(torso, -0.14, 0.48, 0.169),
    wingR = group(torso, 0.14, 0.48, 0.169);
  for (const s of sides) {
    const wing = s < 0 ? wingL : wingR;
    for (let i = 0; i < 6; i++) {
      const length = 1.73 - i * 0.192,
        angle = 0.46 - i * 0.181;
      const blade = group(wing, 0.08 * s, 0.006, i * 0.03);
      blade.rotation.z = s * (angle - pi / 2);
      sculpt(
        blade,
        i % 2 ? '!#ffce22' : '!#ffef70',
        [
          [0, 0.047, 0.04],
          [0.25, 0.12, 0.064],
          [length * 0.66, 0.102, 0.033, 0, s * 0.043],
          [length, 0, 0, 0, -s * 0.088],
        ],
        8,
      );
      path(
        blade,
        '!#fffde0',
        0.013,
        [
          [0, 0.06, 0.042],
          [0.045 * s, length * 0.5, 0.055],
          [-s * 0.088, length, 0.009],
        ],
        5,
      );
    }
    batch(wing);
  }
  const speed = group(root);
  const stream = flat(
    canvas(64, 256, (q, w, h) => {
      const gr = q.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#fff8c2');
      gr.addColorStop(0.23, '#ffb317cc');
      gr.addColorStop(1, '#ff570000');
      q.fillStyle = gr;
      q.fillRect(0, 0, w, h);
    }),
    { transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending },
  );
  const ribbons = [];
  for (let i = 0; i < 6; i++) {
    const s = i % 2 ? 1 : -1,
      j = i >> 1;
    const line = panel(speed, stream, 0.043 + 0.03 * j, 1, 0, 0, 0);
    line.rotation.set(-1.42, 0, -s * 0.12);
    ribbons.push({ line, s, j });
  }
  const magnet = group(root);
  for (const s of sides) {
    const arc = mesh(magnet, new T.TorusGeometry(0.84, 0.013, 6, 21, 2.18), '!#ff74ae', 0, 0, 0);
    arc.rotation.set(pi / 2, 0, pi * s * 0.5);
  }
  return (r, slide, fly) => {
    const p = r.powers,
      t = r.t;
    shell.visible = !!p.shield && !r.launch && (!r.lastPlay || r.t - r.lastPlay.t > 0.48) && !p.flight;
    if (shell.visible) {
      shell.rotation.y = t * 2.46;
      shell.position.y = 0.112 + 0.041 * sin(7 * t) - Math.max(0, r.y - (r.ground || 0));
      for (let j = 0; j < 3; j++) rails[j].rotation.set(pi / 2 + 0.065 * sin(t * 3.4), 0, (2 * pi * j) / 3);
      glow.opacity = 0.66 + 0.15 * cos(t * 6);
    }
    wingL.visible = wingR.visible = fly > 0.08;
    if (wingL.visible) {
      const pitch = 0.165 + 0.42 * sin(9 * t);
      wingR.rotation.y = -pitch;
      wingL.rotation.y = pitch;
      wingR.scale.setScalar(fly);
      wingL.scale.setScalar(fly);
    }
    magnet.visible = !!p.magnet;
    if (magnet.visible) {
      magnet.rotation.y = t * 3;
      magnet.rotation.z = 0.27 * cos(t * 3);
      magnet.position.y = 0.72 + 0.15 * sin(t * 4) - slide * 0.32;
    }
    speed.visible = !!p.rush;
    if (speed.visible)
      for (const { s, line, j } of ribbons) {
        const k = sin(31 * t + j * 7 + s);
        line.scale.y = 1.18 + j * 0.28 + k * 0.34;
        line.position.set(
          s * (0.36 + 0.075 * j) + 0.04 * k,
          0.15 + j * 0.49 + 0.055 * k - slide * 0.41 * j,
          line.scale.y * 0.5 + 0.084,
        );
      }
  };
}

// Contact, drive, toe-off, recovery and knee lift. Pitch angles are relative
// to the parent bone except for the shoe, specified in ground space.
const strideKeys = [
  [0.58, -0.44, 0.041],
  [0.253, -0.568, 0.005],
  [-0.241, -0.39, -0.525],
  [-0.555, -0.947, -1.13],
  [-0.333, -1.786, -1.23],
  [0.522, -2.08, -0.975],
  [1.17, -1.71, -0.418],
  [1.068, -0.889, -0.04],
];
function gait(cycle, key) {
  const n = (cycle - Math.floor(cycle)) * 8,
    i = Math.floor(n),
    u = n - i;
  const a = strideKeys[(i + 7) % 8][key],
    b = strideKeys[i % 8][key],
    c = strideKeys[(i + 1) % 8][key],
    d = strideKeys[(i + 2) % 8][key];
  return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
}
export function athlete(scene, mode, kitIndex) {
  const field = !!mode,
    swatch = kits[kitIndex] || kits[0],
    primary = swatch[2 + 2 * mode],
    trim = swatch[3 + 2 * mode];
  const kit = { field, primary, trim, light: new T.Color(primary).g > 0.44, num: field ? '12' : '8' };
  const root = group(scene),
    pivot = group(root),
    hip = group(pivot),
    torso = group(hip),
    head = group(torso, 0, 0.806, -0.019);
  const waist = group(hip);
  sculpt(waist, field ? white : primary, [
    [-0.193, 0, 0],
    [-0.168, 0.156, 0.124],
    [-0.128, 0.229, 0.175, 0.006],
    [-0.052, 0.254, 0.181, 0.014],
    [0.013, 0.245, 0.16],
    [0.04, 0.206, 0.143],
    [0.071, 0.141, 0.094],
    [0.082, 0, 0],
  ]);
  sculpt(waist, field ? ink : trim, [
    [-0.053, 0.256, 0.19, 0.015],
    [-0.019, 0.254, 0.186, 0.014],
    [0.004, 0.249, 0.177, 0.005],
  ]);
  batch(waist);
  jersey(torso, kit);
  const crown = field ? null : locks(head, trim);
  if (field) helmet(head, kit);
  const limbs = sides.map((s) => ({ s, ...lowerBody(hip, s, kit), ...upperBody(torso, s, kit) }));
  const hand = limbs[field ? 0 : 1].elbow;
  const ball = group(field ? hand : pivot);
  sportsBall(ball, field);
  if (field) {
    // Anchor the football against the inside of the forearm through every pose.
    ball.position.set(0.051, -0.175, -0.13);
    ball.rotation.set(pi / 2, -0.04, -0.1);
  }
  const fx = powers(root, torso);
  const trace = flightPath(scene, field);
  const passBall = group(scene);
  sportsBall(passBall, field);
  passBall.visible = false;
  const releasePoint = new T.Vector3();
  const flightBall = field ? null : group(scene);
  if (flightBall) {
    sportsBall(flightBall, false);
    ring(flightBall, '!#fff0a2', 0.21, 0.012, 0, 0, 0);
  }
  const worldBall = new T.Vector3(),
    backward = new T.Quaternion();
  const target = new T.Vector3(),
    oldGrip = new T.Vector3();
  const grip = (side, out) => {
    out.set(0, -0.534, -0.012);
    for (let part = limbs[side === 1 ? 1 : 0].elbow; part !== pivot; part = part.parent)
      out.applyQuaternion(part.quaternion).add(part.position);
  };
  let lastT = 0,
    flight = 0,
    previousHeight = 0,
    landed = -1,
    prevDouble = false,
    doubleStart = -1;
  const shadowBones = [
    hip,
    group(torso, 0, 0.55, 0),
    head,
    ...limbs.flatMap((l) => [l.knee, l.foot]),
    ...limbs.map((l) => l.elbow),
    ball,
    ball,
  ];
  return {
    root,
    shadowBones,
    pose(r, impact = 0) {
      shadowBones[9] = shadowBones[10] = r.shot && flightBall ? flightBall : ball;
      const t = r.t,
        dt = t - lastT;
      if (dt <= 0 || dt > 0.25) {
        if (!t || dt < 0) {
          landed = doubleStart = -1;
          previousHeight = flight = 0;
          prevDouble = false;
        }
      }
      lastT = t;
      const low = r.slidePose || 0,
        duck = unit(r.duckPose || 0) * low,
        slide = low - duck,
        lean = r.lean || 0;
      // Impact runs independently of the simulation while the score is frozen.
      const hit = r.dead ? smooth(impact) : 0,
        recoil = sin(pi * hit),
        brace = (hit + 0.25 * recoil) * (1 - low);
      const elevation = Math.max(0, r.y - (r.ground || 0));
      const play = playPose(r);
      const air = Math.max(smooth(elevation / 0.79), play?.drive || 0),
        rush = r.powers.rush ? 1 : 0;
      flight = r.replay
        ? Number(!!r.powers.flight)
        : mix(flight, r.powers.flight ? 1 : 0, 1 - Math.exp(-Math.max(0, dt) * 14));
      const fly = air * flight;
      if (elevation < 0.005 && previousHeight > 0.005) landed = t;
      previousHeight = elevation;
      const weight = sin(pi * unit((t - landed) / 0.15)) * (1 - slide);
      if (r.jumps === 2 && (!prevDouble || r.replay)) doubleStart = t - (r.jumpAge || 0);
      prevDouble = r.jumps === 2;
      const twirl = smooth((t - doubleStart) / 0.5),
        curl = sin(pi * twirl) * air;
      const spin = r.jumps === 2 ? tau * twirl : 0;
      const trick = play?.u || 0,
        pose = play?.drive || 0;
      const dunk = field ? 0 : pose,
        dive = field ? pose : 0;
      // A planted foot precedes the outside shoulder. Ball hand is replay state.
      const age = unit((t - r.plantAt) / 0.29),
        cut = sin(pi * age) * (1 - low) * (1 - air),
        side = r.plant || 0;
      const swap = !field && r.fromHand !== r.dribble;
      const cross = swap ? sin(pi * age) : 0;
      const truck = field
        ? smooth(Math.min((2.35 - r.blitz) / 0.17, r.blitz / 0.21)) * (1 - low) * (1 - air)
        : 0;
      const throwing = r.shot
        ? smooth((t - r.shot.start) / 0.13) * smooth((r.shot.span + 0.32 - (t - r.shot.start)) / 0.23)
        : 0;
      const wind = r.pass ? t - r.pass.start : 0;
      const toss = r.pass ? smooth(wind / 0.129) * (1 - smooth((wind - 0.235) / 0.22)) : 0;
      const thrown = smooth((wind - 0.111) / 0.103);
      const reachUp = dunk * sin(trick * pi);
      const airborne = unit(fly + dive);
      const cycle = field ? t * 1.83 + r.distance * 0.024 : t * 1.96 + r.distance * 0.015,
        phase = cycle * tau;
      const drive = cos(phase + 0.73),
        run = (1 - air) * (1 - low);
      root.position.set(r.x, r.y, 0.46 * hit + 0.08 * recoil);
      pivot.rotation.set(
        0,
        spin - lean * 0.294 + 0.28 * slide + 0.051 * dunk * r.dribble - 0.13 * dive - 0.65 * hit,
        0.029 * run * drive,
        'YXZ',
      );
      hip.rotation.y = drive * 0.114 * run - 0.19 * cut * side;
      const toe = 0.111 + (field ? 0.016 : 0);
      const duckHeight = 0.586 - 0.025 * cos(2 * phase);
      let support = 0,
        clearance = 0;
      for (const { s, leg, knee, foot, arm, elbow } of limbs) {
        const u = cycle + (s < 0 ? 0.5 : 0),
          lead = s === 1;
        const kneeUp = lead ? 1.46 : 0.024;
        const runPitch = gait(u, 0),
          runKnee = gait(u, 1),
          runFoot = gait(u, 2);
        const angle = runPitch + runKnee;
        // Raise the pelvis enough to keep the loaded sole clear of the court.
        const sole = toe * cos(runFoot) + Math.max(-0.223 * sin(runFoot), 0.095 * sin(runFoot));
        support = Math.max(support, 0.454 * cos(runPitch) + 0.455 * cos(angle) + sole);
        let thigh = mix(runPitch, kneeUp + curl * (lead ? 0.35 : 1.19), air);
        thigh = mix(thigh, -0.855 + 0.136 * s - 0.39 * dive, airborne);
        thigh = mix(thigh, lead ? 1.49 : 2.18, slide);
        thigh += weight * 0.17;
        let bend = mix(runKnee, lead ? -1.17 : -1.6, air);
        bend = mix(bend, -0.316 + 0.19 * s, airborne);
        bend = mix(bend, lead ? -0.054 : -1.29, slide) - 0.34 * weight;
        let shoe = mix(mix(runFoot, -0.68 - airborne * 0.54, air), -0.12, slide);
        if (duck) {
          // Solve both knees against a shortened stride under low gates.
          const footPhase = u - Math.floor(u);
          const lift = sin(pi * unit((footPhase - 0.39) / 0.61));
          const reach = 0.357 * cos(tau * (footPhase + 0.06)),
            drop = duckHeight - toe - 0.172 * lift * lift;
          const kneeAngle = Math.acos(unit(Math.hypot(reach, drop) / 0.909));
          thigh = mix(thigh, Math.atan2(reach, drop) + kneeAngle, duck);
          bend = mix(bend, -2 * kneeAngle, duck);
          shoe = mix(shoe, -0.37 * lift, duck);
        }
        thigh = mix(thigh, lead ? 0.63 + 0.69 * recoil : 0.174, brace);
        bend = mix(bend, lead ? -0.815 : -0.675, brace);
        shoe = mix(shoe, lead ? 0.228 : -0.155, brace);
        const heel = toe * cos(shoe) + Math.max(-0.223 * sin(shoe), 0.095 * sin(shoe));
        clearance = Math.max(clearance, 0.454 * cos(thigh) + 0.455 * cos(thigh + bend) + heel);
        leg.rotation.set(thigh, 0.04 * s, s * (0.074 + 0.15 * slide + 0.065 * air), 'ZXY');
        leg.rotation.z += cut * (s === side ? 0.22 : 0.32) * side;
        knee.rotation.x = bend;
        foot.rotation.x = shoe - thigh - bend;
        const carry = field ? !lead : s === r.dribble;
        let swing = (-s * drive * 0.875 - 0.297) * (1 - air) + air * (lead ? 1.54 : -0.883);
        let flex = 1.33 + 0.186 * drive * s - 0.49 * air;
        let spread = 0.147 + 0.18 * air + 0.33 * slide;
        if (carry) {
          if (field) {
            swing = -0.365 + 0.105 * drive * run;
            flex = 1.91;
            spread = 0.229;
            swing = mix(swing, 2.93, dive);
            flex = mix(flex, 0.24, dive);
            spread = mix(spread, -0.291, dive);
          } else {
            // Wrist pushes down just before release, then meets the ball on its rise.
            const reach = 0.5 + 0.5 * cos(phase);
            swing = mix(-0.612 + 0.465 * reach, 0.992, air);
            flex = mix(1.55 - 0.847 * reach, 1.025, air);
            spread = 0.435;
            swing = mix(swing, 2.765, dunk);
            flex = mix(flex, 0.181, dunk);
            spread = mix(spread, -0.404, dunk);
          }
        } else {
          swing = mix(swing, 2.948, airborne);
          flex = mix(flex, 0.135, airborne);
          swing = mix(swing, -0.57, slide);
          flex = mix(flex, 0.58, slide);
          spread += 0.21 * curl + 0.41 * dunk;
          spread = mix(spread, -0.424, dive);
        }
        if (carry) {
          swing = mix(swing, 0.515, slide);
          flex = mix(flex, 1.33, slide);
        }
        swing = mix(swing, carry ? 1.004 : 0.272 - s * drive * 0.56, duck);
        flex = mix(flex, carry ? 1.515 : 1.176, duck);
        spread = mix(spread, carry ? 0.198 : 0.474, duck);
        swing = mix(swing, carry && field ? -0.34 : 0.68 + recoil * 0.356, brace);
        flex = mix(flex, carry && field ? 1.85 : 1.159, brace);
        spread = mix(spread, carry && field ? 0.236 : 0.638 + s * 0.25, brace);
        if (field && !carry) {
          swing = mix(swing, 1.65, cut);
          flex = mix(flex, 0.27, cut);
          spread += cut * 0.52;
        } else if (!field) {
          swing = mix(swing, 0.32, cross);
          flex = mix(flex, 0.64, cross);
          spread = mix(spread, 0.075, cross) + reachUp * (carry ? 0.31 : 0.48);
          if (carry) swing -= dunk * (1 - smooth(trick * 2.3)) * 0.89;
        }
        if (!field && carry && throwing) {
          swing = mix(swing, 2.31, throwing);
          flex = mix(flex, 0.31, throwing);
          spread = mix(spread, 0.07, throwing);
        }
        if (truck) {
          swing = mix(swing, carry ? -0.18 : 1.62, truck);
          flex = mix(flex, carry ? 2.07 : 0.57, truck);
          spread = mix(spread, 0.21, truck);
        }
        if (toss && carry) {
          swing = mix(swing, field ? mix(0.78, 2.04, thrown) : mix(1.442, 2.36, thrown), toss);
          flex = mix(flex, field ? mix(1.95, 0.038, thrown) : mix(1.58, 0.192, thrown), toss);
          spread = mix(spread, field ? 0.31 : 0.06, toss);
        }
        if (toss && !carry) {
          swing = mix(swing, field ? 1.68 : 1.57, toss);
          flex = mix(flex, field ? 0.3 : 1.18, toss);
          spread = mix(spread, field ? 0.37 : 0.04, toss);
        }
        arm.rotation.set(swing, 0, s * spread, 'ZXY');
        elbow.rotation.x = flex;
      }
      const height = Math.max(support, 0.966 - 0.048 * cos(2 * phase)) - 0.032 * weight;
      const pelvic = mix(height, 1.036, air) * (1 - low) + 0.258 * slide + duckHeight * duck - 0.136 * brace;
      hip.position.set(-drive * 0.027 * run, Math.max(clearance, pelvic), 0);
      hip.position.y -= 0.092 * cut + 0.47 * dive;
      hip.position.x += 0.059 * cut * side;
      const tilt = -0.245 - 0.135 * rush - 0.107 * weight + 0.062 * cos(2 * phase) * run;
      const pitch =
        (tilt - 0.94 * airborne - 0.068 * dive - 0.13 * curl + 0.232 * dunk) * (1 - low) +
        1.124 * slide -
        1.323 * duck;
      torso.rotation.set(
        pitch,
        -drive * 0.267 * run - 0.13 * slide,
        -lean * 0.249 - 0.12 * slide - 1.32 * slide * duck,
        'YXZ',
      );
      torso.rotation.y += side * cut * (field ? 0.4 : -0.32) + dunk * (r.dribble < 0 ? 0.025 : 0);
      torso.rotation.z -= side * cut * 0.107;
      torso.rotation.x -= 0.117 * cut + 0.39 * truck;
      torso.rotation.y += 0.39 * truck;
      torso.rotation.z -= 0.16 * truck;
      hip.position.y -= 0.035 * truck;
      head.rotation.set(
        0.212 - 0.492 * slide + 0.69 * airborne - 0.117 * dunk + 0.684 * duck,
        0.139 * drive * run - lean * 0.18,
        lean * 0.117,
      );
      if (toss) {
        torso.rotation.y +=
          toss * ((field ? -0.67 : 0.12) * (1 - thrown) + (field ? 0.42 : 0) * thrown - 0.25 * r.pass.side);
        torso.rotation.x += toss * (field ? 0.25 : 0.16);
        head.rotation.x -= toss * 0.21;
        head.rotation.y -= toss * 0.24 * r.pass.side;
      }
      torso.rotation.x += 0.534 * brace + 0.355 * recoil * (1 - low);
      torso.rotation.z += 0.26 * brace;
      head.rotation.x -= 0.506 * brace;
      if (crown) crown.rotation.set(0.104 * run * sin(2 * phase) + 0.07 * weight, 0, 0.14 * lean);
      if (!field) {
        // Transform the grip into pivot space, so jump, cut and spin keep contact.
        grip(r.dribble, target);
        if (swap && age < 1) {
          grip(r.fromHand, oldGrip);
          target.lerp(oldGrip, 1 - smooth(age));
          target.z -= cross * 0.31;
        }
        const bounce = 1 - (1 - Math.abs(sin(0.5 * phase))) ** 2;
        const ground = run * unit(1 - Math.abs(lean) * 0.56) * (1 - brace) * (1 - toss);
        ball.position.copy(target);
        ball.position.y = mix(target.y, 0.18 + (target.y - 0.18) * bounce, ground);
        ball.position.z -= 0.219 * ground * (1 - bounce);
        ball.position.x += r.dribble * 0.063 * ground * (1 - bounce);
        ball.position.y = mix(ball.position.y, 0.18, cross * run);
        ball.rotation.set(-t * 6.4, 0.06 * sin(phase), 0.365);
        if (play && !r.shot && play.close > 0.02) {
          const { after, u, play: o, close, hand } = play;
          const reach = smooth((u - 0.69) / 0.3) * close;
          if (reach > 0) {
            // Keep the seam centre aligned to the hoop through contact. Release,
            // clear the white mesh, hit the floor, then meet the outside hand.
            const returned = smooth((after - 0.126) / 0.34);
            const drop = smooth(after / 0.337),
              z = Math.min(1.62, after * r.speed);
            const y = 0.178 + (o.y - 0.178) * (1 - drop) + 0.37 * Math.max(0, 1 - after / 0.068) * (1 - u);
            worldBall.set(o.x + hand * rimOffset - r.x, y - r.y, z - rimDepth);
            worldBall.applyQuaternion(backward.copy(pivot.quaternion).invert());
            ball.position.lerp(worldBall, reach * (1 - returned));
            ball.rotation.x -= after * 11;
          }
        }
        ball.visible = !r.shot;
        flightBall.visible = !!r.shot;
        if (r.shot) {
          const { x, y, at, start, span } = r.shot,
            elapsed = t - start;
          const u = unit(elapsed <= span ? elapsed / span : 1 - (elapsed - span) / 0.32);
          ball.getWorldPosition(worldBall);
          flightBall.position.set(
            mix(worldBall.x, x, u),
            mix(worldBall.y, y, u) + sin(pi * u) * 1.67,
            mix(worldBall.z, r.distance - at, u),
          );
          flightBall.rotation.set(-t * 21, t * 8, 0);
          flightBall.scale.setScalar(1 + u * 0.88);
        }
      }
      passBall.visible = false;
      if (field) {
        ball.visible = true;
        ball.position.set(0.051, -0.175 - 0.154 * toss, -0.13);
      }
      if (r.pass) {
        const p = r.pass,
          release = p.start + 0.165,
          after = t - p.hit;
        const u = unit((t - release) / (p.hit - release));
        const fade = field ? 0.05 : 0.267;
        if (t >= release) {
          ball.visible = after > 0.27;
          if (ball.visible) ball.scale.setScalar(smooth((after - 0.27) / 0.131));
          if (after < fade) {
            passBall.visible = true;
            ball.getWorldPosition(worldBall);
            releasePoint.set(
              p.from + (field ? -0.39 : 0.12),
              field ? 1.82 : 2.81,
              r.distance - (p.release ?? r.distance + 0.25),
            );
            worldBall.lerp(releasePoint, smooth(u / 0.24));
            const lift = 4 * u * (1 - u) * (field ? 0.65 : 1.23);
            const down = Math.max(0, after);
            const drift = field ? 5.4 * down : 0;
            passBall.position.set(
              mix(worldBall.x, p.x, u),
              mix(worldBall.y, p.y, u) + lift - (field ? 0 : down * 6.1),
              mix(worldBall.z, r.distance - p.at - drift, u),
            );
            if (field) passBall.rotation.set(0.3 * (1 - 2 * u), -0.35 * p.side, wind * 24);
            else passBall.rotation.set(wind * 12, 0, 0.19);
            passBall.scale.setScalar(field ? 1 : 1 - smooth((after - 0.158) / 0.109));
          }
        }
      } else ball.scale.setScalar(1);
      trace(r, passBall.visible ? releasePoint : null, passBall.position);
      fx(r, low, flight);
    },
  };
}
