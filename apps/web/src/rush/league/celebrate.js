import * as T from './engine.js';
import { canvas, flat, sin, cos } from './art.js';

// Folded metallic confetti. Position depends on the time of the last
// scoring play rather than a simulation history so replay seek works.
export function cannons(sc, field) {
  const g = new T.BufferGeometry();
  g.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      [-0.5, -0.5, 0, 0.5, -0.5, 0, -0.46, 0.07, 0.23, 0.45, 0.07, 0.23, -0.5, 0.5, 0.06, 0.5, 0.5, 0.06],
      3,
    ),
  );
  g.setAttribute(
    'color',
    new T.Float32BufferAttribute(
      [0.52, 0.53, 0.74, 0.65, 0.61, 0.77, 1, 1, 1, 1, 1, 1, 0.78, 0.84, 0.93, 0.73, 0.78, 0.94],
      3,
    ),
  );
  g.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4]);
  const m = new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true });
  const count = 144,
    fan = new T.InstancedMesh(g, m, count);
  const colors = (
    field ? ['#ff2b40', '#ffefce', '#ffb11d', '#ff5f32'] : ['#ffd700', '#ae52ff', '#ffffa7', '#7354f3']
  ).map((c) => new T.Color(c));
  const q = new T.Object3D();
  for (let i = 0; i < count; i++) fan.setColorAt(i, colors[i % 4]);
  fan.instanceMatrix.setUsage(T.DynamicDrawUsage);
  fan.visible = false;
  fan.frustumCulled = false;
  sc.add(fan);
  return (r) => {
    const age = r.t - (r.cheerAt ?? -50);
    fan.visible = age >= 0.045 && age < 1.57;
    if (!fan.visible) return;
    fan.count = 0;
    for (let i = 0; i < count; i++) {
      const t = age - (i % 3) * 0.267 - 0.083 * (1 + cos(i * 7)) - 0.045;
      if (t <= 0 || t > 1.06) continue;
      const side = i % 2 === 0 ? 1 : -1,
        phase = t * (7 + 3.3 * sin(6.1 * i)) + i;
      const x = side * (4.01 - t * (1.36 + 0.98 * sin(i * 1.55)) + 0.2 * sin(phase));
      const y = 0.09 + (8.64 + 1.95 * cos(i * 4.19)) * t - 6.3 * t * t;
      const z = -8.66 + 8.95 * t + 2.97 * sin(i * 5.79) + 0.23 * cos(phase * 0.69);
      const s = Math.min(1, (1.06 - t) * 4) * (0.91 + 0.28 * cos(i * 0.65));
      q.position.set(x, y, z);
      q.rotation.set(phase * 1.61, phase * 0.55, phase * 0.83);
      q.scale.set(0.066 * s, (0.131 + 0.053 * cos(3.22 * i)) * s, 0.071 * s);
      q.updateMatrix();
      fan.setMatrixAt(fan.count++, q.matrix);
    }
    fan.instanceMatrix.needsUpdate = true;
  };
}

export function glints(scene) {
  const tex = canvas(128, 128, (q) => {
    const l = q.createRadialGradient(64, 64, 0, 64, 64, 64);
    l.addColorStop(0, 'white');
    l.addColorStop(0.17, '#ffffffc3');
    l.addColorStop(0.54, '#ffffff1c');
    l.addColorStop(1, '#ffffff00');
    q.fillStyle = l;
    q.fillRect(0, 0, 128, 128);
    q.fillStyle = 'white';
    q.fill(new Path2D('M64 0Q68 58 119 64Q68 70 64 128Q60 70 9 64Q60 58 64 0Z'));
  });
  const mat = flat(tex, {
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const mesh = new T.InstancedMesh(new T.PlaneGeometry(), mat, 220);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.setColorAt(0, new T.Color(0xffeaaf));
  scene.add(mesh);
  return mesh;
}
