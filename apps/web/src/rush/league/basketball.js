import * as T from './engine.js';
import {
  group,
  box,
  bar,
  orb,
  cyl,
  ring,
  mesh,
  panel,
  flat,
  batch,
  canvas,
  text,
  shade,
  radial,
  bolt,
  pi,
  tau,
  cos,
  sin,
} from './art.js';
import { surfaceLighting, beams, flashes } from './lighting.js';
import { basketballLeather, padding } from './court-props.js';

const gold = '!#ffca32',
  white = '!#e6faff',
  steel = '#627094',
  ink = '#121735',
  purple = '#501a99';
const whiteFlash = new T.Color('#ffffff');
const themes = [
  ['#7737e6', '#ffca32', '#483474'],
  ['#164fbc', '#4be9ff', '#173768'],
  ['#a31679', '#ffaf5e', '#632c64'],
  ['#6337cc', '#eeff8c', '#372c79'],
];

// Longitudinal court with three practice lanes. Keep the highest contrast at the rails.
function hardwood() {
  const tex = canvas(2048, 4096, (q, w, h) => {
    q.scale(4 / 3, 4 / 3);
    // Repeatable maple strips. A second, fine grain runs along each board.
    let n = 54321;
    const random = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let x = 0; x < 1536; x += 16) {
      for (let y = -random() * 240; y < 3072; y += 240) {
        q.fillStyle = 'hsl(' + (29 + random() * 6) + ' 70% ' + (62 + random() * 11) + '%)';
        q.fillRect(x, y, 16, 241);
        q.fillStyle = '#ffedba6b';
        q.fillRect(x + 0.45, y, 1, 240);
        q.strokeStyle = '#77361772';
        q.lineWidth = 0.59;
        q.strokeRect(x, y, 16, 240);
        if (random() < 0.52) {
          const bend = random() * 8 - 4,
            mid = x + 8;
          q.lineWidth = 0.8;
          q.strokeStyle = '#963a1631';
          for (let j = 0; j < 3; j++) {
            q.beginPath();
            q.moveTo(mid + j, y + 190 - j * 9);
            q.bezierCurveTo(mid - 7 + j, y + 122, mid + bend + j, y + 21, mid + 4, y + 82 + j * 11);
            q.stroke();
          }
        }
        for (let j = 0; j < 21; j++) {
          q.fillStyle = j % 2 ? '#a0542118' : '#fff9da2b';
          q.fillRect(x + random() * 14, y + random() * 172, random() * 1.3, random() * 68);
        }
      }
    }
    q.translate(768, 1536);
    q.lineWidth = 5.2;
    q.strokeStyle = '#fffaeb';
    function arc(x, y, r, a = 0, b = tau) {
      q.beginPath();
      q.arc(x, y, r, a, b);
      q.stroke();
    }
    for (let s of [-1, 1]) {
      q.save();
      q.scale(s, s);
      const stain = q.createLinearGradient(-244, 0, 244, 0);
      stain.addColorStop(0, '#2b0f61d1');
      stain.addColorStop(0.42, '#572294d1');
      stain.addColorStop(0.78, '#4e1e7ecc');
      stain.addColorStop(1, '#301056d6');
      q.fillStyle = stain;
      q.fillRect(-244, -1432, 488, 579);
      q.save();
      q.beginPath();
      q.rect(-244, -1432, 488, 579);
      q.clip();
      q.fillStyle = '#26056537';
      for (let i = -800; i < 500; i += 41) {
        q.beginPath();
        q.moveTo(i, -853);
        q.lineTo(i + 20, -853);
        q.lineTo(i + 590, -1432);
        q.lineTo(i + 570, -1432);
        q.fill();
      }
      q.restore();
      q.strokeRect(-244, -1432, 488, 579);
      arc(0, -853, 183, 0, pi);
      q.setLineDash([33, 19]);
      arc(0, -853, 183, pi, tau);
      q.setLineDash([]);
      arc(0, -1272, 122, 0, pi);
      const a = Math.acos(671 / 724);
      arc(0, -1272, 724, a, pi - a);
      for (let side of [-1, 1]) {
        q.fillStyle = '#fff7d9';
        q.fillRect(671 * side - 2.6, -1432, 5.2, 434);
        for (let j = 0; j < 4; j++) q.fillRect(244 * side, -1228 + j * 93, 18 * side, 6);
        q.fillRect(734 * side, -580, -58 * side, 6);
      }
      q.fillStyle = '#2c1357';
      q.fillRect(-768, -1536, 1536, 104);
      q.fillRect(729, -1432, 39, 2864);
      q.fillStyle = '#ffcd39';
      q.fillRect(732, -1432, 7, 2864);
      // Adjacent court tiles meet here. One wordmark per seam, upright in
      // the chase view. The opposite baseline carries a court-side pinstripe.
      if (s === 1) text(q, 'L O S   A N G E L E S', 0, -1482, 62, '#ffdf88', 658);
      else
        for (const d of [-1, 1]) {
          q.fillStyle = '#7547a8';
          q.fillRect(d * 72, -1491, d * 296, 4);
          q.fillStyle = '#cfa659';
          q.fillRect(d * 89, -1474, d * 279, 3);
        }
      q.fillStyle = '#321048';
      q.fillRect(-732, 0, 635, 4);
      q.restore();
    }
    q.strokeRect(-729, -1432, 1458, 2864);
    const medallion = q.createRadialGradient(-35, -72, 9, 0, 0, 187);
    medallion.addColorStop(0, '#8241b9');
    medallion.addColorStop(0.72, '#4d2085');
    medallion.addColorStop(1, '#271149');
    q.fillStyle = medallion;
    arc(0, 0, 176);
    q.fill();
    q.strokeStyle = '#ffbf2d';
    arc(0, 0, 156);
    q.strokeStyle = '#d6aff975';
    arc(0, 0, 142);
    for (let j = 0; j < 24; j++) {
      q.save();
      q.rotate((tau * j) / 24);
      q.fillStyle = '#ffda65';
      q.fillRect(-2, -141, 4, j % 3 ? 7 : 14);
      q.restore();
    }
    q.save();
    q.transform(1, 0, -0.15, 1, 0, 0);
    text(q, 'RUSH', 0, -11, 91, '#fff8df', 222);
    text(q, 'L E A G U E', 0, 52, 26, '#ffc44a', 140);
    q.restore();
    // Soft shoe scuffs clustered around the paint.
    q.lineWidth = 1.7;
    for (let j = 0; j < 1000; j++) {
      const x = 1200 * random() - 600,
        y = 460 * random() + 825;
      q.strokeStyle = random() > 0.5 ? '#52253d20' : '#fff1d91f';
      const angle = tau * random();
      arc(x, j % 2 ? y : -y, 5 + random() * 17, angle, angle + 0.35 + random());
    }
    for (let s of [-1, 1]) {
      const g = q.createLinearGradient(s * 375, 0, s * 656, 0);
      g.addColorStop(0, '#62269d00');
      g.addColorStop(1, '#43277b44');
      q.fillStyle = g;
      q.fillRect(375 * s, -1432, 281 * s, 2864);
      q.fillStyle = '#311161';
      q.fillRect(s * 383 - 5, -1536, 10, 3072);
      q.fillStyle = '#ffcc28';
      q.fillRect(s * 383 - 3, -1536, 6, 3072);
      for (let y = -1536; y < 1536; y += 128) {
        q.fillStyle = '#30203e59';
        q.fillRect(127.5 * s - 3, y, 6, 63);
        q.fillStyle = '#fff9deb8';
        q.fillRect(127.5 * s - 2, y, 4, 62);
        q.fillStyle = '#321060';
        q.fillRect(s * 402, y, 13 * s, 31);
      }
      const shine = q.createLinearGradient(193 * s, 0, 333 * s, 0);
      shine.addColorStop(0, '#fffaf000');
      shine.addColorStop(0.51, '#fffaf049');
      shine.addColorStop(1, '#fffaf000');
      q.fillStyle = shine;
      q.fillRect(193 * s, -1536, 140 * s, 3072);
    }
  });
  tex.anisotropy = 8;
  return flat(tex);
}

// Keep the large line-art map at 2048 × 4096. A repeating detail map
// supplies much finer fibres close to the camera, mip-filtered in the distance.
function mapleDetail(floor) {
  const grain = canvas(1024, 1024, (q, w, h) => {
    let seed = 8076;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    q.fillStyle = '#bcbcbc';
    q.fillRect(0, 0, w, h);
    q.lineWidth = 1.35;
    for (let j = 0; j < 5100; j++) {
      const x = random() * w,
        y = random() * (h + 260) - 260,
        d = 54 + random() * 228;
      q.strokeStyle = j % 2 ? '#ffffff5a' : '#492b1c22';
      const drift = random() * 6 - 3;
      q.beginPath();
      q.moveTo(x, y);
      q.bezierCurveTo(x + drift, y + d * 0.46, x - drift, y + d * 0.74, x + drift * 0.5, y + d);
      q.stroke();
    }
    for (let i = 0; i < 28000; i++) {
      q.fillStyle = i % 2 ? '#fff5da55' : '#6e351936';
      q.fillRect(random() * w, random() * h, 0.8 + random(), 1 + random() * 6);
    }
  });
  grain.wrapS = grain.wrapT = T.RepeatWrapping;
  grain.anisotropy = 8;
  const surface = floor.onBeforeCompile;
  floor.onBeforeCompile = (shader, renderer) => {
    surface.call(floor, shader, renderer);
    shader.uniforms.courtGrain = { value: grain };
    shader.fragmentShader =
      'uniform sampler2D courtGrain;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
    float fibre=texture2D(courtGrain,vMapUv*vec2(6.,12.)).g-.5;
    float wood=smoothstep(.0,.18,diffuseColor.r-diffuseColor.b);
    diffuseColor.rgb*=1.+fibre*(.35+.35*wood)*vec3(.91,1.,1.1);
    float rail=abs(abs(world.x)-4.02);
    diffuseColor.rgb*=.78+.22*smoothstep(.0,.24,rail);
  `,
      );
  };
  floor.customProgramCacheKey = () => 'maple-parquet';
  return grain;
}

function practiceHoop(parent, glass, clock, shadow, pad) {
  const g = group(parent, 7.32, 0, 0);
  g.scale.set(0.79, 1, 0.92);
  shade(g, shadow, 3.5, 2.2, -0.35, 0);
  box(g, ink, 0.92, 0.26, 1.24, 0, 0.14, 0);
  box(g, purple, 0.74, 1.91, 1.05, 0, 1, 0, 0.055);
  panel(g, pad, 0.962, 1.33, -0.373, 0.984, 0).rotation.y = -pi / 2;
  for (const d of [-1, 1]) panel(g, pad, 0.645, 1.33, 0, 0.984, d * 0.529).rotation.y = d === 1 ? 0 : pi;
  box(g, gold, 0.8, 0.085, 1.1, 0, 1.73, 0);
  box(g, steel, 0.25, 1.65, 0.34, 0.04, 2.61, 0);
  bar(g, steel, 0.095, [0, 2, 0], [-1.28, 3.38, 0]);
  box(g, white, 1.43, 0.15, 0.2, -0.59, 3.43, 0);
  panel(g, glass, 1.99, 1.19, -1.36, 3.47, 0).rotation.y = -pi / 2;
  for (let s of [-1, 1]) {
    for (const [w, h, y, c] of [
      [2, 1.2, 3.47, white],
      [0.7, 0.51, 3.32, white],
      [2.1, 1.31, 3.47, '!#ff5038'],
    ]) {
      box(g, c, 0.043, h, 0.035, -1.388, y, w * 0.5 * s);
      box(g, c, 0.043, 0.035, w, -1.388, y + h * 0.5 * s, 0);
    }
  }
  box(g, purple, 0.12, 0.11, 2.12, -1.39, 2.83, 0);
  box(g, ink, 0.15, 0.7, 0.87, -1.24, 4.53, 0);
  panel(g, clock, 0.8, 0.63, -1.325, 4.53, 0).rotation.y = -pi / 2;
  box(g, '#ff580a', 0.25, 0.069, 0.21, -1.49, 3.04, 0);
  ring(g, '!#ff4306', 0.286, 0.026, -1.857, 3.05, 0).rotation.x = pi / 2;
  for (let i = 0; i < 10; i++)
    for (let s of [-1, 1]) {
      const a = (i * tau) / 10,
        b = a + s * 0.83;
      bar(
        g,
        white,
        0.01,
        [-1.857 + 0.284 * cos(a), 3.03, 0.284 * sin(a)],
        [-1.857 + 0.164 * cos(b), 2.54, 0.164 * sin(b)],
      );
    }
}

// One small material for the close-up surfaces that share a court section.
// Each panel gets its own atlas UVs before joining the section's mesh batch.
function courtsideFinish() {
  const material = flat(
    canvas(512, 512, (q) => {
      for (let i = 0; i < 2; i++) {
        const x = i * 256,
          cloth = q.createLinearGradient(x, 0, x + 42, 192);
        cloth.addColorStop(0, '#281247');
        cloth.addColorStop(0.11, i ? '#734aad' : '#563291');
        cloth.addColorStop(0.64, i ? '#563088' : '#351e69');
        cloth.addColorStop(1, '#1c1138');
        q.fillStyle = cloth;
        q.fillRect(x, 0, 256, 192);
        q.save();
        q.beginPath();
        q.rect(x, 0, 256, 192);
        q.clip();
        for (let sign of [-1, 1])
          for (let j = -192; j < 448; j += 24) {
            q.strokeStyle = '#c3a8ff27';
            q.lineWidth = 2;
            q.beginPath();
            q.moveTo(x + j, 0);
            q.lineTo(x + j + 192 * sign, 192);
            q.stroke();
          }
        q.setLineDash([5, 3]);
        q.strokeStyle = '#e8c48b90';
        q.strokeRect(x + 14, 12, 228, 168);
        q.restore();
        if (i) crest(q, x + 128, 97, 0.87);
        else for (let k = 0; k < 3; k++) bolt(q, x + 87 + 41 * k, 95, 1.27, '#e2b563');
      }
      const wrap = q.createLinearGradient(0, 192, 0, 320);
      wrap.addColorStop(0, '#b4330a');
      wrap.addColorStop(0.1, '#ff9031');
      wrap.addColorStop(0.78, '#ed520d');
      wrap.addColorStop(1, '#bb3108');
      q.fillStyle = wrap;
      q.fillRect(0, 192, 512, 128);
      for (let j = 0; j < 4; j++) {
        const x = 64 + 128 * j;
        q.fillStyle = '#fca62d';
        q.beginPath();
        q.arc(x, 256, 44, 0, tau);
        q.fill();
        q.fillStyle = '#371459';
        q.beginPath();
        q.arc(x, 256, 39, 0, tau);
        q.fill();
        bolt(q, x, 255, 2.67, '#fff6ce');
      }
      // Recessed corridor behind the physical player entrance.
      const reveal = q.createRadialGradient(256, 414, 10, 256, 414, 241);
      reveal.addColorStop(0, '#1f1a46');
      reveal.addColorStop(0.31, '#070927');
      reveal.addColorStop(1, '#473680');
      q.fillStyle = reveal;
      q.fillRect(0, 320, 512, 192);
      for (let j = 0; j < 5; j++) {
        const scale = 1 / (1 + j * 0.53),
          w = 486 * scale,
          h = 176 * scale;
        q.strokeStyle = j === 0 ? '#877dda' : '#534f96';
        q.lineWidth = 3 * scale;
        q.strokeRect(256 - w / 2, 416 - h / 2, w, h);
        q.fillStyle = '#c3ceff';
        q.fillRect(256 - w * 0.165, 417 - h / 2, w * 0.33, 5.5 * scale);
      }
      for (let s of [-1, 1]) {
        q.beginPath();
        q.moveTo(256 + s * 48, 429);
        q.lineTo(256 + s * 209, 503);
        q.strokeStyle = '#9d93f4';
        q.lineWidth = 2;
        q.stroke();
      }
    }),
  );
  return (g, slot, w, h, x, y, z) => {
    const [left, top, width, height] = [
      [0, 0, 256, 192],
      [256, 0, 256, 192],
      [0, 192, 512, 128],
      [0, 320, 512, 192],
    ][slot];
    const geo = slot === 2 ? new T.CylinderGeometry(0.313, 0.302, h, 24, 1, true) : new T.PlaneGeometry(w, h);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(
        i,
        (left + 3 + uv.getX(i) * (width - 6)) / 512,
        1 - (top + 3 + (1 - uv.getY(i)) * (height - 6)) / 512,
      );
    return mesh(g, geo, material, x, y, z);
  };
}

function bench(side, shadow, skin, finish) {
  for (let j = 0; j < 7; j++) {
    const g = group(side, 6.32, 0, j * 0.73 + 4.18);
    box(g, ink, 0.59, 0.12, 0.62, 0, 0.46, 0, 0.039);
    box(g, '#472673', 0.104, 0.56, 0.62, 0.26, 0.78, 0, 0.044).rotation.z = -0.17;
    const seat = group(g, 0.194, 0.779, 0);
    seat.rotation.z = -0.17;
    finish(seat, j % 2, 0.546, 0.424, 0, 0, 0).rotation.y = -pi / 2;
    box(g, gold, 0.103, 0.025, 0.587, 0.295, 1.03, 0);
    box(g, '#523276', 0.36, 0.017, 0.574, -0.054, 0.524, 0, 0.007);
    for (let s of [-1, 1]) {
      bar(g, steel, 0.022, [0.23, 0.028, 0.231 * s], [-0.2, 0.412, 0.231 * s]);
      bar(g, steel, 0.022, [-0.23, 0.028, 0.231 * s], [0.2, 0.412, 0.231 * s]);
    }
    if (j % 3 === 0) {
      // Folded striped towels on the end seats.
      const towel = group(g, -0.013, 0, cos(j) * 0.049);
      box(towel, '#eee8ed', 0.466, 0.035, 0.303, -0.063, 0.549, 0, 0.012);
      box(towel, '#e4deec', 0.039, 0.251, 0.303, -0.284, 0.435, 0, 0.012);
      for (let k of [0, 1]) box(towel, purple, 0.008, 0.016, 0.29, -0.305, 0.347 + 0.039 * k, 0);
      box(towel, '#d39d43', 0.009, 0.009, 0.29, -0.306, 0.365, 0);
    }
  }
  shade(side, shadow, 2.5, 7.5, 6.32, 6.37);
  const rack = group(side, 6.51, 0, -6.8);
  shade(rack, shadow, 2, 3);
  for (let s of [-1, 1]) {
    box(rack, ink, 0.54, 1.17, 0.055, 0, 0.62, s * 0.89);
    box(rack, steel, 0.49, 0.048, 1.8, 0, 0.6 + s * 0.266, 0);
    for (let k = 0; k < 5; k++) {
      const y = 0.78 + s * 0.266,
        z = (k - 2) * 0.345;
      orb(rack, skin, 0.172, 0.172, 0.172, 0, y, z).rotation.set(k * 0.4, y, k * 1.53);
    }
  }
  const cooler = group(side, 6.35, 0, 10.34);
  box(cooler, ink, 1, 0.542, 1.81, 0, 0.368, 0, 0.026);
  box(cooler, '#5e5286', 1.063, 0.065, 1.845, 0, 0.655, 0, 0.022);
  box(cooler, '#321b50', 0.06, 0.388, 1.614, -0.484, 0.366, 0);
  shade(cooler, shadow, 1.95, 2.66);
  for (let s of [-1, 1]) {
    const z = 0.402 * s;
    cyl(cooler, '#d73e0c', 0.31, 0.29, 0.534, 0.059, 0.955, z, 24);
    finish(cooler, 2, 0, 0.288, 0.059, 1.038, z);
    cyl(cooler, '#e4d5d2', 0.331, 0.326, 0.075, 0.059, 1.238, z, 24);
    cyl(cooler, '#fff9ee', 0.3, 0.306, 0.026, 0.059, 1.282, z, 24);
    box(cooler, '#816a68', 0.065, 0.038, 0.166, 0.059, 1.294, z);
    box(cooler, '#dadfdc', 0.163, 0.067, 0.076, -0.295, 0.827, z, 0.018);
    box(cooler, '#fda127', 0.092, 0.039, 0.048, -0.303, 0.887, z);
    for (let j = 0; j < 2; j++) {
      const x = -0.405,
        k = s * (0.115 + j * 0.122);
      cyl(cooler, '#ede8ed', 0.053, 0.038, 0.158, x, 0.768, k, 10);
      cyl(cooler, purple, 0.05, 0.048, 0.039, x, 0.788, k, 10);
      cyl(cooler, '#745b73', 0.044, 0.044, 0.008, x, 0.847, k, 10);
    }
    box(cooler, steel, 0.051, 0.498, 0.046, -0.51, 0.372, 0.837 * s);
    box(cooler, ink, 0.156, 0.115, 0.115, -0.372, 0.058, 0.752 * s);
  }
}

function crest(q, x, y, size, accent = '#ffc840', base = '#26144c') {
  q.save();
  q.translate(x, y);
  q.scale(size, size);
  q.rotate(-0.39);
  q.fillStyle = accent;
  q.strokeStyle = base;
  q.lineWidth = 6;
  q.beginPath();
  q.arc(0, 0, 58, 0, tau);
  q.fill();
  q.clip();
  q.stroke(new Path2D('M0 -60V60M-60 0H60M-38 -55 Q4 -1 -38 55M38 -55 Q-4 -1 38 55'));
  q.rotate(0.39);
  bolt(q, 0, 0, 4.3, base);
  bolt(q, 0, 0, 3.25, '#fff4c2');
  q.restore();
}

function ribbon(dark, time, energy) {
  const mat = flat(
    canvas(3072, 128, (q, w, h) => {
      const bg = q.createLinearGradient(0, 0, w, 0);
      const colors = dark
        ? ['#160f32', '#2d1d52', '#201437', '#3e2465', '#160f32']
        : ['#33135e', '#683197', '#2c1556', '#603292', '#33135e'];
      for (let j = 0; j < 5; j++) bg.addColorStop(j / 4, colors[j]);
      q.fillStyle = bg;
      q.fillRect(0, 0, w, h);
      for (let j = 0; j < 12; j++) {
        q.save();
        q.translate(128 + 256 * j, 64);
        switch ((j + (dark ? 0 : 3)) % 6) {
          case 0:
            for (let s of [-1, 1])
              for (let k = -1; k <= 1; k++) {
                q.fillStyle = '#b29aca';
                q.fillRect(s * 58, 17 * k, s * (57 - 12 * k), 4);
              }
            crest(q, 0, 0, 0.82);
            break;
          case 1:
          case 5:
            q.transform(1, 0, -0.39, 1, 0, 0);
            for (let i = -4; i <= 4; i++) {
              q.fillStyle = Math.abs(i) === 3 ? '#b290ca' : '#ac8aea40';
              q.fillRect(i * 26, -64, 12, 128);
            }
            break;
          case 2:
            q.fillStyle = '#f9bb53';
            q.beginPath();
            q.arc(-34, 7, 47, 0, tau);
            q.fill();
            for (let i = -8; i < 9; i++) {
              const y = 11 + 23 * sin(i * 12.2) + 17 * sin(i * 6.95);
              q.fillStyle = '#190e32';
              q.fillRect(i * 15, y, 15, 64 - y);
              q.fillStyle = '#ffc482';
              q.fillRect(i * 15 + 3, y + 6, 7, 2);
            }
            break;
          case 3:
            q.transform(1, 0, -0.17, 1, 0, 0);
            text(q, dark ? 'BL' : 'RUSH', 0, 3, 82, dark ? '#cba6ec' : '#f1d48c', 178);
            break;
          case 4:
            q.strokeStyle = '#ac8bea';
            q.lineWidth = 4;
            for (let k = 0; k < 4; k++) {
              q.beginPath();
              q.moveTo(-124, 17 * k - 20);
              q.bezierCurveTo(4, 17 * k - 124, 0, 17 * k + 52, 124, 17 * k - 20);
              q.stroke();
            }
            break;
        }
        q.restore();
      }
      q.fillStyle = '#120a3036';
      for (let y = 0; y < h; y += 4) q.fillRect(0, y, w, 1);
    }),
  );
  mat.map.wrapS = T.RepeatWrapping;
  // A restrained travelling highlight runs around the LED ribbons. Use the
  // very same time source for a replay, including a scrub backwards.
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.arenaClock = time;
    shader.uniforms.arenaEnergy = energy;
    shader.fragmentShader =
      'uniform float arenaClock,arenaEnergy;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
   float edge = smoothstep(.23,.47,abs(vMapUv.y-.5));
   float phase = 6.283185*(vMapUv.x+.115*vMapUv.y-.38*arenaClock);
   float sweep = pow(.5+.5*cos(phase),21.);
   diffuseColor.rgb += vec3(.49,.36,.1) * sweep*(.3+edge+arenaEnergy);
   diffuseColor.rgb *= 1.0+.3*arenaEnergy;
  `,
      );
  };
  mat.customProgramCacheKey = () => 'courtLED';
  return mat;
}

function arenaSection(scene, lights, strip, time, energy) {
  const chunk = group(scene),
    g = group(chunk),
    outer = ribbon(true, time, energy),
    inner = ribbon(false, time, energy);
  for (let s of [-1, 1]) {
    const side = group(g);
    if (s === -1) side.rotation.y = pi;
    box(side, ink, 0.6, 1.12, 30.72, 7.85, 0.55, 0);
    box(side, '#2d2056', 0.61, 0.122, 30.72, 7.83, 1.08, 0);
    box(side, gold, 0.038, 0.033, 30.72, 7.5, 1.021, 0);
    panel(side, outer, 30.72, 0.86, 7.53, 0.562, 0).rotation.y = -pi / 2;
    for (let j = 0; j < 12; j++) {
      const z = (j - 5.5) * 2.56;
      box(side, '#141329', 0.15, 0.107, 2.532, 7.514, 0.081, z);
      box(side, '#392463', 0.149, 0.121, 2.532, 7.517, 1.105, z);
      box(side, ink, 0.05, 0.926, 0.033, 7.505, 0.551, z - 1.267);
    }
    for (let j = 0; j < 2; j++) {
      const x = 8.02 + j * 5.3,
        y = 1.14 + j * 7.6,
        tier = group(side, x, y, 0);
      // Feet of seated fans land at each tread centre. Riser and tread are
      // solid geometry, so the bowl reads correctly from the replay cameras.
      for (let i = 0; i < 8; i++) {
        const ax = i * 0.61,
          ay = i * 0.71;
        box(tier, '!#13142a', 0.61, 0.734, 30.72, ax, ay - 0.367, 0);
        box(tier, '!#30243e', 0.034, 0.058, 30.72, ax - 0.31, ay - 0.064, 0);
      }
      box(tier, '!#100e25', 1.51, 1.52, 30.72, 5.29, 5.09, 0);
      for (let z of [-11, 4]) {
        for (let i = 0; i < 16; i++) {
          box(tier, '#222139', 0.304, 0.372, 1.42, i * 0.305 - 0.147, i * 0.355 - 0.164, z);
          box(tier, '!#998ddb', 0.039, 0.029, 1.11, i * 0.305 - 0.299, i * 0.355 + 0.022, z);
        }
        for (let i = 0; i < 3; i++) {
          const a = i * 1.53 - 0.139,
            b = a + 1.17;
          bar(tier, steel, 0.028, [a, a * 1.165 + 0.84, z], [b, b * 1.165 + 0.84, z]);
          for (let t of [a, b]) bar(tier, steel, 0.028, [t, t * 1.165 - 0.08, z], [t, t * 1.165 + 0.84, z]);
        }
      }
      box(side, ink, 2.84, 1.42, 30.72, x + 5, y + 7, 0);
      panel(side, inner, 30.72, 1.18, x + 3.55, y + 7, 0).rotation.y = -pi / 2;
      for (let i of [-1, 1])
        box(side, i === 1 ? gold : strip, 0.075, 0.072, 30.72, x + 3.55, y + 7 + i * 0.65, 0);
    }
    for (let z of [-11.52, -3.84, 3.84, 11.52]) {
      const lamp = group(side, 12.6, 15.2, z);
      lamp.rotation.z = -0.75;
      box(lamp, ink, 0.56, 1.46, 5, 0, 0, 0);
      for (let i = -4; i <= 4; i++)
        for (let k of [-1, 1]) box(lamp, white, 0.13, 0.5, 0.46, -0.29, k * 0.32, i * 0.538);
      panel(lamp, lights, 12, 6, -0.52, 0, 0).rotation.y = -pi / 2;
      bar(side, steel, 0.088, [12.6, 15.2, z], [0, 19, z]);
      bar(side, '#403a65', 0.12, [12.6, 16.3, z], [0, 20, z]);
      for (let i = 0; i < 6; i++)
        bar(side, steel, 0.05, [i * 2, 19 - 0.3 * i * 2, z], [i * 2 + 1, 20 - 0.3 * (i * 2 + 1), z]);
    }
    box(side, '!#0d0b21', 18, 0.23, 30.72, 8.98, 20.49, 0);
    for (let x of [1.2, 8]) box(side, strip, 0.15, 0.085, 30.72, x, 17.1, 0);
    box(side, ink, 0.178, 0.07, 30.72, 4.025, 0.036, 0);
    box(side, strip, 0.099, 0.013, 30.72, 4.025, 0.078, 0);
    for (let z = -15; z < 15; z += 1.92) box(side, white, 0.137, 0.014, 0.27, 4.025, 0.079, z);
  }
  beams(g, false);
  batch(g);
  return { chunk, outer, inner };
}

// Art for the players' entrance and the media wall. This is a single
// reusable illustration, keeping the run self-contained on every device.
function sunset(action) {
  return flat(
    canvas(1536, 448, (q, w, h) => {
      const sky = q.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#21135a');
      sky.addColorStop(0.54, action ? '#5141a9' : '#bd4978');
      sky.addColorStop(1, action ? '#ff8543' : '#ffad50');
      q.fillStyle = sky;
      q.fillRect(0, 0, w, h);
      q.fillStyle = action ? '#ffe4aa' : '#ffbd65';
      q.beginPath();
      q.arc(action ? 829 : 1064, 215, 178, 0, tau);
      q.fill();
      for (let i = 0; i < 3; i++) {
        q.beginPath();
        q.moveTo(0, h);
        for (let x = 0; x <= w; x += 32)
          q.lineTo(x, 235 + 53 * i + 56 * sin(x * 0.009 + i) + 17 * sin(x * 0.037));
        q.lineTo(w, h);
        q.fillStyle = ['#76316b', '#502e78', '#341e53'][i];
        q.fill();
      }
      for (let i = 0; i < 65; i++) {
        const x = i * 24,
          y = 341 + 32 * sin(i * 533) + 31 * cos(i * 12);
        q.fillStyle = '#1a1038';
        q.fillRect(x, y, 25, h - y);
        q.fillStyle = '#f4b364ab';
        for (let j = 1; j < 6; j++) q.fillRect(x + 5, y + j * 12, 10, 2);
      }
      for (const [x, y, s] of [
        [141, 103, 1],
        [248, 214, 0.61],
        [1455, 97, 1.18],
        [1322, 162, 0.76],
        [1222, 265, 0.55],
      ]) {
        q.save();
        q.translate(x, y);
        q.scale(s, s);
        q.fillStyle = '#130f32';
        q.fill(new Path2D('M-6 0 Q-21 134 10 430 H41 Q-14 151 5 0Z'));
        for (let j = 0; j < 10; j++) {
          q.save();
          q.rotate(-1.27 + j * 0.34);
          q.scale(0.75 + 0.26 * sin(4 * j), 1);
          q.fill(new Path2D('M0 0 Q74 -24 108 56 Q74 23 55 21 L62 30 L28 14 L34 22Z'));
          q.restore();
        }
        q.restore();
      }
      if (action) {
        // Left hand trailing, knees split and shooting hand extended to the rim.
        q.fillStyle = '#130f32';
        q.fill(
          new Path2D(
            'M823 135 Q816 121 827 108 Q839 100 853 105 Q865 110 865 126 L858 144 L862 149 L893 135 L935 95 L959 75 L976 69 L990 75 L978 81 L963 85 L953 99 L918 147 L871 179 L821 243 L837 242 L876 234 L891 245 L887 298 L907 344 L906 363 L911 378 L892 376 L872 340 L861 307 L851 273 L822 291 L766 294 L712 337 L643 348 L602 339 L594 366 L582 378 L574 361 L576 319 L585 305 L617 313 L670 310 L689 303 L731 258 L756 235 L786 191 L779 183 L728 206 L686 210 L667 204 L665 196 L679 196 L699 189 L747 172 L789 146 L822 145Z',
          ),
        );
        q.beginPath();
        q.arc(973, 50, 24, 0, tau);
        q.fill();
        q.fillRect(1026, 109, 105, 8);
        q.fillRect(1123, 19, 9, 132);
        q.strokeStyle = '#130f32';
        q.lineWidth = 4;
        for (let j = 0; j < 6; j++)
          for (let s of [-1, 1]) {
            q.beginPath();
            q.moveTo(1028 + j * 16, 114);
            q.lineTo(1048 + j * 9 + s * 12, 181);
            q.stroke();
          }
      } else {
        const sea = q.createLinearGradient(0, 358, 0, h);
        sea.addColorStop(0, '#904784');
        sea.addColorStop(1, '#241445');
        q.fillStyle = sea;
        q.fillRect(0, 358, w, 90);
        for (let i = 0; i < 110; i++) {
          q.fillStyle = i % 3 ? '#ffbd7270' : '#f2777e6b';
          q.fillRect(855 + 176 * sin(i * 1.42), 359 + ((i * 17) % 88), 10 + 37 * cos(77 * i), 2);
        }
      }
    }),
  );
}

function honours(sets, time, energy) {
  const felt = flat(
    canvas(1024, 384, (q, w, h) => {
      for (let j = 0; j < 4; j++) {
        const x = j * 256,
          dark = j % 2 === 0,
          base = dark ? '#46188c' : '#efaf23',
          trim = dark ? '#ffc74d' : '#351568';
        q.fillStyle = base;
        q.fillRect(x, 0, 256, 384);
        q.strokeStyle = trim;
        q.lineWidth = 5;
        q.strokeRect(x + 11, 10, 234, 361);
        q.lineWidth = 2;
        q.strokeRect(x + 17, 16, 222, 349);
        text(q, 'RUSH', x + 128, 61, 54, trim, 167);
        text(q, ['08', '96', '12', '04'][j], x + 128, 189, 161, dark ? '#ffe9aa' : '#361563', 192);
        text(q, 'CHAMPIONS', x + 128, 304, 36, trim, 194);
        for (let i = 0; i < 3; i++) bolt(q, x + 87 + i * 41, 343, 1.17, trim);
        for (let i = 0; i < 256; i += 3) {
          q.fillStyle = 'rgba(0,0,29,' + (0.06 + 0.059 * cos(i * 0.127)) + ')';
          q.fillRect(x + i, 0, 2, h);
        }
      }
    }),
    { side: T.DoubleSide },
  );
  felt.onBeforeCompile = (shader) => {
    shader.uniforms.arenaClock = time;
    shader.uniforms.arenaEnergy = energy;
    shader.vertexShader =
      'uniform float arenaClock,arenaEnergy;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
   float travel=1.-uv.y;
   float phase=position.z*.96-2.6*arenaClock+travel*3.7;
   transformed.x+=travel*(.16+arenaEnergy*.13)*sin(phase);
   transformed.z+=travel*.06*cos(phase*1.4);
   transformed.y+=travel*.058*sin(phase*1.75);
  `,
      );
  };
  felt.customProgramCacheKey = () => 'courtFelt';
  const mural = sunset(true);
  for (let i = 0; i < 4; i++) {
    const set = sets[i],
      s = i % 2 === 0 ? 1 : -1;
    const z = i < 2 ? -8.4 : 7.8;
    if (i === 0 || i === 2)
      for (let j = -1; j <= 1; j++) {
        const geo = new T.PlaneGeometry(2.33, 3.82, 5, 9);
        const uv = geo.attributes.uv;
        for (let v = 0; v < uv.count; v++) uv.setX(v, (((i + j + 5) % 4) + 0.01 + 0.98 * uv.getX(v)) / 4);
        const x = 9.21 * s,
          k = z + j * 3.16;
        const cloth = mesh(set, geo, felt, x, 7.39, k);
        cloth.rotation.y = -s * 1.07;
        bar(set, steel, 0.04, [x, 9.33, k], [x, 17.49, k]);
        box(set, gold, 2.41, 0.082, 0.11, x, 9.315, k).rotation.y = -s * 1.07;
      }
    if (i !== 1) continue;
    const display = group(set, -8.44 * s, 6.42, -z);
    // A cantilevered gallery panel hung over the sidelines; the lowest edge
    // is 5.2 m off the floor and the assembly sits behind the camera path.
    display.rotation.y = s * 1.26;
    display.scale.set(1, 1, 0.85);
    box(display, ink, 6.08, 2.04, 0.22, 0, 0, 0);
    panel(display, mural, 5.94, 1.82, 0, 0, 0.122);
    for (let t of [-1, 1]) {
      box(display, gold, 6.075, 0.043, 0.24, 0, t * 0.975, 0);
      bar(display, steel, 0.038, [t * 2.55, 1.02, 0], [t * 2.55, 10.98, 0]);
    }
  }
}

// Four courtside programs share one arena. The runner passes a different
// pairing every 30.72 m, and the same pairing on any replay of that run.
function sideline(chunks, shadow, time, energy) {
  const sets = Array.from({ length: 4 }, () => new T.Group());
  honours(sets, time, energy);
  const skin = basketballLeather();
  const pad = padding('purple', true);
  const glass = new T.MeshBasicMaterial({
    transparent: true,
    color: 0xa9dcff,
    opacity: 0.36,
    depthWrite: false,
  });
  const clock = flat(canvas(256, 192, () => {})),
    displays = flat(canvas(1024, 192, () => {}));
  let tick = -1,
    lastUpdate = -1;
  function scoreTable(r) {
    const update = Math.floor(r.t * 3);
    if (update === lastUpdate) return;
    const t = Math.floor(r.t),
      pts = Math.floor(r.points || 0),
      coins = r.coins || 0;
    if (t !== tick) {
      const c = clock.map.image.getContext('2d');
      c.fillStyle = '#100a1c';
      c.fillRect(0, 0, 256, 192);
      text(c, String(24 - (t % 24)).padStart(2, '0'), 128, 99, 171, '#ff4422');
      clock.map.needsUpdate = true;
    }
    const q = displays.map.image.getContext('2d');
    q.fillStyle = '#080d23';
    q.fillRect(0, 0, 1024, 192);
    text(q, 'POINTS', 162, 50, 54, '#e7d8ff');
    text(q, 'COINS', 862, 50, 54, '#e7d8ff');
    text(q, pts, 162, 134, 91, '#ffcc3a', 235);
    text(q, coins, 862, 134, 91, '#ffcc3a', 217);
    text(q, 'RUN TIME', 512, 51, 52, '#c1cbff', 206);
    text(q, Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'), 512, 134, 88, '#ff533d');
    displays.map.needsUpdate = true;
    tick = t;
    lastUpdate = update;
  }
  const sign = flat(
    canvas(768, 128, (q, w, h) => {
      q.fillStyle = '#200e4d';
      q.fillRect(0, 0, w, h);
      for (let s of [-1, 1])
        for (let i = -1; i <= 1; i++) {
          q.fillStyle = i === 0 ? '#996bc7' : '#e2bb70';
          q.fillRect(384 + s * 94, 61 + 18 * i, s * (211 - 44 * i), 5);
        }
      crest(q, 384, 64, 0.939);
    }),
  );
  const glow = radial('#aea4fe', true);
  const tally = new T.MeshBasicMaterial({ transparent: true, color: 0xff3838 });
  const rigs = [],
    practice = new T.Group();
  const trim = courtsideFinish();
  practiceHoop(practice, glass, clock, shadow, pad);
  cyl(practice, ink, 0.309, 0.368, 1.04, 6.03, 0.54, -8.64);
  cyl(practice, gold, 0.32, 0.33, 0.065, 6.03, 0.98, -8.64);
  cyl(practice, '#513d76', 0.347, 0.355, 0.142, 6.03, 0.181, -8.64);
  const chute = group(practice, 6.03, 1.24, -8.5);
  chute.rotation.x = 0.55;
  cyl(chute, steel, 0.25, 0.28, 0.65, 0, 0, 0);
  cyl(chute, ink, 0.203, 0.203, 0.021, 0, 0.332, 0);
  ring(chute, purple, 0.228, 0.037, 0, 0.34, 0).rotation.x = pi * 0.5;
  for (let j = -1; j <= 1; j++) box(practice, steel, 0.043, 0.031, 0.244, 5.696, 0.531 + j * 0.072, -8.64);
  shade(practice, shadow, 1.65, 1.46, 6.03, -8.64);
  batch(practice);
  for (const s of [-1, 1]) {
    // Keep a 1.4 m runout for staff and mascots outside the practice line.
    const [training, press, officials, entry] = sets.map((set, i) => {
      const side = group(sets[(i + (s < 0 ? 1 : 0)) % 4]);
      if (s < 0) side.rotation.y = pi;
      return side;
    });
    bench(training, shadow, skin, trim);
    for (let d of [-1, 1]) {
      // Broadcast pedestals, cables and transport trunks.
      const rig = group(press, 6.32, 0, 6 * d);
      shade(rig, shadow, 1.95, 2.25);
      cyl(rig, ink, 0.295, 0.361, 0.128, 0, 0.11, 0, 12);
      for (let a = 0; a < 3; a++)
        bar(rig, steel, 0.031, [0, 1.04, 0], [0.45 * cos((a * tau) / 3), 0.03, 0.45 * sin((a * tau) / 3)]);
      cyl(rig, steel, 0.088, 0.14, 0.99, 0, 0.64, 0, 12);
      box(rig, ink, 0.41, 0.139, 0.37, 0, 1.19, 0);
      const body = new T.Group();
      box(body, '#303751', 0.72, 0.43, 0.46, 0, 0, 0, 0.045);
      cyl(body, ink, 0.207, 0.144, 0.33, -0.46, 0, 0, 12).rotation.z = pi / 2;
      cyl(body, steel, 0.181, 0.181, 0.039, -0.635, 0, 0, 16).rotation.z = pi / 2;
      cyl(body, '#293b60', 0.146, 0.146, 0.041, -0.651, 0, 0, 16).rotation.z = pi / 2;
      cyl(body, '#12182a', 0.099, 0.099, 0.041, -0.659, 0, 0, 16).rotation.z = pi / 2;
      box(body, '#a2c2e4', 0.018, 0.021, 0.061, -0.682, 0.068, 0.047);
      box(body, ink, 0.224, 0.18, 0.187, 0.25, 0.26, 0);
      box(body, tally, 0.093, 0.051, 0.104, -0.149, 0.226, 0);
      bar(body, steel, 0.025, [0.22, 0, 0.167], [0.61, -0.25, 0.167]);
      rigs.push({ body: batch(body), s, d });
      for (let i = 0; i < 2; i++) {
        const trunk = group(press, 6.49, 0, (9.42 + 1.25 * i) * d);
        box(trunk, ink, 0.84, 0.819, 1.14, 0, 0.499, 0, 0.024);
        box(trunk, '#393657', 0.779, 0.029, 1.048, 0, 0.905, 0);
        box(trunk, steel, 0.859, 0.038, 1.151, 0, 0.709, 0);
        for (let k = 0; k < 3; k++) box(trunk, '#292436', 0.019, 0.01, 0.703, -0.139 + k * 0.139, 0.923, 0);
        for (let pos of [-1, 1]) {
          box(trunk, steel, 0.86, 0.054, 1.154, 0, 0.498 + 0.39 * pos, 0);
          box(trunk, steel, 0.875, 0.729, 0.04, 0, 0.5, 0.54 * pos);
          box(trunk, '#9197b2', 0.033, 0.198, 0.137, -0.435, 0.667, 0.378 * pos);
          box(trunk, ink, 0.032, 0.122, 0.064, -0.453, 0.658, 0.378 * pos);
          box(trunk, steel, 0.035, 0.051, 0.045, -0.471, 0.673, 0.378 * pos);
          for (const edge of [-1, 1]) {
            box(trunk, steel, 0.076, 0.118, 0.066, -0.407, 0.503 + 0.35 * edge, 0.544 * pos);
            cyl(trunk, ink, 0.072, 0.072, 0.064, edge * 0.304, 0.075, 0.41 * pos, 10).rotation.z = pi / 2;
          }
          box(trunk, '#292139', 0.44, 0.178, 0.039, 0, 0.455, 0.574 * pos);
          box(trunk, steel, 0.315, 0.031, 0.047, 0, 0.493, 0.59 * pos);
          box(trunk, '#b89653', 0.078, 0.052, 0.042, -0.248, 0.773, 0.571 * pos);
        }
        box(trunk, '#46405a', 0.036, 0.158, 0.31, -0.43, 0.437, 0);
        box(trunk, steel, 0.037, 0.037, 0.247, -0.45, 0.461, 0);
      }
      // Official's stations with narrow tabletop monitors and team foul LEDs.
      const table = group(officials, 6.59, 0, 5.41 * d);
      shade(table, shadow, 2.36, 8.09);
      box(table, ink, 1.2, 0.959, 6.82, 0, 0.49, 0);
      box(table, '#443076', 1.27, 0.098, 6.89, 0, 1, 0, 0.031);
      box(table, '#9161bd', 0.042, 0.025, 6.84, -0.631, 1.02, 0);
      for (let v of [-1, 1]) {
        panel(table, pad, 1.03, 0.817, 0, 0.525, v * 3.414).rotation.y = v < 0 ? pi : 0;
        box(table, steel, 0.067, 0.889, 0.033, -0.575, 0.489, v * 3.429);
      }
      panel(table, displays, 5.11, 0.81, -0.608, 0.52, 0).rotation.y = -pi / 2;
      for (let k = -2; k <= 2; k++) {
        box(table, steel, 0.13, 0.223, 0.065, 0, 1.16, k * 1.27);
        box(table, ink, 0.094, 0.407, 0.643, -0.051, 1.356, k * 1.27).rotation.z = 0.28;
        box(table, white, 0.076, 0.042, 0.064, -0.123, 1.38, k * 1.27);
      }
      for (let k of [-1, 1]) box(table, gold, 0.016, 0.723, 0.082, -0.62, 0.52, 2.94 * k);
      // A single players' tunnel beside the district's main attraction.
      if (s * d > 0) continue;
      const portal = group(entry, 6.78, 0, d * 10.45);
      box(portal, '!#070920', 0.083, 3.83, 5.59, 0.635, 1.923, 0);
      trim(portal, 3, 4.714, 3.389, 0.58, 1.735, 0).rotation.y = -pi / 2;
      box(portal, '#242044', 1.44, 0.076, 4.77, -0.11, 0.039, 0);
      for (let j = 0; j < 4; j++) box(portal, '#635b8a', 0.033, 0.013, 3.668, -0.697 + j * 0.28, 0.083, 0);
      box(portal, ink, 1.49, 0.84, 5.91, 0, 3.824, 0);
      panel(portal, sign, 4.48, 0.731, -0.752, 3.824, 0).rotation.y = -pi / 2;
      shade(portal, shadow, 2.77, 7.41);
      for (const v of [-1, 1]) {
        box(portal, ink, 1.39, 3.55, 0.526, 0, 1.77, 2.64 * v);
        for (let k = 0; k < 3; k++) {
          box(
            portal,
            k === 1 ? '#4e2c85' : '#432078',
            1.45,
            1.114,
            0.564,
            0,
            0.588 + k * 1.139,
            2.64 * v,
            0.046,
          );
          box(portal, '#966abc', 0.041, 0.98, 0.022, -0.713, 0.588 + k * 1.139, 2.473 * v);
        }
        panel(portal, pad, 1.357, 1.038, 0, 1.727, 2.927 * v).rotation.y = v < 0 ? pi : 0;
        box(portal, '#292239', 1.48, 0.164, 0.6, 0, 0.098, 2.64 * v);
        box(portal, gold, 0.044, 3.27, 0.037, -0.737, 1.795, 2.792 * v);
        box(portal, steel, 1.19, 0.871, 0.08, -0.241, 0.446, 2.36 * v);
        box(portal, white, 1.21, 0.055, 0.102, -0.241, 0.91, 2.36 * v);
      }
      for (let j = 0; j < 4; j++) {
        const radius = 2.31 - 0.296 * j;
        const x = j * 0.357 - 0.624;
        for (let k of [-1, 1]) {
          box(
            portal,
            '#211e40',
            0.356,
            3.34 - j * 0.28,
            0.147,
            x + 0.135,
            1.67 - j * 0.14,
            (radius + 0.065) * k,
          );
          box(portal, '!#896bdd', 0.037, 3.28 - j * 0.286, 0.045, x - 0.051, 1.636 - j * 0.143, radius * k);
        }
        box(portal, '#181831', 0.317, 0.12, 2 * radius, x + 0.124, 3.36 - j * 0.286, 0);
        box(portal, '!#b5afff', 0.061, 0.042, 2 * radius, x - 0.047, 3.28 - j * 0.286, 0);
      }
      panel(portal, glow, 2.14, 1.12, 0.146, 2.42, 0).rotation.y = -pi / 2;
    }
  }
  const animateDistrict = landmarks(sets, time, energy, skin);
  sets.forEach(batch);
  const courts = chunks.map((c) => {
    const variants = sets.map((set) => {
      const v = set.clone();
      c.add(v);
      return v;
    });
    const drill = practice.clone();
    drill.name = 'practice';
    c.add(drill);
    const shot = orb(drill, skin, 0.152, 0.152, 0.152, 0, 0, 0);
    const cameras = rigs.map(({ body, s, d }) => {
      const cam = body.clone();
      variants[s === 1 ? 1 : 2].add(cam);
      cam.position.set(6.32 * s, 1.42, 6 * d * s);
      return cam;
    });
    return { variants, drill, shot, cameras, zone: -1, landmark: animateDistrict(variants) };
  });
  return (r, c, i) => {
    scoreTable(r);
    tally.opacity = 0.62 + 0.36 * sin(r.t * 5 + 1);
    const view = courts[i];
    const index = Math.round((r.distance - c.position.z + 7.68) / 30.72);
    const block = Math.floor(index / 4);
    let hash = Math.imul((r.visualSeed | 0) ^ block, 0x45d9f3b);
    hash ^= hash >>> 16;
    const zone = ((hash >>> 7) + index * (hash & 1 ? 1 : 3)) & 3;
    if (zone !== view.zone) {
      for (let j = 0; j < 4; j++) view.variants[j].visible = j === zone;
      view.zone = zone;
    }
    view.landmark(zone, r, index);
    view.drill.visible = false;
    if (zone === 1 || zone === 2)
      for (let j = 0; j < 4; j++) {
        const { s, d } = rigs[j];
        if (s > 0 !== (zone === 1)) continue;
        const camera = view.cameras[j];
        const z = c.position.z + camera.position.z;
        camera.rotation.y =
          (s < 0 ? pi : 0) + Math.max(-1.18, Math.min(1.18, -s * Math.atan2(z, Math.max(1, 6.32 - s * r.x))));
        camera.rotation.z = 0.056 + 0.08 * sin(r.t * 1.7 + d);
      }
    if (zone > 1) return;
    const s = 1 - 2 * zone,
      u = (r.t * 0.46 + 0.27 * (index & 7)) % 1,
      f = u / 0.69;
    // Keep the optional target visually separate from the practice basket.
    // Cache the mask until this chunk is recycled, including after the target
    // leaves the simulation. Its bench and ball rack are always present.
    if (view.index !== index || view.seed !== r.visualSeed) {
      view.index = index;
      view.seed = r.visualSeed;
      view.mask = false;
    }
    if (!view.mask && r.items)
      for (const o of r.items) {
        if (o.type === 'target' && s * o.x > 0 && Math.abs(o.at - (30.72 * index - 7.68)) <= 16) {
          view.mask = true;
          break;
        }
      }
    if (view.mask) return;
    view.drill.visible = true;
    view.drill.rotation.y = s < 0 ? pi : 0;
    const ball = view.shot;
    const height =
      f <= 1
        ? 1.51 + 1.54 * f + 11.3 * f * (1 - f)
        : Math.max(0.17, 3.05 - 9.77 * (f - 1) - 11.3 * (f - 1) ** 2);
    ball.position.set(6.03 - 0.177 * Math.min(f, 1), height, 8.34 * (Math.min(f, 1) - 1));
    ball.scale.setScalar(0.153 * Math.min(1, u * 32, (1 - u) * 14));
    ball.rotation.z = -s * f * 9;
  };
}

// Each district has a landmark with a different silhouette and cadence.
// Static components are folded into the existing sideline batches. The
// animated portions use time from the run, so replay seeking is reversible.
function landmarks([pier, studio, suites, dome], time, energy, skin) {
  const cyan = '!#67f5fc',
    rose = '!#fe758d',
    warm = '!#ffe799';
  const horizon = sunset(false),
    aura = radial('#ff8b50', true);
  const wheel = new T.Group();
  const west = group(pier, -7.31, 0, 3.7);
  west.rotation.y = pi / 2;
  box(west, ink, 17.66, 6.42, 0.17, 0, 3.214, -0.055);
  panel(west, horizon, 17.35, 6.13, 0, 3.22, 0.04);
  box(west, rose, 17.52, 0.086, 0.18, 0, 6.35, 0.042);
  box(west, '#442055', 17.49, 0.348, 0.49, 0, 0.204, 0.14);
  box(west, warm, 17.48, 0.055, 0.51, 0, 0.394, 0.14);
  panel(west, aura, 7.24, 6.56, 3.42, 3.74, 0.085);
  for (const s of [-1, 1]) {
    box(west, ink, 0.258, 6.55, 0.35, s * 8.756, 3.267, 0);
    bar(west, '#251645', 0.157, [-2.72, 3.46, 0.718], [-2.72 + s * 1.541, 0.44, 0.718]);
    bar(west, rose, 0.037, [-2.72, 3.46, 0.897], [-2.72 + s * 1.541, 0.44, 0.897]);
  }
  for (let k = 0; k < 18; k++) {
    const a = (k * tau) / 18,
      x = cos(a),
      y = sin(a);
    bar(wheel, '!#66324d', 0.043, [0, 0, 0], [2.52 * x, 2.52 * y, 0]);
    bar(wheel, k % 2 ? rose : warm, 0.028, [0.36 * x, 0.36 * y, 0.052], [2.36 * x, 2.36 * y, 0.052]);
    box(wheel, '!#482555', 0.46, 0.298, 0.128, 2.57 * x, 2.57 * y, 0.09).rotation.z = a - pi / 2;
    box(wheel, k % 3 === 0 ? cyan : warm, 0.29, 0.131, 0.144, 2.57 * x, 2.57 * y, 0.1).rotation.z =
      a - pi / 2;
  }
  for (const r of [0.422, 1.958, 2.414]) ring(wheel, warm, r, 0.037, 0, 0, 0.065);
  cyl(wheel, rose, 0.33, 0.33, 0.178, 0, 0, 0.048).rotation.x = pi / 2;
  batch(wheel);

  // Glazed media gallery. Light and movement are inside the windows, not
  // over the floor or player. A scan of highlights passes on a clean dunk.
  const windowLight = flat(
    canvas(1536, 384, (q, w, h) => {
      const glass = q.createLinearGradient(0, 0, 0, h);
      glass.addColorStop(0, '#081234');
      glass.addColorStop(0.24, '#1c4377');
      glass.addColorStop(0.64, '#65c8de');
      glass.addColorStop(1, '#171940');
      q.fillStyle = glass;
      q.fillRect(0, 0, w, h);
      for (let k = 0; k < 28; k++) {
        const x = 56 * k,
          y = 227 + 37 * sin(k * 9);
        q.fillStyle = '#182754';
        q.fillRect(x, y, 57, 384 - y);
        q.fillStyle = '#ffce8294';
        for (let j = 0; j < 3; j++) q.fillRect(x + 6, y + 7 + 20 * j, 19, 4);
      }
      for (let x = 0; x < w; x += 256) {
        q.fillStyle = '#f5e5b3';
        q.fillRect(x + 54, 43, 132, 9);
        q.fillStyle = '#172143';
        q.fillRect(x + 24, 214, 74, 50);
        q.fillRect(x + 57, 249, 6, 39);
        q.fillStyle = '#4175b7';
        q.fillRect(x + 28, 218, 66, 41);
        q.fillStyle = '#111536';
        q.beginPath();
        q.arc(x + 142, 216, 22, 0, tau);
        q.fill();
        q.beginPath();
        q.arc(x + 142, 292, 47, pi, tau);
        q.fill();
        q.fillRect(x + 13, 283, 233, 67);
      }
      q.fillStyle = '#efffff24';
      q.transform(1, 0, -0.47, 1, 0, 0);
      for (let x = 127; x < 1790; x += 437) {
        q.fillRect(x, 0, 112, h);
        q.fillRect(x + 134, 0, 32, h);
      }
    }),
  );
  windowLight.onBeforeCompile = (shader) => {
    shader.uniforms.courtTime = time;
    shader.uniforms.response = energy;
    shader.fragmentShader =
      'uniform float courtTime,response;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
    float glow=pow(max(0.,cos(6.283*vMapUv.x+.87*vMapUv.y-courtTime*1.5)),13.);
    diffuseColor.rgb+=glow*vec3(.18,.31,.32)*(.43+response);
  `,
      );
  };
  windowLight.customProgramCacheKey = () => 'glass-gallery';
  const lounge = group(suites, 7.17, 0, 0.24);
  lounge.rotation.y = -pi / 2;
  box(lounge, ink, 19.55, 3.34, 0.57, 0, 3.77, 0);
  panel(lounge, windowLight, 19.27, 2.843, 0, 3.801, 0.297);
  for (let i = -3; i <= 3; i++) box(lounge, '#283862', 0.159, 3.157, 0.477, i * 3.203, 3.79, 0.411);
  for (const s of [-1, 1]) {
    box(lounge, '#353361', 19.92, 0.259, 1.112, 0, 3.75 + s * 1.562, 0.16);
    box(lounge, cyan, 19.82, 0.041, 1.164, 0, 3.753 + s * 1.552, 0.16);
    for (let x of [2.03, 9.42]) box(lounge, ink, 0.344, 2.35, 0.467, x * s, 1.19, 0.093);
  }

  // The press deck has two counter-sweeping broadcast lamps.
  const cone = flat(
    canvas(128, 384, (q, w, h) => {
      const tint = q.createLinearGradient(0, 0, 0, h);
      tint.addColorStop(0, '#e8feffb0');
      tint.addColorStop(0.14, '#85faff52');
      tint.addColorStop(1, '#8039ff00');
      q.fillStyle = tint;
      q.fill(new Path2D('M61 0L67 0L128 384H0Z'));
    }),
    { transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide },
  );
  box(studio, '#34245a', 0.86, 0.43, 18.42, 6.94, 4.26, 0);
  box(studio, cyan, 0.91, 0.059, 18.42, 6.94, 4.14, 0);
  for (const d of [-1, 1]) {
    box(studio, ink, 0.43, 4.21, 0.556, 7.11, 2.09, d * 8.873);
    bar(studio, steel, 0.089, [7.1, 2.36, d * 8.77], [6.95, 4.12, d * 6.77]);
    cyl(studio, ink, 0.308, 0.42, 0.61, 6.674, 4.714, d * 6.03);
    ring(studio, cyan, 0.306, 0.042, 6.674, 5.03, d * 6.03).rotation.x = pi / 2;
  }

  // A sculptural spinning ball suspended over a full-scale display net.
  const mount = group(dome, 7.04, 0, 2.345);
  const bronze = '!#ef8342';
  cyl(mount, ink, 1.37, 1.54, 0.42, 0, 0.234, 0, 28).scale.x = 0.75;
  cyl(mount, bronze, 1.42, 1.41, 0.078, 0, 0.477, 0, 28).scale.x = 0.75;
  cyl(mount, '#282052', 0.736, 1.25, 1.05, 0, 1.029, 0, 28).scale.x = 0.75;
  for (let j = 0; j < 16; j++) {
    const a = (tau * j) / 16;
    for (const dir of [-1, 1])
      bar(
        mount,
        j % 2 ? warm : '!#f6b074',
        0.027,
        [0.53 * cos(a), 1.553, 0.7 * sin(a)],
        [1.3 * cos(a + dir * 0.657), 3.31, 1.363 * sin(a + dir * 0.657)],
      );
  }
  for (const [y, r] of [
    [1.52, 0.766],
    [3.31, 1.389],
    [3.431, 1.411],
  ]) {
    const hoop = ring(mount, y > 3.35 ? warm : bronze, r, 0.065, 0, y, 0);
    hoop.rotation.x = pi / 2;
    hoop.scale.x = y < 2 ? 0.75 : 0.94;
  }
  bar(mount, ink, 0.047, [0, 6.67, 0], [0, 17.37, 0]);
  panel(mount, aura, 5.5, 5.8, 0.411, 4.109, 0).rotation.y = -1.08;
  const spinning = new T.Group();
  mesh(spinning, new T.SphereGeometry(1.52, 40, 28), skin, 0, 0, 0);
  // The gold orbital rail gives a clear silhouette against the crowd.
  ring(mount, warm, 2.015, 0.047, 0, 5.48, 0).rotation.set(1.087, 0.48, 0.2);
  ring(mount, bronze, 2.092, 0.026, 0, 5.48, 0).rotation.set(1.087, 0.48, 0.2);
  return (variants) => {
    const disc = wheel.clone();
    variants[0].add(disc);
    disc.position.set(-6.54, 3.46, 6.42);
    disc.rotation.y = 1.338;
    const ball = spinning.clone();
    variants[3].add(ball);
    ball.position.set(7.04, 5.48, 2.345);
    const beams = [-1, 1].map((sign) => {
      const pivot = group(variants[1], 6.674, 5.03, sign * 6.03);
      panel(pivot, cone, 3.75, 11, 0, 5.5, 0).rotation.set(0, -1.23, pi);
      return pivot;
    });
    return (zone, r, index) => {
      const t = r.t + index * 0.723;
      if (zone === 0) disc.rotation.z = t * 0.274;
      if (zone === 1)
        for (let i = 0; i < 2; i++) {
          beams[i].rotation.x = (i * 2 - 1) * (0.2 + 0.42 * sin(t * 1.383));
          beams[i].rotation.z = 0.104 + 0.12 * sin(t + 0.61 * i);
        }
      if (zone === 3) {
        ball.rotation.set(0.241 * cos(t * 1.37), t * 1.16, 0.57);
        ball.position.y = 5.48 + 0.187 * sin(t * 2.37);
      }
    };
  };
}

function scoreboard(scene, fans, lights) {
  const g = group(scene, 0, 0, -71);
  const endFans = fans.clone();
  endFans.fog = true;
  endFans.color.set('#766293');
  for (let x of [-46, 0, 46]) panel(g, endFans, 46, 17, x, 8, 0);
  box(g, '!#0c0921', 144, 45, 0.1, 0, 22, -1);
  // A shallow suspended hub keeps the centre free for skill prompts.
  const board = flat(
    canvas(1024, 256, () => {}),
    { fog: false },
  );
  box(g, ink, 23.6, 3.37, 3, 0, 14.8, 1.8);
  panel(g, board, 23.13, 3.09, 0, 14.8, 3.33);
  for (let s of [-1, 1]) {
    box(g, gold, 23.6, 0.071, 0.096, 0, 14.8 + 1.643 * s, 3.4);
    bar(g, steel, 0.066, [7.11 * s, 16.41, 1.53], [9 * s, 20.24, 1.53]);
    panel(g, lights, 11, 5, 12 * s, 15.3, 3);
    for (let i = 0; i < 3; i++) {
      const x = s * (12.68 + i * 2.093);
      box(g, i === 1 ? '!#5938b2' : gold, 1.74, 4.77, 0.1, x, 12.4, 2.5);
      box(g, ink, 1.42, 3.68, 0.16, x, 12.31, 2.52);
      box(g, gold, 0.37, 1.23, 0.23, x, 12.31, 2.61).rotation.z = -0.4;
    }
  }
  batch(g);
  let last = '';
  return (stage, r) => {
    const meters = 10 * Math.floor((r.distance - (r.trial ? (r.trial - 1) * 250 : 0)) / 10),
      key = stage + '-' + meters + '-' + !!r.powers.rush + '-' + r.trick;
    if (key === last) return;
    last = key;
    const q = board.map.image.getContext('2d'),
      [base, accent] = themes[(stage - 1) % themes.length];
    const grad = q.createLinearGradient(0, 0, 1024, 0);
    grad.addColorStop(0, base);
    grad.addColorStop(0.5, '#110d29');
    grad.addColorStop(1, base);
    q.fillStyle = grad;
    q.fillRect(0, 0, 1024, 256);
    q.fillStyle = '#14133272';
    q.fillRect(0, 0, 1024, 256);
    text(q, 'STAGE ' + String(stage).padStart(2, '0'), 135, 153, 104, '#ebdffb', 211);
    text(q, meters + ' M', 893, 153, 104, accent, 218);
    if (r.trick === 'dunk' || r.powers.rush)
      text(q, r.trick === 'dunk' ? 'SLAM!' : 'RUSH!', 512, 132, 108, 'white', 264);
    else crest(q, 512, 129, 1.36, accent);
    board.map.needsUpdate = true;
  };
}

export function basketball(scene, shadow, audience) {
  const fanTexture = new T.CanvasTexture(audience);
  fanTexture.colorSpace = T.SRGBColorSpace;
  fanTexture.anisotropy = 4;
  const fans = flat(fanTexture, { color: '#c2bbdb' });
  const lights = radial('#acacff', true);
  const strip = new T.MeshBasicMaterial({ color: 0xffcc44, transparent: true, opacity: 1 });
  const time = { value: 0 },
    energy = { value: 0 };
  const { chunk, outer, inner } = arenaSection(scene, lights, strip, time, energy);
  const floor = hardwood();
  const { uniforms, reflection } = surfaceLighting(false, floor),
    pop = flashes(scene);
  const grain = mapleDetail(floor);
  const tile = shade(chunk, floor, 15.36, 30.72);
  tile.name = 'surface';
  tile.position.y = 0;
  const chunks = [chunk];
  for (let i = 1; i < 5; i++) {
    const c = chunk.clone();
    scene.add(c);
    chunks.push(c);
  }
  const surfaces = chunks.map((c) => c.getObjectByName('surface'));
  const dress = sideline(chunks, shadow, time, energy);
  const display = scoreboard(scene, fans, lights);
  const gate = group(scene);
  for (const s of [-1, 1]) {
    const arch = group(gate);
    if (s === -1) arch.rotation.y = pi;
    // Suspended finish truss cannot clip a camera operator or player tunnel.
    for (const d of [-1, 1]) bar(arch, steel, 0.054, [0, 10.99 + d * 0.379, 0], [8.75, 10.99 + d * 0.379, 0]);
    for (let j = 0; j < 12; j++)
      bar(
        arch,
        steel,
        0.042,
        [j * 0.727, 10.99 + (j % 2 ? 0.379 : -0.379), 0],
        [(j + 1) * 0.727, 10.99 + (j % 2 ? -0.379 : 0.379), 0],
      );
    bar(arch, steel, 0.077, [5.71, 11.34, 0], [5.71, 18.23, 0]);
    box(arch, strip, 8.72, 0.133, 0.294, 4.36, 10.51, 0);
    panel(arch, lights, 6, 3, 5.7, 10.73, 0.284);
  }
  batch(gate);
  scene.fog = new T.Fog('#483474', 18, 103);
  let current = 0;
  return {
    dispose() {
      grain.dispose();
      reflection.dispose();
    },
    move(r, cam) {
      const stage = r.trial || 1 + Math.floor(r.distance / 250);
      if (current !== stage) {
        current = stage;
        const [base, accent, fog] = themes[(stage - 1) % themes.length];
        strip.color.set(accent);
        scene.fog.color.set(fog);
        lights.color.set(base).lerp(new T.Color('#ffffff'), 0.48);
        inner.color.set(['#fff9ff', '#aaffff', '#ff9b8d', '#efe8ff'][(stage - 1) % themes.length]);
      }
      display(stage, r);
      pop(r, cam);
      gate.position.z = ((r.distance + 241) % 250) - 241;
      gate.visible = !r.trial && r.distance > 160 && gate.position.z >= -87;
      time.value = r.t;
      energy.value = r.trick === 'dunk' ? sin(pi * Math.min(1, r.trickAge / 0.58)) : r.powers.rush ? 0.67 : 0;
      strip.opacity = 0.84 + 0.13 * sin(5 * r.t);
      lights.opacity = 0.83 + 0.09 * sin(2.58 * r.t) + 0.33 * energy.value;
      strip.color.set(themes[(stage - 1) % themes.length][1]);
      strip.color.lerp(whiteFlash, energy.value);
      uniforms.gameTime.value = r.t;
      outer.map.offset.x = (-r.t * 0.043) % 1;
      inner.map.offset.x = (r.t * 0.102) % 1;
      chunks.forEach((c, i) => {
        c.position.z = ((r.distance + 30.72 * i + 122.88) % 153.6) - 115.2;
        c.visible = c.position.z <= 24 && c.position.z >= -99;
        if (c.visible) dress(r, c, i);
      });
    },
    reflect(renderer, cam, quality) {
      if (quality < 0.9) {
        uniforms.gloss.value = 0;
        return;
      }
      for (const f of surfaces) f.visible = false;
      scene.scale.y = -1;
      renderer.setRenderTarget(reflection);
      renderer.render(scene, cam);
      renderer.setRenderTarget(null);
      scene.scale.y = 1;
      for (const f of surfaces) f.visible = true;
      uniforms.gloss.value = 1;
    },
  };
}
