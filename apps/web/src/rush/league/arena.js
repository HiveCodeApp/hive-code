import { AutoDetail } from './adaptive.js';
import { glints, cannons } from './celebrate.js';
import { broadcast } from './broadcast.js';
import { groundPass } from './shadows.js';
import { mascot } from './mascot.js';
import { cornerRim } from './corner-rim.js';
import { receiver } from './receiver.js';
import { finish, footwork } from './finish.js';
import { scoringPlay } from './goals.js';
import { playPose } from './scoring.js';
import { sideline } from './sideline.js';
import { stand } from './crowd.js';
import { defenders, isDefender } from './defenders.js';
import * as T from './engine.js';
import { group, box, orb, put, radial, shade, dispose, pi, cos, sin } from './art.js';
import { athlete } from './player.js';
import { audience, returnStand } from './stadium.js';
import { football } from './football.js';
import { basketball } from './basketball.js';
import { createProp, finishLine } from './props.js';
import { colors } from './run.js';
const sparkTint = new T.Color(0xfffcad);
export class Arena {
  constructor(host, detail = 'auto') {
    this.renderer = new T.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.host = host;
    host.appendChild(this.renderer.domElement);
    this.camera = new T.PerspectiveCamera(58, 1, 0.08, 170);
    this.detail = detail;
    this.quality = 1;
    this.adaptive = new AutoDetail();
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  resize() {
    const w = innerWidth,
      h = innerHeight;
    this.camera.aspect = w / h;
    const high = this.detail === 'ultra',
      fast = this.detail === 'speed';
    const ratio = fast
      ? Math.min(devicePixelRatio, 1.15)
      : high
        ? Math.max(2, Math.min(3, devicePixelRatio * 1.3))
        : Math.max(1.4, Math.min(2.625, devicePixelRatio * 1.06));
    const cap = fast ? 2073600 : high ? 11943936 : 8294400;
    this.renderer.setPixelRatio(
      Math.min(ratio, Math.sqrt(cap / (w * h)), this.renderer.capabilities.maxTextureSize / Math.max(w, h)) *
        this.quality,
    );
    this.renderer.setSize(w, h);
    this.camera.updateProjectionMatrix();
  }
  display(value) {
    this.detail = value;
    this.quality = 1;
    this.adaptive = new AutoDetail();
    this.resize();
  }
  init(mode, kit) {
    if (this.scene && this.mode === mode && this.kit === kit) {
      this.fx = [];
      this.shake = 0;
      this.crash = 0;
      return;
    }
    if (this.scene) {
      this.track.dispose();
      this.fans.dispose();
      this.finish.dispose();
      this.lighting.dispose();
      this.post.dispose();
      dispose([this.scene]);
    }
    this.ready = false;
    this.mode = mode;
    this.kit = kit;
    const sc = (this.scene = new T.Scene()),
      field = !!mode;
    sc.background = new T.Color(field ? '#298ce2' : '#3d2959');
    sc.fog = new T.Fog(field ? '#51b0ed' : '#73589c', 23, 99);
    sc.add(new T.HemisphereLight(0xfffaff, 0xffc4b5, 1.64));
    put(sc, new T.DirectionalLight(0xffedca, 2.14), 6, 11, 5);
    put(sc, new T.DirectionalLight(field ? 0x69eaff : 0xffac56, 2.65), -6, 4, -4);
    put(sc, new T.DirectionalLight(0xb1d9ff, 1.64), 2, 3, -6);
    const shadow = radial('#1a0b22');
    shadow.opacity = 0.79;
    this.track = (field ? football : basketball)(sc, shadow, audience);
    this.crew = sideline(sc, field, shadow);
    this.mascot = mascot(sc, field, shadow);
    this.fans = stand(sc, field);
    this.guards = defenders(sc, field, shadow);
    this.rear = returnStand(sc, field);
    this.goal = scoringPlay(sc, field, shadow);
    this.partner = (field ? receiver : cornerRim)(sc, shadow);
    sc.fog.near = field ? 18 : 13;
    sc.fog.far = field ? 99 : 88;
    this.rotation = new T.Quaternion();
    this.finishLine = finishLine(sc, field);
    this.runner = athlete(sc, mode, kit);
    this.contact = footwork(sc, this.runner.shadowBones, field);
    const blob = shadow.clone();
    blob.opacity = 0.42;
    this.shadow = shade(sc, blob, 1.95, 1.32);
    this.batches = {};
    for (let type of [
      'coin',
      'star',
      'wall',
      'jump',
      'slide',
      'vault',
      'shield',
      'magnet',
      'double',
      'flight',
      'spring',
      'ramp',
      'deck',
    ]) {
      const model = createProp(type, field, shadow);
      const parts = [];
      for (let m of model.children) {
        let b = new T.InstancedMesh(m.geometry, m.material, type === 'coin' ? 160 : 32);
        b.count = 0;
        b.frustumCulled = false;
        b.instanceMatrix.setUsage(T.DynamicDrawUsage);
        sc.add(b);
        parts.push(b);
      }
      this.batches[type] = parts;
    }
    this.dummy = new T.Object3D();
    this.fx = [];
    this.shake = 0;
    this.crash = 0;
    this.sparks = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 260);
    this.sparks.setColorAt(0, sparkTint);
    this.sparks.frustumCulled = false;
    sc.add(this.sparks);
    this.aura = put(sc, new T.PointLight(0xffa600, 0, 4), 0, 1, 0);
    this.flash = radial('#ffda19', true);
    this.trail = shade(sc, this.flash, 2.8, 4.23);
    this.glints = glints(sc);
    this.cannons = cannons(sc, field);
    this.finish = finish(sc, field);
    this.lighting = groundPass(sc, field);
    this.post = broadcast(field);
  }
  async prepare(run) {
    if (this.ready) {
      this.draw(run, 0);
      return;
    }
    const { renderer, scene, camera } = this;
    const maps = new Set();
    scene.traverse((m) => {
      if (m.material?.map?.image) maps.add(m.material.map);
    });
    // Match the linear offscreen path used by reflection and final lighting.
    const temp = this.detail !== 'speed' ? new T.WebGLRenderTarget(2, 2) : null;
    renderer.setRenderTarget(temp);
    try {
      const programs = renderer.compileAsync(scene, camera);
      for (const texture of maps) renderer.initTexture(texture);
      await programs;
    } finally {
      renderer.setRenderTarget(null);
      temp?.dispose();
    }
    // Compile the variants activated by instanced colour, transparent
    // pickups and the animated rim. Some drivers defer them until a draw
    // actually contains instances. No simulation or scoring runs here.
    this.draw(run, 0);
    const items = Object.keys(this.batches).map((type, i) => ({
      type,
      x: i % 3 === 0 ? 0 : i % 3 === 1 ? -2.55 : 2.55,
      d: 8 + i,
      at: 47 + i,
      y: 0.82,
    }));
    items.push(
      { type: 'wall', x: 0, d: 24, at: 63, y: 0 },
      { type: 'goal', x: 0, d: 3, at: 42, y: this.mode ? 0 : 3.36 },
      { type: 'target', x: 3.46, d: 11, at: 50, y: this.mode ? 2.18 : 3.05 },
    );
    const demo = {
      ...run,
      trial: 0,
      distance: 39,
      t: 3,
      items,
      cheerAt: 2.55,
      powers: { shield: 1, magnet: 1, rush: 1, double: 1, flight: 0 },
    };
    this.burst(0, 1, 0, '#fff2b3', 7, 0.75, true);
    this.draw(demo, 0);
    this.fx = [];
    this.draw(run, 0);
    // Wait for the expensive first upload without blocking mouse or keyboard
    // events. Start the run clock only once the initial frame is resident.
    const gl = renderer.getContext(),
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence) {
      gl.flush();
      const start = performance.now();
      try {
        while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED && performance.now() - start < 1750) {
          await new Promise((done) => requestAnimationFrame(done));
        }
      } finally {
        gl.deleteSync(fence);
      }
    }
    this.ready = true;
  }
  burst(x, y, z, col, n = 12, force = 1, shine = false) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 2 * pi,
        m = (1 + Math.random() * 4) * force;
      this.fx.push({
        x,
        y,
        z,
        vx: cos(a) * m,
        vy: sin(a) * m + 2,
        vz: Math.random() * 4 - 2,
        t: 0.25 + Math.random() * 0.28,
        c: new T.Color(i % 3 ? col : 'white'),
        s: force,
        shine,
      });
    }
  }
  draw(r, dt) {
    const { camera: cam, dummy: q, renderer, scene } = this,
      p = r.powers;
    this.rear.visible = this.replayView === 3;
    this.finishLine.visible = !!r.trial && r.trial * 250 - r.distance < 83;
    if (r.trial) this.finishLine.position.z = r.distance - r.trial * 250;
    this.runner.pose(r, this.crash || 0);
    this.track.move(r, cam);
    this.goal(r, this.replayView === 3);
    const partner = r.items.find((o) => o.type === 'target' && o.d < 68 && o.d > -18);
    let elapsed = null;
    if (partner) {
      partner.lead = 0.205 - partner.d / r.speed;
      const pass = r.pass || r.lastAssist;
      if (pass && pass.at === partner.at) elapsed = r.t - pass.hit;
    }
    this.partner(r, partner || null, elapsed);
    this.crew.move(r, cam, this.replayView === 3);
    this.mascot.move(r, cam, this.replayView === 3);
    this.fans.move(r, this.detail === 'speed' ? 0.64 : this.quality);
    this.guards.move(r, cam, this.replayView === 3);
    this.shadow.position.set(r.x, r.ground + 0.036, 0);
    this.shadow.rotation.x = r.items.some(
      (o) => o.type === 'ramp' && Math.abs(o.d) < 4 && Math.abs(r.x - o.x) < 1.4,
    )
      ? -pi / 2 + 0.203
      : -pi / 2;
    this.shadow.scale.x = 1.84 + r.y * 0.19;
    this.contact(r, this.shadow.rotation.x + pi / 2, this.detail !== 'speed' && this.quality > 0.84);
    this.shadow.material.opacity = 0.39 / (1 + Math.max(0, r.y - r.ground));
    this.aura.position.set(r.x, 1 + r.y, 0.61);
    this.aura.intensity = p.rush ? 5 : 0;
    this.trail.visible = !!(p.rush || r.blitz);
    this.trail.position.set(r.x, r.ground + 0.04, 1);
    for (let k in this.batches) for (let b of this.batches[k]) b.count = 0;
    for (let o of r.items) {
      if (
        (r.trial && o.at > r.trial * 250) ||
        o.gone ||
        o.d < -18 ||
        o.d > 81 ||
        (o.d < -3.1 && !['ramp', 'deck'].includes(o.type))
      )
        continue;
      if (o.d < -0.48 && (o.type === 'slide' || o.type === 'wall' || o.type === 'vault' || o.type === 'goal'))
        continue;
      if (this.replayView === 3 && o.d > 0 && o.d < 4.9 && o.type !== 'deck' && o.type !== 'ramp') continue;
      if (o.type === 'goal' || o.type === 'target' || isDefender(o, this.mode)) continue;
      const coin = o.type === 'coin',
        bonus = colors[o.type];
      q.position.set(o.x, o.y, -o.d);
      q.rotation.set(0, 0, 0);
      if (coin) {
        q.rotation.y = sin(r.t * 3.82 + o.at * 0.22) * 0.846;
        q.position.y += sin(o.at + 4 * r.t) * 0.047;
      } else if (o.type === 'star') {
        q.rotation.y = sin(5 * r.t + 0.57 * o.at) * 0.47;
        q.rotation.z = 0.161 * cos(5.1 * r.t + o.at);
        q.position.y += sin(r.t * 4.24 + o.at) * 0.07;
      } else if (bonus) {
        q.rotation.z = 0.134 * sin(r.t * 3.73 + o.at);
        q.rotation.y = 0.35 * sin(r.t * 3.27 + o.at * 0.72);
        q.position.y += sin(r.t * 4) * 0.127;
      }
      q.scale.setScalar(1);
      q.updateMatrix();
      for (let b of this.batches[o.type]) b.setMatrixAt(b.count++, q.matrix);
    }
    for (let k in this.batches)
      for (let b of this.batches[k]) if (b.count) b.instanceMatrix.needsUpdate = true;
    const sparks = this.sparks,
      dust = this.glints;
    sparks.count = dust.count = 0;
    this.cannons(r);
    if (!r.t) this.emission = 0;
    if ((p.rush || r.blitz || p.flight || r.slidePose > 0.6) && dt > 0) {
      this.emission = (this.emission || 0) + dt * 135;
      const count = Math.floor(this.emission);
      this.emission -= count;
      this.burst(r.x, r.y + 0.16, 0.36, p.rush ? '#ffb000' : r.blitz ? '#fc3b36' : '#cbffff', count, 0.45);
    }
    this.fx = this.fx.filter((a) => {
      if ((a.t -= dt) < 0 || sparks.count >= 220) return false;
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.z += (a.vz + r.speed * 0.31) * dt;
      a.vy -= 12 * dt;
      if (a.shine && dust.count < 220) {
        const size = Math.min(1, a.t * 5) * 0.235 * a.s * (0.77 + 0.33 * cos(a.x * 22 + a.t * 8));
        q.position.set(a.x, a.y, a.z);
        q.quaternion.copy(cam.quaternion);
        q.rotateZ(a.t * 4.8 + a.x);
        q.scale.set(size * 1.1, size * 1.74, 1);
        q.updateMatrix();
        dust.setColorAt(dust.count, a.c);
        dust.setMatrixAt(dust.count++, q.matrix);
        return true;
      }
      const size = Math.min(1, a.t * 5) * 0.043 * a.s;
      q.position.set(a.x, a.y, a.z);
      q.rotation.set(a.t * 8, a.x, a.y * 3);
      q.scale.set(size, size * 2.4, size * 0.73);
      q.updateMatrix();
      sparks.setColorAt(sparks.count, a.c);
      sparks.setMatrixAt(sparks.count++, q.matrix);
      return true;
    });
    if (p.rush || r.blitz || p.flight) {
      for (let j = 0; j < 30; j++) {
        q.position.set(
          r.x + cos(j * 5) * 3.2,
          2.8 + sin(j * 5) * 3.1,
          4 - ((j * 3.24 - ((r.t * 35) % 20) + 40) % 20),
        );
        q.rotation.set(0, 0, 0);
        q.scale.set(0.02, 0.02, 1.8);
        q.updateMatrix();
        sparks.setColorAt(sparks.count, sparkTint);
        sparks.setMatrixAt(sparks.count++, q.matrix);
      }
    }
    if (dust.count) dust.instanceMatrix.needsUpdate = dust.instanceColor.needsUpdate = true;
    sparks.instanceMatrix.needsUpdate = true;
    if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true;
    const narrow = Math.min(1, Math.max(0, (1.28 - cam.aspect) * 1.24));
    const follow = 1 - Math.exp(-dt * 10);
    if (!r.t) {
      this.cx = 0;
      this.cy = 0;
      this.fov = 0;
      this.crash = 0;
      this.dive = 0;
      this.bank = 0;
      this.touchdown = 0;
      this.height = 0;
    }
    const height = r.y - r.ground;
    if (this.height > 0.025 && height < 0.005) this.touchdown = Math.min(0.16, 0.04 + this.height * 0.42);
    this.touchdown *= Math.exp(-dt * 13);
    this.height = height;
    this.bank += (r.lean - this.bank) * (1 - Math.exp(-dt * 11));
    // Keep the shoulders, ball and leading foot in the portrait frame on
    // a two-lane cut. Only tighten the side spring, not jump or landing.
    const portrait = Math.max(0, Math.min(1, (0.81 - cam.aspect) / 0.36));
    const pan = portrait ? 1 - Math.exp(-dt * (10 + 8 * portrait)) : follow;
    this.cx += (r.x * (0.55 + 0.15 * narrow) - this.cx) * pan;
    if (portrait) {
      const gap = r.x - this.cx,
        limit = Math.max(0.84, cam.aspect * 2.93);
      const excess = Math.abs(gap) - 0.76 * limit;
      if (excess > 0)
        this.cx = r.x - Math.sign(gap) * limit * (1 - 0.24 * Math.exp(-excess / (0.24 * limit)));
    }
    this.cy += (r.ground * 0.81 + (r.y - r.ground) * 0.59 - this.cy) * follow;
    this.cy = Math.min(r.y * 0.82 + 0.49, Math.max(this.cy, r.y - 2.6));
    this.dive += ((r.launch || r.trick ? 1 : 0) - this.dive) * follow;
    this.fov += ((p.rush ? 8 : r.blitz ? 5 : 0) - this.fov) * follow;
    cam.fov =
      55 + narrow * 14.2 + this.fov + this.dive * 6 + Math.min(3, r.distance * 0.002) - this.crash * 3;
    cam.position.set(
      this.cx + this.shake * sin(r.t * 110),
      4.14 + this.cy - this.touchdown + 0.015 * sin(r.t * 30) + this.shake * cos(r.t * 95),
      5.85 + narrow * 0.91 - this.crash * 0.71,
    );
    cam.rotation.set(
      -0.242 + 0.078 * narrow + this.cy * 0.036 + 0.047 * this.dive,
      -this.cx * 0.026,
      -this.bank * 0.053 + this.dive * (this.mode ? -0.043 : 0.043) - this.crash * 0.081,
    );
    // Arc toward the ball side of a play and ease back into the chase.
    // The target and lens use the same distance clock as the player's pose.
    const pose = playPose(r);
    if (pose && pose.camera > 0.001 && this.replayView == null) {
      const k = pose.camera * (0.88 + 0.12 * pose.power),
        side = this.mode ? -1 : pose.hand;
      const base = this.mode ? 1.18 : 1.35;
      const pos = cam.position;
      const cut = 1 - Math.min(1, Math.max(0, (pose.u - 0.53) * 1.17 + pose.after * 1.68));
      const swing = this.mode ? 3.85 : -0.33 + 3.69 * cut * cut * (3 - 2 * cut);
      pos.x += (r.x + side * swing - pos.x) * k;
      pos.y += (r.y + (this.mode ? 1.47 : 2.72) - pos.y) * k;
      pos.z += ((this.mode ? 2.18 : 4.06 - 1.01 * cut) + narrow * 1.66 - pos.z) * k;
      this.rotation.copy(cam.quaternion);
      cam.lookAt(
        r.x + (this.mode ? 0.14 : 0.21) * side,
        r.y + base - (this.mode ? 0.39 * pose.drive : 0),
        this.mode ? -0.68 : -0.27,
      );
      cam.rotateZ(-0.041 * k * side);
      cam.quaternion.slerp(this.rotation, 1 - k);
      cam.fov += (48.6 + 14 * narrow - cam.fov) * k;
    }
    if (r.pass && this.replayView == null) {
      const p = r.pass,
        age = r.t - p.start;
      const enter = Math.min(1, age / 0.4),
        leave = Math.min(1, Math.max(0, (r.t - p.hit + 0.016) / 0.405));
      const k = enter * enter * (3 - 2 * enter) * (1 - leave * leave * (3 - 2 * leave));
      const target = Math.sign(p.x);
      cam.position.x -= k * target * (1.13 - narrow * 0.56);
      cam.position.y -= k * 0.71;
      cam.position.z -= k * (1.14 - 0.85 * narrow);
      this.rotation.copy(cam.quaternion);
      cam.lookAt(r.x * 0.63 + p.x * (0.39 + 0.055 * narrow), 1.55 + r.y * 0.53, -2.76);
      cam.rotateZ(target * 0.038);
      cam.quaternion.slerp(this.rotation, 1 - k);
      cam.fov -= k * (4 - 7.2 * narrow);
    }
    if (this.replayView != null) {
      // Track the athlete rather than following the lane camera spring during seeking.
      const pad = narrow * 0.92;
      if (this.replayView === 0) {
        cam.position.set(r.x * 0.68, 4.45 + r.y * 0.66, 6.2 + pad);
        cam.rotation.set(-0.25 + 0.06 * narrow + 0.048 * r.y, -r.x * 0.024, 0);
      } else if (this.replayView === 1) {
        const side = 3.15 + pad;
        cam.position.set(r.x * 0.54 + side, 1.48 + r.y, 1.92 + pad);
        cam.fov = 49 + pad * 4;
        cam.lookAt(r.x * 0.88, 1.09 + r.y - r.slidePose * 0.48, -0.2);
      } else if (this.replayView === 3) {
        cam.position.set(r.x + 1.38, 1.47 + r.y, -3.21 - pad);
        cam.fov = 46 + 10 * narrow;
        cam.lookAt(r.x, r.y + 1.1 - r.slidePose * 0.46, 0);
      } else {
        cam.fov = 55 + pad * 4;
        cam.position.set(r.x + 0.49, 1.03 + r.y * 0.94, 3.71 + pad);
        cam.lookAt(r.x, r.y + 1.085 - r.slidePose * 0.43, 0);
      }
    }
    this.shake *= Math.exp(-dt * 9);
    cam.updateProjectionMatrix();
    this.lighting.hide();
    this.fans.bowl.visible = false;
    this.track.reflect(renderer, cam, this.detail === 'speed' ? 0.64 : this.quality);
    this.fans.bowl.visible = true;
    this.lighting.draw(renderer, cam, this.detail !== 'speed' && this.quality > 0.84);
    this.post.draw(renderer, scene, cam, r, this.detail !== 'speed' && this.quality > 0.84);
  }
  adapt(dt) {
    if (this.detail !== 'auto') return;
    const quality = this.adaptive.update(dt);
    if (quality !== undefined) {
      this.quality = quality;
      this.resize();
    }
  }
}
