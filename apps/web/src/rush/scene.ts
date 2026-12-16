import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { contains, radius, shift, slopeAt, type Run } from './course';
import { pilots, type Flight } from './activity';
import { sparks } from './sparks';
import { islands } from './islands';
import { platform } from './terrain';

function addMesh(parent: T.Object3D, shape: T.BufferGeometry, material: T.Material, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(shape, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
function bot(world: T.Group) {
  const ball = new T.Group(),
    shell = new T.Group();
  ball.add(shell);
  world.add(ball);
  const tint = new T.MeshBasicMaterial();
  const porcelain = new T.MeshPhongMaterial({ color: '#f6fbff', shininess: 70 });
  const ink = new T.MeshPhongMaterial({ color: '#101939' });
  const box = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 3, r);
  const head = new T.Group();
  ball.add(head);
  addMesh(head, box(0.99, 0.68, 0.62, 0.21), porcelain, 0, 0.05, 0);
  addMesh(head, box(0.86, 0.49, 0.22, 0.12), ink, 0, 0.05, 0.24);
  addMesh(head, box(0.55, 0.33, 0.46, 0.14), tint, 0, -0.4, 0);
  // A lit backpack and articulated boots make the pilot readable from behind.
  addMesh(head, box(0.48, 0.27, 0.13, 0.06), ink, 0, -0.29, -0.24);
  for (let i = -1; i <= 1; i++) addMesh(head, box(0.075, 0.14, 0.04, 0.015), tint, i * 0.114, -0.29, -0.31);
  addMesh(head, box(0.54, 0.09, 0.04, 0.025), tint, 0, 0.1, -0.302);
  const limbs = [-1, 1].map((side) => {
    addMesh(head, box(0.105, 0.21, 0.045, 0.05), tint, side * 0.17, 0.07, 0.36);
    addMesh(head, box(0.15, 0.32, 0.28, 0.07), tint, side * 0.49, 0.04, 0);
    const arm = addMesh(head, box(0.17, 0.24, 0.25, 0.075), porcelain, side * 0.39, -0.32, 0);
    const foot = addMesh(head, box(0.195, 0.17, 0.27, 0.074), ink, side * 0.16, -0.57, 0.04);
    return { side, arm, foot };
  });
  addMesh(head, new T.CylinderGeometry(0.024, 0.024, 0.2), ink, 0, 0.47, 0);
  addMesh(head, new T.SphereGeometry(0.085, 12, 8), tint, 0, 0.59, 0);
  const seam = new T.MeshBasicMaterial({
    color: '#e7ffff',
    transparent: true,
    opacity: 0.53,
    depthWrite: false,
  });
  addMesh(shell, new T.TorusGeometry(radius, 0.021, 6, 64), seam).rotation.x = Math.PI / 2;
  addMesh(shell, new T.TorusGeometry(radius * 0.975, 0.011, 6, 64), seam, 0, 0.174).rotation.x = Math.PI / 2;
  // Fresnel rim keeps the pilot legible through the glass at small sizes.
  const glass = addMesh(
    shell,
    new T.SphereGeometry(radius, 48, 32),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec3 n,v; varying float band;
      void main(){ vec4 p=modelViewMatrix*vec4(position,1.); band=position.y;n=normalMatrix*normal;v=-p.xyz;gl_Position=projectionMatrix*p; }`,
      fragmentShader: `varying vec3 n,v; varying float band;
      void main(){vec3 N=normalize(n);float rim=pow(1.-max(0.,dot(N,normalize(v))),2.);
        float shine=smoothstep(.973,.992,dot(N,normalize(vec3(-.45,.56,.66))));
        shine+=.6*smoothstep(.982,.998,dot(N,normalize(vec3(.53,.6,.44))));
        vec3 shade=mix(vec3(.16,.48,1.),vec3(.09,.99,.86),smoothstep(-.012,.012,band));
        float strip=1.-smoothstep(.01,.09,abs(band-.08));
        gl_FragColor=vec4(mix(shade,vec3(1.),min(1.,shine+rim*.85)),.145+rim*1.45+shine+.18*strip);}`,
    }),
  );
  glass.renderOrder = 2;
  return { ball, head, shell, tint, limbs };
}

export function scene(renderer: T.WebGLRenderer, run: Run) {
  const view = new T.Scene(),
    world = new T.Group(),
    camera = new T.PerspectiveCamera(53, 1, 0.1, 240);
  const { precision } = run.route;
  const landscape = islands(view, run.level);
  const key = new T.DirectionalLight('#fff4ed', 2.1);
  key.position.set(-5, 10, 4);
  view.add(world, key, new T.HemisphereLight('#f2f6ff', '#9992ed', 1.65));
  const platforms = run.route.decks.map((d) => platform(d, run.level));
  world.add(...platforms);
  const g = run.route.goal;
  const gate = new T.Group();
  world.add(gate);
  gate.position.set(g.x, 0, -g.z);
  const mint = new T.MeshBasicMaterial({ color: '#42ffc2', fog: false });
  const rim = new T.MeshLambertMaterial({ color: '#235079' });
  addMesh(gate, new T.TorusGeometry(g.halfWidth + 0.16, 0.21, 8, 56), rim, 0, g.y + 1.58);
  addMesh(gate, new T.TorusGeometry(g.halfWidth + 0.11, 0.095, 8, 56), mint, 0, g.y + 1.58, 0.19);
  const portal = addMesh(
    gate,
    new T.CircleGeometry(g.halfWidth, 48),
    new T.MeshBasicMaterial({ color: '#16ffd1', fog: false, opacity: 0.37, transparent: true }),
    0,
    g.y + 1.58,
  );
  const wave = addMesh(
    gate,
    new T.RingGeometry(1.83, 1.88, 48),
    new T.MeshBasicMaterial({
      color: '#b6ffed',
      transparent: true,
      depthWrite: false,
      fog: false,
    }),
    0,
    g.y + 1.58,
    0.2,
  );
  const trail = sparks(world, run);
  // Every visible pickup shares two meshes, including the spinning rim.
  const gems = new T.InstancedMesh(
    new T.OctahedronGeometry(0.39),
    new T.MeshPhongMaterial({ color: '#ffa915', emissive: '#ac4900', flatShading: true }),
    run.route.tokens.length,
  );
  const rings = new T.InstancedMesh(
    new T.TorusGeometry(0.49, 0.033, 5, 24),
    new T.MeshBasicMaterial({ color: '#fff69b' }),
    run.route.tokens.length,
  );
  for (const batch of [gems, rings]) {
    batch.frustumCulled = false;
    batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
    world.add(batch);
  }
  const token = new T.Matrix4();
  const { ball, head, shell, tint, limbs } = bot(world);
  const shadow = addMesh(
    world,
    new T.CircleGeometry(0.88, 32),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 st;
      void main(){st=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 st;
      void main(){gl_FragColor=vec4(.07,.09,.22,.56*(1.-smoothstep(.06,.5,length(st-.5))));}`,
    }),
  );
  const beacons = Array.from({ length: 8 }, (_, i) =>
    addMesh(world, new T.OctahedronGeometry(0.54), tint, (i % 2 ? 1 : -1) * (12 + i * 0.75), 2, -i * 6),
  );
  const axis = new T.Vector3();
  let last = run.elapsed,
    overhead = 0,
    lagX = 0,
    lagZ = 0,
    followY = run.y;
  let yaw = 0,
    stride = 0,
    heading = 0,
    opening = run.phase === 'ready' ? 1 : 0,
    lastTime = 0;
  return {
    compile: () => renderer.compileAsync(view, camera),
    get opening() {
      return opening > 0;
    },
    draw(flight: Flight, time: number, lowMotion: boolean, braking: boolean, eco: boolean) {
      const reduced = lowMotion || eco;
      const aspect = renderer.domElement.width / renderer.domElement.height;
      camera.aspect = aspect;
      const dt = Math.max(0, run.elapsed - last);
      last = run.elapsed;
      const { x, y, z, vx, vz, tiltX, tiltZ, elapsed } = run;
      trail(dt, reduced, braking, pilots[flight.pilot]);
      wave.visible = !reduced;
      const pulse = (time * 0.72) % 1;
      wave.scale.setScalar(1 + pulse * 0.42);
      wave.material.opacity = (1 - pulse) * 0.85;
      portal.material.opacity = reduced ? 0.37 : 0.35 + Math.sin(time * 3) * 0.11;
      if (precision && run.phase === 'rolling') {
        // Track the ball through a drop without snapping down on impact.
        followY += (y - followY) * (1 - Math.exp(-dt * 13));
      } else if (run.floor) followY = y;
      const speed = Math.hypot(vx, vz);
      const rush = reduced ? 0 : Math.min(1, speed / 14);
      // Ease down from the approach view. Any input skips the fly-in.
      if (run.phase !== 'ready' || reduced) opening = 0;
      else if (lastTime) opening = Math.max(0, opening - T.MathUtils.clamp(time - lastTime, 0, 1 / 30) / 1.4);
      lastTime = time;
      const intro = opening * opening * (3 - 2 * opening);
      const reverse = lowMotion ? 0 : Math.min(1, Math.max(0, -vz / 5));
      yaw += ((reduced ? 0 : 0.32 * Math.tanh(vx / 5)) - yaw) * (1 - Math.exp(-dt * 5));
      if (run.phase === 'ready') yaw = 0;
      const bearing = precision ? intro * 0.23 : yaw + intro * 0.49;
      const zoom = aspect < 1 ? 1.24 : 1;
      // Lift the camera near each marked edge. Keep that angle in flight
      // and ease back only after the player has settled on the next floor.
      if (precision) {
        if (lowMotion) overhead = 0.88;
        else if (run.phase === 'ready') overhead = 0;
        else if (run.floor) {
          const lip = run.route.decks.find((d) => d.height === run.floor?.height && d.lip)?.lip;
          const near = lip ? 1 - T.MathUtils.smoothstep(Math.hypot(x - lip.x, z - lip.z), 3, 11) : 0;
          const target = Math.max(near, run.floor.height < 0 ? 0.54 : 0);
          overhead += (target - overhead) * (1 - Math.exp(-dt * (target > overhead ? 8 : 3)));
        }
      }
      const distance = precision
        ? zoom * (7.8 - 5.8 * overhead) + intro * 15
        : zoom * (6.2 + rush * 0.68) + intro * 10;
      const height = precision
        ? zoom * (5.3 + 7.5 * overhead) + intro * 21
        : zoom * (3.6 + rush * 0.6 + reverse * 2.7) + intro * 15;
      camera.fov = (aspect < 1 ? 64 : 51) + rush * 5;
      camera.updateProjectionMatrix();
      // Let the ball move across the frame in flight rather than locking
      // it to the middle of the screen as the course moves underneath it.
      const lag = !lowMotion && run.phase === 'rolling' && !run.floor ? 0.13 : 0;
      const response = run.phase === 'ready' ? 1 : 1 - Math.exp(-dt * 7);
      lagX += (vx * lag - lagX) * response;
      lagZ += (vz * lag - lagZ) * response;
      camera.position.set(
        x - lagX - Math.sin(bearing) * distance,
        followY + height,
        Math.cos(bearing) * distance - z + lagZ,
      );
      camera.rotation.set(
        -Math.atan2(height, distance) + (precision ? 0.175 - 0.13 * overhead : 0.173) + intro * 0.02,
        -bearing,
        0,
        'YXZ',
      );
      landscape(camera, reduced ? 0 : time);
      // Tilt around the contact point, keeping screen directions and the pilot stable.
      const angle = lowMotion ? 0 : precision ? -0.06 : -0.139;
      world.rotation.set(angle * tiltZ, 0, angle * tiltX);
      const pivot = axis.set(x, followY - radius, -z);
      world.position.copy(pivot).negate().applyQuaternion(world.quaternion).add(pivot);
      platforms.forEach((p, i) => {
        const d = run.route.decks[i];
        p.position.x = shift(d, elapsed);
        // Once below an upper storey, fade it out so the path beneath is visible.
        if (precision) {
          const alpha = T.MathUtils.clamp((y - d.height + 2.5) / 2.5, 0, 1);
          p.visible = alpha > 0;
          p.material.transparent = alpha < 1;
          p.material.depthWrite = alpha === 1;
          p.material.opacity = alpha;
        }
      });
      let visible = 0;
      run.route.tokens.forEach(({ x, y, z, floor }, i) => {
        if (run.taken.has(i) || (precision && y > run.y + 1)) return;
        token.makeRotationY(reduced ? 0.4 : time * 1.7 + i);
        token.setPosition(
          x + shift(floor, elapsed),
          y + 0.7 + (reduced ? 0 : Math.sin(time * 3 + i) * 0.11),
          -z,
        );
        gems.setMatrixAt(visible, token);
        rings.setMatrixAt(visible, token);
        visible++;
      });
      gems.count = rings.count = visible;
      gems.instanceMatrix.needsUpdate = rings.instanceMatrix.needsUpdate = true;
      tint.color.set(pilots[flight.pilot]);
      beacons.forEach((light, i) => {
        light.visible = !precision && i < flight.count;
        light.position.y = 2 + (reduced ? 0 : Math.sin(time * (flight.mode === 'Reviewing' ? 3 : 1.5) + i));
      });
      ball.position.set(x, y, -z);
      if (run.phase === 'ready') heading = 0;
      if (speed > 0.45 && !lowMotion) {
        const delta = Math.atan2(vx, -vz) - heading;
        heading += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-dt * 9));
        stride += speed * dt * 2.7;
      }
      const step = lowMotion ? 0 : Math.sin(stride) * Math.min(1, speed / 3);
      head.scale.setScalar(0.91);
      head.position.y = -0.078 + Math.abs(step) * 0.046;
      head.rotation.set(
        lowMotion ? -0.35 : 0.15 * rush - 0.32 * Math.cos(heading),
        heading,
        -0.14 * tiltX,
        'YXZ',
      );
      for (const { side, arm, foot } of limbs) {
        foot.position.z = 0.04 + side * step * 0.18;
        foot.position.y = -0.61 + Math.max(0, side * step) * 0.105;
        arm.position.z = -side * step * 0.18;
        arm.rotation.x = side * step * 0.56;
      }
      if (vz || vx)
        shell.rotateOnWorldAxis(axis.set(-vz, 0, -vx).normalize(), (Math.hypot(vx, vz) * dt) / radius);
      // Project a shadow on the actual landing during free fall.
      const below =
        precision && !run.floor && run.phase === 'rolling'
          ? run.route.decks.find((d) => d.height < y && contains(d, x, z))
          : undefined;
      shadow.visible = !!run.floor || !!below;
      shadow.position.set(x, (below?.height ?? y - radius) + 0.018, -z);
      if (run.floor) {
        const slope = slopeAt(run.floor, z, x - shift(run.floor, elapsed));
        shadow.rotation.set(-Math.PI / 2 + Math.atan(slope.z), 0, Math.atan(slope.x), 'ZXY');
      }
      renderer.render(view, camera);
    },
    dispose() {
      view.traverse((obj) => {
        if (obj instanceof T.InstancedMesh) obj.dispose();
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose();
          obj.material.dispose();
        }
      });
    },
  };
}
