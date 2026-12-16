import {
  Material,
  MathUtils,
  Mesh,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { createBot } from './bot';
import { yaw } from './sensitivity';
import { createRange } from './range';
import type { AimRun } from './run';

export type View = { x: number; yaw: number; pitch: number };
export const center = (): View => ({ x: 0, yaw: 0, pitch: 0 });

export function look(view: View, dx: number, dy: number, sensitivity: number) {
  const radians = MathUtils.degToRad(yaw * sensitivity);
  view.yaw -= dx * radians;
  view.pitch = MathUtils.clamp(view.pitch - dy * radians, -1.45, 1.45);
}

function model(gold: boolean) {
  const group = createBot(gold);
  const finishes = new Map<Material, number>();
  group.traverse((part) => {
    if (part instanceof Mesh)
      for (const m of [part.material].flat()) {
        finishes.set(m, m.opacity);
        m.transparent = true;
      }
  });
  group.visible = false;
  return {
    group,
    gold,
    shadow: group.getObjectByName('shadow')!,
    fade(value: number) {
      group.visible = value > 0;
      for (const [m, opacity] of finishes) m.opacity = opacity * value;
    },
  };
}

// The same projection drives the rendered helmet and the hit sphere, even when
// the arcade resizes or a touch screen uses absolute coordinates.
export function createStage(canvas: HTMLCanvasElement, view: View) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  const scene = new Scene();
  const camera = new PerspectiveCamera(70, 1, 0.035, 300);
  createRange(scene);
  const bots = [model(false), model(false), model(true), model(true)];
  for (const bot of bots) scene.add(bot.group);

  let current = bots[0];
  let previous: typeof current | undefined;
  let lastId: number | undefined;
  let elapsed = 1;
  let cover = true;
  let transition = 1;
  const head = new Vector3();
  const ray = new Raycaster();
  const pointer = new Vector2();
  const extent = Math.tan(MathUtils.degToRad(103 / 2));

  function resize() {
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2, 2560 / w, 1600 / h));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = MathUtils.radToDeg(2 * Math.atan(extent / camera.aspect));
    camera.updateProjectionMatrix();
  }
  function pose(progress: number) {
    camera.position.x = view.x * (1 - progress);
    camera.rotation.set(view.pitch * (1 - progress) - 0.17 * progress, view.yaw * (1 - progress), 0, 'YXZ');
    camera.updateMatrixWorld();
  }
  function onHead(target: AimRun['target'], x: number, y: number) {
    pose(0);
    ray.setFromCamera(pointer.set(x, y), camera);
    return ray.ray.distanceSqToPoint(head.copy(target)) <= 0.16 ** 2;
  }
  function draw(target: AimRun['target'], title: boolean, dt: number, reduced: boolean) {
    if (title !== cover || (!title && lastId !== target.id)) {
      previous?.fade(0);
      previous = current;
      current = bots.find((b) => b !== previous && b.gold === (!title && target.gold))!;
      elapsed = 0;
      lastId = target.id;
      cover = title;
    }
    elapsed += dt;
    const fade = reduced ? 1 : Math.min(1, elapsed / 0.13);
    transition = reduced ? Number(title) : MathUtils.clamp(transition + ((title ? 1 : -1) * dt) / 0.24, 0, 1);
    pose(MathUtils.smoothstep(transition, 0, 1));
    previous?.fade(1 - fade);
    current.fade(fade);
    const bot = current.group;
    if (title) {
      const distance = Math.max(0.94, camera.aspect * 0.82);
      bot.position.set(distance * 0.57, distance * 0.14, -distance);
      bot.rotation.y = -0.65;
    } else {
      bot.position.copy(target);
      bot.rotation.y = Math.atan2(view.x - target.x, -target.z);
    }
    current.shadow.position.y = -1.596 - bot.position.y;
    renderer.render(scene, camera);
    // Give a direction cue if a wide flick leaves the next bot off screen.
    head.copy(target).applyMatrix4(camera.matrixWorldInverse);
    const offscreen =
      head.z >= 0 ||
      Math.abs(head.x) > -head.z * extent ||
      Math.abs(head.y) > (-head.z * extent) / camera.aspect;
    return offscreen ? Math.atan2(-head.y, head.x) : undefined;
  }
  function dispose() {
    const materials = new Set<Material>();
    scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.geometry.dispose();
        for (const m of [obj.material].flat()) materials.add(m);
      }
    });
    for (const m of materials) {
      for (const value of Object.values(m)) if (value instanceof Texture) value.dispose();
      m.dispose();
    }
    if (scene.background instanceof Texture) scene.background.dispose();
    renderer.dispose();
  }
  return { resize, draw, onHead, dispose, atMenu: () => transition === 1 };
}
