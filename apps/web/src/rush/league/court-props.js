import * as T from './engine.js';
import {
  group,
  box,
  bar,
  cyl,
  ring,
  panel,
  flat,
  batch,
  canvas,
  text,
  shade,
  bolt,
  pi,
  tau,
  cos,
  sin,
  mesh,
  cached,
} from './art.js';
import { deckHeight } from './run-course.js';

// All props face +z. Keep the frame within its lane and the main impact
// surface inside the 43 cm approach window. Each material is instanced once.
const rubber = '#15192e',
  steel = '#657189',
  chrome = '#bdc6ce',
  ice = '!#efffff';
const red = '#c41538',
  crimson = '#77102c',
  blue = '#0863c7',
  navy = '#11337c';
const amber = '#ffb600',
  orange = '#f4560a',
  violet = '#49258a',
  aqua = '!#57edff';

// Rounded vinyl edge lighting, a double-stitched perimeter and a lightly
// embossed weave. The colours remain distinct in shadow and during Rush.
export function padding(tint, stamp = false) {
  const [hi, mid, lo] = {
    purple: ['#8550bb', '#49217e', '#26114a'],
    red: ['#fa4e63', '#c4163a', '#710e28'],
    blue: ['#27b8ff', '#0878ce', '#103f8e'],
    gold: ['#ffe577', '#e9a513', '#9b5306'],
    orange: ['#ffaf40', '#f45a12', '#a22b0b'],
  }[tint];
  return flat(
    canvas(384, 384, (q, w, h) => {
      const coat = q.createLinearGradient(0, 0, 52, h);
      for (const [p, c] of [
        [0, lo],
        [0.033, hi],
        [0.18, mid],
        [0.72, mid],
        [1, lo],
      ])
        coat.addColorStop(p, c);
      q.fillStyle = coat;
      q.fillRect(0, 0, w, h);
      const rim = q.createLinearGradient(0, 0, w, 0);
      for (const [p, c] of [
        [0, '#10072682'],
        [0.041, '#ffffff2f'],
        [0.094, '#ffffff00'],
        [0.62, '#ffffff00'],
        [0.91, '#12081814'],
        [0.985, '#13091f62'],
        [1, '#ffffff39'],
      ])
        rim.addColorStop(p, c);
      q.fillStyle = rim;
      q.fillRect(0, 0, w, h);
      for (let i = 0; i < w; i += 5) {
        q.fillStyle = '#ffffff11';
        q.fillRect(i, 0, 1, h);
        q.fillStyle = '#12051818';
        q.fillRect(0, i, w, 1);
      }
      q.lineWidth = 2;
      q.strokeStyle = '#1e102851';
      q.strokeRect(16, 16, w - 32, h - 32);
      q.setLineDash([6, 4]);
      q.strokeStyle = '#fff2bc70';
      q.strokeRect(19, 19, w - 38, h - 38);
      q.setLineDash([]);
      q.strokeStyle = '#f5f5ff19';
      q.lineWidth = 9;
      for (let j = 0; j < 3; j++) {
        q.beginPath();
        q.arc(w * 0.03, h * 0.961, 127 + j * 25, -1.37, -0.21);
        q.stroke();
      }
      if (stamp) {
        q.fillStyle = '#2b104769';
        q.beginPath();
        q.arc(w / 2, h / 2, 74, 0, tau);
        q.fill();
        q.lineWidth = 3;
        q.strokeStyle = '#ffc962b0';
        q.stroke();
        bolt(q, w / 2, h / 2, 4.25, '#f7c54b');
      }
    }),
  );
}

// Paint seams into the pebbled leather so a full cart can use low-poly balls.
export function basketballLeather() {
  const map = canvas(512, 256, (q, w, h) => {
    const leather = q.createLinearGradient(0, 0, 0, h);
    leather.addColorStop(0, '#ffa339');
    leather.addColorStop(0.36, '#f06c23');
    leather.addColorStop(0.76, '#c3420d');
    leather.addColorStop(1, '#802006');
    q.fillStyle = leather;
    q.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4)
      for (let x = y % 8 === 0 ? 0 : 2; x < w; x += 4) {
        q.fillStyle = '#77220750';
        q.fillRect(x, y, 2, 3);
        q.fillStyle = '#ffc58566';
        q.fillRect(x, y, 2, 1);
      }
    const seams = new Path2D();
    seams.moveTo(0, 128);
    seams.lineTo(512, 128);
    for (let x of [128, 384]) {
      seams.moveTo(x, 0);
      seams.lineTo(x, 256);
    }
    for (let s of [-1, 1])
      for (let x of [0, 256, 512]) {
        seams.moveTo(x, 0);
        seams.bezierCurveTo(x + 118 * s, 32, x + 118 * s, 224, x, 256);
      }
    q.strokeStyle = '#ffae53';
    q.lineWidth = 7;
    q.stroke(seams);
    q.strokeStyle = '#28181a';
    q.lineWidth = 5.3;
    q.stroke(seams);
    text(q, 'RUSH', 260, 95, 19, '#451911', 56);
  });
  return new T.MeshPhongMaterial({ map, shininess: 17, specular: 0x2c1813 });
}

function wheels(g, y, reach, depth) {
  for (const s of [-1, 1])
    for (const t of [-1, 1]) {
      const x = s * reach,
        z = depth * t;
      box(g, steel, 0.074, y * 1.07, 0.063, x, y * 1.79, z);
      cyl(g, rubber, y, y, 0.079, x, y, z, 12).rotation.x = pi / 2;
      cyl(g, chrome, y * 0.56, y * 0.56, 0.094, x, y, z, 10).rotation.x = pi / 2;
      cyl(g, steel, y * 0.28, y * 0.28, 0.104, x, y, z, 8).rotation.x = pi / 2;
    }
}

function chevron(g, x, y, z, width, color, angle = 0) {
  const p = group(g, x, y, z);
  p.rotation.z = angle;
  for (const s of [-1, 1]) {
    box(p, color, width * 0.573, width * 0.155, 0.021, s * width * 0.22, 0, 0).rotation.z = -s * 0.57;
  }
}

function cart(g) {
  const skin = basketballLeather();
  const ball = cached('cart-ball', () => new T.SphereGeometry(0.166, 14, 10));
  wheels(g, 0.078, 0.916, 0.205);
  box(g, rubber, 2.11, 0.095, 0.51, 0, 0.19, 0, 0.028);
  box(g, '!#ff6811', 2.06, 0.044, 0.528, 0, 0.207, 0);
  for (const s of [-1, 1]) {
    const x = s * 1.013;
    box(g, orange, 0.094, 0.697, 0.43, x, 0.542, 0, 0.04);
    for (const d of [-1, 1]) cyl(g, chrome, 0.032, 0.032, 0.73, x, 0.539, d * 0.192, 10);
    bar(g, rubber, 0.044, [x, 0.9, -0.197], [x, 0.9, 0.197]);
    box(g, '!#ff9a36', 0.113, 0.36, 0.476, x, 0.57, 0, 0.025);
  }
  for (let j = 0; j < 2; j++) {
    const y = 0.405 + j * 0.35;
    for (const d of [-1, 1]) {
      bar(g, steel, 0.027, [-1.02, y - 0.105, d * 0.137], [1.02, y - 0.105, d * 0.137]);
      box(g, orange, 2.036, 0.058, 0.041, 0, y - 0.067, d * 0.172);
    }
    for (let i = -2; i <= 2; i++) {
      const m = mesh(g, ball, skin, i * 0.36, y, 0);
      m.rotation.set(-0.22 + 0.22 * cos(i * 9 + j), 1.23 * i + 0.46 * j, 0.61 * sin(i * 2 + j));
    }
  }
  // The vinyl front strap doubles as the cue for a single jump.
  box(g, orange, 2.045, 0.205, 0.052, 0, 0.434, 0.225, 0.024);
  box(g, '!#ff6811', 1.94, 0.12, 0.04, 0, 0.44, 0.245);
  const vinyl = padding('orange');
  for (const s of [-1, 1]) panel(g, vinyl, 0.625, 0.166, 0.658 * s, 0.435, 0.27);
  box(g, rubber, 0.699, 0.364, 0.068, 0, 0.48, 0.266, 0.046);
  chevron(g, 0, 0.488, 0.31, 0.556, ice);
}

function dribbleArch(g) {
  for (const s of [-1, 1]) {
    const x = s * 0.992;
    box(g, rubber, 0.288, 0.113, 1.014, x, 0.067, 0, 0.048);
    box(g, blue, 0.238, 0.085, 0.665, x, 0.146, 0, 0.03);
    cyl(g, steel, 0.083, 0.083, 1.94, x, 1.087, 0, 12);
    cyl(g, navy, 0.122, 0.164, 0.175, x, 0.257, 0, 12);
    cyl(g, blue, 0.113, 0.113, 0.693, x, 0.753, 0, 12);
    for (const y of [0.42, 1.087, 1.562]) cyl(g, aqua, 0.12, 0.12, 0.049, x, y, 0, 12);
    for (let j = 0; j < 3; j++) box(g, ice, 0.061, 0.021, 0.031, x, 1.2 + 0.09 * j, 0.077);
    box(g, navy, 0.25, 0.518, 0.385, x, 1.84, 0, 0.056);
    cyl(g, chrome, 0.089, 0.089, 0.062, x, 1.859, 0.205, 12).rotation.x = pi / 2;
    bar(g, blue, 0.128, [x, 1.949, 0], [x * 0.792, 2.226, 0]);
    cyl(g, blue, 0.168, 0.168, 0.733, s * 0.517, 2.206, 0, 14).rotation.z = pi / 2;
    for (let i = 0; i < 2; i++)
      cyl(g, ice, 0.172, 0.172, 0.028, s * (0.666 + i * 0.072), 2.206, 0, 14).rotation.z = pi / 2;
    bar(g, navy, 0.127, [s * 0.924, 1.61, 0], [s * 0.63, 1.427, 0]);
  }
  // Two separate padded cross members with a tensioned mesh insert.
  const net = flat(
    canvas(384, 192, (q, w, h) => {
      const tint = q.createLinearGradient(0, 0, 0, h);
      tint.addColorStop(0, '#0e244d');
      tint.addColorStop(0.45, '#185fb9');
      tint.addColorStop(1, '#0c3062');
      q.fillStyle = tint;
      q.fillRect(0, 0, w, h);
      q.scale(3, 3);
      q.strokeStyle = '#52a3ed';
      q.lineWidth = 2.5;
      for (const s of [-1, 1])
        for (let j = -64; j <= 192; j += 16) {
          q.beginPath();
          q.moveTo(j, 0);
          q.lineTo(j + 64 * s, 64);
          q.stroke();
        }
    }),
  );
  net.map.wrapS = T.RepeatWrapping;
  net.map.repeat.x = 2;
  panel(g, net, 1.88, 0.69, 0, 1.791, -0.045);
  cyl(g, blue, 0.15, 0.15, 1.507, 0, 1.438, 0).rotation.z = pi / 2;
  box(g, aqua, 1.445, 0.056, 0.047, 0, 1.354, 0.125);
  box(g, navy, 0.789, 0.851, 0.386, 0, 1.84, 0, 0.093);
  box(g, '!#0275d9', 0.73, 0.765, 0.054, 0, 1.84, 0.187, 0.025);
  panel(g, padding('blue'), 0.708, 0.741, 0, 1.84, 0.218);
  chevron(g, 0, 1.858, 0.233, 0.623, ice, pi);
  for (let i = 0; i < 3; i++) box(g, aqua, 1.62 - i * 0.17, 0.017, 0.062, 0, 0.021, 0.463 + i * 0.282);
}

function flightCase(g) {
  // Stacked portable equipment trunks with extruded rails and clamped corners.
  wheels(g, 0.105, 0.875, 0.277);
  const vinyl = padding('gold');
  for (let j = 0; j < 2; j++) {
    const y = 0.699 + j * 0.935;
    box(g, rubber, 2.127, 0.932, 0.79, 0, y, 0, 0.053);
    box(g, amber, 2.074, 0.856, 0.808, 0, y, 0, 0.032);
    panel(g, vinyl, 1.982, 0.78, 0, y, 0.407);
    for (const s of [-1, 1]) {
      box(g, steel, 2.139, 0.054, 0.83, 0, y + s * 0.418, 0);
      box(g, chrome, 0.055, 0.898, 0.842, s * 1.025, y, 0);
      for (const d of [-1, 1]) {
        box(g, rubber, 0.173, 0.145, 0.89, s * 0.986, y + d * 0.374, 0, 0.047);
        box(g, chrome, 0.095, 0.091, 0.015, s * 0.989, y + d * 0.375, 0.45);
      }
      const x = s * 0.757;
      box(g, steel, 0.193, 0.248, 0.051, x, y + 0.058, 0.418);
      box(g, rubber, 0.155, 0.194, 0.037, x, y + 0.061, 0.443);
      box(g, chrome, 0.077, 0.126, 0.042, x, y + 0.085, 0.461);
    }
    box(g, '#84500a', 2, 0.045, 0.018, 0, y + 0.122, 0.413);
    box(g, rubber, 0.421, 0.14, 0.049, 0, y - 0.15, 0.415, 0.024);
    box(g, chrome, 0.335, 0.031, 0.056, 0, y - 0.178, 0.428);
  }
  for (const s of [-1, 1]) {
    box(g, '#603019', 0.123, 1.908, 0.917, s * 0.475, 1.17, 0, 0.018);
    box(g, '!#ffe648', 0.056, 1.92, 0.928, s * 0.475, 1.17, 0);
    box(g, chrome, 0.164, 0.158, 0.039, s * 0.475, 0.621, 0.477);
  }
  box(g, '!#ffca16', 0.814, 0.867, 0.095, 0, 1.6, 0.427, 0.046);
  panel(g, vinyl, 0.768, 0.817, 0, 1.6, 0.479);
  for (const y of [1.435, 1.767]) chevron(g, 0, y, 0.497, 0.617, '!#191533');
}

function mobileBasket(g) {
  wheels(g, 0.127, 0.824, 0.286);
  box(g, rubber, 2.1, 0.154, 0.91, 0, 0.332, 0, 0.042);
  box(g, crimson, 1.947, 0.584, 0.911, 0, 0.643, 0, 0.075);
  box(g, red, 1.461, 1.991, 0.753, 0, 1.375, -0.05, 0.093);
  const vinyl = padding('red');
  panel(g, vinyl, 1.065, 1.267, 0, 1.57, 0.331);
  panel(g, vinyl, 1.752, 0.431, 0, 0.65, 0.46);
  box(g, rubber, 1.416, 0.104, 0.78, 0, 2.252, -0.056, 0.025);
  for (const s of [-1, 1]) {
    box(g, '!#ff2345', 0.077, 1.962, 0.026, s * 0.574, 1.371, 0.338);
    box(g, red, 0.268, 1.477, 0.803, s * 0.88, 1.124, -0.015, 0.095);
    panel(g, vinyl, 0.616, 1.197, s * 1.019, 1.21, -0.015).rotation.y = (s * pi) / 2;
    box(g, crimson, 0.228, 0.195, 0.821, s * 0.883, 1.369, -0.015, 0.045);
    chevron(g, s * 0.259, 1.603, 0.347, 0.471, ice, (-s * pi) / 2);
    bar(g, steel, 0.082, [s * 0.527, 2.292, -0.29], [s * 0.366, 3.316, -0.112]);
    bar(g, chrome, 0.043, [s * 0.366, 3.316, -0.121], [s * 0.817, 3.022, 0.027]);
  }
  box(g, '!#ff3e43', 1.784, 0.059, 0.021, 0, 0.696, 0.471);
  // Transparent glass and illuminated perimeter, 3.05 m rim. Keep the hoop
  // shallow so a last moment sidestep still reads properly from behind.
  const glass = flat(
    canvas(512, 256, (q, w, h) => {
      const grad = q.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#e9f9ff96');
      grad.addColorStop(0.45, '#60769e85');
      grad.addColorStop(1, '#25466e9c');
      q.fillStyle = grad;
      q.fillRect(0, 0, w, h);
      q.transform(1, 0, -0.58, 1, 0, 0);
      q.fillStyle = '#ffffff42';
      for (const x of [149, 528]) {
        q.fillRect(x, 0, 30, h);
        q.fillRect(x + 39, 0, 7, h);
      }
      q.resetTransform();
      q.strokeStyle = '#e0ffff9a';
      q.lineWidth = 2;
      q.strokeRect(4, 4, w - 8, h - 8);
      for (let i = 0; i < 4; i++) {
        q.fillStyle = '#e7ffff57';
        q.fillRect(62 + i * 28, 18, 18, 7);
        q.fillRect(344 + i * 28, 18, 18, 7);
      }
    }),
    { transparent: true, depthWrite: false, side: T.DoubleSide },
  );
  panel(g, glass, 1.994, 1.116, 0, 3.455, 0.031);
  for (const s of [-1, 1]) {
    box(g, rubber, 0.087, 1.237, 0.125, s * 1.024, 3.445, 0.035);
    box(g, '!#ff2145', 0.048, 1.226, 0.075, s * 1.024, 3.445, 0.084);
    box(g, red, 2.119, 0.116, 0.192, 0, 3.445 + s * 0.58, 0.035, 0.03);
    box(g, '!#ff2145', 2.114, 0.049, 0.046, 0, 3.445 + s * 0.58, 0.127);
    box(g, ice, 0.039, 0.53, 0.034, s * 0.351, 3.321, 0.071);
    box(g, ice, 0.741, 0.041, 0.034, 0, 3.321 + s * 0.263, 0.071);
  }
  box(g, crimson, 0.265, 0.14, 0.191, 0, 3.025, 0.137);
  ring(g, '!#ff5910', 0.295, 0.031, 0, 3.05, 0.499).rotation.x = pi / 2;
  for (let j = 0; j < 12; j++) {
    const a = (j * tau) / 12;
    for (const s of [-1, 1]) {
      const b = a + (s * tau) / 9;
      bar(
        g,
        ice,
        0.012,
        [0.285 * cos(a), 3.042, 0.499 + 0.285 * sin(a)],
        [0.163 * cos(b), 2.48, 0.499 + 0.163 * sin(b)],
      );
    }
  }
  ring(g, ice, 0.16, 0.011, 0, 2.48, 0.499).rotation.x = pi / 2;
}

function runway(g, slope) {
  const span = slope ? 8 : 16,
    h = deckHeight,
    length = slope ? Math.hypot(span, h) : span;
  const frame = group(g, 0, slope ? h * 0.5 : h, 0);
  frame.rotation.x = slope ? Math.atan(h / span) : 0;
  box(frame, rubber, 2.36, 0.206, length, 0, -0.109, 0);
  const mat = flat(
    canvas(512, 2048, (q, w, l) => {
      q.fillStyle = '#1d1752';
      q.fillRect(0, 0, w, l);
      for (let i = 0; i < l; i += 256) {
        q.fillStyle = '#3c2881';
        q.fillRect(12, i + 2, w - 24, 252);
        const rubberSurface = q.createLinearGradient(84, 0, w - 84, 0);
        rubberSurface.addColorStop(0, '#170f3e');
        rubberSurface.addColorStop(0.38, '#412879');
        rubberSurface.addColorStop(0.78, '#301e69');
        rubberSurface.addColorStop(1, '#150c38');
        q.fillStyle = rubberSurface;
        q.fillRect(84, i + 2, w - 168, 252);
        q.fillStyle = '#988de741';
        for (let y = i + 8; y < i + 256; y += 9) q.fillRect(14, y, w - 28, 2);
      }
      for (const x of [76, 432]) {
        q.fillStyle = '#ffe4a2';
        q.fillRect(x, 0, 4, l);
      }
      q.lineJoin = 'round';
      for (let y = 0; y < l; y += 512) {
        for (let i = 0; i < 2; i++) {
          q.strokeStyle = i ? '#51eaff' : '#a9ffff';
          q.lineWidth = 19;
          q.beginPath();
          q.moveTo(145, y + 184 + i * 52);
          q.lineTo(256, y + 114 + i * 52);
          q.lineTo(367, y + 184 + i * 52);
          q.stroke();
        }
        q.fillStyle = '#ffbd28';
        for (const x of [31, 462]) q.fillRect(x, y + 64, 19, 190);
      }
    }),
  );
  mat.map.wrapT = T.RepeatWrapping;
  mat.map.repeat.y = slope ? 1 : 2;
  panel(frame, mat, 2.3, length, 0, 0.002, 0).rotation.x = -pi / 2;
  for (const s of [-1, 1]) {
    box(frame, violet, 0.149, 0.239, length, s * 1.132, -0.109, 0);
    box(frame, aqua, 0.063, 0.043, length, s * 1.111, 0.013, 0);
    for (let j = 0; j < span; j += 2) {
      const z = j - span / 2,
        y = slope ? h * (1 - j / span) : h;
      box(g, steel, 0.117, y, 0.151, s * 1.066, y / 2, z);
      box(g, rubber, 0.257, 0.085, 0.308, s * 1.066, 0.051, z);
      if (y > 0.65) bar(g, rubber, 0.046, [s * 1.066, y - 0.205, z], [s * 1.066, 0.062, z + 1.98]);
    }
  }
}

function launchMat(g) {
  box(g, rubber, 2.26, 0.154, 4, 0, 0.065, 0, 0.066);
  const pad = flat(
    canvas(512, 1024, (q, w, h) => {
      q.fillStyle = '#c2fb32';
      q.fillRect(0, 0, w, h);
      const tread = q.createLinearGradient(31, 0, w - 31, h);
      tread.addColorStop(0, '#24203d');
      tread.addColorStop(0.44, '#263951');
      tread.addColorStop(1, '#101228');
      q.fillStyle = tread;
      q.fillRect(31, 37, w - 62, h - 74);
      q.fillStyle = '#70b34c52';
      for (let y = 40; y < 990; y += 10) q.fillRect(33, y, w - 66, 4);
      q.strokeStyle = '#ceff42';
      q.lineWidth = 34;
      q.lineJoin = 'round';
      for (let i = 0; i < 3; i++) {
        const y = 243 + i * 163;
        q.beginPath();
        q.moveTo(92, y);
        q.lineTo(256, y - 117);
        q.lineTo(420, y);
        q.stroke();
      }
      q.fillStyle = '#ceff42';
      q.beginPath();
      q.arc(256, 779, 136, 0, tau);
      q.fill();
      bolt(q, 263, 779, 8, '#1a2542');
    }),
  );
  panel(g, pad, 2.02, 3.83, 0, 0.157, 0).rotation.x = -pi / 2;
  for (const s of [-1, 1]) {
    box(g, '!#bdff21', 0.092, 0.141, 3.912, s * 1.066, 0.12, 0, 0.035);
    for (let i = -3; i <= 3; i++) box(g, rubber, 0.141, 0.062, 0.136, s * 1.063, 0.172, i * 0.545, 0.022);
  }
}

export function courtProp(type, shadow) {
  const g = new T.Group();
  if (type === 'ramp' || type === 'deck') {
    runway(g, type === 'ramp');
    shade(g, shadow, 3.45, type === 'ramp' ? 10 : 19);
  } else if (type === 'spring') launchMat(g);
  else {
    shade(g, shadow, 3.24, 1.78);
    if (type === 'jump') cart(g);
    if (type === 'slide') dribbleArch(g);
    if (type === 'vault') flightCase(g);
    if (type === 'wall') mobileBasket(g);
  }
  return batch(g);
}
