import * as T from './engine.js';
import {
  group,
  box,
  bar,
  cyl,
  ring,
  path,
  panel,
  shade,
  flat,
  batch,
  canvas,
  text,
  radial,
  pi,
  tau,
  sin,
  cos,
} from './art.js';

// The contact point stays at (0,3.05,0) regardless of the basket's side.
// Only the drawn threads move. Their top edge stays fixed on the iron.
function cordage(parent) {
  const net = group(parent, 0, 3.05, 0);
  const thread = '!#f3f9ff';
  for (let j = 0; j < 12; j++) {
    const start = (tau * j) / 12;
    for (const dir of [-1, 1]) {
      const knots = [
        [0.317, -0.014],
        [0.304, -0.129],
        [0.254, -0.245],
        [0.191, -0.381],
        [0.173, -0.503],
        [0.187, -0.585],
      ];
      const points = knots.map(([r, y], k) => {
        const a = start + (dir * k * pi) / 12;
        return [r * sin(a), y, r * cos(a)];
      });
      path(net, thread, 0.0094, points, 9);
    }
  }
  for (const [r, y] of [
    [0.317, -0.023],
    [0.252, -0.245],
    [0.188, -0.585],
  ])
    ring(net, thread, r, 0.008, 0, y, 0).rotation.x = pi / 2;
  batch(net);
  const cloth = net.children[0].material;
  const impact = { value: -1 };
  cloth.onBeforeCompile = (shader) => {
    shader.uniforms.swishAge = impact;
    shader.vertexShader =
      'uniform float swishAge;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
   float drop=clamp((-position.y-.03)/.55,0.,1.);
   float age=swishAge-.095*drop;
   if(age>0.&&age<.66){
    float impulse=sin(min(1.,age/.235)*3.141593);
    float swing=sin(25.*age)*exp(-6.2*age)*(1.-smoothstep(.46,.66,age));
    float swell=smoothstep(.0,.061,age)*(1.-smoothstep(.061,.20,age));
    transformed.xz*=1.+drop*(.36*swell-.14*swing);
    transformed.y-=drop*(.21*impulse+.11*swing);
    float twist=drop*.52*swing;
    transformed.xz=mat2(cos(twist),sin(twist),-sin(twist),cos(twist))*transformed.xz;
    transformed.z-=drop*drop*(.085*impulse+.14*swing);
   }
  `,
      );
  };
  cloth.customProgramCacheKey = () => 'rush-corner-net';
  return impact;
}

function acrylic() {
  return flat(
    canvas(768, 448, (q, w, h) => {
      const tint = q.createLinearGradient(0, 0, w, h);
      for (const [x, c] of [
        [0, '#b3deff69'],
        [0.31, '#719bd322'],
        [0.51, '#bcecff36'],
        [1, '#1832567f'],
      ])
        tint.addColorStop(x, c);
      q.fillStyle = tint;
      q.fillRect(0, 0, w, h);
      q.save();
      q.transform(1, 0, -0.5, 1, 0, 0);
      q.fillStyle = '#edfaff36';
      for (const x of [193, 789]) {
        q.fillRect(x, 0, 42, h);
        q.fillRect(x + 51, 0, 9, h);
      }
      q.restore();
      q.strokeStyle = '#efffff';
      q.lineWidth = 9;
      q.strokeRect(15, 15, w - 30, h - 30);
      q.lineWidth = 22;
      q.strokeStyle = '#101b4e';
      q.strokeRect(242, 164, 284, 213);
      q.lineWidth = 13;
      q.strokeStyle = '#ffffff';
      q.strokeRect(242, 164, 284, 213);
      q.fillStyle = '#ffffffbc';
      for (const x of [57, 610]) for (let j = 0; j < 4; j++) q.fillRect(x + j * 26, 36, 18, 6);
    }),
    { transparent: true, depthWrite: false },
  );
}

// Two prepainted states, switched at the instant of impact. The pivot
// faces the approach lane independently from the angle of the glass.
function clock(parent) {
  const led = flat(
    canvas(512, 416, (q, w) => {
      for (let i = 0; i < 2; i++) {
        const y = 208 * i,
          accent = i ? '#76ffb5' : '#ffe781';
        const bg = q.createLinearGradient(0, y, 0, y + 208);
        bg.addColorStop(0, i ? '#075c57' : '#45246f');
        bg.addColorStop(1, '#090e25');
        q.fillStyle = bg;
        q.fillRect(0, y, w, 208);
        q.lineWidth = 8;
        q.strokeStyle = accent;
        q.strokeRect(8, y + 8, w - 16, 192);
        q.shadowBlur = 14;
        q.shadowColor = i ? '#46ffbc77' : '#ffd54162';
        text(q, i ? '+3' : '3 PT', 256, y + 110, 154, accent, 425);
        q.shadowBlur = 0;
        q.fillStyle = '#0d0f292e';
        for (let k = 0; k < 208; k += 5) q.fillRect(0, y + k, w, 1.5);
      }
    }),
  );
  led.map.repeat.y = 0.5;
  const screen = panel(parent, led, 1.285, 0.533, 0, 4.439, -0.55);
  return (side, t, hit) => {
    led.map.offset.y = hit ? 0 : 0.5;
    screen.rotation.y = side * (0.68 + 0.09 * sin(t * 2.72));
  };
}

export function cornerRim(scene, shadow) {
  const holder = group(scene),
    frame = group(holder);
  holder.visible = false;
  const ink = '#101633',
    grip = '#4d2080',
    trim = '!#ffffff',
    steel = '#8697bd';
  // Cantilever, counterweight, compression pads and a low rubber skirt.
  shade(frame, shadow, 1.32, 1.5, 0, -0.944);
  box(frame, ink, 0.454, 0.134, 0.483, 0, 0.16, -0.94, 0.043);
  box(frame, grip, 0.424, 1.84, 0.428, 0, 1.107, -0.94, 0.056);
  for (const s of [-1, 1]) {
    for (const z of [-0.789, -1.091]) {
      cyl(frame, ink, 0.073, 0.073, 0.073, 0.163 * s, 0.076, z, 10).rotation.z = pi / 2;
      cyl(frame, steel, 0.04, 0.04, 0.081, 0.163 * s, 0.076, z, 10).rotation.z = pi / 2;
    }
    box(frame, trim, 0.018, 1.526, 0.018, s * 0.161, 1.118, -0.723);
    bar(frame, steel, 0.032, [0, 2.424, -0.945], [0.622 * s, 3.254, -0.632]);
    bar(frame, ink, 0.043, [0, 3.332, -0.935], [0.718 * s, 3.837, -0.611]);
  }
  for (const y of [0.34, 1.804, 1.891])
    box(frame, y === 1.804 ? ink : trim, 0.442, 0.036, 0.441, 0, y, -0.94, 0.016);
  for (let j = 0; j < 3; j++)
    box(frame, '#d8b672', 0.186, 0.03, 0.013, 0, 0.934 + j * 0.082, -0.718).rotation.z = 0.37;
  box(frame, steel, 0.159, 1.506, 0.18, 0, 2.66, -0.942);
  box(frame, ink, 0.251, 0.162, 0.47, 0, 3.378, -0.793, 0.024);
  box(frame, ink, 0.118, 0.312, 0.084, 0, 4.073, -0.572);
  panel(frame, acrylic(), 1.844, 1.053, 0, 3.426, -0.535);
  for (const s of [-1, 1]) {
    box(frame, ink, 0.065, 1.146, 0.077, s * 0.938, 3.417, -0.558);
    box(frame, trim, 0.027, 1.123, 0.086, s * 0.934, 3.417, -0.539);
    box(frame, ink, 1.954, 0.067, 0.084, 0, 3.426 + s * 0.539, -0.568);
    box(frame, trim, 1.878, 0.028, 0.022, 0, 3.426 + s * 0.536, -0.506);
    for (const y of [2.959, 3.897])
      cyl(frame, steel, 0.022, 0.022, 0.028, s * 0.861, y, -0.51, 8).rotation.x = pi / 2;
    bar(frame, '#e24b1d', 0.026, [s * 0.141, 2.969, -0.496], [s * 0.14, 3.048, -0.301]);
  }
  box(frame, grip, 1.961, 0.117, 0.146, 0, 2.844, -0.565, 0.034);
  box(frame, '#cc4116', 0.297, 0.146, 0.209, 0, 3.012, -0.421, 0.026);
  ring(frame, '#f9510c', 0.327, 0.033, 0, 3.05, 0).rotation.x = pi / 2;
  ring(frame, trim, 0.331, 0.016, 0, 3.076, 0).rotation.x = pi / 2;
  batch(frame);
  const accent = frame.children.find(
    (m) => m.material.vertexColors && m.material.isMeshBasicMaterial,
  ).material;
  const impulse = cordage(holder),
    display = clock(holder);
  const halo = radial('#ffae32', true);
  panel(holder, halo, 1.9, 1.17, 0, 3.025, -0.464);
  const gold = new T.Color('#ffcb4b'),
    green = new T.Color('#54ffbb'),
    lit = new T.Color('#fffad6');
  return (r, o, elapsed) => {
    holder.visible = !!o;
    if (!o) return;
    const side = o.x < 0 ? -1 : 1;
    holder.position.set(o.x, 0, -o.d);
    holder.rotation.y = -side * 0.835;
    const hit = Number.isFinite(elapsed) && elapsed >= 0;
    const pulse = hit ? Math.exp(-elapsed * 5) : 0;
    const armed = Number.isFinite(elapsed) && !hit;
    impulse.value = hit ? elapsed : -1;
    display(side, r.t, hit);
    accent.color
      .copy(hit ? green : gold)
      .lerp(lit, hit ? 0.61 * pulse : armed ? 0.48 : 0.14 + 0.09 * sin(6 * r.t));
    halo.color.copy(hit ? green : gold);
    halo.opacity = hit ? 0.24 + 0.56 * pulse : armed ? 0.37 : 0.14 + 0.033 * sin(5 * r.t);
  };
}
