import * as T from './engine.js';
import { group, box, cyl, bar, orb, mesh, path, shade, panel, canvas, flat, batch, pi } from './art.js';

// The player approaches from +Z. One batch per material, with no per-instance
// canvas work or scene graph traversal. Routes and hit tests live in Run.
const navy = '#142239',
  rubber = '#101522',
  steel = '#8295aa',
  silver = '#c1d2de';
const white = '!#fffce7',
  gold = '!#ffcd34',
  scarlet = '#cc1234',
  red = '#ec1538';
const blue = '#127ddd',
  cyan = '!#55eaff',
  orange = '#ff6510';
const both = [-1, 1];

// One small custom skin per prop. The edge darkening, thread and surface
// relief follow the UVs of each rounded foam panel, including its side faces.
function covering(color, style = 'pad') {
  const rigid = style === 'shell',
    rubber = style === 'rubber';
  const map = canvas(512, 384, (q, w, h) => {
    let seed = 76401;
    const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const base = q.createLinearGradient(0, 0, 0, h);
    for (const [t, c] of [
      [0, '#c2c1c6'],
      [0.16, '#fafafa'],
      [0.38, '#f2edeb'],
      [0.81, '#e4e0dd'],
      [1, '#b8adac'],
    ])
      base.addColorStop(t, c);
    q.fillStyle = base;
    q.fillRect(0, 0, w, h);
    const light = q.createLinearGradient(0, 0, w, 32);
    light.addColorStop(0, '#150b2140');
    light.addColorStop(0.17, '#fffffa15');
    light.addColorStop(0.34, '#fffffa39');
    light.addColorStop(0.6, '#fffffa02');
    light.addColorStop(1, '#210f293d');
    q.fillStyle = light;
    q.fillRect(0, 0, w, h);
    for (let i = 0; i < 12000; i++) {
      const x = rand() * w,
        y = rand() * h;
      q.fillStyle = '#21172414';
      q.fillRect(x, y, 3, 2);
      q.fillStyle = '#fff9dd30';
      q.fillRect(x, y + 2, 2, 1);
    }
    if (rigid) {
      for (let i = 0; i < 6; i++) {
        const x = 40 + i * 82;
        q.fillStyle = '#20111a27';
        q.fillRect(x, 42, 22, 294);
        q.fillStyle = '#fff3cc57';
        q.fillRect(x + 5, 46, 18, 286);
        q.fillStyle = '#eadfc9';
        q.fillRect(x + 10, 49, 12, 276);
      }
      for (let i = 0; i < 46; i++) {
        q.fillStyle = '#fffafa81';
        q.fillRect(rand() * w, rand() * h, rand() * 31, 1.2);
      }
    } else if (rubber) {
      for (let y = 6; y < h; y += 8)
        for (let x = 4; x < w; x += 16) {
          q.fillStyle = '#30322643';
          q.fillRect(x + (y % 16 < 8 ? 8 : 0), y, 10, 4);
          q.fillStyle = '#ffffff82';
          q.fillRect(x + (y % 16 < 8 ? 8 : 0), y + 4, 10, 1);
        }
    } else {
      for (const inset of [28, 37]) {
        q.beginPath();
        q.roundRect(inset, inset, w - inset * 2, h - inset * 2, 22);
        q.strokeStyle = '#2b21334a';
        q.lineWidth = 4;
        q.stroke();
        q.setLineDash([6, 6]);
        q.strokeStyle = '#fafafb';
        q.lineWidth = 2;
        q.stroke();
        q.setLineDash([]);
      }
      for (let i = 0; i < 16; i++) {
        const x = 57 + i * 26;
        q.fillStyle = '#5d405029';
        q.fillRect(x, 47, 8, 3);
        q.fillRect(x, h - 51, 8, 3);
      }
    }
  });
  return new T.MeshPhongMaterial({
    map,
    color,
    shininess: rigid ? 42 : 19,
    specular: rigid ? 0x3a3423 : 0x342a37,
    bumpMap: map,
    bumpScale: rigid ? 0.008 : 0.004,
  });
}
function frontDisk(g, c, x, y, z, r, h = 0.03) {
  const disk = cyl(g, c, r, r, h, x, y, z, 12);
  disk.rotation.x = pi / 2;
  return disk;
}
// Sewn or painted directional marks with a dark keyline, attached to the pad.
function mark(g, type, y, z, w, h) {
  const map = canvas(384, 320, (q, W, H) => {
    q.lineJoin = 'round';
    q.lineCap = 'butt';
    q.translate(W / 2, H / 2);
    q.beginPath();
    if (type === 'wall') {
      q.moveTo(-102, -109);
      q.lineTo(102, 109);
      q.moveTo(102, -109);
      q.lineTo(-102, 109);
    } else {
      if (type === 'slide') q.scale(1, -1);
      for (const off of type === 'vault' ? [-65, 65] : [0]) {
        const a = type === 'vault' ? 45 : 84;
        q.moveTo(-143, off + a);
        q.lineTo(0, off - a);
        q.lineTo(143, off + a);
      }
    }
    const line = type === 'vault' ? 48 : 81;
    q.lineWidth = line + 24;
    q.strokeStyle = type === 'vault' ? '#ffe97f' : '#121b34c9';
    q.stroke();
    q.lineWidth = line;
    q.strokeStyle = type === 'vault' ? navy : '#fffef2';
    q.stroke();
    q.setLineDash([7, 4]);
    q.lineWidth = 2;
    q.strokeStyle = type === 'vault' ? '#ebce8052' : '#98897364';
    q.stroke();
  });
  const decal = flat(map, { alphaTest: 0.42 });
  panel(g, decal, w, h, 0, y, z);
}

function stepBag(g) {
  // Soft ribbed wedge with contrasting webbing straps, carry grips and piping.
  box(g, '#ac3213', 2.24, 0.21, 1.12, 0, 0.125, 0, 0.085);
  const bag = box(g, covering(orange), 2.21, 0.86, 1.14, 0, 0.497, 0, 0.18);
  const geo = (bag.geometry = bag.geometry.clone());
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / 0.86 + 0.5;
    p.setZ(i, p.getZ(i) * (1 - 0.27 * t));
  }
  geo.computeVertexNormals();
  for (const s of both) {
    for (let j = 0; j < 5; j++) box(g, '#b13e0d', 0.033, 0.01, 0.398, s * (0.147 + j * 0.097), 0.929, 0.004);
    for (const z of [-0.34, 0.34]) {
      bar(g, '#92300e', 0.028, [s * 0.945, 0.855, z], [s * 0.945, 0.27, z * 1.47]);
      bar(g, '!#ffbc52', 0.014, [s * 0.97, 0.855, z], [s * 0.97, 0.27, z * 1.47]);
    }
    const x = 0.73 * s;
    box(g, navy, 0.16, 0.62, 0.048, x, 0.498, 0.503, 0.015).rotation.x = -0.175;
    box(g, navy, 0.16, 0.06, 0.704, x, 0.915, 0, 0.028);
    for (const j of both) {
      box(g, '!#ffb340', 0.014, 0.59, 0.024, x + j * 0.055, 0.498, 0.532).rotation.x = -0.175;
      box(g, '#ed4f07', 0.036, 0.022, 0.62, s * (0.416 + j * 0.086), 0.919, 0);
    }
    path(
      g,
      rubber,
      0.038,
      [
        [x, 0.73, 0.48],
        [x, 0.825, 0.46],
        [x, 0.91, 0.37],
        [x, 0.923, 0.31],
      ],
      5,
    );
    bar(g, '#ffcca2', 0.013, [s * 0.855, 0.156, 0.573], [s * 0.23, 0.156, 0.573]);
  }
  const logo = group(g, 0, 0.515, 0.532);
  logo.rotation.x = -0.175;
  mark(logo, 'jump', 0, 0, 1.02, 0.59);
}

function chute(g) {
  // Padded crosspiece and a stretched training canopy, supported by two
  // open aluminum skids. The opening is 1.31 high across the playable gap.
  for (const s of both) {
    const x = s * 1.023;
    box(g, navy, 0.196, 0.106, 1.65, x, 0.073, -0.25, 0.04);
    for (const z of [-0.98, 0.46]) {
      box(g, rubber, 0.212, 0.086, 0.18, x, 0.061, z, 0.026);
      cyl(g, steel, 0.051, 0.065, 1.97, x, 1, z, 10);
      cyl(g, blue, 0.092, 0.092, 1.12, x, 0.71, z, 10);
      for (const y of [0.19, 0.97, 1.19]) cyl(g, y === 0.97 ? cyan : navy, 0.094, 0.094, 0.067, x, y, z, 10);
    }
    bar(g, silver, 0.041, [x, 0.22, -0.9], [x, 1.39, 0.41]);
    box(g, blue, 0.16, 0.142, 1.63, x, 2.53, -0.26, 0.042);
  }
  box(g, '#0c447a', 2.236, 0.18, 1.64, 0, 2.518, -0.26, 0.055);
  box(g, covering('#229bff'), 2.213, 1.265, 0.37, 0, 1.98, 0.36, 0.126);
  const net = flat(
    canvas(512, 256, (q, w, h) => {
      q.fillStyle = '#0a67ad';
      q.fillRect(0, 0, w, h);
      q.strokeStyle = '#2087bd';
      q.lineWidth = 3;
      for (let k = -h; k < w + h; k += 17) {
        q.beginPath();
        q.moveTo(k, 0);
        q.lineTo(k + h, h);
        q.stroke();
        q.beginPath();
        q.moveTo(k, 0);
        q.lineTo(k - h, h);
        q.stroke();
      }
      for (let i = 0; i < 5; i++) {
        q.fillStyle = '#1a5594';
        q.fillRect(i * 125, 0, 12, h);
        q.fillStyle = '#4097d3';
        q.fillRect(i * 125, 0, 2, h);
      }
    }),
  );
  panel(g, net, 1.88, 1.22, 0, 2.613, -0.28).rotation.x = -pi / 2;
  box(g, cyan, 2.16, 0.062, 0.274, 0, 1.344, 0.358, 0.025);
  box(g, '#6accff', 1.96, 0.038, 0.028, 0, 2.509, 0.528);
  for (const s of both) {
    box(g, '#12497b', 0.17, 1.1, 0.03, 0.848 * s, 1.99, 0.54, 0.012);
    for (const j of [-1, 0, 1])
      box(g, white, 0.13, 0.042, 0.022, 0.848 * s, 1.98 + j * 0.121, 0.559).rotation.z = -s * 0.3;
    frontDisk(g, silver, 0.848 * s, 2.41, 0.563, 0.044);
    frontDisk(g, silver, 0.848 * s, 1.55, 0.563, 0.044);
    box(g, cyan, 0.047, 0.01, 1.78, 0.834 * s, 0.018, -0.14);
  }
  mark(g, 'slide', 1.977, 0.555, 1.26, 0.96);
}

function trunks(g) {
  // Two molded waterproof cases stacked on a rolling road cart.
  const shell = covering('#ffbf14', 'shell');
  box(g, navy, 2.15, 0.15, 1.41, 0, 0.326, 0, 0.05);
  for (const s of both)
    for (const z of [-0.53, 0.53]) {
      const x = 0.83 * s;
      frontDisk(g, rubber, x, 0.167, z, 0.164, 0.145);
      frontDisk(g, steel, x, 0.167, z + 0.079, 0.086);
      frontDisk(g, navy, x, 0.167, z + 0.102, 0.036);
      box(g, steel, 0.27, 0.087, 0.21, x, 0.303, z, 0.026);
    }
  for (let i = 0; i < 2; i++) {
    const y = 0.395 + i * 0.925;
    box(g, shell, 2.12, 0.876, 1.356, 0, y + 0.45, 0, 0.093);
    box(g, '#543a21', 2.16, 0.058, 1.38, 0, y + 0.665, 0, 0.021);
    box(g, '#ffc325', 2.195, 0.205, 1.462, 0, y + 0.789, 0, 0.047);
    for (const s of both) {
      const x = s * 0.8;
      box(g, navy, 0.19, 0.26, 0.083, x, y + 0.642, 0.715, 0.021);
      box(g, silver, 0.119, 0.199, 0.056, x, y + 0.662, 0.765, 0.014);
      box(g, rubber, 0.075, 0.048, 0.029, x, y + 0.71, 0.792);
      for (const k of [-1, 0, 1]) {
        box(g, '#f4aa0a', 0.054, 0.421, 0.054, x + 0.066 * k, y + 0.295, 0.685, 0.021);
      }
      for (const v of [-1, 1]) {
        box(g, navy, 0.109, 0.81, 0.123, 1.025 * s, y + 0.473, v * 0.673, 0.042);
        box(g, steel, 0.178, 0.106, 0.156, 1.022 * s, y + 0.838, v * 0.666, 0.026);
      }
      box(g, navy, 0.035, 0.21, 0.536, s * 1.074, y + 0.399, 0, 0.014);
      box(g, silver, 0.055, 0.068, 0.378, s * 1.101, y + 0.404, 0, 0.019);
    }
    if (!i) {
      box(g, '#cf8207', 1.06, 0.41, 0.039, 0, y + 0.337, 0.697, 0.015);
      box(g, navy, 0.684, 0.172, 0.039, 0, y + 0.336, 0.726, 0.018);
      box(g, steel, 0.467, 0.052, 0.041, 0, y + 0.342, 0.757, 0.018);
    }
  }
  mark(g, 'vault', 1.657, 0.757, 1.08, 0.71);
}

function sled(g) {
  // A sprung blocking sled. The body and helmet are discrete vinyl pads
  // with a white face cage, shoulder seams and a stitched chest target.
  const vinyl = covering('#fa203e');
  for (const s of both) {
    const x = 0.73 * s;
    box(g, navy, 0.176, 0.142, 1.94, x, 0.085, -0.18, 0.046);
    bar(g, navy, 0.078, [x, 0.086, 0.743], [x, 0.249, 1.077]);
    bar(g, steel, 0.061, [x, 0.23, 1.057], [x, 0.302, 1.1]);
    bar(g, '#5b677c', 0.084, [x, 0.14, -1.01], [0.39 * s, 1.78, 0.12]);
    bar(g, navy, 0.069, [x, 0.156, 0.51], [0.388 * s, 1.31, 0.062]);
    box(g, '#99142d', 0.51, 0.887, 0.71, 0.369 * s, 0.958, 0.285, 0.17);
    box(g, '#ec2440', 0.512, 0.119, 0.714, 0.369 * s, 0.712, 0.288, 0.038);
  }
  box(g, navy, 1.606, 0.14, 0.28, 0, 0.206, 0.19, 0.044);
  box(g, navy, 0.7, 1.99, 0.47, 0, 1.746, -0.082, 0.083);
  box(g, '#ae132d', 1.268, 0.658, 0.881, 0, 1.354, 0.255, 0.14);
  box(g, vinyl, 1.436, 1.372, 0.92, 0, 2.107, 0.276, 0.194);
  for (const s of both) {
    const pad = group(g, s * 0.816, 2.31, 0.227);
    pad.rotation.z = -s * 0.174;
    box(pad, '#b71634', 0.48, 1.206, 0.826, 0, -0.155, 0, 0.151);
    box(pad, vinyl, 0.622, 0.616, 0.97, -s * 0.088, 0.17, 0.025, 0.166);
    for (let j = 0; j < 2; j++)
      box(pad, j ? white : gold, 0.47, 0.057, 0.841, 0, -0.174 - j * 0.117, 0, 0.025);
    box(g, '#ad1737', 0.087, 1.092, 0.032, s * 0.57, 2.083, 0.731, 0.014);
    for (let j = 0; j < 8; j++) box(g, '#ff9890', 0.013, 0.071, 0.019, s * 0.57, 1.71 + j * 0.109, 0.748);
  }
  box(g, navy, 1.34, 0.136, 0.919, 0, 1.469, 0.265, 0.047);
  box(g, gold, 0.39, 0.119, 0.053, 0, 1.467, 0.734, 0.024);
  cyl(g, navy, 0.418, 0.44, 0.164, 0, 2.789, 0.235);
  orb(g, red, 0.478, 0.489, 0.493, 0, 3.211, 0.265);
  box(g, navy, 0.782, 0.373, 0.324, 0, 3.096, 0.598, 0.108);
  for (const s of both) {
    for (let j = 0; j < 3; j++)
      frontDisk(g, navy, s * (0.133 + j * 0.08), 3.461 - j * 0.018, 0.662 - j * 0.017, 0.026);
    frontDisk(g, '#992040', s * 0.413, 3.118, 0.535, 0.081);
    bar(g, white, 0.024, [0.374 * s, 3.176, 0.665], [0.249 * s, 2.903, 0.834]);
    bar(g, white, 0.019, [0.185 * s, 3.089, 0.839], [0.185 * s, 2.89, 0.839]);
  }
  for (const y of [2.918, 3.07]) {
    path(
      g,
      white,
      0.023,
      [
        [-0.374, y + 0.064, 0.674],
        [-0.302, y, 0.794],
        [0, y, 0.859],
        [0.302, y, 0.794],
        [0.374, y + 0.064, 0.674],
      ],
      10,
    );
  }
  path(
    g,
    gold,
    0.038,
    [
      [0, 3.365, 0.74],
      [0, 3.594, 0.576],
      [0, 3.698, 0.26],
      [0, 3.61, -0.019],
    ],
    12,
  );
  mark(g, 'wall', 2.118, 0.75, 1.16, 1.11);
}

function runUp(g, slope) {
  const span = slope ? 8 : 16,
    h = 1.65,
    length = Math.hypot(span, slope ? h : 0);
  const frame = group(g, 0, slope ? h * 0.5 : h, 0);
  frame.rotation.x = slope ? Math.atan(h / span) : 0;
  box(frame, navy, 2.32, 0.246, length, 0, -0.13, 0, 0.034);
  const mat = flat(
    canvas(384, span * 150, (q, w, d) => {
      for (let i = 0; i < span; i++) {
        q.fillStyle = i % 2 ? '#135343' : '#176352';
        q.fillRect(0, i * 150, w, 150);
        q.fillStyle = '#effffe';
        q.fillRect(0, i * 150, 31, 7);
        q.fillRect(w - 31, i * 150, 31, 7);
        if (i % 4 === 1) {
          q.strokeStyle = '#3bffe2';
          q.lineWidth = 23;
          q.beginPath();
          q.moveTo(72, i * 150 + 76);
          q.lineTo(w / 2, i * 150 + 11);
          q.lineTo(w - 72, i * 150 + 76);
          q.stroke();
        }
      }
      let seed = 59041;
      for (let j = 0; j < span * 1800; j++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        q.fillStyle = j % 2 ? '#c7fbe925' : '#001b1933';
        q.fillRect(((seed & 65535) / 65536) * w, ((seed >>> 16) / 65536) * d, 2, 5);
      }
      const wash = q.createLinearGradient(0, 0, w, 0);
      for (const [t, c] of [
        [0, '#00072577'],
        [0.14, '#001d2021'],
        [0.46, '#bbffea19'],
        [0.75, '#acdceb0c'],
        [1, '#001c3190'],
      ])
        wash.addColorStop(t, c);
      q.fillStyle = wash;
      q.fillRect(0, 0, w, d);
    }),
  );
  panel(frame, mat, 2.04, length, 0, 0.001, 0).rotation.x = -pi / 2;
  for (const side of both) {
    box(frame, scarlet, 0.176, 0.193, length, side * 1.096, -0.057, 0);
    box(frame, '!#5dffe6', 0.058, 0.031, length, side * 1.038, 0.04, 0);
    for (let i = 0; i < span; i += 2) {
      const top = slope ? h * (1 - (i + 0.12) / span) : h,
        z = i - span / 2 + 0.12,
        x = side * 0.972;
      box(g, '#455278', 0.139, top, 0.22, x, top / 2, z);
      box(g, rubber, 0.24, 0.078, 0.37, x, 0.051, z);
      bar(g, '#7f97a1', 0.053, [x, top - 0.133, z], [x, 0.111, z + 1.627]);
      box(frame, white, 0.079, 0.028, 0.475, side * 1.13, 0.046, ((i + 0.56) * length) / span - length * 0.5);
    }
  }
}
function launch(g) {
  box(g, navy, 2.26, 0.174, 4, 0, 0.066, 0, 0.076);
  const grip = covering('#d4fa34', 'rubber');
  grip.emissive.set('#79990f');
  box(g, grip, 2.034, 0.064, 3.87, 0, 0.156, 0, 0.025);
  for (const s of both) {
    for (let j = 0; j < 7; j++) {
      box(g, scarlet, 0.127, 0.139, 0.519, 1.063 * s, 0.126, -1.696 + j * 0.566, 0.031);
      box(g, white, 0.081, 0.018, 0.193, 1.063 * s, 0.201, -1.696 + j * 0.566);
    }
    for (const i of [-1, 0, 1]) {
      box(g, navy, 1.017, 0.029, 0.261, s * 0.401, 0.192, i * 1.11).rotation.y = -s * 0.522;
      box(g, '#9bb711', 1.017, 0.023, 0.071, s * 0.401, 0.194, i * 1.11 + 0.305).rotation.y = -s * 0.522;
    }
  }
}

export function fieldProp(type, shadow) {
  const g = new T.Group();
  if (type === 'jump') stepBag(g);
  else if (type === 'slide') chute(g);
  else if (type === 'wall') sled(g);
  else if (type === 'vault') trunks(g);
  else if (type === 'ramp' || type === 'deck') runUp(g, type === 'ramp');
  else if (type === 'spring') launch(g);
  else throw new Error('Unknown football prop ' + type);
  shade(g, shadow, 3.58, { deck: 21, ramp: 11, spring: 5.5, wall: 3.16, slide: 2.45 }[type] || 2.42);
  return batch(g);
}
