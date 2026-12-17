import * as T from './engine.js';
import { group, mesh, box, cyl, path, bar, batch, shade, pi, sin, cos } from './art.js';

const navy = '#141c35',
  dark = '#0b1120',
  white = '#eff5ff',
  steel = '#a5bed5',
  gold = '#ffbf24';
const PHOTO = 0,
  OFFICIAL = 1,
  COACH = 2,
  RESERVE = 3,
  HANDLER = 4;
const skin = ['#cb8255', '#965233', '#dfa277', '#713f2f', '#b76b43'];
const sides = [-1, 1],
  down = new T.Vector3(0, -1, 0);
const smooth = (x) => ((x = Math.max(0, Math.min(1, x))), x * x * (3 - 2 * x));
function hash(n) {
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}
const round = new T.SphereGeometry(1, 8, 5),
  small = new T.SphereGeometry(1, 6, 4);
function oval(g, c, x, y, z, w, h, d) {
  const a = mesh(g, Math.max(w, h, d) < 0.079 ? small : round, c, x, y, z);
  a.scale.set(w, h, d);
  return a;
}
// Bake occlusion, the cloth's side falloff and a cool reflected light into
// vertex colors once. No extra moving lights or additional texture reads.
export function tintKit(geo, cloth = false) {
  const { position: p, color: c, normal: n } = geo.attributes;
  if (!c) return;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const fold = cloth
      ? 0.068 * sin(55 * y + sin(x * 8) * 3 + z * 8) * Math.max(0, 1 - Math.abs(y - 0.18) * 4)
      : 0;
    const ao = cloth ? 0.69 + 0.31 * smooth((y + 0.035) * 2.7) : 0.91 + 0.09 * n.getY(i);
    const light = ao * (1 + fold + 0.085 * n.getY(i) - 0.063 * Math.abs(n.getX(i)));
    c.setXYZ(i, c.getX(i) * light, c.getY(i) * light, c.getZ(i) * light + 0.014 * (1 - n.getY(i)));
  }
}
// Embroidered varsity digits. Each stroke is a bevel-edged polygon shared
// by all front and back numbers, even when the roster changes on a seek.
export function jerseyPrint(scene, away) {
  const geo = new T.BufferGeometry();
  const p = [],
    uv = [],
    col = [],
    ix = [];
  const face = new T.Color(away ? '#162054' : '#fffaf0'),
    edge = new T.Color(away ? '#5085c9' : '#f39c19');
  for (let j = 0; j < 2; j++)
    for (const [x, y] of [
      [-1, 0],
      [-0.77, -1],
      [0.77, -1],
      [1, 0],
      [0.77, 1],
      [-0.77, 1],
    ]) {
      p.push(x * (j ? 0.94 : 1), y * (j ? 0.75 : 1), j * 0.001);
      uv.push(x * 0.5 + 0.5, y * 0.5 + 0.5);
      const c = j ? face : edge;
      col.push(c.r, c.g, c.b);
    }
  for (let j = 0; j < 6; j++) {
    const k = (j + 1) % 6;
    ix.push(j, k, k + 6, j, k + 6, j + 6);
  }
  ix.push(6, 7, 8, 6, 8, 9, 6, 9, 10, 6, 10, 11);
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(ix);
  geo.computeVertexNormals();
  const out = new T.InstancedMesh(geo, new T.MeshBasicMaterial({ vertexColors: true }), 768);
  out.count = 0;
  out.frustumCulled = false;
  out.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(out);
  const center = new T.Object3D(),
    stamp = new T.Object3D(),
    tmp = new T.Matrix4(),
    parent = new T.Matrix4();
  const glyphs = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
  return {
    out,
    apply(base, num) {
      for (const s of sides) {
        center.position.set(0, away ? 0.353 : 0.274, s * (away ? 0.193 : 0.146));
        center.rotation.set(0.131, s === 1 ? 0 : pi, 0, 'YXZ');
        center.scale.setScalar(away ? 1.1 : 0.881);
        center.updateMatrix();
        parent.multiplyMatrices(base, center.matrix);
        for (let i = 0; i < 2; i++) {
          const digit = i ? num % 10 : Math.floor(num / 10);
          for (const k of glyphs[digit]) {
            const flat = 'adg'.includes(k);
            const y = flat ? (k === 'a' ? 0.089 : k === 'd' ? -0.089 : 0) : 'bf'.includes(k) ? 0.044 : -0.044;
            const x = (i - 0.5) * 0.115 + (digit === 1 ? 0 : flat ? 0 : 'ef'.includes(k) ? -0.035 : 0.035);
            stamp.position.set(x, y, 0.002 - x * x * 0.72);
            stamp.rotation.set(0, x * 1.42, flat ? 0 : pi / 2, 'YXZ');
            stamp.scale.set(flat ? 0.049 : 0.06, 0.016, 1);
            stamp.updateMatrix();
            out.setMatrixAt(out.count++, tmp.multiplyMatrices(parent, stamp.matrix));
          }
        }
      }
    },
  };
}
// Tapered oval sections. Coordinates are relative to the object's pivot.
function cut(g, c, rows) {
  const p = [],
    uv = [],
    ix = [],
    n = 10;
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
function face(g, role, team, field) {
  const base = skin[role],
    cap = role <= COACH && (field || role !== OFFICIAL);
  cut(g, base, [
    [-0.138, 0, 0, 0.027],
    [-0.127, 0.061, 0.091, 0.035],
    [-0.048, 0.105, 0.122, 0.017],
    [0.037, 0.122, 0.131],
    [0.118, 0.108, 0.125],
    [0.148, 0.078, 0.089],
    [0.153, 0, 0],
  ]);
  oval(g, base, 0, -0.021, 0.136, 0.023, 0.029, 0.02);
  for (const s of sides) {
    oval(g, base, s * 0.116, -0.012, 0, 0.018, 0.036, 0.022);
    oval(g, '#fff1db', s * 0.051, 0.014, 0.12, 0.026, 0.011, 0.011);
    box(g, dark, 0.017, 0.019, 0.015, s * 0.051, 0.012, 0.13);
    box(g, navy, 0.053, 0.009, 0.012, s * 0.051, 0.039, 0.117).rotation.z = s * 0.075;
  }
  box(g, '#51202a', 0.063, 0.012, 0.017, 0, -0.074, 0.13);
  const shade = role === COACH ? '#4d3840' : '#211925';
  cut(g, shade, [
    [-0.044, 0.117, 0.074, -0.06],
    [0.064, 0.123, 0.139, -0.007],
    [0.13, 0.112, 0.132],
    [0.167, 0, 0],
  ]);
  if (cap) {
    const color = role === COACH ? team : role === OFFICIAL ? dark : '#36405b';
    cut(g, color, [
      [0.061, 0.134, 0.147],
      [0.114, 0.136, 0.148],
      [0.177, 0.102, 0.107],
      [0.19, 0, 0],
    ]);
    oval(g, color, 0, 0.061, 0.151, 0.13, 0.012, 0.084);
    box(g, white, 0.078, 0.031, 0.011, 0, 0.118, 0.143);
    for (const s of sides)
      path(
        g,
        '#7d8bad',
        0.003,
        [
          [s * 0.059, 0.074, 0.133],
          [s * 0.044, 0.164, 0.1],
          [0, 0.188, 0],
        ],
        4,
      );
  } else if (role >= RESERVE) {
    cut(g, role === RESERVE ? dark : navy, [
      [0.053, 0.132, 0.142],
      [0.142, 0.151, 0.151],
      [0.191, 0.116, 0.125],
      [0.208, 0, 0],
    ]);
    cut(g, role === RESERVE ? gold : white, [
      [0.06, 0.14, 0.151],
      [0.097, 0.149, 0.155],
    ]);
    if (role === HANDLER) oval(g, dark, 0, 0.148, -0.146, 0.093, 0.101, 0.091);
    else
      for (let i = 0; i < 8; i++)
        oval(
          g,
          i % 2 ? '#382233' : '#261929',
          cos(i * 2.4) * 0.088,
          0.19 + 0.02 * sin(i),
          sin(i * 2.4) * 0.084,
          0.058,
          0.052,
          0.066,
        );
  }
  if (role === COACH) {
    for (const s of sides) {
      oval(g, dark, s * 0.14, 0.002, 0.003, 0.037, 0.081, 0.061);
      oval(g, steel, s * 0.171, 0.003, 0.003, 0.012, 0.051, 0.039);
    }
    path(
      g,
      dark,
      0.011,
      [
        [-0.146, 0, 0],
        [-0.147, 0.151, 0],
        [0, 0.211, 0],
        [0.148, 0.148, 0],
        [0.146, 0, 0],
      ],
      12,
    );
    path(
      g,
      dark,
      0.009,
      [
        [0.146, -0.027, 0.014],
        [0.133, -0.071, 0.139],
        [0.053, -0.069, 0.173],
      ],
      6,
    );
    oval(g, dark, 0.044, -0.067, 0.171, 0.033, 0.015, 0.014);
  }
}
function sneaker(g, x, y, z, c) {
  oval(g, dark, x, y + 0.029, z + 0.041, 0.088, 0.029, 0.145);
  oval(g, c, x, y + 0.069, z + 0.04, 0.088, 0.066, 0.144);
  box(g, white, 0.085, 0.015, 0.035, x, y + 0.113, z + 0.111);
}
function body(g, role, team, field) {
  const reserve = role >= RESERVE,
    crew = role === PHOTO,
    official = role === OFFICIAL;
  const cloth = reserve ? team : official ? white : crew ? '#0081b1' : navy;
  const trim = reserve ? gold : official ? dark : crew ? white : team;
  cut(g, cloth, [
    [-0.071, 0, 0],
    [-0.062, 0.216, 0.15],
    [0.021, 0.195, 0.13],
    [0.115, 0.186, 0.118],
    [0.346, 0.232, 0.15],
    [0.456, 0.244, 0.157],
    [0.532, 0.194, 0.119],
    [0.565, 0.102, 0.093],
    [0.569, 0, 0],
  ]);
  cyl(g, skin[role], 0.079, 0.085, 0.141, 0, 0.576, 0.028);
  cut(g, trim, [
    [0.518, 0.19, 0.126],
    [0.538, 0.18, 0.122],
    [0.571, 0.093, 0.091],
  ]);
  cut(g, trim, [
    [-0.061, 0.218, 0.154],
    [-0.025, 0.215, 0.153],
  ]);
  for (const s of sides) {
    oval(g, cloth, s * 0.212, 0.438, 0, 0.094, 0.095, 0.101);
    if (reserve || crew) {
      path(
        g,
        trim,
        0.017,
        [
          [s * 0.164, -0.019, 0.084],
          [s * 0.166, 0.202, 0.076],
          [s * 0.205, 0.428, 0.091],
          [s * 0.168, 0.516, 0.066],
        ],
        6,
      );
      path(
        g,
        trim,
        0.013,
        [
          [s * 0.165, -0.013, -0.084],
          [s * 0.16, 0.196, -0.083],
          [s * 0.197, 0.412, -0.09],
          [s * 0.161, 0.522, -0.067],
        ],
        6,
      );
    }
  }
  if (official) {
    for (let i = -2; i <= 2; i++)
      for (const s of sides) {
        const x = 0.067 * i,
          d = Math.sqrt(1 - (i * 0.311) ** 2);
        path(
          g,
          dark,
          0.016,
          [
            [x, -0.026, s * 0.142 * d],
            [0.87 * x, 0.125, s * 0.116 * d],
            [1.09 * x, 0.348, s * 0.149 * d],
            [1.14 * x, 0.459, s * 0.155 * d],
            [x, 0.523, s * 0.119 * d],
          ],
          8,
        );
      }
    box(g, navy, 0.107, 0.068, 0.023, 0.084, 0.381, 0.144);
    box(g, white, 0.062, 0.022, 0.015, 0.084, 0.38, 0.155);
    box(g, dark, 0.141, 0.059, 0.03, 0, -0.022, 0.149);
    box(g, steel, 0.075, 0.041, 0.014, 0, -0.022, 0.168);
  } else if (reserve) {
    for (const s of sides) {
      box(g, gold, 0.175, 0.022, 0.027, 0, 0.428, s * 0.148);
      for (let i = -2; i <= 2; i++) box(g, white, 0.018, 0.013, 0.011, i * 0.033, 0.428, s * 0.164);
      path(
        g,
        white,
        0.005,
        [
          [0.137 * s, -0.019, 0.097],
          [0.148 * s, 0.227, 0.094],
          [0.176 * s, 0.446, 0.098],
          [0.142 * s, 0.521, 0.075],
        ],
        5,
      );
    }
  } else if (crew) {
    for (const s of sides) {
      box(g, white, 0.352, 0.042, 0.02, 0, 0.275, 0.144 * s);
      box(g, navy, 0.219, 0.081, 0.022, 0, 0.37, 0.154 * s);
      for (let i = 0; i < 4; i++) box(g, white, 0.024, 0.043, 0.023, (i - 1.5) * 0.044, 0.37, 0.165 * s);
    }
    box(g, navy, 0.168, 0.205, 0.206, 0.193, 0.027, -0.037);
    box(g, steel, 0.053, 0.075, 0.021, 0.194, 0.039, 0.071);
  } else {
    for (const s of sides) {
      path(
        g,
        team,
        0.013,
        [
          [s * 0.077, 0.54, 0.092],
          [s * 0.058, 0.439, 0.156],
          [0, 0.293, 0.161],
        ],
        6,
      );
    }
    box(g, white, 0.101, 0.139, 0.019, 0, 0.243, 0.161);
    box(g, team, 0.086, 0.037, 0.014, 0, 0.282, 0.175);
    box(g, steel, 0.059, 0.018, 0.014, 0, 0.208, 0.174);
  }
  if (crew) {
    // Kneel with one knee forward and the other resting on the court.
    bar(g, navy, 0.113, [-0.114, -0.056, 0], [-0.174, -0.111, 0.33]);
    bar(g, navy, 0.091, [-0.174, -0.111, 0.33], [-0.17, -0.379, 0.286]);
    bar(g, navy, 0.113, [0.11, -0.044, 0], [0.162, -0.349, 0.071]);
    bar(g, navy, 0.083, [0.162, -0.351, 0.071], [0.16, -0.384, -0.283]);
    sneaker(g, -0.17, -0.48, 0.267, dark);
    sneaker(g, 0.16, -0.48, -0.333, dark);
  } else if (!reserve) {
    for (const s of sides) {
      const leg = group(g, s * 0.111, 0.005, 0);
      leg.rotation.z = s * 0.107;
      cut(leg, role === OFFICIAL ? dark : '#796658', [
        [-0.841, 0.078, 0.091],
        [-0.794, 0.087, 0.091],
        [-0.568, 0.083, 0.097],
        [-0.409, 0.087, 0.107, 0.032],
        [-0.349, 0.097, 0.11, 0.032],
        [-0.098, 0.119, 0.134],
        [0.003, 0.107, 0.106],
      ]);
      if (official) box(leg, white, 0.009, 0.779, 0.023, s * 0.091, -0.409, 0.012);
      sneaker(g, s * 0.198, -0.91, 0, dark);
    }
  }
}
function equipment(g) {
  box(g, dark, 0.216, 0.162, 0.142, 0, 0.008, 0.219);
  box(g, navy, 0.098, 0.049, 0.119, 0, 0.099, 0.203);
  box(g, steel, 0.087, 0.046, 0.044, 0, 0.138, 0.223);
  box(g, '#ce1a34', 0.018, 0.016, 0.028, -0.074, 0.047, 0.289);
  // White telephoto barrel, focus rings, lens hood and front element.
  for (const [z, r, h, c] of [
    [0.301, 0.077, 0.063, dark],
    [0.399, 0.069, 0.154, white],
    [0.376, 0.078, 0.044, navy],
    [0.467, 0.078, 0.03, dark],
    [0.5, 0.082, 0.021, '#fa4026'],
    [0.541, 0.089, 0.078, navy],
    [0.582, 0.069, 0.011, '#15496f'],
    [0.588, 0.039, 0.008, '#0b223b'],
  ]) {
    cyl(g, c, r, r, h, 0, 0.015, z, 10).rotation.x = pi / 2;
  }
  for (const s of sides) {
    box(g, steel, 0.021, 0.061, 0.086, s * 0.108, 0.004, 0.194);
    box(g, dark, 0.022, 0.045, 0.055, s * 0.108, 0.004, 0.204);
    cyl(g, steel, 0.026, 0.028, 0.022, s * 0.08, 0.101, 0.212, 8);
    path(
      g,
      navy,
      0.009,
      [
        [s * 0.1, -0.03, 0.19],
        [s * 0.149, -0.229, 0.141],
        [s * 0.125, -0.129, 0],
        [s * 0.09, -0.107, -0.068],
      ],
      6,
    );
  }
  oval(g, '#91ddff', 0.028, 0.044, 0.591, 0.017, 0.009, 0.004);
}
function sportBall(g, field) {
  if (field) {
    oval(g, '#8d3926', 0, 0, 0, 0.106, 0.162, 0.106);
    for (const s of sides) cyl(g, white, 0.084 - s * 0.006, 0.084 + s * 0.006, 0.017, 0, s * 0.091, 0);
    box(g, white, 0.009, 0.123, 0.011, 0, 0, 0.103);
    for (let j = -2; j <= 2; j++) box(g, white, 0.043, 0.01, 0.01, 0, j * 0.021, 0.109);
  } else {
    oval(g, '#f67919', 0, 0, 0, 0.121, 0.121, 0.121);
    for (let i = 0; i < 3; i++) {
      const curve = mesh(g, new T.TorusGeometry(0.119, 0.005, 4, 16), dark, 0, 0, 0);
      if (i === 1) curve.rotation.x = pi / 2;
      if (i === 2) curve.rotation.y = pi / 2;
    }
  }
}

// One instanced draw per distinct part, shared across both sidelines. Every
// transform is sampled from world position and time, including replay seeks.
export function sideline(scene, field, shadow) {
  const team = field ? '#c41134' : '#6526c1';
  const roles = [PHOTO, OFFICIAL, COACH, RESERVE, HANDLER];
  const skinColors = skin.map((c) => new T.Color(c));
  const cloth = ['#007fab', white, navy, team, team].map((c) => new T.Color(c));
  const pool = [],
    offset = new T.Object3D(),
    piece = new T.Object3D(),
    transform = new T.Matrix4();
  const shoulder = new T.Vector3(),
    elbow = new T.Vector3(),
    wrist = new T.Vector3(),
    end = new T.Vector3();
  function part(build, capacity = 64, cloth = false) {
    const g = group(scene);
    build(g);
    batch(g);
    scene.remove(g);
    const m = g.children[0],
      b = new T.InstancedMesh(m.geometry, m.material, capacity);
    tintKit(m.geometry, cloth);
    b.count = 0;
    b.frustumCulled = false;
    b.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(b);
    pool.push(b);
    return b;
  }
  const bodies = roles.map((k) => part((g) => body(g, k, team, field), 64, true));
  const heads = roles.map((k) => part((g) => face(g, k, team, field)));
  const camera = part(equipment);
  const clipboard = part((g) => {
    box(g, '#633e29', 0.238, 0.31, 0.029, 0, 0, 0);
    box(g, white, 0.214, 0.289, 0.014, 0, 0, 0.021);
    box(g, steel, 0.095, 0.04, 0.022, 0, 0.135, 0.031);
    for (let i = 0; i < 6; i++) box(g, navy, 0.13, 0.012, 0.008, 0, 0.074 - i * 0.026, 0.031);
  });
  const upper = part(
    (g) =>
      cut(g, '#ffffff', [
        [-0.285, 0, 0],
        [-0.271, 0.07, 0.071],
        [-0.171, 0.084, 0.086],
        [-0.032, 0.088, 0.088],
        [0.041, 0.067, 0.066],
        [0.066, 0, 0],
      ]),
    128,
  );
  const fore = part((g) => {
    cut(g, '#fffdfa', [
      [-0.244, 0.043, 0.044],
      [-0.193, 0.046, 0.051],
      [-0.067, 0.067, 0.063],
      [0.012, 0.061, 0.066],
      [0.052, 0, 0],
    ]);
    oval(g, '#fffdfa', 0, -0.274, 0, 0.044, 0.054, 0.047);
    oval(g, '#fcead9', -0.037, -0.281, 0.026, 0.023, 0.033, 0.019);
    for (let j = -1; j <= 1; j++) {
      const finger = group(g, j * 0.023, -0.299, 0);
      cut(finger, '#fffdfa', [
        [-0.051 + 0.007 * Math.abs(j), 0, 0, 0.012],
        [-0.044, 0.01, 0.016, 0.009],
        [0, 0.013, 0.015],
      ]);
    }
  }, 128);
  const legs = part((g) => {
    cut(g, field ? white : '#251852', [
      [-0.836, 0.054, 0.055],
      [-0.673, 0.065, 0.063],
      [-0.551, 0.08, 0.087],
      [-0.404, 0.079, 0.093, 0.026],
      [-0.262, 0.113, 0.123],
      [-0.048, 0.125, 0.121],
      [0, 0.082, 0.086],
    ]);
    cut(g, team, [
      [-0.388, 0.118, 0.132],
      [-0.339, 0.126, 0.139],
      [-0.14, 0.128, 0.139],
      [0.006, 0.104, 0.113],
    ]);
    cyl(g, gold, 0.128, 0.128, 0.03, 0, -0.359, 0);
    cyl(g, white, 0.076, 0.059, 0.211, 0, -0.744, 0);
    for (const y of [-0.685, -0.66]) cyl(g, team, 0.076, 0.076, 0.011, 0, y, 0);
    sneaker(g, 0, -0.924, 0, white);
  }, 128);
  const ball = part((g) => sportBall(g, field));
  const contact = part((g) => shade(g, shadow, 1.62, 1.19));
  const print = jerseyPrint(scene, false);
  pool.push(print.out);
  const complexions = [new T.Color(0.7, 0.61, 0.58), new T.Color(1, 1, 1), new T.Color(1.23, 1.15, 1.07)];
  const forearms = complexions.map((c) => skinColors.map((v) => v.clone().multiply(c)));
  function push(b, color) {
    piece.updateMatrix();
    if (color) b.setColorAt(b.count, color);
    b.setMatrixAt(b.count++, transform.multiplyMatrices(offset.matrix, piece.matrix));
  }
  function rigid(b, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    piece.position.set(x, y, z);
    piece.rotation.set(rx, ry, rz, 'YXZ');
    piece.scale.set(1, 1, 1);
    push(b);
  }
  function connect(b, p, v, len, tint) {
    piece.position.copy(p);
    end.subVectors(v, p);
    piece.scale.set(1, end.length() / len, 1);
    piece.quaternion.setFromUnitVectors(down, end.normalize());
    push(b, tint);
  }
  function pose(r, side, z, k, id, number) {
    const reserve = k >= RESERVE,
      photo = k === PHOTO;
    const size = (reserve ? 1.015 : 0.947) + (id % 15) * 0.005;
    const seed = (id & 2047) * 0.031;
    const x = side * (4.88 + ((id >>> 10) % 19) * 0.006);
    const t = r.t,
      phase = t * (5.64 + ((id >>> 18) % 18) * 0.08) + seed;
    const since = t - (r.cheerAt ?? -100) - (photo ? 0 : 0.027 * (id % 9));
    const shout = smooth(since / 0.21) * smooth((1.67 - since) / 0.43);
    const active = smooth((18 - Math.abs(z)) / 13);
    const complexion = (id >>> 14) % 3;
    const action = sin(phase);
    const attention = side * Math.atan2(-z, Math.abs(r.x - x));
    const target = (-side * pi) / 2 + attention * (photo ? 0.92 : 0.61) + 0.081 * sin(seed);
    const turn = photo ? attention * 0.08 - 0.081 * sin(seed) : attention * 0.29;
    const look = -Math.atan2(r.y + (photo ? 0.02 : -0.39), Math.hypot(z, r.x - x)) * (photo ? 1 : 0.43);
    const jump = reserve ? shout * Math.max(0, sin(since * 10)) * 0.19 : 0;
    const warm = reserve && id & 4 && !shout ? 1 : 0;
    offset.position.set(x, 0, z);
    offset.scale.setScalar(size);
    offset.rotation.y = target;
    offset.updateMatrix();
    rigid(contact);
    const waist = (photo ? 0.48 : reserve ? 0.917 : 0.91) + jump + warm * 0.009 * action;
    const neck = waist + 0.68;
    rigid(bodies[k], 0, waist);
    if (reserve) print.apply(transform, number);
    rigid(heads[k], 0, neck, 0.028, look, turn, photo ? 0 : 0.041 * sin(phase * 0.56));
    heads[k].setColorAt(heads[k].count - 1, complexions[complexion]);
    if (photo) rigid(camera, 0, neck, 0.028, look, turn);
    if (k === COACH) rigid(clipboard, -0.194, waist + 0.262, 0.309, -0.56, -0.19, 0.084);
    const drift = (phase * 0.25) % 1;
    const bounce = 4 * drift * (1 - drift);
    if (k === HANDLER) {
      if (field) rigid(ball, 0.232, waist + 0.153 + 0.091 * shout, 0.279, 0.42, phase * 0.12, -0.61);
      else rigid(ball, 0.336, 0.127 + 0.903 * bounce, 0.152, phase, 0, phase * 0.5);
    }
    for (const s of sides) {
      if (reserve)
        rigid(legs, s * 0.111, waist, 0, warm * 0.169 * s * action + s * jump * 0.85, 0, s * 0.104);
      shoulder.set(s * 0.222, waist + 0.444, 0);
      if (photo) {
        // The supporting hand follows the far end of the lens.
        elbow.set(s * 0.284, waist + 0.278, 0.159);
        const along = s === 1 ? 0.222 : 0.383;
        wrist.set(s * 0.075 + 0.88 * along * sin(turn), neck - 0.043 - along * sin(look), along + 0.014);
      } else if (k === OFFICIAL) {
        const signal =
          shout * (field || s === 1 ? 1 : 0.62) + (1 - shout) * (id & 1 && s === 1 ? 0.465 * active : 0);
        const angle = 0.192 + 2.86 * signal;
        elbow.set(s * (0.222 + sin(angle) * 0.284), waist + 0.444 - cos(angle) * 0.284, 0.027);
        wrist.set(s * (elbow.x * s + 0.034), elbow.y - 0.23 + 0.493 * signal, 0.159 - 0.12 * signal);
      } else if (k === COACH) {
        if (s === -1) {
          elbow.set(-0.321, waist + 0.165, 0.033);
          wrist.set(-0.288, waist + 0.213, 0.29);
        } else {
          const point = Math.min(1, active * 0.77 + shout * 0.67);
          elbow.set(0.32, waist + 0.19 + 0.18 * point, 0.042 + 0.242 * point);
          wrist.set(0.294, waist + 0.162 + 0.262 * point + 0.095 * shout, 0.292 + 0.223 * point);
        }
      } else if (k === HANDLER && s === 1) {
        if (field) {
          elbow.set(0.336, waist + 0.17, 0.074);
          wrist.set(0.249, waist + 0.097 + 0.058 * shout, 0.307);
        } else {
          elbow.set(0.321, waist + 0.169 + 0.089 * bounce, 0.059);
          wrist.set(0.328, waist - 0.081 + 0.276 * bounce, 0.144);
        }
      } else {
        const wave = 0.5 + 0.5 * sin(phase * 0.42 + s * 0.54);
        const raised = Math.min(
          1,
          shout * (s === 1 || id & 64 ? 1 : 0.42) + active * (0.12 + 0.74 * wave) * (warm ? 0.33 : 1),
        );
        const angle = 0.288 + raised * (2.04 + 0.36 * wave);
        elbow.set(
          s * (0.222 + 0.278 * sin(angle)),
          waist + 0.444 - 0.278 * cos(angle),
          0.063 + s * warm * 0.125 * action,
        );
        wrist.set(
          elbow.x - 0.064 * s + 0.095 * s * raised,
          elbow.y + 0.25 * raised + 0.087 * (1 - raised),
          elbow.z + 0.249 - 0.182 * raised,
        );
      }
      connect(upper, shoulder, elbow, 0.277, cloth[k]);
      connect(fore, elbow, wrist, 0.256, forearms[complexion][k]);
    }
  }
  return {
    move(r, cam, isFront) {
      for (const b of pool) b.count = 0;
      // Offset the groups on opposing sides by half a block. The two sides
      // have slightly different spacing so the stagger drifts over a drive.
      for (const s of sides) {
        const span = s === 1 ? 15.2 : 16.5,
          shift = s === 1 ? 7.1 : 0;
        const first = Math.floor((r.distance - shift - (isFront ? 61 : 8)) / span);
        const last = Math.floor((r.distance - shift + (isFront ? 9 : 65)) / span);
        for (let block = first; block <= last; block++) {
          const seed = hash((r.visualSeed | 0) + Math.imul(block, 911) + Math.imul(s, 2857));
          const count = seed % 10 < 5 ? 1 : seed % 10 < 9 ? 2 : 3;
          const center = span * block + shift + 3.7 + ((seed >>> 4) % 750) / 100;
          const lead = (seed >>> 14) % 5;
          for (let j = 0; j < count; j++) {
            const id = hash(seed + 485 * j);
            const z = r.distance - center - (j - (count - 1) * 0.5) * (1.91 + ((id >>> 11) % 102) * 0.01);
            if (isFront ? z > 61 || z < -9 : z > 8 || z < -65) continue;
            // Keep the mascot's wave and ball toss clear of the other crew.
            const at = r.distance - z,
              stop = Math.round((at - 60) / 110);
            if (stop >= 0 && s === (stop % 2 ? -1 : 1) && Math.abs(at - 60 - stop * 110) < 2.1) continue;
            const role = j === 0 ? lead : j === 1 ? (lead + 1 + (id % 3)) % 5 : (lead + 4) % 5;
            const number =
              10 +
              (((((block * 6 + j * 2 + (s === 1 ? 1 : 0)) * 17 + ((r.visualSeed | 0) & 63)) % 90) + 90) % 90);
            pose(r, s, z, role, id, number);
          }
        }
      }
      for (const b of pool)
        if (b.count) {
          b.instanceMatrix.needsUpdate = true;
          if (b.instanceColor) b.instanceColor.needsUpdate = true;
        }
    },
  };
}
