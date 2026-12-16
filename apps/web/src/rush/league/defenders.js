import * as T from './engine.js';
import { group, mesh, box, cyl, path, shade, batch, pi, sin, cos } from './art.js';

import { isDefender } from './matchups.js';
import { jerseyPrint, tintKit } from './sideline.js';
export { isDefender };
const white = '#ecf6ff',
  ink = '#111529',
  red = '#ee163c',
  skin = '#985039',
  hair = '#201727';
const sides = [-1, 1],
  down = new T.Vector3(0, -1, 0);
const smooth = (v) => ((v = Math.min(1, Math.max(0, v))), v * v * (3 - 2 * v));
const vector = () => new T.Vector3();

// Cross sections run from bottom to top, with optional depth offset.
function form(g, c, rows, n = 12) {
  const p = [],
    uv = [],
    ix = [];
  for (let i = 0; i < rows.length; i++) {
    const [y, w, d, z = 0] = rows[i];
    for (let j = 0; j < n; j++) {
      const a = (2 * pi * j) / n,
        k = i * n + j,
        l = i * n + ((j + 1) % n);
      p.push(w * sin(a), y, d * cos(a) + z);
      uv.push(j / n, i / rows.length);
      if (i) ix.push(k - n, l - n, k, l - n, l, k);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(ix);
  geo.computeVertexNormals();
  mesh(g, geo, c);
}
function oval(g, c, x, y, z, w, h, d) {
  const small = Math.max(w, h, d) < 0.09;
  const shape = mesh(g, new T.SphereGeometry(1, small ? 7 : 12, small ? 5 : 8), c, x, y, z);
  shape.scale.set(w, h, d);
  return shape;
}
function head(g, field, blue) {
  if (field) {
    oval(g, blue, 0, 0.046, -0.01, 0.22, 0.23, 0.246);
    oval(g, ink, 0, 0.022, 0.141, 0.204, 0.119, 0.153);
    oval(g, '#3889cf', 0, 0.057, 0.157, 0.18, 0.05, 0.135);
    for (const s of sides) {
      path(
        g,
        '#9ddfff',
        0.004,
        [
          [s * 0.03, 0.07, 0.289],
          [s * 0.116, 0.065, 0.258],
          [s * 0.162, 0.063, 0.221],
        ],
        6,
      );
      box(g, white, 0.011, 0.037, 0.09, s * 0.213, 0.084, 0.015).rotation.x = -0.7;
      box(g, red, 0.011, 0.017, 0.056, s * 0.215, 0.073, 0.016).rotation.x = -0.7;
      oval(g, blue, s * 0.165, -0.02, 0.036, 0.059, 0.126, 0.128);
      oval(g, ink, s * 0.218, -0.01, 0.044, 0.012, 0.042, 0.039);
      path(
        g,
        white,
        0.014,
        [
          [0.203 * s, 0.003, 0.126],
          [0.173 * s, 0.002, 0.25],
          [0, 0.002, 0.306],
        ],
        6,
      );
      path(
        g,
        white,
        0.014,
        [
          [0.2 * s, 0.008, 0.083],
          [0.153 * s, -0.105, 0.224],
          [0, -0.113, 0.274],
        ],
        6,
      );
      path(
        g,
        white,
        0.009,
        [
          [0.068 * s, 0.002, 0.302],
          [0.068 * s, -0.058, 0.285],
          [0.067 * s, -0.108, 0.263],
        ],
        4,
      );
      path(
        g,
        white,
        0.012,
        [
          [0.038 * s, 0.136, 0.213],
          [0.038 * s, 0.23, 0.13],
          [0.038 * s, 0.27, 0.009],
          [0.038 * s, 0.214, -0.18],
        ],
        9,
      );
    }
    box(g, white, 0.106, 0.063, 0.034, 0, -0.103, 0.182);
  } else {
    form(
      g,
      skin,
      [
        [-0.154, 0, 0, 0.067],
        [-0.137, 0.079, 0.103, 0.052],
        [-0.052, 0.132, 0.144, 0.024],
        [0.035, 0.149, 0.163],
        [0.124, 0.132, 0.157],
        [0.191, 0.082, 0.095],
        [0.207, 0, 0],
      ],
      16,
    );
    for (const s of sides) {
      oval(g, skin, s * 0.145, -0.018, 0.006, 0.03, 0.05, 0.032);
      oval(g, white, s * 0.062, 0.015, 0.148, 0.034, 0.011, 0.012);
      oval(g, ink, s * 0.061, 0.015, 0.159, 0.013, 0.014, 0.009);
      box(g, white, 0.006, 0.006, 0.006, s * 0.063, 0.019, 0.169);
      path(
        g,
        '#683021',
        0.006,
        [
          [s * 0.129, 0.02, 0.058],
          [s * 0.095, -0.059, 0.1],
          [s * 0.058, -0.119, 0.099],
        ],
        5,
      );
      box(g, hair, 0.081, 0.017, 0.018, s * 0.063, 0.044, 0.15).rotation.z = s * 0.22;
    }
    oval(g, skin, 0, -0.021, 0.166, 0.024, 0.034, 0.027);
    box(g, '#55232a', 0.083, 0.013, 0.018, 0, -0.073, 0.167);
    form(g, hair, [
      [0.064, 0.145, 0.165],
      [0.109, 0.164, 0.176],
      [0.192, 0.147, 0.164],
      [0.22, 0.114, 0.127],
      [0.228, 0, 0],
    ]);
    form(g, blue, [
      [0.063, 0.151, 0.17],
      [0.076, 0.166, 0.185],
      [0.127, 0.17, 0.183],
      [0.133, 0.143, 0.164],
    ]);
    form(g, white, [
      [0.095, 0.17, 0.187],
      [0.107, 0.17, 0.187],
    ]);
    for (let i = 0; i < 15; i++) {
      const radius = 0.118 * Math.sqrt(i / 15);
      oval(
        g,
        i % 2 ? '#301e20' : hair,
        cos(i * 2.4) * radius,
        0.212 - 0.021 * (i / 15),
        sin(i * 2.4) * radius,
        0.05,
        0.047,
        0.056,
      );
    }
    box(g, white, 0.033, 0.025, 0.012, 0, 0.091, 0.19);
  }
}
function jersey(g, field, blue) {
  const w = field ? 0.36 : 0.294;
  form(
    g,
    white,
    [
      [-0.057, 0, 0],
      [-0.049, 0.225, 0.155],
      [0.012, 0.253, 0.17],
      [0.092, 0.22, 0.151],
      [0.217, 0.24, 0.168],
      [0.4, w * 0.96, 0.193],
      [0.51, w, 0.198],
      [0.583, w, 0.181],
      [0.66, 0.178, 0.134],
      [0.68, 0.112, 0.11],
      [0.68, 0, 0],
    ],
    16,
  );
  cyl(g, skin, 0.102, 0.119, 0.212, 0, 0.729, 0.02);
  form(g, blue, [
    [0.634, 0.231, 0.157],
    [0.656, 0.203, 0.15],
    [0.682, 0.122, 0.117],
  ]);
  form(g, blue, [
    [-0.084, 0.229, 0.165],
    [-0.04, 0.249, 0.176],
    [0.03, 0.254, 0.177],
  ]);
  form(g, field ? white : red, [
    [0, 0.256, 0.179],
    [0.012, 0.257, 0.179],
  ]);
  for (const s of sides) {
    path(
      g,
      blue,
      0.019,
      [
        [s * 0.19, 0.044, 0.092],
        [s * 0.204, 0.238, 0.084],
        [s * (w - 0.046), 0.411, 0.106],
        [s * (w - 0.04), 0.561, 0.088],
        [s * 0.205, 0.633, 0.053],
      ],
      9,
    );
    if (!field)
      path(
        g,
        blue,
        0.015,
        [
          [s * 0.222, 0.615, 0.05],
          [s * 0.226, 0.553, 0.126],
          [s * 0.255, 0.442, 0.111],
          [s * 0.253, 0.408, -0.064],
          [s * 0.218, 0.513, -0.13],
          [s * 0.215, 0.617, -0.063],
        ],
        9,
      );
  }
  // Neck tape, stitched shoulder panels and contrasting trim.
  for (const s of sides) {
    path(
      g,
      '#91aed9',
      0.006,
      [
        [s * 0.19, 0.097, 0.083],
        [s * 0.18, 0.213, 0.127],
        [s * (w - 0.071), 0.438, 0.134],
        [s * (w - 0.074), 0.553, 0.125],
      ],
      7,
    );
    path(
      g,
      blue,
      0.009,
      [
        [s * 0.169, 0.615, 0.1],
        [s * 0.082, 0.557, 0.185],
        [0, 0.558, 0.194],
      ],
      5,
    );
    box(g, blue, 0.159, 0.026, 0.013, 0, 0.531, s * 0.198);
    for (let j = -2; j <= 2; j++) box(g, white, 0.016, 0.014, 0.017, j * 0.026, 0.531, s * 0.2);
    box(g, red, 0.069, 0.024, 0.012, s * 0.143, 0.491, 0.171).rotation.y = s * 0.38;
  }
}
function segments(g, k, field, blue) {
  if (k === 'arm') {
    form(g, skin, [
      [-0.385, 0, 0],
      [-0.367, 0.076, 0.079],
      [-0.288, 0.082, 0.087],
      [-0.167, 0.103, 0.111],
      [-0.061, 0.116, 0.111],
      [0.007, 0.102, 0.101],
      [0.068, 0.071, 0.075],
      [0.077, 0, 0],
    ]);
    if (field) {
      form(g, white, [
        [-0.206, 0.111, 0.116],
        [-0.155, 0.15, 0.136],
        [-0.07, 0.177, 0.162],
        [0.04, 0.17, 0.16],
        [0.104, 0.121, 0.108],
        [0.119, 0, 0],
      ]);
      for (let i = 0; i < 2; i++)
        cyl(g, blue, 0.156 - i * 0.018, 0.148 - i * 0.018, 0.021, 0, -0.141 - i * 0.031, 0);
    } else oval(g, skin, 0, -0.012, 0, 0.115, 0.128, 0.105);
  } else if (k === 'forearm') {
    form(g, field ? skin : blue, [
      [-0.303, 0.051, 0.052],
      [-0.191, 0.062, 0.068],
      [-0.086, 0.083, 0.083],
      [-0.016, 0.075, 0.079],
      [0.036, 0.053, 0.055],
      [0.056, 0, 0],
    ]);
    cyl(g, field ? blue : white, 0.068, 0.059, 0.074, 0, -0.246, 0);
    cyl(g, red, 0.062, 0.061, 0.017, 0, -0.27, 0);
  } else if (k === 'hand') {
    const tint = field ? blue : skin;
    oval(g, tint, 0, 0.039, 0, 0.065, 0.078, 0.044);
    for (let i = -2; i <= 2; i++) {
      const outer = Math.abs(i) === 2;
      const tip = group(g, i * 0.021, outer ? 0.052 : 0.078, 0);
      tip.rotation.z = -i * 0.31;
      tip.scale.y = outer ? 0.8 : 1;
      form(
        tip,
        tint,
        [
          [0, 0.018, 0.019],
          [0.044, 0.017, 0.018, 0.002],
          [0.092, 0.014, 0.017, 0.008],
          [0.099, 0, 0, 0.011],
        ],
        6,
      );
      if (field) box(tip, white, 0.024, 0.013, 0.008, 0, 0.051, 0.019);
    }
    if (field) box(g, white, 0.076, 0.025, 0.021, 0, 0.047, 0.038);
  } else if (k === 'thigh') {
    form(g, field ? blue : skin, [
      [-0.513, 0, 0],
      [-0.465, 0.094, 0.099],
      [-0.31, 0.114, 0.127],
      [-0.095, 0.134, 0.142],
      [0.016, 0.126, 0.132],
      [0.078, 0, 0],
    ]);
    const end = field ? -0.427 : -0.32;
    form(g, field ? blue : white, [
      [end - 0.02, 0.119, 0.131],
      [end, 0.147, 0.155],
      [-0.167, 0.151, 0.159],
      [-0.057, 0.14, 0.152],
      [0.032, 0.118, 0.137],
      [0.043, 0, 0],
    ]);
    cyl(g, field ? white : blue, 0.153, 0.154, 0.034, 0, end + 0.025, 0);
    cyl(g, red, 0.153, 0.153, 0.013, 0, end + 0.058, 0);
    for (const s of sides)
      path(
        g,
        field ? white : blue,
        0.011,
        [
          [s * 0.136, -0.034, 0.041],
          [s * 0.149, -0.197, 0.041],
          [s * 0.141, end + 0.065, 0.046],
        ],
        4,
      );
  } else if (k === 'shin') {
    form(g, blue, [
      [-0.465, 0.054, 0.06],
      [-0.304, 0.068, 0.074],
      [-0.165, 0.093, 0.099],
      [-0.097, 0.083, 0.089],
      [-0.042, 0.099, 0.105],
      [0.011, 0.097, 0.09],
      [0.066, 0, 0],
    ]);
    cyl(g, white, 0.086, 0.06, 0.202, 0, -0.346, 0);
    cyl(g, blue, 0.086, 0.084, 0.024, 0, -0.271, 0);
  } else {
    form(g, ink, [
      [-0.113, 0, 0, 0.063],
      [-0.107, 0.097, 0.179, 0.071],
      [-0.081, 0.1, 0.177, 0.071],
      [-0.069, 0.099, 0.165, 0.071],
    ]);
    form(g, white, [
      [-0.087, 0.102, 0.18, 0.071],
      [-0.063, 0.102, 0.182, 0.071],
      [-0.048, 0.091, 0.162, 0.071],
    ]);
    form(g, red, [
      [-0.061, 0.101, 0.179, 0.071],
      [-0.021, 0.098, 0.17, 0.06],
      [0.027, 0.087, 0.106, 0.014],
      [0.064, 0.078, 0.08],
      [0.069, 0, 0],
    ]);
    for (let j = 0; j < 4; j++)
      box(g, white, 0.094, 0.009, 0.017, 0, 0.024 - j * 0.011, 0.12 + j * 0.022).rotation.y =
        j % 2 ? 0.23 : -0.23;
    for (const s of sides)
      path(
        g,
        ink,
        0.008,
        [
          [s * 0.083, 0.017, -0.018],
          [s * 0.098, -0.03, 0.062],
          [s * 0.09, -0.014, 0.121],
        ],
        4,
      );
  }
}

// Draw all players from one copy of each body part. No scene graph per
// opponent and no animation clocks: seeking the replay resamples the pose.
export function defenders(scene, field, shadow) {
  const blue = field ? '#1037bb' : '#271961';
  const pool = [],
    base = new T.Object3D(),
    q = new T.Object3D(),
    world = new T.Matrix4();
  const shades = [new T.Color(0.82, 0.68, 0.62), new T.Color(1, 1, 1), new T.Color(1.17, 1.09, 0.98)];
  let tint;
  const point = vector(),
    waist = vector(),
    ankle = vector(),
    hip = vector(),
    knee = vector(),
    axis = vector(),
    bend = vector();
  const shoulder = vector(),
    elbow = vector(),
    wrist = vector(),
    neck = vector(),
    chest = new T.Object3D();
  function part(build, capacity = 32, cloth = false) {
    const g = group(scene);
    build(g);
    batch(g);
    scene.remove(g);
    const m = g.children[0];
    if (m.material.isMeshPhongMaterial) tintKit(m.geometry, cloth);
    const b = new T.InstancedMesh(m.geometry, m.material, capacity);
    b.count = 0;
    b.frustumCulled = false;
    b.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(b);
    pool.push(b);
    return b;
  }
  const torso = part((g) => jersey(g, field, blue), 32, true),
    face = part((g) => head(g, field, blue));
  const [arm, forearm, hand, thigh, shin, shoe] = ['arm', 'forearm', 'hand', 'thigh', 'shin', 'shoe'].map(
    (k) => part((g) => segments(g, k, field, blue), 64),
  );
  const contact = part((g) => shade(g, shadow, 2.26, 1.66));
  const floor = part((g) => {
    for (const [radius, width, color] of [
      [1.053, 0.034, '!#4b0821'],
      [1, 0.045, '!#ff163b'],
      [0.943, 0.013, '!#fff5d8'],
    ]) {
      const ring = mesh(
        g,
        new T.CylinderGeometry(radius - width, radius + width, 0.002, 40, 1, true),
        color,
        0,
        0.047,
        0,
      );
      ring.position.y += radius === 1 ? 0.003 : 0;
    }
  });
  const marker = part((g) => {
    for (const s of sides) {
      for (const [length, w, color, z] of [
        [1.17, 0.39, '!#530c29', 0],
        [1.11, 0.335, '!#fffaf2', 0.03],
        [1.04, 0.25, '!#ff0638', 0.063],
      ]) {
        box(g, color, length, w, 0.035, 0, 0, z).rotation.z = (s * pi) / 4;
      }
    }
  });
  const print = jerseyPrint(scene, true);
  pool.push(print.out);
  function stamp(b) {
    q.updateMatrix();
    if (field ? b === forearm : b === face || b === arm || b === hand) b.setColorAt(b.count, tint);
    b.setMatrixAt(b.count++, world.multiplyMatrices(base.matrix, q.matrix));
  }
  function rigid(b, p, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    q.position.copy(p);
    q.rotation.set(rx, ry, rz, 'YXZ');
    q.scale.set(sx, sy, sz);
    stamp(b);
  }
  function bone(b, start, end, length) {
    q.position.copy(start);
    axis.subVectors(end, start);
    q.scale.set(1, axis.length() / length, 1);
    q.quaternion.setFromUnitVectors(down, axis.normalize());
    stamp(b);
  }
  function pose(r, x, d, at, impact = -1) {
    const seed = at * 0.357 + x * 2.41;
    const roster = Math.abs(Math.floor(at * 721 + x * 7));
    tint = shades[roster % 3];
    const side = Math.sign(x) || (sin(seed) > 0 ? 1 : -1);
    const hit = impact >= 0;
    const u = hit ? smooth(impact / 0.55) : 0;
    const guard = smooth((26 - d) / 16),
      close = smooth((12 - d) / 11);
    const pursuit = Math.min(1, Math.max(-1, (r.x - x) * 0.65));
    const stride = sin(r.t * 16 + seed),
      shuffle = sin(r.t * 7 + seed);
    const planted = guard * (1 - u);
    const spread = guard * (1 - 0.49 * u);
    const react = close * pursuit;
    // Close down from behind the line, then hold the collision plane.
    base.position.set(x + (4.24 - Math.abs(x)) * side * u, 0, -d - 2.2 * (1 - guard) - 1.6 * u);
    base.rotation.set(0, u * side * 4.05, 0);
    base.updateMatrix();
    rigid(contact, point.set(0, 0, 0));
    if (!hit && d >= -0.46) {
      rigid(floor, point.set(0, 0, 0), 0, 0, 0, 1, 1, 0.69);
      const size = 1 + 0.12 * smooth((d - 8) / 22);
      rigid(marker, point.set(0, 2.76 + 0.036 * sin(r.t * 6 + seed), 0), -0.11, -x * 0.062, 0, size, size, 1);
    }
    const sway = planted * (field ? 0.061 : 0.086) * shuffle + react * 0.05;
    const lift = hit ? 0.3 * sin(pi * u) : 0;
    const contest = close * (1 - Math.abs(pursuit) * 0.7) * (hit ? 0 : 1);
    const jump = field ? 0 : contest * smooth((r.y - 0.18) / 1.1) * 0.29;
    waist.set(
      sway,
      0.968 -
        0.123 * planted +
        0.048 * Math.abs(stride) * (1 - guard) +
        0.03 * shuffle * shuffle * planted +
        lift +
        jump,
      0,
    );
    chest.position.copy(waist);
    chest.rotation.set(
      0.13 + planted * (field ? 0.35 : 0.126) - u * 0.64,
      react * 0.355 + 0.13 * stride * (1 - guard),
      -0.12 * sway - 0.108 * react - 0.29 * side * u,
      'YXZ',
    );
    chest.updateMatrix();
    rigid(torso, waist, chest.rotation.x, chest.rotation.y, chest.rotation.z);
    print.apply(world, 10 + (roster % 90));
    neck.set(0, 0.836, 0.015).applyMatrix4(chest.matrix);
    rigid(
      face,
      neck,
      0.04 - 0.21 * contest + 0.19 * u,
      pursuit * (0.29 + 0.42 * close),
      -0.08 * shuffle - 0.25 * side * u,
    );
    for (const s of sides) {
      const foot = sin(r.t * 16 + seed + (s * pi) / 2);
      const step = Math.max(0, foot) * (1 - guard);
      const shift = Math.max(0, s * shuffle) * planted;
      hip.set(sway + s * 0.124, waist.y - 0.023, 0);
      ankle.set(
        s * (0.162 + 0.322 * spread) + s * shift * 0.082,
        0.113 + step * 0.25 + shift * 0.052 + lift * 0.75 + jump,
        s * (0.31 * stride * (1 - guard) + 0.125 * guard) - step * 0.155,
      );
      // Solve equal length bones toward a forward, slightly open knee.
      axis.subVectors(ankle, hip);
      const extension = Math.sqrt(Math.max(0, 0.466 * 0.466 - axis.lengthSq() * 0.25));
      axis.normalize();
      bend.set(0.38 * s * spread, 0, 1);
      bend.addScaledVector(axis, -bend.dot(axis)).normalize();
      knee.lerpVectors(hip, ankle, 0.5).addScaledVector(bend, extension);
      bone(thigh, hip, knee, 0.46);
      bone(shin, knee, ankle, 0.46);
      rigid(shoe, ankle, 0.56 * step, s * (0.14 + 0.29 * spread));
      shoulder.set(s * (field ? 0.352 : 0.297), 0.526, 0).applyMatrix4(chest.matrix);
      const reach = Math.max(0, s * react),
        raise = contest * (field ? 0.29 : 0.83) + reach * 0.23 + u * 0.6;
      const pump = s * stride * (1 - guard);
      const lateral = 0.08 + 0.245 * spread - 0.078 * raise;
      elbow.set(s * lateral, -0.3 + 0.223 * spread + 0.208 * raise, -0.24 * pump + 0.064 * spread);
      elbow.setLength(0.357).add(shoulder);
      wrist.set(
        s * (0.039 + 0.242 * spread - 0.124 * raise),
        0.047 + 0.04 * spread + 0.272 * raise + 0.159 * pump,
        0.296 - 0.18 * spread + reach * 0.12,
      );
      wrist.setLength(0.299).add(elbow);
      bone(arm, shoulder, elbow, 0.354);
      bone(forearm, elbow, wrist, 0.296);
      rigid(hand, wrist, 0.69 * (1 - guard) + 0.14, -s * 0.23, -s * (0.28 + spread * 0.84 - 0.83 * raise));
    }
  }
  return {
    move(r, cam, reverse = false) {
      for (const b of pool) b.count = 0;
      for (const o of r.items) {
        if (o.gone || o.d > 81 || o.d < -2.2 || !isDefender(o, field)) continue;
        if ((r.trial && o.at > r.trial * 250) || (reverse && o.d > 0 && o.d < 4.9)) continue;
        pose(r, o.x, o.d, o.at);
      }
      if (r.impacts)
        for (const hit of r.impacts) {
          const t = r.t - hit.t;
          if (t >= 0 && t < 0.55) pose(r, hit.x, hit.at - r.distance, hit.at, t);
        }
      for (const b of pool)
        if (b.count) {
          b.instanceMatrix.needsUpdate = true;
          if (b.instanceColor) b.instanceColor.needsUpdate = true;
        }
    },
  };
}
