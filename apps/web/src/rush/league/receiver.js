import * as T from './engine.js';
import { group, mesh, box, cyl, shade, batch, pi, sin, cos } from './art.js';
import { sportsBall } from './player.js';
import { tintKit } from './sideline.js';

const red = '#d31132',
  dark = '#9f0f2c',
  gold = '#ffbc22',
  white = '#fff7e9',
  ink = '#161a2c',
  skin = '#a65336';
const both = [-1, 1],
  down = new T.Vector3(0, -1, 0),
  vec = () => new T.Vector3();
const smooth = (x) => ((x = Math.max(0, Math.min(1, x))), x * x * (3 - 2 * x));

// Tailored, elliptical cross sections. Keep the silhouette readable from
// the thrower's camera without the detail cost of the playable runner.
function form(g, c, sections, n = 10) {
  const p = [],
    uv = [],
    indices = [];
  for (let i = 0; i < sections.length; i++) {
    const [y, w, d, z = 0] = sections[i];
    for (let j = 0; j < n; j++) {
      const angle = (2 * pi * j) / n,
        k = i * n + j,
        l = i * n + ((j + 1) % n);
      p.push(w * sin(angle), y, z + d * cos(angle));
      uv.push(j / n, i / (sections.length - 1));
      if (i) indices.push(k - n, l - n, k, l - n, l, k);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  mesh(g, geo, c);
}
function oval(g, c, x, y, z, w, h, d, n = 10) {
  mesh(g, new T.SphereGeometry(1, n, Math.max(4, Math.floor(n * 0.64))), c, x, y, z).scale.set(w, h, d);
}
function wire(g, c, w, coords) {
  const curve = new T.CatmullRomCurve3(coords.map((p) => new T.Vector3(...p)));
  mesh(g, new T.TubeGeometry(curve, coords.length + 1, w, 4), c);
}
function jersey(g) {
  form(g, white, [
    [-0.122, 0, 0],
    [-0.091, 0.203, 0.138],
    [-0.014, 0.244, 0.162],
    [0.077, 0.219, 0.151],
    [0.1, 0, 0],
  ]);
  form(
    g,
    red,
    [
      [0.02, 0.23, 0.15],
      [0.153, 0.219, 0.145],
      [0.315, 0.275, 0.173],
      [0.455, 0.337, 0.184],
      [0.556, 0.347, 0.178],
      [0.62, 0.29, 0.158],
      [0.674, 0.128, 0.101],
      [0.68, 0, 0],
    ],
    16,
  );
  cyl(g, dark, 0.238, 0.242, 0.055, 0, 0.039, 0, 14);
  box(g, gold, 0.109, 0.053, 0.026, 0, 0.041, 0.232);
  cyl(g, skin, 0.108, 0.125, 0.146, 0, 0.685, 0, 12);
  form(g, gold, [
    [0.627, 0.264, 0.164],
    [0.648, 0.223, 0.147],
    [0.677, 0.128, 0.111],
  ]);
  for (const s of both) {
    wire(g, dark, 0.018, [
      [s * 0.19, 0.069, 0.099],
      [s * 0.202, 0.22, 0.104],
      [s * 0.271, 0.44, 0.112],
      [s * 0.282, 0.57, 0.117],
    ]);
    wire(g, white, 0.012, [
      [s * 0.154, 0.631, 0.137],
      [s * 0.091, 0.569, 0.18],
      [0, 0.544, 0.187],
    ]);
    box(g, dark, 0.17, 0.04, 0.013, s * 0.205, 0.517, 0.151).rotation.y = s * 0.43;
    for (const front of both) {
      // Piped varsity 88, angled to follow the front and back of the pads.
      const number = group(g, s * 0.077, 0.365, front * 0.175);
      number.rotation.set(-front * 0.097, (front > 0 ? 0 : pi) + front * s * 0.147, 0, 'YXZ');
      for (let i = 0; i < 2; i++) {
        const w = i ? 0.029 : 0.043,
          c = i ? white : gold;
        for (const j of both) box(number, c, w, 0.226, 0.006, 0.043 * j, 0, 0.003 + i * 0.005);
        for (let j = -1; j <= 1; j++) box(number, c, 0.102, w, 0.008, 0, 0.098 * j, 0.004 + i * 0.005);
      }
    }
  }
}
function helmet(g) {
  oval(g, red, 0, 0.024, 0, 0.216, 0.231, 0.234, 16);
  oval(g, ink, 0, -0.012, 0.13, 0.194, 0.124, 0.151, 12);
  oval(g, '#385986', 0, 0.033, 0.162, 0.174, 0.061, 0.126);
  wire(g, white, 0.015, [
    [-0.19, 0.012, 0.101],
    [-0.167, 0.013, 0.221],
    [0, 0.014, 0.291],
    [0.167, 0.013, 0.221],
    [0.19, 0.012, 0.101],
  ]);
  wire(g, white, 0.012, [
    [-0.186, 0.01, 0.117],
    [-0.124, -0.118, 0.223],
    [0, -0.139, 0.253],
    [0.124, -0.118, 0.223],
    [0.186, 0.01, 0.117],
  ]);
  wire(g, white, 0.015, [
    [0, 0.144, 0.205],
    [0, 0.232, 0.109],
    [0, 0.254, 0],
    [0, 0.186, -0.164],
    [0, 0.026, -0.231],
  ]);
  for (const s of both) {
    oval(g, dark, s * 0.172, -0.052, 0.026, 0.061, 0.114, 0.12);
    oval(g, ink, s * 0.225, -0.031, 0.044, 0.012, 0.037, 0.035, 8);
    wire(g, white, 0.008, [
      [s * 0.082, 0.014, 0.279],
      [s * 0.08, -0.043, 0.271],
      [s * 0.08, -0.131, 0.238],
    ]);
    wire(g, '#b5eaff', 0.004, [
      [s * 0.043, 0.06, 0.279],
      [s * 0.113, 0.051, 0.251],
      [s * 0.144, 0.034, 0.229],
    ]);
    wire(g, gold, 0.009, [
      [s * 0.028, 0.149, 0.202],
      [s * 0.028, 0.233, 0.106],
      [s * 0.028, 0.253, 0],
      [s * 0.028, 0.178, -0.164],
    ]);
    box(g, white, 0.015, 0.047, 0.098, s * 0.209, 0.066, 0.019).rotation.x = -0.46;
  }
}
function kit(g, part) {
  switch (part) {
    case 'thigh':
      form(g, white, [
        [-0.483, 0, 0],
        [-0.444, 0.095, 0.105],
        [-0.39, 0.124, 0.127],
        [-0.199, 0.144, 0.154],
        [-0.077, 0.13, 0.139],
        [0.029, 0.115, 0.117],
        [0.048, 0, 0],
      ]);
      for (let j = 0; j < 2; j++) cyl(g, j ? gold : red, 0.129, 0.125, 0.021, 0, -0.39 + 0.029 * j, 0, 10);
      for (const s of both)
        wire(g, red, 0.018, [
          [s * 0.13, -0.067, 0],
          [s * 0.142, -0.19, 0.011],
          [s * 0.124, -0.37, 0.029],
        ]);
      break;
    case 'shin':
      form(g, red, [
        [-0.455, 0.056, 0.061],
        [-0.235, 0.08, 0.08],
        [-0.142, 0.092, 0.093],
        [-0.066, 0.079, 0.087],
        [0.004, 0.091, 0.098],
        [0.054, 0, 0],
      ]);
      cyl(g, white, 0.081, 0.057, 0.209, 0, -0.35, 0, 10);
      cyl(g, gold, 0.085, 0.083, 0.024, 0, -0.22, 0, 10);
      oval(g, white, 0, 0.003, 0.038, 0.084, 0.102, 0.08, 8);
      break;
    case 'foot':
      form(g, red, [
        [-0.089, 0.098, 0.166, 0.073],
        [-0.037, 0.098, 0.166, 0.071],
        [0.004, 0.079, 0.145, 0.042],
        [0.058, 0.067, 0.068],
        [0.061, 0, 0],
      ]);
      form(g, white, [
        [-0.108, 0, 0, 0.068],
        [-0.105, 0.09, 0.162, 0.073],
        [-0.082, 0.098, 0.174, 0.074],
        [-0.067, 0.097, 0.173, 0.074],
      ]);
      for (let i = 0; i < 3; i++) box(g, white, 0.086, 0.01, 0.014, 0, 0.024 - i * 0.012, 0.106 + i * 0.027);
      for (const s of both)
        for (const z of [-0.036, 0.151]) cyl(g, gold, 0.017, 0.013, 0.026, s * 0.055, -0.112, z, 6);
      break;
    case 'arm':
      form(g, skin, [
        [-0.367, 0, 0],
        [-0.339, 0.067, 0.07],
        [-0.216, 0.091, 0.092],
        [-0.109, 0.104, 0.112],
        [0.021, 0.073, 0.081],
      ]);
      form(g, red, [
        [-0.198, 0.11, 0.112],
        [-0.151, 0.135, 0.142],
        [-0.068, 0.149, 0.153],
        [0.03, 0.145, 0.149],
        [0.104, 0.12, 0.104],
        [0.133, 0, 0],
      ]);
      cyl(g, white, 0.143, 0.137, 0.033, 0, -0.138, 0, 10);
      cyl(g, gold, 0.137, 0.126, 0.026, 0, -0.169, 0, 10);
      break;
    case 'forearm':
      form(g, skin, [
        [-0.309, 0.052, 0.052],
        [-0.222, 0.057, 0.062],
        [-0.068, 0.075, 0.079],
        [0.002, 0.065, 0.074],
        [0.036, 0, 0],
      ]);
      cyl(g, white, 0.066, 0.054, 0.077, 0, -0.26, 0, 9);
      cyl(g, red, 0.064, 0.066, 0.017, 0, -0.242, 0, 9);
      break;
    case 'glove':
      oval(g, gold, 0, 0.056, 0, 0.068, 0.085, 0.044);
      box(g, white, 0.079, 0.025, 0.055, 0, 0.028, 0.02);
      for (let i = -2; i <= 2; i++) {
        const tip = group(g, 0.021 * i, 0.095, 0);
        tip.rotation.z = -i * 0.202;
        tip.rotation.x = 0.21;
        const length = 0.101 - 0.012 * Math.abs(i);
        cyl(tip, gold, 0.012, 0.016, length, 0, length / 2, 0, 6);
        cyl(tip, white, 0.013, 0.014, 0.015, 0, length * 0.77, 0, 6);
      }
  }
}

export function receiver(scene, shadow) {
  const root = group(scene);
  root.visible = false;
  const footShadow = shade(root, shadow, 1.8, 1.5);
  const ball = group(root);
  sportsBall(ball, true);
  const torso = group(root),
    head = group(root);
  jersey(torso);
  batch(torso);
  tintKit(torso.children[0].geometry, true);
  helmet(head);
  batch(head);
  tintKit(head.children[0].geometry);
  // The two halves of each limb share a single draw. All positions below
  // live in pass space, whose origin is exactly below the arriving ball.
  const parts = {};
  for (const k of ['thigh', 'shin', 'foot', 'arm', 'forearm', 'glove']) {
    const template = new T.Group();
    kit(template, k);
    batch(template);
    const { geometry, material } = template.children[0];
    tintKit(geometry);
    const pair = new T.InstancedMesh(geometry, material, 2);
    pair.frustumCulled = false;
    pair.instanceMatrix.setUsage(T.DynamicDrawUsage);
    root.add(pair);
    parts[k] = pair;
  }
  const dummy = new T.Object3D();
  const spiral = new T.Object3D();
  const hip = vec(),
    knee = vec(),
    ankle = vec(),
    shoulder = vec(),
    elbow = vec(),
    wrist = vec();
  const contact = vec(),
    target = vec(),
    axis = vec(),
    pole = vec(),
    goal = vec(),
    bend = vec();
  function stamp(k, i) {
    dummy.updateMatrix();
    const part = parts[k];
    part.setMatrixAt(i, dummy.matrix);
    if (i === 1) part.instanceMatrix.needsUpdate = true;
  }
  function bone(k, i, a, b, length) {
    axis.subVectors(b, a);
    dummy.position.copy(a);
    dummy.scale.set(1, axis.length() / length, 1);
    dummy.quaternion.setFromUnitVectors(down, axis.normalize());
    stamp(k, i);
  }
  // Two-link IK keeps the knee / elbow hinge stable while tracking the
  // moving ball and each foot's independent takeoff and landing.
  function hinge(a, b, mid, length, guide) {
    axis.subVectors(b, a);
    const reach = Math.sqrt(Math.max(0, length * length - axis.lengthSq() * 0.25));
    axis.normalize();
    bend.copy(guide).addScaledVector(axis, -axis.dot(guide)).normalize();
    mid.lerpVectors(a, b, 0.5).addScaledVector(bend, reach);
  }
  return (r, o, elapsed) => {
    root.visible = !!o;
    if (!o) return;
    const pass = elapsed != null,
      side = o.x < 0 ? -1 : 1;
    const t = Math.max(-0.45, elapsed ?? o.lead ?? 0);
    const gather = pass ? smooth((t + 0.44) / 0.305) : 0;
    const close = pass ? smooth((t + 0.15) / 0.139) : 0;
    const tuck = pass ? smooth((t - 0.05) / 0.29) : 0;
    const away = pass ? smooth((t - 0.21) / 0.5) : 0;
    const inAir = pass ? Math.max(0, 1 - ((t - 0.008) / 0.24) ** 2) : 0;
    const load = pass ? smooth((t + 0.425) / 0.133) * (1 - smooth((t + 0.292) / 0.127)) : 0;
    const settle = pass ? smooth((t - 0.195) / 0.094) * (1 - smooth((t - 0.289) / 0.152)) : 0;
    const cycle = r.t * 15.4 + o.at * 0.391;
    const drive = 1 - gather + 0.88 * away;
    const waiting = 1 - smooth((t + 0.45) / 0.114);
    const step = sin(cycle);
    const hipYaw = -side * (0.89 - 0.63 * gather + 2.82 * away);
    const turn = -side * (0.67 - 0.59 * gather + 2.94 * away) + 0.084 * step * drive;
    const lift = 0.223 * inAir;
    const x = side * (0.53 * (1 - gather) + 0.39 * away + 0.047 * waiting * sin(r.t * 5.4));
    const y = 0.935 + 0.035 * step * step * drive + lift - 0.118 * load - 0.107 * settle;
    const z = -0.667;
    root.position.set(o.x, 0, -o.d - 5.4 * t);
    torso.position.set(x, y, z);
    torso.rotation.set(
      0.13 - 0.173 * gather + 0.28 * away + 0.19 * (load + settle),
      turn,
      -side * (0.064 + 0.042 * load) * drive,
      'YXZ',
    );
    torso.updateMatrix();
    head.position.set(0, 0.826, 0.014).applyMatrix4(torso.matrix);
    head.rotation.set(
      0.015 - 0.149 * gather + 0.21 * tuck,
      -side * (0.31 - 0.21 * gather + 2.92 * away),
      -0.043 * step * drive,
      'YXZ',
    );
    footShadow.position.set(x, 0.027, z);
    footShadow.scale.set(1.76 - 0.43 * inAir, 1.48 - 0.31 * inAir, 1);
    // Maintain the exact arrival point until the thrower hands over its ball.
    // Then carry it into a cradle in the receiver's rotating local frame.
    contact.set(0, 2.18, 0);
    goal.set(side * 0.104, 0.35, 0.405).applyMatrix4(torso.matrix);
    contact.lerp(goal, tuck);
    ball.visible = pass && elapsed >= 0.05;
    ball.position.copy(contact);
    if (ball.visible) {
      const flight = r.pass || r.lastAssist;
      const roll = flight ? (flight.hit - flight.start + 0.05) * 24 : 0;
      spiral.rotation.set(-0.3, -0.35 * side, roll);
      ball.rotation.set(-1.1, turn, -0.25 * side, 'YXZ');
      ball.quaternion.slerp(spiral.quaternion, 1 - tuck);
    }
    for (let i = 0; i < 2; i++) {
      const s = both[i],
        phase = cycle + i * pi;
      const move = sin(phase) * drive * (1 - 0.77 * waiting),
        swing = Math.max(0, -cos(phase)) * drive * (1 - 0.81 * waiting);
      const high = s === side;
      hip.set(x + s * 0.117 * cos(hipYaw), y - 0.026, z - s * 0.117 * sin(hipYaw));
      ankle.set(
        x + s * (0.173 + 0.09 * load) * cos(hipYaw) + 0.065 * move,
        0.123 + 0.212 * swing + lift + inAir * (high ? 0.321 : 0.064),
        z - s * 0.172 * sin(hipYaw) + 0.314 * move + (high ? 0.227 : -0.298) * inAir,
      );
      pole.set(sin(hipYaw) + s * 0.19, 0, cos(hipYaw));
      hinge(hip, ankle, knee, 0.45, pole);
      bone('thigh', i, hip, knee, 0.45);
      bone('shin', i, knee, ankle, 0.45);
      dummy.position.copy(ankle);
      dummy.scale.setScalar(1);
      dummy.rotation.set(0.47 * swing + inAir * (high ? 0.08 : 0.75), hipYaw + 0.122 * s, 0, 'YXZ');
      stamp('foot', i);

      shoulder.set(s * 0.316, 0.519, 0).applyMatrix4(torso.matrix);
      // Spread the gloves on approach, then draw them around the two seams.
      const reach = gather * (1 - close);
      target.set(s * (0.147 + 0.144 * reach), -0.099 + (high ? 0.024 : -0.024) * tuck, -0.11 + 0.046 * tuck);
      target.applyQuaternion(torso.quaternion);
      target.add(contact);
      const call = waiting * (high ? 1 : 0);
      wrist
        .set(
          s * (0.389 + call * (0.064 + 0.088 * sin(r.t * 8))),
          0.354 + 0.154 * move + 0.521 * call,
          0.197 + 0.164 * move,
        )
        .applyMatrix4(torso.matrix);
      wrist.lerp(target, gather);
      pole.set(s * 0.84, -1, -0.52).applyQuaternion(torso.quaternion);
      hinge(shoulder, wrist, elbow, 0.336, pole);
      bone('arm', i, shoulder, elbow, 0.354);
      bone('forearm', i, elbow, wrist, 0.305);
      dummy.position.copy(wrist);
      dummy.scale.setScalar(1);
      dummy.rotation.set(
        0.81 - 0.24 * gather - 0.54 * tuck - 0.66 * call,
        -s * (0.51 + 0.53 * gather),
        s * (0.18 - 0.22 * close + 0.32 * call * cos(r.t * 8)),
        'YXZ',
      );
      dummy.quaternion.premultiply(torso.quaternion);
      stamp('glove', i);
    }
  };
}
