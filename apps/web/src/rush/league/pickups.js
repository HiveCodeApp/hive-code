import * as T from './engine.js';
import {
  box,
  bar,
  mesh,
  ring,
  cyl,
  orb,
  panel,
  batch,
  canvas,
  text,
  shade,
  flat,
  radial,
  pi,
  tau,
  cos,
  sin,
} from './art.js';
import { colors } from './run.js';
// Pickups retain a bright silhouette edge when seen against a lit stand.
function solid(g, mat, draw, z, depth = 0.075, r = 0.026) {
  const shape = new T.Shape();
  draw(shape);
  const geo = new T.ExtrudeGeometry(shape, {
    steps: 1,
    depth,
    bevelEnabled: true,
    bevelThickness: r,
    bevelSegments: 3,
    bevelSize: r,
    curveSegments: 14,
  });
  return mesh(g, geo, mat, 0, 0, z);
}
function coin(g, field) {
  const r = 0.335;
  const gold = canvas(512, 512, (q, w, h) => {
    q.scale(2, 2);
    const gr = q.createLinearGradient(35, 4, 190, 238);
    for (const [t, c] of [
      [0, '#ffd81e'],
      [0.146, '#fffca9'],
      [0.41, '#ffec4e'],
      [0.65, '#ffb41c'],
      [1, '#ff8706'],
    ])
      gr.addColorStop(t, c);
    q.fillStyle = gr;
    q.fillRect(0, 0, 256, 256);
    const edge = q.createLinearGradient(0, 0, 0, 256);
    for (const [t, c] of [
      [0, '#bf4408'],
      [0.52, '#f5960a'],
      [1, '#fffaa7'],
    ])
      edge.addColorStop(t, c);
    q.strokeStyle = edge;
    q.lineWidth = 6;
    q.beginPath();
    q.arc(128, 128, 106, 0, tau);
    q.stroke();
    q.save();
    q.translate(128, 128);
    for (let j = 0; j < 28; j++) {
      q.rotate(tau / 28);
      q.fillStyle = '#ffeb97';
      q.fillRect(-3, 111, 6, 7);
    }
    q.rotate(field ? -0.74 : -0.51);
    const seams = new Path2D(
      field
        ? 'M-94 0Q0 -111 94 0Q0 111 -94 0ZM-39 0H39M-27 -14V14M0 -14V14M27 -14V14'
        : 'M-82 0A82 82 0 1 0 82 0A82 82 0 1 0 -82 0M-81 0H81M0 -81V81M-52 -62Q-19 0 -52 62M52 -62Q19 0 52 62',
    );
    q.lineJoin = q.lineCap = 'round';
    q.lineWidth = 15;
    q.translate(0, 6);
    q.strokeStyle = '#fff491';
    q.stroke(seams);
    q.translate(0, -8);
    q.strokeStyle = '#cd5a00';
    q.stroke(seams);
    q.restore();
    q.fillStyle = '#ffffff32';
    q.fill(new Path2D('M0 212L132 0H165L26 212ZM19 247L180 0H193L32 247Z'));
  });
  const metal = flat(gold, { side: T.DoubleSide });
  cyl(g, '#ff9405', r, r, 0.117, 0, 0, 0, 40).rotation.x = pi / 2;
  for (const s of [-1, 1]) {
    const face = mesh(g, new T.CircleGeometry(r * 0.98, 48), metal, 0, 0, s * 0.061);
    if (s === -1) face.rotation.y = pi;
    mesh(g, new T.TorusGeometry(r * 0.961, 0.022, 5, 40), '!#ffed62', 0, 0, 0.052 * s);
  }
  const glow = radial('#ffad0a', true);
  glow.opacity = 0.38;
  panel(g, glow, 1.39, 1.39, 0, 0, -0.095);
}
function shield(g) {
  const crest = (p) => {
    p.moveTo(0, 0.577);
    p.quadraticCurveTo(0.258, 0.436, 0.497, 0.396);
    p.quadraticCurveTo(0.54, -0.28, 0, -0.571);
    p.quadraticCurveTo(-0.542, -0.28, -0.497, 0.396);
    p.quadraticCurveTo(-0.258, 0.436, 0, 0.577);
  };
  solid(g, '#064886', crest, -0.107, 0.134, 0.052);
  solid(g, '!#a0fdff', crest, 0.023, 0.033, 0.03);
  solid(g, '#0bb9f9', crest, 0.047, 0.041).scale.set(0.846, 0.85, 1);
  const face = canvas(512, 512, (q, w, h) => {
    const gr = q.createLinearGradient(w * 0.22, 0, w * 0.71, h);
    for (const [x, c] of [
      [0, '#58f9ff'],
      [0.6, '#089afb'],
      [1, '#003fb2'],
    ])
      gr.addColorStop(x, c);
    q.fillStyle = gr;
    q.beginPath();
    q.moveTo(256, 8);
    q.quadraticCurveTo(411, 74, 484, 86);
    q.quadraticCurveTo(490, 377, 256, 508);
    q.quadraticCurveTo(22, 382, 28, 86);
    q.quadraticCurveTo(165, 60, 256, 8);
    q.fill();
    q.clip();
    q.fillStyle = '#0b3aab68';
    q.fillRect(256, 0, 256, 512);
    q.fillStyle = '#ffffff40';
    q.fill(new Path2D('M0 210L340 0H500L0 281Z'));
  });
  panel(g, flat(face, { transparent: true }), 0.913, 0.944, 0, 0, 0.118);
  const check = (p) => {
    p.moveTo(-0.236, 0.046);
    p.lineTo(-0.144, 0.13);
    p.lineTo(-0.056, 0.028);
    p.lineTo(0.172, 0.231);
    p.lineTo(0.243, 0.15);
    p.lineTo(-0.062, -0.168);
    p.closePath();
  };
  solid(g, '#07599d', check, 0.119, 0.023, 0.012).position.y = -0.038;
  solid(g, '!#fcffff', check, 0.153, 0.015, 0.013);
}
function magnet(g) {
  const u = (p) => {
    p.moveTo(-0.456, 0.432);
    p.lineTo(-0.456, -0.096);
    p.absarc(0, -0.096, 0.456, pi, tau, false);
    p.lineTo(0.456, 0.432);
    p.lineTo(0.199, 0.432);
    p.lineTo(0.199, -0.096);
    p.absarc(0, -0.096, 0.199, 0, pi, true);
    p.lineTo(-0.199, 0.432);
    p.closePath();
  };
  solid(g, '#8d0952', u, -0.15, 0.208, 0.035);
  solid(g, '#ff2768', u, 0.05, 0.046, 0.026);
  for (const s of [-1, 1]) {
    box(g, '#fff8d3', 0.322, 0.198, 0.321, s * 0.327, 0.403, -0.018, 0.034);
    box(g, '#4d165a', 0.32, 0.042, 0.321, s * 0.327, 0.283, -0.019, 0.015);
    box(g, '!#ffadc5', 0.032, 0.281, 0.017, s * 0.411, 0.071, 0.128, 0.006);
    box(g, '!#ffe25c', 0.047, 0.136, 0.06, s * 0.14, 0.514, 0.088, 0.014).rotation.z = -s * 0.6;
  }
}
function double(g) {
  const card = canvas(512, 512, (q, w, h) => {
    const gr = q.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#c88cff');
    gr.addColorStop(0.48, '#6e32d6');
    gr.addColorStop(1, '#311196');
    q.fillStyle = gr;
    q.fillRect(0, 0, w, h);
    q.fillStyle = '#cfbcff33';
    for (let i = 0; i < 12; i++) q.fillRect(i * 45, 0, 7, h);
    q.save();
    q.translate(255, 261);
    q.transform(1, 0, -0.115, 1, 0, 0);
    text(q, '2×', 0, 22, 304, '#330978', 396);
    text(q, '2×', 0, 0, 304, '#fff6dc', 396);
    q.restore();
  });
  for (let i = 0; i < 2; i++) {
    box(
      g,
      i ? '#a951ff' : '#5613a7',
      1.03,
      0.82,
      0.158,
      i ? 0 : -0.082,
      i ? 0 : 0.122,
      i ? 0 : -0.16,
      0.072,
    ).rotation.z = i ? 0 : 0.16;
    box(
      g,
      '!#e3dbff',
      0.986,
      0.757,
      0.058,
      i ? 0 : -0.082,
      i ? 0 : 0.122,
      i ? 0.074 : -0.085,
      0.028,
    ).rotation.z = i ? 0 : 0.16;
  }
  panel(g, flat(card), 0.935, 0.705, 0, 0, 0.109);
}
function flight(g) {
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const wing = (p) => {
        p.moveTo(0, 0);
        p.quadraticCurveTo(0.473 * s, 0.06, 0.606 * s, 0.409);
        p.lineTo(0.123 * s, 0.291);
        p.closePath();
      };
      const blade = solid(
        g,
        i === 0 ? '#fffbe2' : i === 1 ? '#ffe31f' : '#fc8815',
        wing,
        0.04 - i * 0.068,
        0.088,
        0.021,
      );
      blade.position.y = 0.083 - 0.198 * i;
      blade.scale.x = 1.2 - i * 0.167;
    }
  }
  solid(
    g,
    '#ffae09',
    (p) => {
      p.moveTo(-0.095, 0.36);
      p.lineTo(0.19, 0.36);
      p.lineTo(0.038, 0.052);
      p.lineTo(0.205, 0.052);
      p.lineTo(-0.201, -0.46);
      p.lineTo(-0.06, -0.063);
      p.lineTo(-0.223, -0.063);
      p.closePath();
    },
    0.12,
    0.09,
    0.017,
  );
}
export function pickup(g, type, field) {
  if (type === 'coin') coin(g, field);
  else {
    const c = colors[type];
    const shine = radial(c, true);
    shine.opacity = 0.83;
    panel(g, shine, 2.37, 2.37, 0, 0, -0.208);
    ({ flight, double, magnet, shield })[type](g);
    for (let i = 0; i < 3; i++) {
      const a = (i * tau) / 3 + 0.6;
      const x = 0.71 * cos(a),
        y = 0.71 * sin(a);
      box(g, '!#fffbe5', 0.137, 0.028, 0.022, x, y, 0.01, 0.01);
      box(g, '!#fffbe5', 0.028, 0.157, 0.022, x, y, 0.01, 0.01);
    }
  }
  batch(g);
}

// A championship star has a cyan enamel face, a milled silver rim, and
// a moving glint. Its silhouette stays legible on both platform surfaces.
export function starMedal(g) {
  const star = (p) => {
    for (let i = 0; i < 10; i++) {
      const a = (i * pi) / 5,
        rad = i % 2 ? 0.235 : 0.463;
      p[i ? 'lineTo' : 'moveTo'](sin(a) * rad, cos(a) * rad);
    }
    p.closePath();
  };
  solid(g, '#002859', star, -0.096, 0.16, 0.054);
  solid(g, '!#cfffff', star, 0.055, 0.057, 0.029);
  solid(g, '#00bddd', star, 0.109, 0.042, 0.019).scale.set(0.854, 0.854, 1);
  const v = [],
    indices = [],
    uv = [];
  for (let i = 0; i < 10; i++) {
    const a = (i * pi) / 5,
      rad = i % 2 ? 0.177 : 0.367;
    v.push(sin(a) * rad, cos(a) * rad, 0.161);
    uv.push((sin(a) * rad + 0.368) / 0.736, (cos(a) * rad + 0.368) / 0.736);
    indices.push((i + 1) % 10, i, 10);
  }
  v.push(0, 0, 0.304);
  uv.push(0.5, 0.5);
  const face = new T.BufferGeometry();
  face.setAttribute('position', new T.Float32BufferAttribute(v, 3));
  face.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  face.setIndex(indices);
  face.computeVertexNormals();
  const facets = face.toNonIndexed();
  facets.computeVertexNormals();
  const gem = canvas(128, 128, (q, w, h) => {
    const grad = q.createLinearGradient(7, 9, 90, 116);
    for (const [t, c] of [
      [0, '#e0ffff'],
      [0.48, '#00f8ff'],
      [0.5, '#35ddff'],
      [0.79, '#0084f2'],
      [1, '#1948cc'],
    ])
      grad.addColorStop(t, c);
    q.fillStyle = grad;
    q.fillRect(0, 0, w, h);
  });
  mesh(
    g,
    facets,
    new T.MeshPhongMaterial({ map: gem, shininess: 84, specular: 0xb5faff, emissive: 0x004e69 }),
  );
  const halo = radial('#23feff', true);
  halo.opacity = 0.74;
  panel(g, halo, 1.97, 1.86, 0, 0, -0.12);
  for (const s of [-1, 1]) {
    box(g, '!#ecffff', 0.128, 0.023, 0.009, s * 0.412, 0.213 * s, 0.117);
    box(g, '!#ecffff', 0.023, 0.157, 0.009, s * 0.412, 0.213 * s, 0.117);
  }
  batch(g);
}
