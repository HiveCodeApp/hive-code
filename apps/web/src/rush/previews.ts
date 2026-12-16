import * as T from 'three';
import { routes } from './course';
import { platform } from './terrain';

// Reuse the game's WebGL context. Each card gets one still, not a second
// animation loop. The shared offscreen target lives only while browsing.
export function previews(renderer: T.WebGLRenderer) {
  const width = 540,
    height = 264;
  const target = new T.WebGLRenderTarget(width, height, { samples: 4, colorSpace: T.SRGBColorSpace });
  const pixels = new Uint8Array(width * height * 4);
  const frame = new ImageData(new Uint8ClampedArray(pixels.buffer), width, height);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 500);
  return {
    draw(level: number, canvas: HTMLCanvasElement) {
      const route = routes[level];
      const model = new T.Group();
      for (const deck of route.decks) model.add(platform(deck, level));
      const start = new T.Mesh(
        new T.SphereGeometry(1, 16, 12),
        new T.MeshPhongMaterial({ color: '#fffaff' }),
      );
      start.position.y = 1;
      const gate = new T.Mesh(
        new T.TorusGeometry(2, 0.35, 8, 24),
        new T.MeshBasicMaterial({ color: '#00ffad' }),
      );
      gate.position.set(route.goal.x, route.goal.y + 1.85, -route.goal.z);
      model.add(start, gate);
      const scene = new T.Scene();
      const sun = new T.DirectionalLight('#fff8e4', 2);
      sun.position.set(-4, 10, 5);
      scene.add(model, sun, new T.HemisphereLight('#faffff', '#9688d6', 1.8));
      // Fit the projected vertices instead of the bounding box. This keeps
      // long S-bends, narrow bridges and stacked shelves legible at card size.
      camera.position.set(1, 1.12, route.precision ? 0.82 : 0.53).setLength(200);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      const box = new T.Box3(),
        point = new T.Vector3();
      for (const child of model.children) {
        const mesh = child as T.Mesh;
        const positions = mesh.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++)
          box.expandByPoint(
            point
              .fromBufferAttribute(positions, i)
              .add(mesh.position)
              .applyMatrix4(camera.matrixWorldInverse),
          );
      }
      const center = box.getCenter(new T.Vector3()),
        size = box.getSize(new T.Vector3());
      const half = Math.max(size.x / 1.78, (size.y * width) / (height * 1.64));
      camera.left = center.x - half;
      camera.right = center.x + half;
      camera.top = center.y + (half * height) / width;
      camera.bottom = center.y - (half * height) / width;
      camera.updateProjectionMatrix();

      const previous = renderer.getRenderTarget(),
        alpha = renderer.getClearAlpha();
      try {
        renderer.setRenderTarget(target);
        renderer.setClearAlpha(0);
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
        canvas.width = width;
        canvas.height = height;
        // WebGL reads from the lower left. The CSS transform flips the image.
        canvas.getContext('2d')!.putImageData(frame, 0, 0);
        canvas.dataset.ready = 'true';
      } finally {
        renderer.setRenderTarget(previous);
        renderer.setClearAlpha(alpha);
        for (const child of model.children) {
          const mesh = child as T.Mesh<T.BufferGeometry, T.Material>;
          mesh.geometry.dispose();
          mesh.material.dispose();
        }
      }
    },
    dispose() {
      target.dispose();
    },
  };
}
