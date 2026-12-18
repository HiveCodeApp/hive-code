import { cameraFocal, aimBounds, TAU, carbonGrid, clamp, lerp, rgb, color, view, dot } from './simulation.js';
// Skybox plates retain their independent resolutions. The front face can be a
// full 4096² texture even when the less visible sides use a smaller budget.
const vertexSource = `#version 300 es
uniform vec4 rect;
uniform vec2 viewport;
out vec2 uv;
void main(){
  uv=vec2(float(gl_VertexID%2),float(gl_VertexID/2));
  vec2 q=(rect.xy+rect.zw*uv)/viewport;
  gl_Position=vec4(q.x*2.-1.,1.-q.y*2.,0.,1.);
}`;
const fragmentSource = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 outputColor;
uniform mat3 camera;
uniform vec2 viewport, tangents;
uniform sampler2D px,nx,py,ny,pz,nz;
uniform float brightness;
uniform vec4 sphere;
uniform vec3 tint;
uniform int kind;

vec3 scenery(vec3 d){
  vec3 a=abs(d);
  if(a.z>=max(a.x,a.y)){
    if(d.z>0.)return textureLod(pz,vec2(d.x,-d.y)/a.z*.5+.5,0.).rgb;
    return textureLod(nz,vec2(-d.x,-d.y)/a.z*.5+.5,0.).rgb;
  }
  if(a.x>a.y){
    if(d.x>0.)return textureLod(px,vec2(-d.z,-d.y)/a.x*.5+.5,0.).rgb;
    return textureLod(nx,vec2(d.z,-d.y)/a.x*.5+.5,0.).rgb;
  }
  if(d.y>0.)return textureLod(py,d.xz/a.y*.5+.5,0.).rgb;
  return textureLod(ny,vec2(d.x,-d.z)/a.y*.5+.5,0.).rgb;
}
float ring(float h,float mid,float width,float aa){
  return 1.-smoothstep(width,width+aa,abs(h-mid));
}
void main(){
  vec2 xy=uv*2.-1.;
  vec2 p=(gl_FragCoord.xy/viewport*2.-1.)*tangents;
  vec3 d=normalize(camera*vec3(p,1.));
  if(kind==0){
    outputColor=vec4(scenery(d)*brightness*(1.-.09*dot(xy,xy)),1.);
    return;
  }
  if(kind==1||kind==2||kind==3){
    float l=max(0.,1.-length(xy));
    outputColor=vec4(tint,l*l*(kind==1?.48:kind==2?.25:.30));
    return;
  }
  vec3 oc=sphere.xyz;
  vec3 dif=(d*dot(d,oc)-oc)/sphere.w;
  float h=length(dif);
  float aa=clamp(fwidth(h),.0005,.22);
  float alpha=1.-smoothstep(1.-aa,1.+aa,h);
  if(alpha<.001)discard;
  if(kind==5){outputColor=vec4(tint,alpha);return;}
  vec3 n=dif-d*sqrt(max(0.,1.-h*h));
  vec3 face=-normalize(oc),right=normalize(cross(face,vec3(0,1,0)));
  vec3 P=vec3(dot(right,n),dot(cross(right,face),n),dot(face,n));
  vec3 R=reflect(d,n);
  vec3 sun=normalize(vec3(-.48,.81,.36));
  float spec=pow(clamp(dot(R,sun),0.,1.),74.);
  float rim=pow(1.-clamp(-dot(d,n),0.,1.),2.8);
  float lum=.69+.30*dot(n,sun)+.095*P.z;
  vec3 base=tint*max(lum,.43)+scenery(R)*(.13+.32*rim)+.78*spec;
  base+=pow(max(0.,dot(R,sun)),9.)*vec3(.21,.18,.16);
  base+=pow(max(0.,-n.y),4.)*vec3(.115,.09,.10);
  float band=abs(dot(P,normalize(vec3(.24,.96,.135))));
  base*=1.-.65*ring(band,.658,.018,aa*.62);
  base+=.22*ring(band,.69,.006,aa*.44);
  base=mix(base,vec3(.13,.16,.2),ring(h,.967,.016,aa)*.77);
  base+=.33*ring(h,.92,.009,aa);
  if(kind==4){
    float core=length(P.xy);
    base*=1.-ring(core,.414,.08,aa)*.26;
    base+=ring(core,.41,.047,aa*.7)*vec3(.87,.98,1.);
    base+=ring(core,.415,.074,aa*1.15)*.15;
    base+=.12*ring(core,.294,.012,aa);
    base+=.77*(1.-smoothstep(.052,.052+aa,core));
  }
  outputColor=vec4(base,alpha);
}`;

class Sky {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL 2 unavailable');
    this.gl = gl;
    this.program = gl.createProgram();
    const shader = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(this.program, s);
      gl.deleteShader(s);
    };
    shader(gl.VERTEX_SHADER, vertexSource);
    shader(gl.FRAGMENT_SHADER, fragmentSource);
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(this.program));
    gl.useProgram(this.program);
    this.u = {};
    for (const name of ['rect', 'viewport', 'tangents', 'camera', 'brightness', 'sphere', 'tint', 'kind'])
      this.u[name] = gl.getUniformLocation(this.program, name);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.textures = ['px', 'nx', 'py', 'ny', 'pz', 'nz'].map((name, i) => {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([14, 24, 45, 255]),
      );
      gl.uniform1i(gl.getUniformLocation(this.program, name), i);
      return tex;
    });
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }
  upload(images) {
    const gl = this.gl;
    images.forEach((img, i) => {
      if (!img) return;
      if (img.width > this.maxTex || img.height > this.maxTex) {
        const c = document.createElement('canvas');
        c.width = c.height = this.maxTex;
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        img = c;
      }
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    });
  }
  start(c, w, h, k, v) {
    const { gl, u } = this;
    gl.viewport(0, 0, w, h);
    gl.uniform2f(u.viewport, w, h);
    gl.uniform2f(u.tangents, w / (2 * k), h / (2 * k));
    gl.uniformMatrix3fv(u.camera, false, [...v.right, ...v.up, ...v.front]);
    gl.uniform1f(u.brightness, c.brightness);
    this.draw(0, 0, 0, w, h);
  }
  draw(kind, x, y, w, h, tint, orb) {
    const { gl, u } = this;
    gl.uniform1i(u.kind, kind);
    gl.uniform4f(u.rect, x, y, w, h);
    if (tint != null) gl.uniform3fv(u.tint, rgb(tint));
    if (orb) gl.uniform4f(u.sphere, orb.x, orb.y, orb.z, orb.r);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  destroy() {
    for (const tex of this.textures) this.gl.deleteTexture(tex);
    this.gl.deleteProgram(this.program);
  }
}

function drawBall(ctx, x, y, r, tint, skin) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(r, r);
  if (skin === 1) ctx.fillStyle = color(tint);
  else {
    const grad = ctx.createRadialGradient(-0.32, -0.58, 0.06, -0.28, -0.38, 1.36);
    grad.addColorStop(0, 'white');
    grad.addColorStop(0.15, color(tint));
    grad.addColorStop(0.66, color(tint));
    grad.addColorStop(1, '#101722');
    ctx.fillStyle = grad;
  }
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, TAU);
  ctx.fill();
  if (skin !== 1) {
    ctx.clip();
    ctx.rotate(0.23);
    ctx.lineWidth = 0.04;
    ctx.strokeStyle = '#0a1420cc';
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-1, 0.6 * dir);
      ctx.quadraticCurveTo(0, 0.86 * dir, 1, 0.6 * dir);
      ctx.stroke();
    }
    ctx.lineWidth = 0.025;
    ctx.strokeStyle = '#ffffff66';
    ctx.beginPath();
    ctx.arc(0, 0, 0.94, 0, TAU);
    ctx.stroke();
    if (skin === 0) {
      ctx.lineWidth = 0.095;
      ctx.strokeStyle = 'white';
      ctx.beginPath();
      ctx.arc(0, 0, 0.41, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = 'white';
      ctx.beginPath();
      ctx.arc(0, 0, 0.065, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

// The same cube as the scenic arenas, subdivided into 16 cells per face.
// Project its edges once per frame instead of shading every screen pixel.
const gridLines = [];
for (let i = -8; i <= 8; i++) {
  for (const side of [-1, 1]) {
    for (let axis = 0; axis < 3; axis++) {
      const point = (a, b, c) => (axis === 0 ? [a, b, c] : axis === 1 ? [b, c, a] : [c, a, b]);
      gridLines.push([point(-1, i / 8, side), point(1, i / 8, side)]);
      if (Math.abs(i) < 8) gridLines.push([point(-1, side, i / 8), point(1, side, i / 8)]);
    }
  }
}

function drawGrid(ctx, w, h, k, v, arena, brightness) {
  const base = arena === 5 ? [145, 153, 163] : [12, 16, 23];
  const shade = (add) => 'rgb(' + base.map((n) => Math.round((n + add) * brightness)).join(',') + ')';
  ctx.fillStyle = shade(0);
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = shade(20);
  ctx.lineWidth = 1;
  ctx.beginPath();
  // No visible point on the unit cube is closer than the corner ray's
  // forward component. Clip before the perspective divide when turning.
  const near = k / Math.hypot(k, w / 2, h / 2);
  for (const [a, b] of gridLines) {
    const za = dot(v.front, ...a),
      zb = dot(v.front, ...b);
    if (za < near && zb < near) continue;
    let ax = dot(v.right, ...a),
      ay = dot(v.up, ...a);
    let bx = dot(v.right, ...b),
      by = dot(v.up, ...b);
    if (za < near) {
      const f = (near - za) / (zb - za);
      ax = lerp(ax, bx, f);
      ay = lerp(ay, by, f);
    } else if (zb < near) {
      const f = (near - zb) / (za - zb);
      bx = lerp(bx, ax, f);
      by = lerp(by, ay, f);
    }
    const sa = k / Math.max(near, za),
      sb = k / Math.max(near, zb);
    ctx.moveTo(w / 2 + sa * ax, h / 2 - sa * ay);
    ctx.lineTo(w / 2 + sb * bx, h / 2 - sb * by);
  }
  ctx.stroke();
}

const GOLD = '#ffda32',
  PANEL = '#07111edc',
  DARK = '#030611ce',
  WHITE = '#ffffff';
const instruction = (g) =>
  g.track
    ? 'HOLD LEFT CLICK AND FOLLOW'
    : g.sw
      ? 'HOLD TO FILL EACH RING'
      : g.m === 14
        ? 'AVOID DARK DECOYS'
        : g.m === 13
          ? 'CLICK THE GOLD RING'
          : g.m === 12
            ? 'CLICK EACH BEAT'
            : 'CLICK THE TARGETS';

export function createRenderer(surface, scope, face, pause) {
  class Renderer {
    constructor() {
      const provided = scope.getElementById('game');
      this.game = provided?.getContext ? provided : document.createElement('canvas');
      this.game.id = 'game';
      this.game.tabIndex = 0;
      this.game.setAttribute('aria-label', 'Aim Relay training area. Escape pauses. R restarts.');
      this.hud = document.createElement('canvas');
      this.hud.id = 'gameHud';
      this.hud.setAttribute('aria-hidden', 'true');
      this.game.style.cssText =
        'display:none;position:fixed;inset:0;z-index:100;width:100%;height:100%;touch-action:none;user-select:none;outline:none;background:#09111b';
      this.hud.style.cssText =
        'display:none;position:fixed;inset:0;z-index:101;width:100%;height:100%;pointer-events:none';
      if (!this.game.parentNode) surface.appendChild(this.game);
      surface.appendChild(this.hud);
      this.ctx = this.hud.getContext('2d');
      this.sprites = new Map();
      this.sky = null;
      this.images = [];
      this.arena = -1;
      this.loading = false;
      this.job = 0;
      this.events = new AbortController();
      this.game.addEventListener(
        'webglcontextlost',
        (e) => {
          e.preventDefault();
          if (!this.sky) return;
          pause();
          this.sky = null;
        },
        { signal: this.events.signal },
      );
      this.game.addEventListener(
        'webglcontextrestored',
        () => {
          if (this.arena < carbonGrid) {
            this.prepareSky();
            this.resize();
          }
        },
        { signal: this.events.signal },
      );
    }
    prepareSky() {
      try {
        this.sky = new Sky(this.game);
        this.sky.upload(this.images);
      } catch (e) {
        this.sky = null;
        console.warn('Aim Relay is using the 2D renderer.', e.message);
      }
    }
    load(arena) {
      if (this.arena === arena) return;
      this.arena = arena;
      this.images = [];
      const token = ++this.job;
      this.loading = arena < carbonGrid;
      if (!this.loading) {
        this.sky?.destroy();
        this.sky = null;
        return;
      }
      if (!this.sky) this.prepareSky();
      const loadFace = (i) =>
        new Promise((resolve) => {
          const img = document.createElement('img');
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          const src = face(arena, i);
          if (src) img.src = src;
          else resolve(null);
        });
      Promise.all([0, 1, 2, 3, 4, 5].map(loadFace))
        .then((images) => {
          if (token !== this.job) return;
          this.images = images;
          if (!images[4]) this.load(carbonGrid);
          else this.sky?.upload(images);
          this.loading = false;
        })
        .catch(() => {
          if (token === this.job) {
            this.load(carbonGrid);
          }
        });
    }
    show() {
      surface.classList.add('in-run');
      this.game.hidden = this.hud.hidden = false;
      this.game.style.display = this.hud.style.display = 'block';
      this.resize();
      this.game.focus({ preventScroll: true });
    }
    hide() {
      surface.classList.remove('in-run');
      this.game.style.display = this.hud.style.display = 'none';
      this.game.hidden = this.hud.hidden = true;
    }
    resize() {
      const ratio = window.devicePixelRatio || 1;
      const w = surface.clientWidth || this.game.clientWidth || 1,
        h = surface.clientHeight || this.game.clientHeight || 1;
      this.ratio = ratio;
      this.w = Math.max(1, Math.round(w * ratio));
      this.h = Math.max(1, Math.round(h * ratio));
      if (this.hud.width !== this.w) this.hud.width = this.w;
      if (this.hud.height !== this.h) this.hud.height = this.h;
      const width = this.sky ? this.w : 1,
        height = this.sky ? this.h : 1;
      if (this.game.width !== width) this.game.width = width;
      if (this.game.height !== height) this.game.height = height;
      this.unit = Math.min(this.w / 1630, this.h / 1080);
      this.ui = Math.max(this.unit, Math.min(this.w / 840, this.h / 540, ratio * 0.91));
    }
    panel() {
      const compact = this.w / this.ratio < 800;
      const H = compact ? this.ui * 0.94 : this.ui;
      return { compact, H, panelTop: (compact ? 10 : 23) * H };
    }
    focal(c, free) {
      const base = cameraFocal(c, this.w, this.h);
      if (!free) return base;
      // Fixed-camera play needs to keep the complete spawn field within reach.
      const { x, y } = aimBounds(c);
      const { H, panelTop } = this.panel();
      const inset = c.hud ? panelTop + 92 * H : 0;
      return Math.min(base, (this.w * 4.8) / x, (this.h * 4.6) / y, ((this.h / 2 - inset) * 10) / y);
    }
    sprite(tint, skin, glow) {
      const key = tint * 8 + skin * 2 + Number(glow);
      if (this.sprites.has(key)) return this.sprites.get(key);
      // Each run uses at most three tints. Bound memory across settings edits.
      if (this.sprites.size >= 6) this.sprites.clear();
      const image = document.createElement('canvas');
      image.width = image.height = glow ? 384 : 192;
      const ctx = image.getContext('2d'),
        center = image.width / 2;
      if (glow) {
        const light = ctx.createRadialGradient(center, center, 96, center, center, center);
        light.addColorStop(0, color(tint) + '30');
        light.addColorStop(1, color(tint) + '00');
        ctx.fillStyle = light;
        ctx.fillRect(0, 0, image.width, image.height);
      }
      drawBall(ctx, center, center, 96, tint, skin);
      this.sprites.set(key, image);
      return image;
    }
    paint(g, opt) {
      const { w, h, unit: S, ui: U, ctx } = this,
        sky = this.sky,
        { t, m, c } = g;
      const free = opt.free,
        cx = w / 2,
        cy = h / 2,
        k = this.focal(c, free);
      this.game.style.cursor = opt.replay || opt.countdown || this.loading ? 'auto' : 'none';
      const v = free ? view(0, 0) : view(g.az, g.el);
      let cursorX = cx,
        cursorY = cy;
      if (free) {
        cursorX += k * Math.tan(g.az);
        cursorY -= (k * Math.tan(g.el)) / Math.max(0.001, Math.cos(g.az));
      }
      const project = (x, y, z) => {
        const depth = dot(v.front, x, y, z);
        if (depth <= 0.05) return null;
        const s = k / depth;
        return { x: cx + s * dot(v.right, x, y, z), y: cy - s * dot(v.up, x, y, z), s, depth };
      };
      const text = (str, x, y, size, fill = WHITE, align = 'center') => {
        ctx.font = '700 ' + size + 'px AimRelayCondensed, Impact, sans-serif';
        ctx.fillStyle = fill;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillText(str, x, y + size * 0.03);
      };
      const rect = (x, y, width, height, fill) => {
        ctx.fillStyle = fill;
        ctx.fillRect(x, y, width, height);
      };
      const ring = (x, y, r, width, stroke, fraction = 1) => {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(fraction, 0, 1));
        ctx.stroke();
      };
      const disc = (x, y, r, fill) => {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0, r), 0, TAU);
        ctx.fill();
      };
      if (sky) ctx.clearRect(0, 0, w, h);
      if (this.loading) {
        rect(0, 0, w, h, '#09111b');
        text('PREPARING ARENA', cx, cy, 34 * U, GOLD);
        return;
      }
      if (sky) sky.start(c, w, h, k, v);
      else if (this.arena >= carbonGrid) drawGrid(ctx, w, h, k, v, this.arena, c.brightness);
      else {
        const img = this.images[4];
        ctx.save();
        ctx.filter = 'brightness(' + c.brightness + ')';
        const d = Math.max(w, h);
        ctx.drawImage(img, cx - d / 2, cy - d / 2, d, d);
        ctx.restore();
      }
      const targets = [];
      let nearest = 2,
        arrow = null,
        visible = false;
      const active = g.active;
      for (let i = 0; i < g.orbs.length; i++) {
        const a = g.orbs[i];
        if (a.born > t) continue;
        const p = project(a.x, a.y, a.z),
          inactive = m === 13 && i !== active;
        const tint = a.danger ? 0x263243 : inactive ? 0x718296 : c.color;
        if (c.indicators && !inactive && !a.danger) {
          const q = 1 - dot(v.front, a.x, a.y, a.z) / Math.hypot(a.x, a.y, a.z);
          if (q < nearest) {
            arrow = Math.atan2(-dot(v.up, a.x, a.y, a.z), dot(v.right, a.x, a.y, a.z));
            nearest = q;
          }
          if (p && p.x >= 0 && p.y >= 0 && p.x <= w && p.y <= h) visible = true;
        }
        if (sky && c.fx) {
          const s = project(a.x, -4.88, a.z),
            r = project(a.x, -9.8 - a.y, a.z);
          if (s) {
            const size = s.s * a.r * 2.45;
            sky.draw(1, s.x - size, s.y - size * 0.21, 2 * size, size * 0.42, 0x00162a);
            if (r) sky.draw(2, r.x - size * 0.74, r.y - size * 1.55, size * 1.48, size * 3.1, tint);
          }
        }
        if (p && p.x > -0.35 * w && p.x < w * 1.35 && p.y > -0.4 * h && p.y < h * 1.4)
          targets.push({ ...p, a, tint, inactive });
      }
      targets.sort((a, b) => b.depth - a.depth);
      for (const { a, tint, inactive, x, y, s } of targets) {
        const r = s * a.r;
        if (sky) {
          const pad = r * Math.max(1.18, ((Math.hypot(a.x, a.y, a.z) * s) / k) * 1.28) + 3;
          if (c.fx && !inactive && !a.danger && c.skin !== 1)
            sky.draw(3, x - r * 1.95, y - r * 1.95, 3.9 * r, 3.9 * r, tint);
          sky.draw(4 + c.skin, x - pad, y - pad, pad * 2, pad * 2, tint, a);
        } else {
          const glow = c.fx && !inactive && !a.danger && c.skin !== 1;
          const sprite = this.sprite(tint, c.skin, glow);
          // Project a sphere's tangent cone. The outline stretches radially
          // toward the edge of a wide FOV, matching the simulation's ray test.
          const dx = x - cx,
            dy = y - cy;
          const factor = 1 / Math.max(0.001, 1 - (r / k) ** 2);
          const radius = r * Math.sqrt(factor) * (glow ? 2 : 1);
          const stretch = Math.sqrt(1 + ((dx * dx + dy * dy) * factor) / (k * k));
          const angle = Math.atan2(dy, dx);
          ctx.save();
          ctx.translate(cx + dx * factor, cy + dy * factor);
          ctx.rotate(angle);
          ctx.scale(stretch, 1);
          ctx.rotate(-angle);
          ctx.drawImage(sprite, -radius, -radius, radius * 2, radius * 2);
          ctx.restore();
        }
        if (a.ttl || g.sw || (!inactive && m === 13)) {
          const frac = a.ttl ? 1 - (t - a.born) / a.ttl : g.sw ? a.charge : 1;
          ring(x, y, r * 1.22, Math.max(2, r * 0.145), DARK);
          ring(x, y, r * 1.22, Math.max(1.2, r * 0.096), !g.sw && frac < 0.28 ? '#ff6b24' : GOLD, frac);
        }
        if (a.danger) {
          ctx.lineWidth = Math.max(1, r * 0.12);
          ctx.strokeStyle = WHITE;
          for (const sign of [-1, 1]) {
            ctx.beginPath();
            ctx.moveTo(x - r * 0.37, y - r * 0.37 * sign);
            ctx.lineTo(x + r * 0.37, y + r * 0.37 * sign);
            ctx.stroke();
          }
        }
      }
      if (!visible && arrow !== null) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(arrow);
        ctx.translate(145 * U, 0);
        ctx.beginPath();
        ctx.moveTo(-12 * U, -12 * U);
        ctx.lineTo(0, 0);
        ctx.lineTo(-12 * U, 12 * U);
        ctx.lineWidth = 8 * U;
        ctx.strokeStyle = DARK;
        ctx.stroke();
        ctx.lineWidth = 4 * U;
        ctx.strokeStyle = GOLD;
        ctx.stroke();
        ctx.restore();
      }
      if (c.fx)
        for (const b of g.bursts) {
          const age = (t - b.t) / 0.34;
          if (age < 0 || age > 1) continue;
          const p = project(b.x, b.y, b.z);
          if (!p) continue;
          if (b.kind === 1) {
            ctx.globalAlpha = 1 - age;
            ring(p.x, p.y, (0.42 + age * 0.77) * p.s, Math.max(1, 0.043 * p.s * (1 - age)), '#fff5ca');
            for (let j = 0; j < 16; j++) {
              const a = j * 2.4 + b.t * 12,
                d = p.s * (0.31 + age * (0.38 + (j % 4) * 0.35));
              disc(
                p.x + d * Math.cos(a),
                p.y + d * Math.sin(a) + age * age * p.s * 0.54,
                (2 + (j % 4)) * S * (1 - age),
                j % 3 ? '#ffe270' : color(c.color),
              );
            }
          }
          if (b.kind !== -2 && age < 0.38) {
            ctx.globalAlpha = 1 - age / 0.38;
            ctx.strokeStyle = b.kind > 0 ? WHITE : '#ff4355';
            ctx.lineWidth = 2.5 * U;
            for (const x of [-1, 1])
              for (const y of [-1, 1]) {
                ctx.beginPath();
                ctx.moveTo(cursorX + x * 8 * U, cursorY + y * 8 * U);
                ctx.lineTo(cursorX + x * 15 * U, cursorY + y * 15 * U);
                ctx.stroke();
              }
          }
          ctx.globalAlpha = 1;
        }

      const { compact, H, panelTop } = this.panel();
      // A camera turn can put a sphere anywhere, even over the timer.
      // Fade each panel independently over the last few pixels of clearance.
      const opacity = (halfWidth, top, bottom) => {
        let alpha = 1;
        for (const { x, y, s, a } of targets) {
          const dx = Math.abs(x - cx);
          const gap = Math.max(dx - halfWidth, top - y, y - bottom);
          const r = s * a.r;
          const extent = (r * Math.hypot(k, dx, y - cy)) / Math.max(1, k - r);
          alpha = Math.min(alpha, clamp((gap - extent - 3 * H) / (16 * H), 0, 1));
        }
        return alpha;
      };
      if (c.hud) {
        ctx.save();
        ctx.globalAlpha = opacity(255 * H, panelTop, panelTop + 86 * H);
        const rem = Math.max(0, Math.ceil(c.secs - t));
        const clock = String(Math.floor(rem / 60)).padStart(2, '0') + ':' + String(rem % 60).padStart(2, '0');
        rect(cx - 255 * H, panelTop, 510 * H, 83 * H, PANEL);
        rect(cx - 255 * H, panelTop + 83 * H, 510 * H, 3 * H, '#364659');
        rect(cx - 255 * H, panelTop + 83 * H, (510 * H * t) / c.secs, 3 * H, GOLD);
        for (let i = -1; i <= 1; i++) {
          const x = cx + i * 166 * H;
          text(
            i === 0 ? 'TIME' : i === 1 ? (g.hold ? 'ON TARGET' : 'ACCURACY') : 'SCORE',
            x,
            panelTop + 21 * H,
            (compact ? 19 : 17) * H,
            '#bccbde',
          );
          text(
            i === 0 ? clock : i === 1 ? Math.round(g.acc * 100) + '%' : Math.trunc(g.score).toString(),
            x,
            panelTop + 54 * H,
            42 * H,
            i ? WHITE : rem <= 5 ? '#ff6c53' : GOLD,
          );
        }
        for (const x of [-1, 1]) rect(cx + x * 86 * H, panelTop + 19 * H, 1.1 * H, 44 * H, '#72869c99');
        if (m === 15 || g.combo >= 3 || c.adaptive) {
          ctx.globalAlpha = opacity(106 * H, panelTop + 95 * H, panelTop + 131 * H);
          let s =
            m === 15
              ? g.lives + ' LIVES'
              : g.track
                ? (g.combo / 10).toFixed(1) + 'S LOCK'
                : '×' + g.combo + ' CHAIN';
          if (c.adaptive) s += '    ' + Math.round(g.scale * 100) + '%';
          rect(cx - 106 * H, panelTop + 95 * H, 212 * H, 36 * H, PANEL);
          text(s, cx, panelTop + 113 * H, 22 * H, GOLD);
        }
        ctx.restore();
      }
      if (c.goal && !opt.replay && !opt.countdown) {
        const sec = Math.floor(t),
          a = c.ghost[sec - 1] ?? (sec === 0 ? 0 : c.goal),
          b = c.ghost[sec] ?? c.goal;
        const target = c.ghost.length ? lerp(a, b, t - sec) : (c.goal * t) / c.secs;
        const delta = Math.floor(g.score) - Math.floor(target),
          tint = delta >= 0 ? '#64ffbf' : '#ff9977';
        rect(cx - 179 * H, h - 83 * H, 358 * H, 54 * H, PANEL);
        rect(cx - 179 * H, h - 29 * H, 358 * H * Math.min(1, g.score / c.goal), 4 * H, tint);
        rect(cx - 180 * H + (358 * H * t) / c.secs, h - 34 * H, 3 * H, 13 * H, WHITE);
        text((c.ghost.length ? 'PB ' : 'GOAL ') + c.goal, cx - 78 * H, h - 55 * H, 23 * H, WHITE);
        text((delta >= 0 ? '+' : '') + delta + ' PACE', cx + 81 * H, h - 55 * H, 23 * H, tint);
      }
      if (c.fps) {
        rect(w - 150 * H, panelTop, 126 * H, 35 * H, PANEL);
        text(Math.round(opt.fps) + ' FPS', w - 87 * H, panelTop + 17 * H, 21 * H);
      }
      if (opt.replay) {
        const y = h - 92 * U;
        rect(cx - 403 * U, y, 806 * U, 70 * U, PANEL);
        rect(cx - 403 * U, y, 806 * U * opt.progress, 4 * U, GOLD);
        const hint = window.matchMedia?.('(pointer: coarse)').matches
          ? 'TAP TO PAUSE    TAP BAR TO SEEK    TAP TOP TO EXIT'
          : 'SPACE PAUSE    ← → SEEK    ↑ ↓ SPEED    ESC BACK';
        text(
          'REPLAY   ' + (opt.rate === 0 ? 'PAUSED' : opt.rate + '×') + '    ' + hint,
          cx,
          y + 36 * U,
          23 * U,
        );
      } else {
        const direct = opt.free ? 'DIRECT AIM' : '';
        if (opt.free || opt.countdown > 0 || c.hud) {
          const label = opt.free ? 'Ⅱ   PAUSE' : opt.countdown > 0 ? 'ESC   PAUSE' : '';
          if (label) {
            rect(18 * H, panelTop, 130 * H, 42 * H, PANEL);
            text(label, 83 * H, panelTop + 21 * H, 21 * H, WHITE);
          }
          if (opt.free) {
            rect(18 * H, h - 57 * H, 130 * H, 37 * H, PANEL);
            text(direct, 83 * H, h - 39 * H, 18 * H, '#d8e6ff');
          }
        }
      }
      if (opt.countdown > 0) {
        rect(0, 0, w, h, '#040b1645');
        disc(cx, cy, 79 * U, PANEL);
        ring(cx, cy, 84 * U, 3 * U, GOLD, 1 - (opt.countdown % 1));
        text(String(Math.ceil(opt.countdown)), cx, cy, 102 * U);
        rect(cx - 294 * U, cy + 115 * U, 588 * U, 49 * U, PANEL);
        text(
          opt.free ? instruction(g).replace('LEFT CLICK ', '') : instruction(g),
          cx,
          cy + 139 * U,
          26 * U,
          GOLD,
        );
        if (opt.input) {
          rect(cx - 113 * U, cy + 169 * U, 226 * U, 34 * U, PANEL);
          text(opt.input.toUpperCase(), cx, cy + 186 * U, 20 * U, '#ffffff');
        }
      }
      if (!opt.countdown || free) {
        const x = cursorX,
          y = cursorY,
          z = Math.max(this.ratio * 0.62, S) * c.crossSize;
        for (const b of [1, 0]) {
          const fill = b ? DARK : g.contact ? GOLD : color(c.ink),
            a = (1.15 + b * 1.2) * z;
          if ([0, 2, 4].includes(c.cross)) disc(x, y, z * (2.15 + b * 1.32), fill);
          if (c.cross === 3 || c.cross === 4) ring(x, y, 9 * z, (b ? 4.3 : 1.7) * z, fill);
          if (c.cross === 1 || c.cross === 2)
            for (const d of [-1, 1]) {
              rect(x + d * 8.7 * z - 3 * z - a, y - a, 6 * z + 2 * a, 2 * a, fill);
              rect(x - a, y + d * 8.7 * z - 3 * z - a, 2 * a, 6 * z + 2 * a, fill);
            }
        }
      }
    }
    pauseHit(x, y) {
      const { H, panelTop: top } = this.panel();
      return x <= 156 * H && y <= top + 49 * H;
    }
    destroy() {
      ++this.job;
      this.events.abort();
      surface.classList.remove('in-run');
      this.sprites.clear();
      this.sky?.destroy();
      this.game.remove();
      this.hud.remove();
      this.images = [];
    }
  }

  return new Renderer();
}
