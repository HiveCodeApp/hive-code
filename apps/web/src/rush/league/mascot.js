import * as T from './engine.js';
import { group, mesh, box, path, batch, shade, sin, cos, pi, tau } from './art.js';

const sides = [-1, 1],
  ink = '#221635',
  black = '#131023',
  light = '#fffbdf',
  white = '#fffefa';
const gold = '#ffc326',
  toffee = '#a94311',
  red = '#ee2540',
  purple = '#5218a3';
const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => ((x = clamp(x)), x * x * (3 - 2 * x));

// Sculpt the fabric in offset oval sections. Coarse profiles on the inside
// of a sleeve or a shoe leave room for extra contours around the face.
function plush(g, c, rows, n = 12) {
  const p = [],
    uv = [],
    ix = [];
  for (let i = 0; i < rows.length; i++) {
    const [y, w, d, z = 0, x = 0] = rows[i];
    for (let j = 0; j < n; j++) {
      const a = (tau * j) / n,
        k = i * n + j,
        l = i * n + ((j + 1) % n);
      p.push(x + w * sin(a), y, z + d * cos(a));
      uv.push(j / n, i / (rows.length - 1));
      if (i) ix.push(k - n, l - n, k, l - n, l, k);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(ix);
  geo.computeVertexNormals();
  return mesh(g, geo, c);
}
function puff(g, c, x, y, z, w, h, d, n = 9) {
  const a = mesh(g, new T.SphereGeometry(1, n, Math.ceil(n * 0.56)), c, x, y, z);
  a.scale.set(w, h, d);
  return a;
}
function soften(g, min, max) {
  batch(g);
  for (const m of g.children) {
    const { position: p, color: c, normal: n } = m.geometry.attributes;
    for (let i = 0; i < p.count; i++) {
      const h = clamp((p.getY(i) - min) / (max - min));
      const top = 0.74 + 0.26 * h + 0.1 * n.getY(i);
      const fuzz = 0.025 * sin(120 * p.getX(i) + 37 * p.getZ(i)) * cos(83 * p.getY(i));
      c.setXYZ(
        i,
        c.getX(i) * (top + 0.06 + fuzz),
        c.getY(i) * (top + fuzz),
        c.getZ(i) * (top + fuzz) + 0.017 * (1 - h),
      );
    }
  }
  return g;
}
function face(head, fox, fur) {
  if (!fox) {
    puff(head, '#bd480b', 0, 0.027, -0.085, 0.559, 0.541, 0.37, 15);
    for (let j = 0; j < 14; j++) {
      const angle = (tau * j) / 14;
      const tuft = group(head, 0.438 * sin(angle), 0.029 + 0.417 * cos(angle), -0.012);
      tuft.rotation.z = -angle + 0.15;
      plush(
        tuft,
        j % 3 ? '#ec720d' : '#ff9816',
        [
          [-0.161, 0, 0],
          [0.007, 0.171, 0.196],
          [0.144, 0.132, 0.136, 0.008, 0.02],
          [0.219, 0.056, 0.058, 0.008, 0.056],
          [0.248, 0, 0, 0.01, 0.078],
        ],
        9,
      );
    }
  }
  puff(head, fur, 0, 0.013, 0.031, 0.481, 0.414, 0.409, 18);
  puff(head, ink, 0, -0.211, 0.39, 0.183, 0.134, 0.071, 12);
  puff(head, '#fa5677', 0, -0.27, 0.445, 0.105, 0.051, 0.02, 10);
  for (const s of sides) {
    if (fox) {
      const whisker = group(head, 0.071 * s, -0.077, 0.309);
      whisker.rotation.z = s * 0.272;
      plush(whisker, light, [
        [-0.191, 0, 0],
        [-0.105, 0.172, 0.096, 0.002, s * 0.053],
        [-0.027, 0.207, 0.122, 0.014, s * 0.117],
        [0.042, 0.176, 0.11, -0.01, s * 0.163],
        [0.124, 0.091, 0.043, -0.053, s * 0.253],
        [0.176, 0, 0, -0.11, s * 0.37],
      ]);
      puff(head, white, 0.176 * s, 0.093, 0.355, 0.128, 0.15, 0.065, 12);
      puff(head, black, 0.159 * s, 0.091, 0.411, 0.072, 0.111, 0.031, 10);
      puff(head, '#9a5129', 0.157 * s, 0.051, 0.436, 0.054, 0.041, 0.008, 8);
      puff(head, white, 0.139 * s, 0.137, 0.44, 0.024, 0.028, 0.009, 8);
      puff(head, white, 0.18 * s, 0.108, 0.44, 0.009, 0.01, 0.006, 6);
      path(
        head,
        ink,
        0.021,
        [
          [s * 0.079, 0.255, 0.348],
          [s * 0.173, 0.281, 0.297],
          [s * 0.264, 0.258, 0.22],
        ],
        5,
      );
      for (let i = 0; i < 2; i++)
        box(head, ink, 0.096, 0.018, 0.019, s * 0.278, -0.037 - i * 0.031, 0.395).rotation.z = s * 0.13;
    } else {
      // Oversized midnight lenses with a bright two-tone glint.
      const lens = group(head, s * 0.205, 0.093, 0.413);
      lens.rotation.y = s * 0.26;
      lens.rotation.z = s * 0.094;
      puff(lens, ink, 0, 0, 0, 0.233, 0.161, 0.045, 12);
      puff(lens, '#163477', 0, 0.002, 0.027, 0.204, 0.132, 0.031, 12);
      puff(lens, '#151735', -0.012, 0.034, 0.048, 0.17, 0.083, 0.017, 10);
      path(
        lens,
        '#36d8f8',
        0.012,
        [
          [-0.142, -0.056, 0.047],
          [-0.063, -0.097, 0.047],
          [0.071, -0.098, 0.047],
          [0.127, -0.068, 0.047],
        ],
        7,
      );
      for (let j = 0; j < 2; j++)
        box(
          lens,
          j ? '#8cefff' : white,
          j ? 0.014 : 0.036,
          j ? 0.087 : 0.121,
          0.009,
          -0.089 + 0.064 * j,
          0.047,
          0.065,
        ).rotation.z = -0.69;
      box(lens, ink, 0.395, 0.037, 0.075, 0, 0.106, 0);
      puff(head, toffee, 0.236 * s, -0.142, 0.354, 0.058, 0.043, 0.031);
    }
    puff(head, fox ? '#ffeebd' : '#fff2bf', 0.098 * s, -0.139, 0.405, 0.164, 0.105, 0.108, 12);
    for (let i = 0; i < 3; i++)
      puff(
        head,
        toffee,
        s * (0.128 + 0.047 * (i % 2)),
        -0.134 - 0.034 * (i >> 1),
        0.506 - 0.012 * (i % 2),
        0.011,
        0.01,
        0.008,
        6,
      );
  }
  if (!fox) box(head, ink, 0.135, 0.041, 0.062, 0, 0.151, 0.453);
  puff(head, black, 0, -0.074, 0.495, 0.093, 0.058, 0.062, 12);
  puff(head, '#796280', -0.023, -0.052, 0.548, 0.032, 0.01, 0.009, 7);
  // A soft forelock leans into the bounce.
  for (let i = -1; i <= 1; i++) {
    const tuft = group(head, 0.093 * i, 0.341, 0.151);
    tuft.rotation.z = -0.39 + i * 0.25;
    plush(
      tuft,
      fox ? '#ff6c28' : '#ffcf30',
      [
        [-0.073, 0, 0, -0.042],
        [0.014, 0.103, 0.114],
        [0.081, 0.076, 0.075, 0.013],
        [0.164 + (i === 0 ? 0.039 : 0), 0, 0, 0.018, -0.037],
      ],
      8,
    );
  }
}
function ear(g, fox, fur) {
  if (fox) {
    plush(g, ink, [
      [-0.066, 0.139, 0.087],
      [0.061, 0.177, 0.112],
      [0.193, 0.127, 0.072],
      [0.321, 0.071, 0.043],
      [0.374, 0.041, 0.027],
      [0.398, 0, 0],
    ]);
    plush(
      g,
      '#ff6827',
      [
        [-0.052, 0.132, 0.072, 0.062],
        [0.038, 0.148, 0.066, 0.075],
        [0.172, 0.109, 0.049, 0.056],
        [0.301, 0.047, 0.027, 0.035],
        [0.346, 0, 0, 0.029],
      ],
      9,
    );
    plush(
      g,
      '#ffd0a4',
      [
        [0.014, 0, 0, 0.141],
        [0.052, 0.103, 0.019, 0.129],
        [0.175, 0.068, 0.017, 0.097],
        [0.274, 0, 0, 0.067],
      ],
      8,
    );
  } else {
    puff(g, toffee, 0, 0, 0, 0.172, 0.183, 0.134, 12);
    puff(g, fur, 0, 0.011, 0.037, 0.145, 0.162, 0.13, 12);
    puff(g, '#ad4424', 0, 0.014, 0.131, 0.096, 0.115, 0.051);
    puff(g, '#ff9c68', 0, -0.01, 0.169, 0.065, 0.085, 0.027);
  }
}
function uniform(g, fox, team) {
  // Rounded belly, ribbed contrasting trim and a double-zero kit.
  plush(
    g,
    team,
    [
      [-0.1, 0, 0],
      [-0.076, 0.289, 0.243],
      [0.025, 0.339, 0.294],
      [0.128, 0.345, 0.301],
      [0.254, 0.324, 0.26],
      [0.404, 0.31, 0.246],
      [0.528, 0.326, 0.255],
      [0.617, 0.265, 0.201],
      [0.663, 0, 0],
    ],
    16,
  );
  plush(g, white, [
    [-0.029, 0.33, 0.29],
    [0.023, 0.343, 0.302],
  ]);
  plush(g, gold, [
    [-0.007, 0.341, 0.301],
    [0.009, 0.341, 0.305],
  ]);
  plush(g, gold, [
    [0.542, 0.326, 0.257],
    [0.617, 0.277, 0.207],
    [0.642, 0.196, 0.166],
  ]);
  for (const s of sides) {
    path(
      g,
      gold,
      0.021,
      [
        [s * 0.272, 0.02, 0.174],
        [s * 0.285, 0.17, 0.15],
        [s * 0.259, 0.364, 0.144],
        [s * 0.245, 0.571, 0.154],
      ],
      7,
    );
    const d = group(g, s * 0.089, 0.245, 0.259);
    d.rotation.set(-0.235, s * 0.23, 0, 'YXZ');
    puff(d, ink, 0, 0, 0, 0.091, 0.142, 0.023, 12);
    puff(d, white, 0, 0, 0.009, 0.079, 0.129, 0.024, 12);
    puff(d, team, 0, 0.002, 0.03, 0.036, 0.083, 0.009, 10);
    box(g, gold, 0.095, 0.024, 0.015, s * 0.054, 0.438, 0.25).rotation.z = s * 0.22;
  }
}
function shoes(g, s, team) {
  plush(g, team, [
    [-0.463, 0.115, 0.138],
    [0.009, 0.158, 0.147],
  ]);
  plush(g, white, [
    [-0.414, 0.121, 0.147],
    [-0.236, 0.139, 0.153],
  ]);
  plush(g, gold, [
    [-0.292, 0.14, 0.155],
    [-0.265, 0.141, 0.155],
  ]);
  puff(g, ink, 0, -0.474, 0.068, 0.192, 0.077, 0.263, 11);
  puff(g, white, 0, -0.435, 0.072, 0.194, 0.075, 0.263, 11);
  puff(g, team, 0, -0.389, 0.053, 0.184, 0.113, 0.245, 11);
  for (let k = 0; k < 3; k++)
    box(g, white, 0.118, 0.016, 0.023, 0, -0.293 - k * 0.017, 0.136 + k * 0.045).rotation.z = s * 0.081;
}
function paw(g, pointing) {
  puff(g, white, 0, 0.028, 0, 0.119, 0.137, 0.1, 10);
  for (let i = -1; i <= 1; i++) {
    const finger = puff(
      g,
      white,
      i * 0.066,
      0.128 + (pointing && i === 0 ? 0.046 : 0),
      0,
      0.049,
      pointing && i === 0 ? 0.106 : 0.081,
      0.059,
      8,
    );
    finger.rotation.z = -i * 0.26;
  }
  puff(g, white, -0.116, 0.049, 0.023, 0.055, 0.078, 0.052).rotation.z = 0.63;
  puff(g, '#e2b493', 0, 0.016, 0.087, 0.061, 0.05, 0.013, 7);
}
function toy(g, fox) {
  if (fox) {
    puff(g, '#a34824', 0, 0, 0, 0.132, 0.226, 0.132, 13);
    plush(g, white, [
      [-0.138, 0.106, 0.106],
      [-0.105, 0.12, 0.12],
    ]);
    plush(g, white, [
      [0.105, 0.12, 0.12],
      [0.138, 0.106, 0.106],
    ]);
    for (let j = -2; j <= 2; j++) box(g, white, 0.067, 0.013, 0.012, 0, j * 0.027, 0.133);
    box(g, light, 0.015, 0.171, 0.019, 0, 0, 0.123);
  } else {
    puff(g, '#ff7614', 0, 0, 0, 0.188, 0.188, 0.188, 14);
    for (let i = 0; i < 3; i++) {
      const seam = mesh(g, new T.TorusGeometry(0.187, 0.008, 4, 20), ink, 0, 0, 0);
      seam.rotation.y = (i * pi) / 3;
    }
  }
}
export function mascot(scene, field, shadow) {
  const team = field ? '#d31339' : purple,
    fur = field ? '#ff4b1d' : '#ffb522';
  const root = group(scene),
    body = group(root),
    torso = group(body, 0, 0.52, 0);
  const spot = shade(root, shadow, 2.06, 1.39);
  uniform(torso, field, team);
  soften(torso, -0.08, 0.63);
  const head = group(body, 0, 1.573, 0.04);
  face(head, field, fur);
  soften(head, -0.42, 0.61);
  const tail = group(body, -0.12, 0.582, -0.187);
  if (field) {
    plush(tail, fur, [
      [0, 0.078, 0.081],
      [0.226, 0.141, 0.14],
      [0.424, 0.148, 0.146],
      [0.51, 0.126, 0.126],
    ]);
    plush(tail, light, [
      [0.482, 0.136, 0.132],
      [0.59, 0.107, 0.107],
      [0.712, 0, 0, 0.037],
    ]);
  } else {
    path(
      tail,
      toffee,
      0.043,
      [
        [0, 0, 0],
        [0, 0.244, 0.062],
        [0, 0.366, 0.039],
        [0, 0.527, -0.13],
      ],
      9,
    );
    puff(tail, '#ec7311', 0, 0.551, -0.132, 0.105, 0.123, 0.119);
  }
  soften(tail, 0, 0.72);
  const ball = group(body);
  toy(ball, field);
  soften(ball, -0.2, 0.21);
  const joints = sides.map((s) => {
    const foot = group(body, 0.181 * s, 0.534, 0);
    shoes(foot, s, team);
    soften(foot, -0.566, 0);
    const flap = group(head, (field ? 0.297 : 0.43) * s, field ? 0.25 : 0.371, field ? -0.015 : 0.087);
    ear(flap, field, fur);
    soften(flap, -0.14, 0.3);
    const arm = group(body, s * 0.253, 1.002, 0.034);
    puff(arm, team, 0, 0.022, 0, 0.148, 0.177, 0.145);
    plush(arm, gold, [
      [0.09, 0.146, 0.146],
      [0.137, 0.127, 0.127],
    ]);
    plush(arm, fur, [
      [0.12, 0.109, 0.112],
      [0.278, 0.093, 0.094],
    ]);
    soften(arm, -0.179, 0.28);
    const elbow = group(arm, 0, 0.265, 0);
    puff(elbow, fur, 0, 0, 0, 0.099, 0.102, 0.099);
    plush(elbow, fur, [
      [0, 0.094, 0.094],
      [0.217, 0.103, 0.105],
    ]);
    plush(elbow, team, [
      [0.131, 0.104, 0.107],
      [0.201, 0.111, 0.113],
    ]);
    plush(elbow, white, [
      [0.163, 0.11, 0.114],
      [0.187, 0.112, 0.114],
    ]);
    soften(elbow, -0.082, 0.211);
    const glove = group(elbow, 0, 0.204, 0);
    paw(glove, !field);
    soften(glove, -0.095, 0.27);
    return { s, arm, elbow, glove, flap, foot };
  });
  const world = new T.Vector3(),
    inv = new T.Matrix4();
  return {
    move(r, cam, isFront = false) {
      // A single suit is recycled behind the camera, never across the view.
      const index = Math.floor((r.distance - 60 + (isFront ? 14 : 91)) / 110);
      const z = r.distance - 60 - index * 110;
      root.visible = index >= 0;
      if (!root.visible) return;
      const side = index % 2 ? -1 : 1,
        x = 4.88 * side;
      const t = r.t,
        phase = t * 5.16 + index * 1.81;
      const tracking = smooth((24 - Math.abs(z)) / 19);
      const score = t - Math.max(r.cheerAt ?? -100, r.lastAssist?.t ?? -100);
      const cheer = smooth(score / 0.14) * smooth((1.86 - score) / 0.52);
      const facing = Math.atan2(Math.abs(x - r.x), -z);
      const hop = sin(phase * 1.63);
      const lift = cheer * Math.max(0, sin(score * 10)) * 0.425;
      const step = 0.067 * Math.max(0, hop) * tracking;
      root.position.set(x, 0, z);
      root.rotation.y = -side * (0.155 + 0.65 * facing);
      body.position.y = lift + 0.016;
      body.scale.y = 1 + 0.019 * hop - 0.058 * cheer * Math.max(0, -sin(score * 10));
      body.rotation.z = 0.043 * sin(phase) + 0.031 * cheer * hop;
      spot.scale.set(2.06 - lift * 0.63, 1.39 - lift * 0.45, 1);
      head.rotation.set(
        -0.077 + 0.062 * cos(phase) - 0.108 * cheer,
        -side * (facing * 0.26 - 0.093),
        0.097 * sin(phase + 0.51),
      );
      tail.rotation.set(-0.61, 0, -side * (1.31 + 0.53 * sin(phase * 1.33)));
      const u = (t * 0.95 + index * 0.17) % 1;
      const toss = field ? 4 * u * (1 - u) : cheer * Math.max(0, sin(score * 7));
      for (const { s, arm, elbow, glove, flap, foot } of joints) {
        flap.rotation.z = -s * ((field ? 0.39 : 0.22) + 0.089 * sin(phase * 1.49 + s) + cheer * 0.18 * hop);
        foot.position.y = 0.534 + (hop * s > 0 ? step : 0);
        foot.rotation.set(s * lift * 0.96 + 0.044 * hop, s * 0.21, s * (0.044 + lift * 0.486));
        if (s === side) {
          // Spin on a finger or launch a tumbling spiral from the open paw.
          const armAngle = 1.85 + 0.096 * sin(phase) - 0.287 * toss;
          const bend = 0.607 - 0.13 * cheer;
          arm.rotation.set(0.32, 0, -s * armAngle);
          elbow.rotation.z = s * (armAngle - bend);
          glove.rotation.set(0.12, 0, s * bend);
          glove.updateWorldMatrix(true, false);
          inv.copy(body.matrixWorld).invert();
          world
            .set(0, field ? 0.303 : 0.447, 0)
            .applyMatrix4(glove.matrixWorld)
            .applyMatrix4(inv);
          ball.position.copy(world);
          ball.position.y += toss * (field ? 0.578 : 0.33);
          ball.rotation.set(
            field ? 0.25 + 0.19 * cos(phase) : 0.22,
            field ? t * 6.43 : t * 10.94,
            field ? tau * u - 0.92 : 0.19,
          );
        } else {
          const raise = 1.74 - 0.58 * tracking - 0.38 * cheer + 0.143 * sin(phase * 0.8);
          arm.rotation.set(0.17, 0, -s * raise);
          elbow.rotation.z = s * (raise - 0.294 - 0.352 * sin(phase * 1.97));
          glove.rotation.set(0, 0, s * 0.423 * cos(phase * 1.97));
        }
      }
    },
  };
}
