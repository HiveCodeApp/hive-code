import * as T from './engine.js';
import {
  group,
  mesh,
  box,
  orb,
  bar,
  cyl,
  path,
  ring,
  shade,
  panel,
  flat,
  batch,
  canvas,
  text,
  pi,
  tau,
  sin,
  cos,
  radial,
} from './art.js';
import { handFor, rimOffset, rimDepth, ease } from './scoring.js';
const white = '#f9ffff',
  ink = '#1a1936',
  gold = '#ffbb12',
  rubber = '#381f74';
function basket(parent) {
  const hoop = group(parent);
  const frame = group(hoop),
    net = group(hoop),
    iron = group(hoop),
    straps = group(frame);
  // Clear acrylic, a square target, padded lower edge and a suspended truss.
  const glass = new T.MeshPhongMaterial({
    color: '#b2d5ff',
    specular: 0xe6ffff,
    shininess: 120,
    opacity: 0.28,
    transparent: true,
    depthWrite: false,
  });
  box(hoop, glass, 2.57, 1.53, 0.076, 0, 0.61, -0.672, 0.034);
  const glaze = flat(
    canvas(1024, 576, (q, w, h) => {
      const shine = q.createLinearGradient(0, 0, w, h);
      for (const [t, c] of [
        [0, '#b4e8ff8c'],
        [0.34, '#5fa5ce09'],
        [0.5, '#fffcf780'],
        [0.51, '#ffffffe0'],
        [0.73, '#4684ca08'],
        [1, '#e1f6ff66'],
      ])
        shine.addColorStop(t, c);
      q.globalAlpha = 0.41;
      q.fillStyle = shine;
      q.fillRect(0, 0, w, h);
      q.globalAlpha = 1;
      q.strokeStyle = '#f5ffff';
      q.lineWidth = 13;
      q.strokeRect(21, 21, w - 42, h - 42);
      q.fillStyle = '#161732';
      q.fillRect(w / 2 - 195, 188, 390, 308);
      q.clearRect(w / 2 - 164, 218, 328, 250);
      q.strokeStyle = '#ffffff';
      q.lineWidth = 18;
      q.strokeRect(w / 2 - 179, 202, 358, 277);
      q.strokeStyle = '#ffffffcb';
      q.lineWidth = 6;
      q.beginPath();
      q.moveTo(66, 368);
      q.lineTo(267, 37);
      q.stroke();
      q.lineWidth = 15;
      q.beginPath();
      q.moveTo(89, 379);
      q.lineTo(285, 53);
      q.stroke();
    }),
    { transparent: true, depthWrite: false },
  );
  panel(hoop, glaze, 2.53, 1.52, 0, 0.612, -0.626);
  for (const side of [-1, 1]) {
    box(frame, rubber, 0.084, 1.54, 0.143, 1.3 * side, 0.606, -0.698, 0.021);
    box(frame, '!#ffdf5d', 0.024, 1.51, 0.164, 1.297 * side, 0.61, -0.699);
    box(frame, ink, 0.133, 0.59, 0.19, 0.116 * side, 0.076, -0.716, 0.024);
    bar(straps, '#273559', 0.056, [0.75 * side, 1.32, -0.757], [0.31 * side, 2.72, -1.33]);
    bar(straps, '#6c7a9e', 0.04, [0.31 * side, 2.4, -1.33], [0.32 * side, 16.8, -1.33]);
    bar(straps, ink, 0.05, [0.31 * side, 2.7, -1.33], [0.31 * side, 16.8, -1.33]);
    for (let y = 2.6; y < 12; y += 1.3)
      bar(straps, '#424464', 0.025, [0.31 * side, y, -1.33], [-0.31 * side, y + 1.3, -1.33]);
    for (const i of [0, 1]) {
      box(frame, ink, 0.095, 0.31, 0.135, side * (1.035 - 0.28 * i), 1.246, -0.701, 0.009);
      orb(frame, white, 0.022, 0.022, 0.022, side * (1.035 - 0.28 * i), 1.316, -0.613);
    }
  }
  box(frame, ink, 2.68, 0.088, 0.154, 0, 1.403, -0.698, 0.019);
  box(frame, rubber, 2.69, 0.166, 0.227, 0, -0.151, -0.712, 0.045);
  box(frame, '!#ffc536', 2.54, 0.033, 0.07, 0, -0.124, -0.583);
  box(frame, '#881e0e', 0.36, 0.24, 0.21, 0, -0.049, -0.511, 0.035);
  for (const side of [-1, 1])
    bar(frame, '#fc4a0e', 0.026, [side * 0.163, -0.146, -0.554], [side * 0.16, 0, -0.36]);
  ring(iron, '#b52606', 0.404, 0.039, 0, 0, 0).rotation.x = pi / 2;
  ring(iron, '!#ff5b0a', 0.407, 0.026, 0, 0.018, 0).rotation.x = pi / 2;
  ring(iron, '!#ffcf44', 0.4, 0.011, 0, 0.043, 0).rotation.x = pi / 2;
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12;
    for (let s of [-1, 1]) {
      const points = [
        [0.393, -0.02],
        [0.359, -0.174],
        [0.261, -0.388],
        [0.218, -0.562],
        [0.24, -0.648],
      ].map(([r, y], j) => [r * sin(a + s * 0.262 * j), y, r * cos(a + s * 0.262 * j)]);
      path(net, '!#fcfcff', 0.0108, points, 8);
    }
    orb(iron, '#cf390c', 0.022, 0.033, 0.022, 0.39 * sin(a), -0.04, 0.39 * cos(a));
  }
  for (const [r, y] of [
    [0.394, -0.035],
    [0.261, -0.38],
    [0.239, -0.64],
  ])
    ring(net, white, r, 0.009, 0, y, 0).rotation.x = pi / 2;
  const goal = flat(
    canvas(512, 208, (q, w, h) => {
      const gr = q.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#251947');
      gr.addColorStop(1, '#0a0a20');
      q.fillStyle = gr;
      q.fillRect(0, 0, w, h);
      q.strokeStyle = '#ffbe24';
      q.lineWidth = 9;
      q.strokeRect(8, 8, w - 16, h - 16);
      text(q, 'DUNK', 256, 111, 156, '#ffdc3a', 436);
      for (let j = 0; j < h; j += 4) {
        q.fillStyle = '#150c3036';
        q.fillRect(0, j, w, 1);
      }
    }),
  );
  box(frame, ink, 1.38, 0.603, 0.174, 0, 1.763, -0.787, 0.048);
  panel(frame, goal, 1.319, 0.54, 0, 1.771, -0.689);
  batch(frame);
  batch(iron);
  batch(net);
  const flare = radial('#ffc249', true);
  panel(hoop, flare, 2.63, 1.53, 0, -0.166, -0.49);
  return (r, o, age) => {
    const u = Number.isFinite(age) ? ease(age / 0.072) * (1 - ease((age - 0.069) / 0.37)) : 0;
    const hand = handFor(o.x);
    hoop.position.set(o.x + hand * rimOffset, o.y, -o.d - rimDepth);
    // A breakaway rim and a stretched, twisting return to rest.
    iron.position.y = -0.083 * u;
    iron.rotation.x = 0.089 * u;
    net.position.y = -0.078 * u;
    net.scale.set(1 + 0.17 * u, 1 + 0.57 * u, 1 + 0.17 * u);
    net.rotation.x = 0.33 * u;
    net.rotation.y = 0.51 * u;
    net.rotation.z = 0.23 * hand * u;
    flare.opacity = 0.124 + 0.07 * sin(r.t * 6) + u * 0.83;
  };
}
function goalLine(parent, shadow) {
  const stripe = group(parent),
    pylons = group(parent),
    posts = group(parent);
  const textile = flat(
    canvas(1536, 640, (q, w, h) => {
      const red = q.createLinearGradient(0, 0, 0, h);
      red.addColorStop(0, '#80142f00');
      red.addColorStop(0.16, '#a10d2ce5');
      red.addColorStop(0.8, '#d51d31fc');
      red.addColorStop(1, '#911229fa');
      q.fillStyle = red;
      q.fillRect(0, 0, w, h);
      for (let j = -2; j < 13; j++) {
        q.fillStyle = '#490c2119';
        q.beginPath();
        q.moveTo(j * 177, 0);
        q.lineTo(j * 177 + 77, 0);
        q.lineTo(j * 177 - 80, h);
        q.lineTo(j * 177 - 157, h);
        q.closePath();
        q.fill();
      }
      q.fillStyle = '#ffcb38';
      q.fillRect(0, 563, w, 17);
      q.fillStyle = 'white';
      q.fillRect(0, 592, w, 48);
      for (const j of [0, 1]) {
        q.fillStyle = j ? '#fff6d8' : '#521420';
        q.font = '185px Anton, Impact';
        q.textAlign = 'center';
        q.fillText('TOUCHDOWN', 768, 456 - j * 13, 1156);
      }
      for (let i = 0; i < 18000; i++) {
        const x = (i * 987.37) % w,
          y = ((i + 17) * (i + 61) * 3.17) % h;
        q.fillStyle = i % 3 ? '#3b082c35' : '#ffebe340';
        q.fillRect(x, y, 2, 4);
      }
    }),
    { transparent: true, depthWrite: false },
  );
  const paint = shade(stripe, textile, 7.68, 4.2, 0, -2.06);
  paint.position.y = 0.071;
  for (let s of [-1, 1]) {
    const x = s * 1.19;
    shade(pylons, shadow, 0.72, 0.55, x, 0.08);
    box(pylons, '#ab2810', 0.232, 0.102, 0.25, x, 0.061, 0, 0.041);
    box(pylons, '#ff4b04', 0.184, 0.68, 0.184, x, 0.37, 0, 0.031);
    box(pylons, '!#ff7920', 0.183, 0.64, 0.037, x, 0.38, 0.071, 0.008);
    for (let j = 0; j < 2; j++) box(pylons, white, 0.19, 0.041, 0.19, x, 0.52 + j * 0.09, 0, 0.008);
    for (let z of [-3.44, -2.63, -1.86, -1.14, -0.4]) {
      box(pylons, '!#ffdc5f', 0.068, 0.014, 0.37, x, 0.078, z);
    }
    box(pylons, '#ff5b10', 0.153, 0.5, 0.143, 3.78 * s, 0.251, -3.99, 0.025);
    // The uprights are cantilevered above the lane. Their supports are
    // outside the playable width and match the end-zone frame.
    const v = 3.974 * s;
    cyl(posts, '#ffd43a', 0.091, 0.095, 8.8, v, 4.4, -4.866);
    cyl(posts, '#a21426', 0.211, 0.214, 2.2, v, 1.12, -4.866);
    for (let y of [0.37, 1.88]) cyl(posts, white, 0.219, 0.219, 0.067, v, y, -4.866);
    cyl(posts, '#ffbd23', 0.058, 0.091, 6.79, s * 2.92, 9.14, -4.865);
    bar(posts, '#ffd438', 0.087, [v, 4.57, -4.86], [s * 2.813, 5.821, -4.86]);
    box(posts, '!#ff5436', 0.072, 0.347, 0.069, s * 2.92, 12.58, -4.86);
  }
  bar(posts, '#ffc123', 0.091, [-3.974, 5.81, -4.864], [3.974, 5.81, -4.864]);
  bar(posts, '#fffba0', 0.021, [-3.951, 5.861, -4.79], [3.951, 5.861, -4.79]);
  const marker = flat(
    canvas(512, 192, (q, w, h) => {
      q.fillStyle = '#2b0b1a';
      q.fillRect(0, 0, w, h);
      q.strokeStyle = '#ffc85e';
      q.lineWidth = 9;
      q.strokeRect(8, 8, w - 16, h - 16);
      text(q, 'DIVE', 256, 104, 142, '#fff7b6', 423);
    }),
  );
  box(pylons, ink, 1.55, 0.65, 0.162, 0, 5.478, -4.864, 0.034);
  panel(pylons, marker, 1.48, 0.56, 0, 5.484, -4.763);
  batch(pylons);
  batch(posts);
  const arrow = flat(
    canvas(512, 512, (q, w, h) => {
      const gr = q.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#fffabe');
      gr.addColorStop(0.58, '#ffe427');
      gr.addColorStop(1, '#ffd02a0a');
      q.fillStyle = gr;
      for (let j = 0; j < 3; j++) {
        q.save();
        q.translate(0, j * 163);
        q.fill(new Path2D('M0 97 L256 0 L512 97 V160 L256 68 L0 160 Z'));
        q.restore();
      }
    }),
    { transparent: true, depthWrite: false },
  );
  const target = shade(parent, arrow, 1.9, 2.86);
  target.position.y = 0.098;
  return (r, o, age) => {
    parent.position.z = -o.d;
    pylons.position.x = target.position.x = o.x;
    target.position.z = 1.93 - 0.43 * ((r.t * 2.65) % 1);
    target.visible = o.d > -0.1;
    arrow.opacity = 0.77 + 0.21 * Math.cos(r.t * 12);
  };
}
export function scoringPlay(scene, field, shadow) {
  const parent = group(scene),
    move = field ? goalLine(parent, shadow) : basket(parent);
  return (r, front) => {
    const o = r.items.find(
      (o) => o.type === 'goal' && o.d < 78 && o.d > (field ? -14 : -6) && (!r.trial || o.at <= r.trial * 250),
    );
    parent.visible = !!o;
    if (!o) return;
    const age = o.at === r.lastPlay?.at ? r.t - r.lastPlay.t : Infinity;
    if (!field && ((front && o.d < 4 && o.d > 1.12) || (o.d < -3.95 && !front))) {
      parent.visible = false;
      return;
    }
    move(r, o, age);
  };
}
