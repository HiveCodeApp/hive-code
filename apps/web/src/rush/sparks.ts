import * as T from 'three';
import { radius, type Run } from './course';

// World-space fragments use simulation time so a pause also freezes the trail.
// Reuse the same slots and draw the whole effect in one batch.
export function sparks(world: T.Group, run: Run) {
  const slots = Array.from({ length: 72 }, () => ({
    position: new T.Vector3(),
    velocity: new T.Vector3(),
    life: 0,
    age: 0,
    size: 0,
    gravity: 0,
  }));
  const mesh = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({ fog: false }),
    slots.length,
  );
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled = false;
  world.add(mesh);
  const transform = new T.Object3D(),
    color = new T.Color();
  let next = 0,
    distance = 0,
    score = run.taken.size;
  function emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number,
    gravity: number,
    hue: string,
  ) {
    const p = slots[next];
    p.position.set(x, y, z);
    p.velocity.set(vx, vy, vz);
    p.life = life;
    p.size = size;
    p.age = 0;
    p.gravity = gravity;
    mesh.setColorAt(next, color.set(hue));
    mesh.instanceColor!.needsUpdate = true;
    next = (next + 1) % slots.length;
  }
  return (dt: number, reduced: boolean, braking: boolean, accent: string) => {
    const { x, y, z, vx, vz, phase, taken } = run;
    const pickup = taken.size > score;
    score = taken.size;
    if (reduced || phase === 'ready') {
      if (mesh.visible) for (const p of slots) p.life = 0;
      mesh.visible = false;
      distance = 0;
      return;
    }
    const speed = Math.hypot(vx, vz);
    if (phase === 'rolling' && speed > 2) {
      distance += speed * dt;
      while (distance >= 0.24) {
        distance -= 0.24;
        const side = (Math.random() - 0.5) * 0.86;
        const back = distance + 0.34;
        emit(
          x + (vz * side - vx * back) / speed,
          y - radius + 0.16,
          -z + (vx * side + vz * back) / speed,
          side * 2,
          braking ? 2.6 : 0.75,
          side,
          0.085 + speed * 0.005,
          braking ? 0.32 : 0.42,
          braking ? 12 : 3,
          braking ? '#ff8047' : next % 3 === 0 ? accent : '#239fe7',
        );
      }
    }
    if (pickup) {
      for (let i = 0; i < 22; i++) {
        const angle = i * 2.4,
          spread = 2 + Math.random() * 3;
        emit(
          x,
          y,
          -z,
          Math.cos(angle) * spread + vx * 0.38,
          1.5 + Math.random() * 4,
          Math.sin(angle) * spread - vz * 0.38,
          0.09 + Math.random() * 0.095,
          0.38 + Math.random() * 0.3,
          12,
          ['#ff981c', '#ffdf4a', '#fff6b0'][i % 3],
        );
      }
    }
    mesh.visible = false;
    slots.forEach((p, i) => {
      p.age += dt;
      if (p.age >= p.life) {
        transform.scale.setScalar(0);
      } else {
        mesh.visible = true;
        p.velocity.y -= p.gravity * dt;
        p.position.addScaledVector(p.velocity, dt);
        transform.position.copy(p.position);
        transform.rotation.set(i + p.age * 7, p.age * 5, 0);
        const r = p.size * (1 - p.age / p.life);
        transform.scale.set(r, r * 1.7, r);
      }
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
}
