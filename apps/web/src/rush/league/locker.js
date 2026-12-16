import * as T from './engine.js';
import { athlete } from './player.js';
import { group, put, ring, cyl, radial, shade, dispose } from './art.js';
import { Run } from './run.js';

// Interactive turntable, isolated from the in-run camera.
export class Turntable {
  constructor(host, mode) {
    this.host = host;
    this.state = new Run(mode);
    this.mode = mode;
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(33, 1, 0.1, 18);
    this.camera.position.set(0, 1.5, 4.71);
    this.camera.lookAt(0, 1.09, 0);
    const renderer = (this.renderer = new T.WebGLRenderer({ antialias: true, alpha: true }));
    host.appendChild(renderer.domElement);
    renderer.setPixelRatio(Math.min(2.25, devicePixelRatio * 1.5));
    const resize = () => {
      const w = host.clientWidth,
        h = host.clientHeight;
      if (!w || !h) return;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    this.observer = new ResizeObserver(resize);
    this.observer.observe(host);
    resize();
    this.scene.add(new T.HemisphereLight(0xffffff, 0xe9c7ca, 1.66));
    put(this.scene, new T.DirectionalLight(0xfff5d9, 2.25), 4, 5, 4);
    put(this.scene, new T.DirectionalLight(0x72aaff, 3), -6, 3, -4);
    put(this.scene, new T.DirectionalLight(0xffcf8a, 2), 5, 2, -2);
    this.platform = group(this.scene);
    cyl(this.scene, '#192947', 1.24, 1.27, 0.09, 0, -0.055, 0, 64);
    ring(this.scene, mode ? '!#ff5045' : '!#ffd12f', 1.19, 0.014, 0, 0.002, 0).rotation.x = Math.PI / 2;
    shade(this.scene, radial('#010822'), 1.45, 1.1);
    this.angle = 0.7;
    this.lastTime = performance.now();
    host.style.touchAction = 'none';
    host.style.cursor = 'grab';
    host.onpointerdown = (e) => {
      host.setPointerCapture(e.pointerId);
      this.startX = e.clientX;
      host.style.cursor = 'grabbing';
    };
    host.onpointermove = (e) => {
      if (this.startX === undefined) return;
      this.angle += (e.clientX - this.startX) * 0.017;
      this.startX = e.clientX;
    };
    host.onlostpointercapture = () => {
      this.startX = undefined;
      host.style.cursor = 'grab';
    };
    const animate = (t) => {
      const dt = Math.max(0, Math.min(0.05, (t - this.lastTime) / 1000));
      this.lastTime = t;
      const r = this.state;
      r.t += dt * 0.59;
      r.distance = r.t * r.speed;
      if (this.startX === undefined) this.angle += dt * 0.56;
      this.platform.rotation.y = this.angle;
      if (this.actor) this.actor.pose(r);
      renderer.render(this.scene, this.camera);
      this.frame = requestAnimationFrame(animate);
    };
    this.frame = requestAnimationFrame(animate);
  }
  show(i) {
    if (i === this.kit) return;
    if (this.actor) {
      dispose([this.platform]);
      this.platform.clear();
    }
    this.kit = i;
    this.actor = athlete(this.platform, this.mode, i);
  }
  close() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    dispose([this.scene]);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
