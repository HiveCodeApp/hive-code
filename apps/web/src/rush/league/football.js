import * as T from './engine.js';
import {
  canvas,
  flat,
  group,
  box,
  panel,
  shade,
  batch,
  cyl,
  bar,
  text,
  bolt,
  pi,
  radial,
  cos,
  sin,
  mesh,
  orb,
  path,
} from './art.js';
import { flashes } from './lighting.js';

// A drive spans two mirrored strips. One upright decal spans the entire
// 10-yard scoring area at their back edges, as the midfield crest does at front.
// Yard spacing is fixed. The width is compressed around the 3 playable lanes.
const yard = 1.024,
  half = 55 * yard,
  width = 16,
  navy = '#09162c',
  red = '#d20a30',
  gold = '!#ffbd21',
  white = '!#f5ffff';
const both = [-1, 1];
// The painted playfield and blade detail use different sampling scales.
// A small repeating fibre texture adds near-camera detail without a second
// full-sized grass canvas or CPU work on each frame.
function fibres(rand) {
  const tex = canvas(512, 512, (q, w, h) => {
    q.fillStyle = '#808080';
    q.fillRect(0, 0, w, h);
    for (let i = 0; i < 38000; i++) {
      const x = rand() * w,
        y = rand() * h,
        h1 = 3 + rand() * 6;
      q.fillStyle = rand() < 0.5 ? '#dedede8c' : '#25252593';
      q.fillRect(x, y, 1.3, h1);
      q.fillRect(x - 1, y - 1, 1.25, h1 * 0.63);
    }
  });
  tex.colorSpace = ''; // linear data texture
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  return tex;
}
function turf(rand, grassDetail, ticker) {
  const map = canvas(1280, 3520, (q, w, h) => {
    const u = 64;
    q.translate(w / 2, 0);
    for (let i = 0; i < 11; i++) {
      q.fillStyle = i === 10 ? '#ad1a36' : i % 2 ? '#208248' : '#339553';
      q.fillRect(-w / 2, i * 5 * u, w, 5 * u);
    }
    for (let i = 0; i < 105; i++) {
      const x = rand() * 850 - 425,
        y = rand() * 3200;
      for (let j = 0; j < 17; j++) {
        q.fillStyle = rand() > 0.42 ? '#afab6070' : '#17483178';
        q.fillRect(x + rand() * 21, y + rand() * 12, rand() * 5, rand() * 4);
      }
    }
    q.fillStyle = '#103d39';
    q.fillRect(-w / 2, 0, 145, h);
    q.fillRect(w / 2 - 145, 0, 145, h);
    q.fillStyle = '#e9fcf6';
    for (const s of [-1, 1]) {
      q.fillRect(s * 493 - 16, 0, 32, h);
      q.fillRect(s * 308 - 4, 0, 8, h);
      for (let i = 0; i < 50; i++) {
        if (i % 5) q.fillRect(s * 460 - 17, i * u - 3, 34, 6);
        q.fillRect(s * 102 - 3.5, (i + 0.22) * u, 7, 0.56 * u);
        if (i % 5) q.fillRect(s * 128 - 23, i * u - 2, 46, 4);
        if (i % 5 === 0) {
          q.fillRect(s * 163 - 2, i * u - 18, 4, 36);
          q.fillRect(s * 460 - 2, i * u - 18, 4, 36);
        }
      }
      for (let i = 0; i <= 50; i += 5) q.fillRect(-480, i * u - 3, 960, 6);
      for (let i = 0; i <= 40; i += 10) {
        q.save();
        q.translate(s * 393, i * u);
        q.rotate((-s * pi) / 2);
        for (const k of both) {
          const digit = String(50 - i)[k < 0 ? 0 : 1];
          q.font = '110px Anton,Impact,sans-serif';
          q.textAlign = 'center';
          q.textBaseline = 'middle';
          q.lineJoin = 'round';
          q.strokeStyle = '#11382d';
          q.lineWidth = 8;
          q.strokeText(digit, k * 46, 2);
          q.strokeStyle = i >= 30 ? '#f6d882' : '#83c2a8';
          q.lineWidth = 3;
          q.strokeText(digit, k * 46, 1);
          text(q, digit, k * 46, 1, 110, '#eefff6');
        }
        if (i) {
          q.scale(-s, 1);
          q.beginPath();
          q.moveTo(104, -18);
          q.lineTo(149, 0);
          q.lineTo(104, 18);
          q.closePath();
          q.lineWidth = 5;
          q.strokeStyle = '#164a35';
          q.stroke();
          q.fill();
          if (i >= 30) {
            q.fillStyle = '#ffce42';
            q.fillRect(93, -18, 6, 36);
          }
        }
        q.restore();
      }
      q.fillStyle = '#fff9b0';
      q.fillRect(s * 319 - 2, 0, 4, h);
      q.fillStyle = '#ffd469';
      for (let i = 30; i < 50; i += 5) q.fillRect(s * 493 - 16, i * u - 6, 32, 12);
      for (let i = 0; i < 4; i++) q.fillRect(s * 531 - 7, (30 + i * 5) * u, 14, u * 3.6);
      q.fillStyle = '#e9fcf6';
      for (let i = 0; i < 55; i += 2) q.fillRect(s * 590 - 4, i * u, 8, u);
    }
    q.fillStyle = '#1a4934';
    q.beginPath();
    q.arc(0, 0, 181, 0, 2 * pi);
    q.fill();
    q.strokeStyle = '#ffe782';
    q.lineWidth = 6;
    q.stroke();
    q.fillStyle = '#effff7';
    q.fillRect(-480, 50 * u - 8, 960, 9);
    // Grass fibre clusters and chipped chalk. Seeded locally so scenery and
    // gameplay never draw from the same random source.
    const pixels = q.getImageData(0, 0, w, h),
      d = pixels.data;
    for (let y = 0; y < h; y++) {
      const mow = 1 + 0.027 * cos(y * 0.086) + 0.017 * cos(y * 0.19);
      for (let x = 0; x < w; x++) {
        const i = (x + y * w) * 4,
          n = (rand() - 0.5) * 36 + (rand() - 0.5) * 13;
        d[i] = d[i] * mow + n;
        d[i + 1] = d[i + 1] * mow + n;
        d[i + 2] = d[i + 2] * mow + n * 0.75;
      }
    }
    q.putImageData(pixels, 0, 0);
    for (let i = 0; i < 76000; i++) {
      q.fillStyle = rand() > 0.5 ? '#11252035' : '#d4fe8e35';
      q.fillRect(rand() * w - w / 2, rand() * h, 1.4, rand() * 5 + 2);
    }
  });
  map.anisotropy = 8;
  const mat = flat(map);
  mat.onBeforeCompile = (s) => {
    s.uniforms.grassDetail = { value: grassDetail };
    s.uniforms.turfTime = ticker.time;
    s.uniforms.turfTravel = ticker.travel;
    s.vertexShader =
      'varying vec2 lawn;uniform float turfTravel;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
   lawn=(modelMatrix*vec4(position,1.)).xz-vec2(0.,turfTravel);`,
      );
    s.fragmentShader =
      'uniform sampler2D grassDetail; varying vec2 lawn; uniform float turfTime;\n' +
      s.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
    float side=smoothstep(.245,.5,abs(vMapUv.x-.5));
    float pool=cos(vMapUv.y*25.13274+1.2*sin(vMapUv.x*6.283));
    float grain=texture2D(grassDetail,vMapUv*vec2(10.,35.2)).r-.5;
    float mow=.052*cos(69.115*vMapUv.y+3.*vMapUv.x);
    diffuseColor.rgb*=1.03-.38*side+.109*pool+mow+.91*grain;
    diffuseColor.rgb+=max(0.,grain)*vec3(.035,.072,.009);
    float sweep=sin(lawn.y*.1745+.20*lawn.x+.29*cos(turfTime*.92));
    float glow=cos(lawn.y*.143-.312*lawn.x+1.7);
    diffuseColor.rgb*=.90+.14*smoothstep(-.8,.48,sweep);
    diffuseColor.rgb+=vec3(.054,.077,.019)*smoothstep(.23,1.,glow)*(1.-side);
   `,
      );
  };
  mat.customProgramCacheKey = () => 'rush-football-grass';
  return mat;
}

function endZone() {
  const texture = canvas(960, 640, (q, w, h) => {
    const red = q.createLinearGradient(0, 0, w, 0);
    red.addColorStop(0, '#7d1530');
    red.addColorStop(0.5, '#c31a3e');
    red.addColorStop(1, '#7d1530');
    q.fillStyle = red;
    q.fillRect(0, 0, w, h);
    q.save();
    q.transform(1, 0, -0.3, 1, 0, 0);
    q.fillStyle = '#ffffff08';
    for (let i = 0; i < 1200; i += 64) q.fillRect(i, 0, 32, h);
    q.restore();
    for (const s of both) {
      q.save();
      q.translate(480, 320);
      q.scale(s, s);
      q.fillStyle = '#fff9da';
      q.fillRect(-480, 309, 960, 11);
      q.fillStyle = '#f8bc40';
      q.fillRect(-480, 291, 960, 11);
      q.fillRect(462, -291, 10, 582);
      for (let i = -2; i <= 2; i++) {
        q.fillStyle = i === 0 ? '#fff9df' : '#f4bd59';
        q.beginPath();
        q.moveTo(444, i * 100 + 32);
        q.lineTo(418, i * 100);
        q.lineTo(444, i * 100 - 32);
        q.lineTo(444, i * 100 - 10);
        q.lineTo(436, i * 100);
        q.lineTo(444, i * 100 + 10);
        q.fill();
      }
      // Preserve the three lane cues without painting over the team name.
      q.fillStyle = '#ffebc9';
      q.fillRect(304, 166, 8, 125);
      for (const x of [-102, 102]) for (let i = 0; i < 2; i++) q.fillRect(x - 4, 174 + i * 64, 8, 37);
      q.restore();
    }
    q.save();
    q.translate(480, 320);
    q.scale(1, 1.22);
    q.font = '202px Anton,Impact,sans-serif';
    q.textAlign = 'center';
    q.textBaseline = 'middle';
    q.lineJoin = 'round';
    q.strokeStyle = '#541229';
    q.lineWidth = 29;
    q.strokeText('KANSAS CITY', 0, 12, 766);
    q.strokeStyle = '#ffb834';
    q.lineWidth = 23;
    q.strokeText('KANSAS CITY', 0, 0, 766);
    q.strokeStyle = '#671832';
    q.lineWidth = 13;
    q.strokeText('KANSAS CITY', 0, 0, 766);
    q.fillStyle = '#fff2d0';
    q.fillText('KANSAS CITY', 0, 0, 766);
    q.restore();
    let seed = 397;
    const data = q.getImageData(0, 0, w, h),
      d = data.data;
    for (let i = 0; i < d.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed >>> 26) - 32;
      d[i] += noise;
      d[i + 1] += noise * 0.65;
      d[i + 2] += noise * 0.62;
    }
    q.putImageData(data, 0, 0);
  });
  texture.anisotropy = 8;
  return flat(texture);
}

function ribbon(high, ticker, kind = 0) {
  const map = canvas(3072, 192, (q) => {
    const w = 2048,
      h = 128;
    q.scale(1.5, 1.5);
    const palette = [
      ['#861c32', '#ba1431'],
      ['#19314c', '#263e64'],
      ['#111c34', '#632844'],
      ['#63152a', '#9d1334'],
    ][kind];
    const gr = q.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, high ? '#152541' : palette[0]);
    gr.addColorStop(0.5, high ? '#07172c' : palette[1]);
    gr.addColorStop(1, high ? '#152541' : palette[0]);
    q.fillStyle = gr;
    q.fillRect(0, 0, w, h);
    if (high) {
      q.fillStyle = '#849abd';
      q.fillRect(0, 59, w, 5);
      q.fillStyle = '#09182a';
      q.fillRect(790, 0, 468, h);
      text(q, 'K A N S A S   C I T Y', 1024, 63, 61, '#ecdcae', 396);
    } else {
      if (kind === 0) {
        // Painted city skyline, including stepped rooftops, roof signs and spires.
        for (let x = 0; x < w; x += 24) {
          const top = 32 + Math.floor(21 * cos(x * 0.21) + 15 * sin(0.071 * x));
          q.fillStyle = '#67172d';
          q.fillRect(x, top + 14, 22, h);
          q.fillRect(x + 4, top + 9, 14, 9);
          if (x % 96 === 0) q.fillRect(x + 10, top - 6, 2, 21);
          if (x % 72)
            for (let y = top + 20; y < 89; y += 9) {
              q.fillStyle = '#f7b24c87';
              q.fillRect(x + 5, y, 4, 4);
              q.fillRect(x + 13, y, 4, 4);
            }
        }
      } else if (kind === 1) {
        for (let x = 0; x < w; x += 256) {
          q.fillStyle = '#c12a42';
          q.beginPath();
          q.moveTo(x - 26, 0);
          q.lineTo(x + 37, 0);
          q.lineTo(x + 156, h);
          q.lineTo(x + 93, h);
          q.fill();
          q.fillStyle = '#f9c857';
          q.beginPath();
          q.arc(x + 175, 53, 29, 0, pi * 2);
          q.fill();
          q.fillStyle = '#18365e';
          q.beginPath();
          q.arc(x + 175, 53, 25, 0, pi * 2);
          q.fill();
          bolt(q, x + 175, 53, 1.58, '#fff0d7');
        }
      } else if (kind === 2) {
        // Broadcast bay LED bars and recessed dark separator rows.
        for (let x = 0; x < w; x += 11) {
          const height = 6 + Math.floor((2 + cos(x * 0.046) + sin(x * 0.013)) * 2);
          for (let y = 0; y < height; y++) {
            q.fillStyle = y < 5 ? '#de4655' : y < 8 ? '#f79548' : '#ffd976';
            q.fillRect(x, 85 - 6 * y, 9, 4);
          }
        }
        q.fillStyle = '#071626';
        q.fillRect(0, 94, w, 34);
      } else {
        // Swept leather grain, pebbles and a double row of hand laces.
        for (let x = 0; x < w; x += 6)
          for (let y = 1; y < h; y += 6) {
            q.fillStyle = '#5612236a';
            q.fillRect(x, y, 4, 4);
          }
        for (let x = 0; x < w; x += 16) {
          const y = 54 + 19 * sin((x * pi) / 252);
          q.fillStyle = '#471f28';
          q.fillRect(x, y - 5, 16, 11);
          q.fillStyle = '#deab78';
          q.fillRect(x + 5, y - 15, 6, 32);
        }
      }
      q.fillStyle = '#fac154';
      q.fillRect(0, 91, w, 12);
      q.fillStyle = '#fff5d3';
      q.fillRect(0, 107, w, 4);
      q.fillStyle = palette[0];
      q.fillRect(804, 0, 440, h);
      if (kind === 0 || kind === 1) text(q, kind ? 'S T' : 'STORM', 1024, 67, 81, '#ffdd98', 211);
      else bolt(q, 1024, 66, 4.3, '#ffcd65');
    }
    for (let s of [-1, 1]) {
      q.save();
      q.translate(1024, 64);
      q.scale(s, 1);
      for (let i = 0; i < 4; i++) {
        const x = (high ? 260 : 120) + i * 26;
        q.fillStyle = i === 3 ? '#ffe6ae' : '#efab47';
        q.beginPath();
        q.moveTo(x, -36);
        q.lineTo(x + 13, -36);
        q.lineTo(x + 43, 36);
        q.lineTo(x + 30, 36);
        q.fill();
      }
      q.restore();
    }
    if (high || kind === 2) {
      q.fillStyle = '#0003';
      for (let y = 0; y < h; y += 4) q.fillRect(0, y, w, 1);
    }
    if (!high)
      for (let x = 0; x <= w; x += 128) {
        if (Math.abs(x - w / 2) < 210) continue;
        q.fillStyle = '#201a2899';
        q.fillRect(x - 3, 0, 5, h);
        q.fillStyle = '#fff2c137';
        q.fillRect(x + 2, 2, 2, h - 4);
        for (let y = 0; y < h; y += 7) {
          q.fillStyle = '#efc49870';
          q.fillRect(x - 8, y, 1, 4);
          q.fillRect(x + 6, y, 1, 4);
        }
      }
    const gloss = q.createLinearGradient(0, 0, 0, h);
    gloss.addColorStop(0, '#130a1d8c');
    gloss.addColorStop(0.105, '#ffe1be21');
    gloss.addColorStop(0.21, '#fffffa0a');
    gloss.addColorStop(0.5, '#00000000');
    gloss.addColorStop(0.95, '#110d2333');
    gloss.addColorStop(1, '#06081887');
    q.fillStyle = gloss;
    q.fillRect(0, 0, w, h);
    if (!high)
      for (let i = 0; i < 16; i++) {
        const x = i * 128;
        const seam = q.createLinearGradient(x, 0, x + 128, 0);
        seam.addColorStop(0, '#38123177');
        seam.addColorStop(0.086, '#fff8c41e');
        seam.addColorStop(0.23, '#ffeedd0c');
        seam.addColorStop(0.87, '#301f2111');
        seam.addColorStop(1, '#03032264');
        q.fillStyle = seam;
        q.fillRect(x, 0, 128, h);
        for (const y of [8, 119]) {
          q.fillStyle = '#130e21bb';
          q.fillRect(x + 8, y, 5, 5);
          q.fillStyle = '#d1c7b7';
          q.fillRect(x + 9, y, 3, 2);
        }
      }
  });
  map.wrapS = T.RepeatWrapping;
  const mat = flat(map);
  // Per-pixel travelling light, indexed by the physical seat in the stadium.
  // Geometry and signs stay stationary so the crowd follows the field.
  mat.onBeforeCompile = (s) => {
    s.uniforms.clock = ticker.time;
    s.uniforms.travel = ticker.travel;
    s.uniforms.ampl = ticker.ampl;
    s.vertexShader =
      'varying float strip;uniform float travel;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
   vec4 venue=modelMatrix*vec4(position,1.);
   strip=venue.z-travel+venue.y*.47+sign(venue.x)*9.;`,
      );
    s.fragmentShader =
      'varying float strip;uniform float clock,ampl;\n' +
      s.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
   float flash=pow(max(0.,cos(strip*.41+clock*4.27)),8.);
   float band=smoothstep(.74,.95,vMapUv.y)+smoothstep(.82,1.,1.-vMapUv.y);
   diffuseColor.rgb+=vec3(1.,.48,.17)*flash*(.038+.36*band)*ampl;
   diffuseColor.rgb*=.93+.07*cos(strip*6.23);`,
      );
  };
  mat.customProgramCacheKey = () => 'field-led';
  return mat;
}

// The small print and interiors are combined in one atlas. Staggered mullions,
// the opaque sill and the overhanging canopy are actual geometry for parallax.
const atlasHeight = 1536;
function detailing(rand) {
  return flat(
    canvas(2048, atlasHeight, (q, w) => {
      const rect = (c, x, y, a, b) => {
        q.fillStyle = c;
        q.fillRect(x, y, a, b);
      };
      const circle = (c, x, y, r) => {
        q.fillStyle = c;
        q.beginPath();
        q.arc(x, y, r, 0, 2 * pi);
        q.fill();
      };
      const line = (c, x, y, X, Y, t = 2) => {
        q.strokeStyle = c;
        q.lineWidth = t;
        q.beginPath();
        q.moveTo(x, y);
        q.lineTo(X, Y);
        q.stroke();
      };
      for (let j = 0; j < 8; j++) {
        const x = j * 256,
          warm = j % 3 === 1;
        const wall = q.createLinearGradient(0, 0, 0, 320);
        wall.addColorStop(0, '#0d182c');
        wall.addColorStop(0.4, warm ? '#aa704d' : '#496778');
        wall.addColorStop(1, '#121c31');
        rect(wall, x, 0, 256, 320);
        for (let i = 0; i < 3; i++) {
          rect('#19283c', x + 17, 15 + 22 * i, 223, 17);
          rect(warm ? '#fff4ce' : '#afddf5', x + 31 + 12 * i, 21 + 22 * i, 184 - 24 * i, 7);
        }
        if (j % 2 === 0) {
          rect('#0b1123', x + 48, 89, 155, 84);
          rect('#37674f', x + 54, 95, 143, 70);
          for (let i = 0; i < 7; i++) rect('#a5e4b4', x + 69 + i * 19, 95, 2, 70);
          rect('#c22e3f', x + 54, 148, 143, 17);
        }
        for (let i = 0; i < 6; i++) {
          const u = x + 26 + i * 41,
            y = 175 + rand() * 64;
          circle('#131d30', u, y, 13);
          circle('#162338', u, y + 34, 24);
          rect('#411e30', u - 15, y + 35, 30, 43);
        }
        rect('#081326', x, 255, 256, 65);
        rect('#ffba71', x, 255, 256, 4);
        for (let i = 0; i < 7; i++) rect('#213651', x + 7, 268 + i * 7, 242, 3);
        rect('#172033', x, 0, 9, 320);
        line('#d6ecff22', x + 42, 241, x + 166, 80, 57);
        line('#d6ecff1f', x + 98, 241, x + 211, 80, 14);
        rect('#ffffff0c', x + 12, 84, 237, 132);
      }
      // Vented sideline bays with pad stitching, fasteners and section plaques.
      for (let j = 0; j < 8; j++) {
        const x = j * 256;
        rect('#0e1d31', x, 320, 256, 192);
        for (let i = 0; i < 6; i++) rect('#334460', x + 25, 349 + i * 22, 206, 6);
        for (const u of [11, 245]) for (const v of [332, 500]) circle('#7c8ca4', x + u, v, 4);
        if (j % 2 === 0) {
          rect('#481932', x + 24, 337, 208, 158);
          rect('#aa1935', x + 30, 344, 196, 144);
          text(q, String(102 + j), x + 128, 420, 106, '#fee8bd', 163);
        }
      }
      // Field monitor with three distinct routes and a compact score bug.
      rect('#101f36', 0, 512, 1024, 512);
      rect('#236a4c', 34, 547, 956, 402);
      for (let i = 0; i < 12; i++) {
        if (i % 2) rect('#1c5434', 36 + 79 * i, 547, 79, 402);
        rect('#83ac89', 34 + 79 * i, 547, 3, 402);
        for (let z = 0; z < 8; z++)
          for (const y of [692, 801]) rect('#98ceb8', 40 + i * 79 + z * 10, y, 2, 13);
      }
      for (let i = 0; i < 6; i++) {
        const x = 316 + 24 * cos(i * 1.4),
          y = 616 + i * 51;
        circle('#ffffff', x, y, 15);
        circle('#132a49', x, y, 8);
        line('#f72644', x + 90, y - 10, x + 111, y + 11, 8);
        line('#f72644', x + 90, y + 11, x + 111, y - 10, 8);
      }
      for (let j = 0; j < 3; j++) {
        const y = 616 + j * 127,
          X = 755 + 53 * j,
          Y = y + 35 * (j - 1);
        line('#ffdd6c', 329, y, 542, y, 8);
        line('#ffdd6c', 542, y, X, Y, 8);
        line('#ffdd6c', X, Y, X - 25, Y - 19, 8);
        line('#ffdd6c', X, Y, X - 25, Y + 19, 8);
      }
      rect('#bd1e32', 64, 568, 138, 52);
      text(q, 'ON AIR', 133, 596, 36, '#ffe4d7', 113);
      for (let i = 0; i < 14; i++) rect(i % 3 ? '#425776' : '#fabc3c', 36 + i * 68, 971, 60, 11);
      for (let j = 0; j < 4; j++) {
        const x = 1024 + j * 256;
        rect([navy, '#a0142d', '#d18916', '#132339'][j], x, 512, 256, 512);
        for (const offset of [13, 236]) rect('#e9c278', x + offset, 512, 6, 512);
        bolt(q, x + 128, 728, 7.1, '#fff0bf');
        for (let i = 0; i < 3; i++)
          for (const s of both) line('#ffc34e', x + 128, 938 + i * 23, x + 128 + 108 * s, 880 + i * 23, 9);
      }
      // Near-field surfaces share this extra strip of the same texture sheet.
      // A roof bay is a separate cut of fabric, with a folded seam down each fall.
      const gradient = (x, y, w, h, colors) => {
        const gr = q.createLinearGradient(x, y, x, y + h);
        colors.forEach((c, i) => gr.addColorStop(i / (colors.length - 1), c));
        rect(gr, x, y, w, h);
      };
      const seam = (x, y, w, h, r) => {
        q.beginPath();
        q.roundRect(x, y, w, h, r);
        q.lineWidth = 4;
        q.strokeStyle = '#260c2388';
        q.stroke();
        q.setLineDash([5, 4]);
        q.lineWidth = 1.5;
        q.strokeStyle = '#ffdfb8c4';
        q.stroke();
        q.setLineDash([]);
      };
      gradient(0, 1024, 1536, 174, ['#7b112e', '#d02b43', '#ec394d', '#ce1739', '#9a0e32']);
      gradient(0, 1200, 1536, 72, ['#740e2b', '#bc1432', '#9e1531']);
      for (let j = 0; j < 6; j++) {
        const x = j * 256;
        const fold = q.createLinearGradient(x, 0, x + 256, 0);
        for (const [u, c] of [
          [0, '#54132d91'],
          [0.06, '#ffe9bf29'],
          [0.19, '#ffffff06'],
          [0.74, '#6511270d'],
          [0.97, '#80032b58'],
          [1, '#f6af8a3c'],
        ])
          fold.addColorStop(u, c);
        rect(fold, x, 1024, 256, 174);
        rect('#7d132e', x, 1200, 3, 72);
        for (let y = 1030; y <= 1196; y += 6) rect('#ffe2c29c', x + 6, y, 1, 3);
      }
      for (let i = 0; i < 2; i++) rect('#ffcb49', 0, 1031 + 151 * i, 1536, 6);
      rect('#ffd687', 0, 1260, 1536, 4);
      let grainSeed = 323;
      const grain = () => (grainSeed = (Math.imul(grainSeed, 1664525) + 1013904223) >>> 0) / 4294967296;
      for (let i = 0; i < 4900; i++) rect('#65152a38', grain() * 1536, 1025 + grain() * 235, 3, 1);
      for (let s of both) {
        bolt(q, 768 + 554 * s, 1113, 4.6, '#ffcd4f');
        for (let j = 0; j < 4; j++) {
          const x = 768 + s * (618 + j * 18);
          line('#ffefd0', x, 1080, x + s * 20, 1147, 6);
        }
        for (let j = 0; j < 3; j++) bolt(q, 768 + s * (130 + j * 248), 1233, 1.45, '#ffe3a6');
      }
      q.save();
      q.translate(768, 1115);
      q.transform(1, 0, -0.135, 1, 0, 0);
      text(q, 'K A N S A S   C I T Y', 0, 5, 101, '#752036', 798);
      text(q, 'K A N S A S   C I T Y', 0, 0, 101, '#fff0d1', 798);
      q.restore();
      // Perforated bench pads with piping, pressed foam and sewn team crests.
      for (let i = 0; i < 2; i++) {
        const y = 1024 + i * 208;
        gradient(1544, y, 256, 200, ['#68122b', '#d02a39', '#aa1227', '#710e23']);
        for (let x = 1558; x < 1793; x += 7)
          for (let k = 15; k < 190; k += 6) rect('#430b204f', x, y + k, 2, 2);
        seam(1555, y + 10, 234, 181, 13);
        for (const x of [1581, 1764]) {
          line('#791126', x, y + 25, x, y + 177, 4);
          line('#ee6275', x + 4, y + 25, x + 4, y + 177, 1);
        }
        if (!i) {
          rect('#791126', 1633, y + 38, 78, 63);
          bolt(q, 1674, y + 69, 2.09, '#ffcd58');
          for (let x = 1641; x < 1712; x += 8) rect('#edb554', x, y + 95, 3, 2);
        }
      }
      // Flight case skins, showing the recessed hinge, labels and rubber edge.
      for (let i = 0; i < 3; i++) {
        const x = i * 512;
        gradient(x, 1280, 512, 256, ['#0b101e', '#34445a', '#1e2839', '#0b1423']);
        for (let j = 0; j < 1700; j++)
          rect('#a9d1f222', x + Math.floor(grain() * 508), 1280 + Math.floor(grain() * 255), 3, 1);
        for (const u of [12, 486]) {
          rect('#73819b', x + u, 1286, 12, 244);
          for (let y = 1300; y < 1530; y += 51) circle('#dfe6ee', x + u + 6, y, 3.8);
        }
        if (i === 1) {
          seam(x + 32, 1295, 448, 225, 12);
          for (let k = 0; k < 6; k++)
            gradient(x + 57 + k * 70, 1319, 21, 177, ['#526281', '#394c64', '#122034']);
          continue;
        }
        for (let j = 0; j < 5; j++) rect('#0a0f1c', x + 181, 1312 + j * 14, 150, 7);
        rect('#09131d', x + 188, 1404, 136, 59);
        gradient(x + 199, 1422, 114, 19, ['#e0e6ec', '#909fb7', '#394a5f']);
        rect(i ? '#aa1831' : '#eee0c4', x + 343, 1474, 107, 38);
        text(q, i ? 'AV • 02' : 'KIT • 01', x + 397, 1494, 26, i ? '#fff5d4' : '#111829', 89);
      }
    }),
  );
}
function inset(g, mat, x, y, z, w, h, u, v, du, dv) {
  const geo = new T.PlaneGeometry(w, h),
    uv = geo.attributes.uv;
  for (let i = 0; i < 4; i++)
    uv.setXY(
      i,
      (u + 1 + uv.getX(i) * (du - 2)) / 2048,
      1 - (v + 1 + (1 - uv.getY(i)) * (dv - 2)) / atlasHeight,
    );
  const face = mesh(g, geo, mat, x, y, z);
  face.rotation.y = -pi / 2;
  return face;
}

function seating(audience, rand) {
  const tex = canvas(1536, 384, (q, w, h) => {
    q.fillStyle = '#7b132a';
    q.fillRect(0, 0, w, h);
    if (audience.naturalWidth) {
      q.drawImage(audience, 0, 0, w, h);
      const img = q.getImageData(0, 0, w, h),
        p = img.data;
      for (let j = 0; j < p.length; j += 4) {
        const b = p[j + 2];
        p[j] = p[j] * 0.94 + b * 0.49;
        p[j + 1] *= 0.78;
        p[j + 2] = b * 0.42;
      }
      q.putImageData(img, 0, 0);
    } else
      for (let j = 0; j < 6000; j++) {
        q.fillStyle = ['#e32e31', '#fcba1d', '#540728', '#faf2f0'][j % 4];
        q.fillRect(rand() * w, rand() * h, 9, 10);
      }
    for (let x of [364, 1132]) {
      q.fillStyle = '#283452';
      q.fillRect(x - 25, 0, 50, h);
      for (let y = 0; y < h; y += 10) {
        q.fillStyle = '#a9a0b0';
        q.fillRect(x - 23, y, 46, 3);
        if (y % 30 === 0) {
          q.fillStyle = '#ffdf87';
          q.fillRect(x - 23, y, 6, 6);
        }
      }
      q.fillStyle = '#dde9fa';
      q.fillRect(x - 2, 0, 4, h);
      q.fillStyle = '#091427';
      q.fillRect(x - 48, 266, 96, 118);
      q.fillStyle = '#ce1c30';
      q.fillRect(x - 48, 266, 96, 22);
      text(q, String(x === 364 ? 106 : 107), x, 277, 18, 'white');
    }
  });
  return flat(tex);
}
function sky(scene, rand) {
  const map = canvas(2048, 512, (q, w, h) => {
    for (let i = 0; i < 1100; i++) {
      q.fillStyle = 'rgba(255,255,255,' + rand() * 0.8 + ')';
      q.fillRect(rand() * w, rand() * h, 1.6, 1.6);
    }
    for (let j = 0; j < 24; j++) {
      const x = rand() * w,
        y = 90 + rand() * 320;
      for (let i = 0; i < 45; i++) {
        q.fillStyle = 'rgba(255,236,229,.042)';
        q.beginPath();
        q.ellipse(x + rand() * 360, y + rand() * 13, rand() * 88, rand() * 12, 0, 0, pi * 2);
        q.fill();
      }
    }
  });
  const a = new T.Color(),
    b = new T.Color(),
    drift = { value: 0 };
  const mat = flat(map, { fog: false });
  mat.onBeforeCompile = (s) => {
    s.uniforms.zen = { value: a };
    s.uniforms.band = { value: b };
    s.uniforms.drift = drift;
    s.fragmentShader =
      'uniform vec3 zen,band;uniform float drift;\n' +
      s.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
   vec2 p=vec2(vMapUv.x,2.*vMapUv.y);
   vec3 base=mix(band,zen,smoothstep(.19,.66,p.y));
   base=mix(base,.30*zen,smoothstep(.75,1.62,p.y));
   vec2 ds=vec2((p.x-.584)*4.0,p.y-.379);
   float sun=.66*exp(-12.*length(ds))+.72*(1.-smoothstep(.033,.037,length(ds)));
   vec4 cloud=texture2D(map,vec2(p.x+.15*sin(drift),p.y));
   cloud.a*=1.-smoothstep(.88,1.,p.y);
   diffuseColor.rgb=mix(base,cloud.rgb,cloud.a*.43)+vec3(1.,.79,.48)*sun;
   diffuseColor.a=1.;`,
      );
  };
  mat.customProgramCacheKey = () => 'rush-stadium-sky';
  panel(scene, mat, 252, 126, 0, 63, -104);
  const palettes = [
    ['#1e64d1', '#ffce98', '#738fc4', '#fffffa'],
    ['#572586', '#ff7446', '#a47289', '#f7ebe9'],
    ['#071b53', '#347bce', '#334c8d', '#d7ebff'],
    ['#130b37', '#753b74', '#4b3969', '#f7e2ff'],
  ].map((p) => p.map((c) => new T.Color(c)));
  return (d, grass, time) => {
    drift.value = time * 0.013;
    const i = Math.floor(d / 250),
      f = Math.min(1, (d % 250) / 45);
    const next = palettes[i % 4],
      prev = palettes[Math.max(0, i - 1) % 4];
    const t = f * f * (3 - 2 * f);
    a.copy(prev[0]).lerp(next[0], t);
    b.copy(prev[1]).lerp(next[1], t);
    scene.background?.copy(a).multiplyScalar(0.3);
    scene.fog?.color.copy(prev[2]).lerp(next[2], t);
    grass.color.copy(prev[3]).lerp(next[3], t);
  };
}

// Broadcast rig, hydration station and team benches stay outside the run.
function sideline(s, shadow, m) {
  const z = -8;
  box(s, navy, 0.8, 0.2, 1, 6.6, 0.12, z);
  for (const dz of [-0.5, 0.5]) bar(s, '#526383', 0.055, [6.6, 1.2, z], [6.6, 0.15, z + dz]);
  box(s, navy, 0.87, 0.48, 0.66, 6.6, 1.44, z);
  cyl(s, '#27314c', 0.135, 0.22, 0.47, 5.99, 1.48, z).rotation.z = pi / 2;
  cyl(s, '!#61c0ed', 0.12, 0.12, 0.04, 5.74, 1.48, z).rotation.z = pi / 2;
  box(s, red, 0.2, 0.09, 0.11, 6.48, 1.72, z);
  box(s, '#1d3554', 0.26, 0.25, 0.39, 6.97, 1.61, z);
  box(s, '!#89d5ff', 0.02, 0.16, 0.3, 7.11, 1.61, z);
  for (const dz of [-1, 1]) {
    bar(s, navy, 0.035, [6.86, 1.35, z + dz * 0.21], [7.23, 1.09, z + dz * 0.38]);
    box(s, '#182437', 0.44, 0.19, 0.28, 6.56, 1.44, z + dz * 0.39);
  }
  shade(s, shadow, 2.4, 2, 6.5, z);
  box(s, navy, 0.61, 0.15, 5, 6.85, 0.47, 4);
  box(s, '#ad1c3a', 0.057, 0.071, 5, 6.55, 0.492, 4);
  box(s, '#abbac8', 0.08, 0.605, 5, 7.157, 0.78, 4).rotation.z = -0.108;
  box(s, '#e6ac4e', 0.13, 0.054, 5, 7.19, 1.08, 4);
  for (let j = 0; j < 7; j++) {
    const pos = 1.9 + j * 0.7;
    box(s, '#9b1631', 0.546, 0.098, 0.666, 6.851, 0.59, pos);
    inset(s, m.atlas, 6.851, 0.642, pos, 0.66, 0.528, 1544, 1232, 256, 200).rotation.set(
      -pi / 2,
      -pi / 2,
      0,
      'YXZ',
    );
    const pad = group(s, 7.076, 0.842, pos);
    pad.rotation.z = -0.108;
    box(pad, '#94112a', 0.111, 0.459, 0.666, 0, 0, 0);
    inset(pad, m.atlas, -0.058, 0, 0, 0.659, 0.453, 1544, 1024, 256, 200);
    box(s, '#ac3540', 0.031, 0.052, 0.655, 6.574, 0.614, pos);
    box(s, '#eeab65', 0.012, 0.012, 0.617, 6.556, 0.623, pos);
  }
  for (const dz of [1.57, 4, 6.43]) {
    box(s, '#53637d', 0.412, 0.065, 0.107, 6.86, 0.064, dz);
    bar(s, '#afbac8', 0.038, [6.7, 0.064, dz], [6.978, 0.425, dz]);
    bar(s, '#afbac8', 0.038, [7.055, 0.064, dz], [6.689, 0.425, dz]);
  }
  // A folded warm-up towel and a carrier of capped sports bottles.
  box(s, '#eee6d9', 0.497, 0.044, 0.326, 6.807, 0.667, 2.68);
  box(s, '#eee6d9', 0.045, 0.32, 0.329, 6.541, 0.529, 2.68);
  for (const sign of both) box(s, red, 0.05, 0.016, 0.331, 6.541, 0.415 + 0.017 * sign, 2.68);
  box(s, navy, 0.35, 0.116, 0.69, 6.211, 0.091, 5.19);
  for (let j = 0; j < 3; j++) {
    const pos = 4.977 + j * 0.212;
    cyl(s, j === 1 ? '#d8e8d9' : '#399489', 0.079, 0.079, 0.209, 6.206, 0.248, pos, 8);
    cyl(s, '#ff8535', 0.054, 0.071, 0.047, 6.206, 0.375, pos, 8);
  }
  for (const dz of [7.5, 8.32]) {
    cyl(s, '#e85419', 0.339, 0.325, 0.73, 6.85, 0.395, dz, 12);
    cyl(s, '#abc0c7', 0.342, 0.331, 0.053, 6.85, 0.056, dz, 12);
    cyl(s, '#ff8b37', 0.351, 0.349, 0.046, 6.85, 0.705, dz, 12);
    cyl(s, '#fff6dd', 0.349, 0.369, 0.102, 6.85, 0.81, dz, 12);
    box(s, navy, 0.14, 0.066, 0.066, 6.48, 0.233, dz);
    box(s, '#eee4d2', 0.042, 0.105, 0.046, 6.437, 0.264, dz);
    box(s, '#fff5d3', 0.021, 0.152, 0.211, 6.53, 0.497, dz);
    box(s, red, 0.021, 0.039, 0.143, 6.515, 0.497, dz);
    for (const t of [-0.14, 0.14]) cyl(s, '#b5e4dd', 0.048, 0.069, 0.179, 6.82, 0.952, dz + t, 8);
  }
  shade(s, shadow, 2.2, 10, 6.7, 5);
  for (const dz of [-11, 1, 12]) {
    box(s, navy, 0.14, 0.45, 0.78, 6.38, 0.24, dz);
    box(s, '!#ff642a', 0.16, 0.08, 0.78, 6.38, 0.49, dz);
  }
}

function upperWall(g, m, kind) {
  const high = kind === 0 || kind === 2,
    x = high ? 17.51 : 13.02,
    y = high ? 14.98 : 8.11;
  const length = half / 2;
  // A continuous catwalk joins the stepped blocks. The glazed press bays
  // alternate with open sections carrying the colour guard.
  box(g, '#1c2e4c', 1.94, 0.32, length, x + 0.27, y, 0);
  box(g, '#d8ccad', 0.13, 0.071, length, x - 0.69, y + 0.1, 0);
  if (kind === 1 || kind === 2) {
    const w = kind === 1 ? 17.22 : 26.7;
    box(g, navy, 2.08, 2.47, w, x + 1.12, y + 1.36, 0);
    inset(g, m.atlas, x + 0.059, y + 1.39, 0, w - 0.06, 2.41, 0, 0, 2048, 320);
    for (let j = 0; j <= 8; j++) {
      const z = ((j - 4) * w) / 8;
      box(g, '#233953', 0.19, 2.56, 0.112, x - 0.021, y + 1.39, z);
      if (j % 2 === 0) bar(g, '#66778d', 0.048, [x - 0.12, y + 1.91, z], [x - 0.82, y + 2.57, z]);
    }
    box(g, '#182942', 3.38, 0.21, w + 0.35, x + 0.54, y + 2.68, 0);
    box(g, '!#ffd99e', 0.054, 0.067, w + 0.25, x - 1.17, y + 2.62, 0);
    box(g, '#732537', 0.11, 0.162, w + 0.25, x - 1.12, y + 2.74, 0);
    for (const side of both) {
      box(g, '#39485e', 1.24, 0.87, 1.83, x + 1.34, y + 3.08, side * (w / 2 - 2.3));
      inset(g, m.atlas, x + 0.69, y + 3.16, side * (w / 2 - 2.3), 1.71, 0.63, 256, 320, 256, 192);
    }
  } else {
    // Open upper trusses carrying silk standards on pivoting poles.
    for (const h of [0.23, 1.22]) box(g, '#4c637f', 0.091, 0.086, length, x, y + h, 0);
    for (let i = -7; i < 7; i++) {
      const z = i * 2;
      bar(g, '#3c526c', 0.043, [x, y + (i % 2 ? 0.24 : 1.21), z], [x, y + (i % 2 ? 1.21 : 0.24), z + 2]);
      if (i % 2) continue;
      cyl(g, '#93a3bd', 0.029, 0.052, 3.24, x - 0.14, y + 1.62, z, 7);
      mesh(g, new T.PlaneGeometry(1.95, 1.21, 10, 3), m.flag, x - 0.14, y + 2.55, z + 0.98).rotation.y =
        -pi / 2;
    }
  }
  for (const s of both) {
    // Division pennants hang from the leading edge, clear of the row seats.
    const z = 12.72 * s;
    const px = x - 0.96;
    bar(g, '#929fb0', 0.047, [px, y + 0.18, z - 0.68], [px, y + 0.18, z + 0.68]);
    inset(g, m.atlas, px - 0.026, y - 0.74, z, 1.04, 1.88, 1024 + kind * 256, 512, 256, 512);
  }
}

function sidelineKit(g, m, kind) {
  for (const sign of both) {
    const z = sign * 13.2;
    inset(g, m.atlas, 7.646, 0.69, z, 1.35, 1.03, kind * 512 + (sign < 0 ? 256 : 0), 320, 256, 192);
    box(g, navy, 0.16, 1.32, 0.079, 7.625, 0.67, z - 0.72 * sign);
    box(g, '#a4acb2', 0.029, 1.091, 0.032, 7.54, 0.711, z - 0.72 * sign);
    // Draped supporters' scarves and kit hung over the lower bowl railing.
    const cloth = group(g, 7.578, 1.467, sign * (3.59 + kind * 1.77));
    cloth.rotation.x = sign * 0.063;
    const base = [red, navy, '#e4a623', '#811636'][kind];
    for (const pos of both) {
      box(cloth, base, 0.039, 0.66, 0.216, 0, -0.027, pos * 0.55);
      for (let j = 0; j < 4; j++)
        box(cloth, j % 2 ? white : gold, 0.05, 0.034, 0.218, 0, -0.181 - 0.05 * j, pos * 0.55);
      box(cloth, base, 0.32, 0.045, 0.216, 0.14, 0.308, pos * 0.55);
    }
    inset(cloth, m.atlas, -0.014, -0.064, 0, 0.826, 1.24, 1024 + kind * 256, 512, 256, 512);
    box(cloth, '#c3bda9', 0.28, 0.055, 0.826, 0.12, 0.547, 0);
  }
  if (kind === 3) {
    // Measuring poles at each end of a ten-yard chain.
    for (const s of both) {
      const z = s * 5 * yard;
      box(g, navy, 0.45, 0.093, 0.47, 6.08, 0.069, z);
      cyl(g, '#ff5b0a', 0.051, 0.065, 2.12, 6.08, 1.096, z, 8);
      for (let j = 0; j < 3; j++) cyl(g, navy, 0.062, 0.063, 0.14, 6.08, 1.14 + j * 0.32, z, 8);
      for (const [r, c] of [
        [0.31, '#f7480d'],
        [0.228, navy],
        [0.097, '!#ff7522'],
      ]) {
        cyl(g, c, r, r, 0.23 - 0.32 * r, 6.08, 2.18, z, 18).rotation.x = pi / 2;
      }
    }
    for (let i = -16; i < 16; i++) {
      const link = (n) => [6.08, 0.055 + 0.0005 * n * n, n * 0.32];
      bar(g, i % 2 ? '#d7ae51' : '#875b2a', 0.014, link(i), link(i + 1));
      box(g, '!#f8d477', 0.038, 0.047, 0.057, ...link(i));
    }
  }
  if (kind === 2) {
    // The central play diagram sits above a rolling mixing console.
    inset(g, m.atlas, 5.85, 3.82, 0, 2.35, 1.22, 0, 512, 1024, 512);
    box(g, '#222d42', 1.1, 0.99, 2.59, 6.72, 0.65, 0);
    box(g, '#728096', 1.17, 0.067, 2.63, 6.72, 1.146, 0);
    for (const s of both) {
      inset(g, m.atlas, 6.168, 0.648, s * 0.643, 1.254, 0.921, 1024, 1280, 512, 256);
      inset(g, m.atlas, 6.72, 0.648, s * 1.299, 1.05, 0.924, 256, 320, 256, 192).rotation.y = s < 0 ? pi : 0;
      box(g, '#8594a6', 0.075, 0.89, 0.065, 6.169, 0.656, s * 1.28);
      for (const z of [-1.03, 1.03])
        cyl(g, navy, 0.151, 0.151, 0.09, 6.72 + s * 0.442, 0.154, z, 8).rotation.z = pi / 2;
      box(g, navy, 0.16, 0.65, 1.18, 6.92, 1.54, s * 0.643);
      inset(g, m.atlas, 6.821, 1.54, s * 0.643, 1.09, 0.55, 0, 512, 1024, 512);
      for (let i = 0; i < 5; i++)
        box(g, i % 2 ? '!#5be3bb' : '#5a7087', 0.28, 0.024, 0.086, 6.4, 1.199, s * (0.19 + 0.19 * i));
    }
  }
  if (kind === 1) {
    // Folding sideline treatment table with towels and an ice chest.
    for (const z of [-8, -10]) {
      for (const s of both) bar(g, '#9fa6b5', 0.044, [6.67 + 0.38 * s, 0.05, z], [6.67 - 0.38 * s, 0.85, z]);
    }
    box(g, '#11172c', 1, 0.12, 2.64, 6.67, 0.891, -9);
    box(g, '#bb2738', 1.02, 0.144, 2.69, 6.67, 1, -9, 0.061);
    box(g, '#f4e6ce', 0.877, 0.093, 0.53, 6.669, 1.114, -9.76);
    box(g, '#0e5d84', 0.891, 0.649, 1.03, 6.78, 0.345, -6.61);
    box(g, '#ede7e1', 0.936, 0.12, 1.084, 6.78, 0.708, -6.61);
    box(g, '#bfccd5', 0.083, 0.127, 0.36, 6.309, 0.589, -6.61);
  }
}
function deck(s, m, kind) {
  const open = kind === 1 || kind === 3,
    suite = kind === 1 || kind === 2;
  const span = half / 2;
  box(s, navy, 0.42, 1.31, span, 7.91, 0.64, 0);
  panel(s, m.low, span, 1.12, 7.68, 0.67, 0).rotation.y = -pi / 2;
  box(s, '#812338', 0.34, 0.1, span, 7.82, 1.3, 0);
  for (let i = 0; i < (open ? 1 : 2); i++) {
    const x = 7.95 + 4.55 * i,
      y = 1.3 + i * 6.85;
    for (let row = 0; row < 10; row++) {
      const u = x + row * 0.475,
        v = y + row * 0.532;
      // Seats and animated spectators stand on these risers. The middle
      // 1.30 m of each section is a concrete aisle with half steps.
      box(s, '#29334a', 0.475, 0.56, span, u + 0.2375, v - 0.28, 0);
      for (const sign of [-1, 1]) {
        box(s, '#7e1e33', 0.15, 0.42, span * 0.5 - 0.65, u + 0.375, v + 0.21, sign * (span * 0.25 + 0.325));
        box(s, '#ac3442', 0.31, 0.1, span * 0.5 - 0.65, u + 0.23, v + 0.09, sign * (span * 0.25 + 0.325));
      }
      box(s, '#616b82', 0.242, 0.27, 1.24, u + 0.355, v + 0.134, 0);
      box(s, '!#d2ac67', 0.06, 0.042, 0.66, u + 0.24, v + 0.264, 0);
      if (row % 3 === 0) box(s, '#afbac9', 0.039, 0.82, 0.04, u + 0.23, v + 0.41, 0);
    }
    bar(s, '#ccd5de', 0.037, [x + 0.19, y + 0.78, 0], [x + 4.55, y + 5.66, 0]);
    for (let j = -7; j <= 7; j++) box(s, '#555f74', 0.06, 0.79, 0.06, x - 0.08, y + 0.32, j * 1.988);
    for (const h of [0.28, 0.68]) box(s, '#9aa3b5', 0.055, 0.045, span, x - 0.08, y + h, 0);
    box(s, navy, 1.7, 1.61, span, x + 5.67, y + 6.02, 0);
    panel(s, m.high, span, 0.95, x + 4.79, y + 6.18, 0).rotation.y = -pi / 2;
    box(s, '!#adcee2', 0.08, 0.049, span, x + 4.79, y + 5.56, 0);
    box(s, '!#ffc063', 0.08, 0.046, span, x + 4.79, y + 6.71, 0);
    if (i === 0 && !open)
      for (let z = -13; z <= 13; z += 2) {
        box(s, '#475872', 0.32, 0.18, 0.12, x + 4.68, y + 5.48, z);
        box(s, '!#fff2db', 0.08, 0.09, 0.16, x + 4.48, y + 5.45, z);
      }
  }
  for (let z of open ? [0] : [-8, 8]) {
    const tower = group(s, open ? 12.5 : 17.1, (open ? 9.95 : 16.55) + (suite ? 2.65 : 0), z);
    tower.rotation.z = 0.55;
    box(tower, navy, 0.38, 1.16, 6.54, 0, 0, 0);
    for (let k = -6; k <= 6; k++)
      for (let j of [-0.22, 0.22]) box(tower, white, 0.1, 0.35, 0.37, -0.21, j, k * 0.48);
    panel(tower, m.light, 10, 3, -0.48, 0, 0).rotation.y = -pi / 2;
    for (const end of [-1, 1]) {
      const { x, y } = tower.position;
      const support = y - (suite ? 1.95 : 2.14);
      bar(s, '#53627d', 0.094, [x, y, z + end * 2.4], [x + 0.58, support, z + end * 2.4]);
      bar(s, '#53627d', 0.063, [x, y, z], [x + 0.58, support, z + end * 2.4]);
    }
  }
}
function scoreboard(scene, fans, light) {
  const end = group(scene, 0, -1.2, -85);
  for (let i = -1; i <= 1; i++) panel(end, fans, 32, 8, i * 32, 4, 0);
  const board = flat(
    canvas(1024, 128, (q, w, h) => {
      q.fillStyle = '#1e1428';
      q.fillRect(0, 0, w, h);
      const center = q.createLinearGradient(0, 0, 0, h);
      center.addColorStop(0, '#6b192f');
      center.addColorStop(0.27, '#c82745');
      center.addColorStop(0.65, '#ad1236');
      center.addColorStop(1, '#51122d');
      q.fillStyle = center;
      q.fillRect(0, 7, w, 114);
      for (let i = 0; i < 2; i++)
        for (let j = 0; j < 6; j++) {
          q.fillStyle = j % 2 ? '#e79937' : '#fae2ba';
          q.fillRect(i * 837 + j * 32, 14, 15, 100);
        }
      text(q, 'K A N S A S   C I T Y', 512, 65, 86, '#ffedc8', 576);
      q.fillStyle = '#27213e47';
      for (let y = 0; y < h; y += 4) q.fillRect(0, y, w, 1);
    }),
    { fog: false },
  );
  panel(end, board, 19.2, 2.43, 0, 9.46, 0.53);
  box(end, navy, 20.5, 3.02, 0.46, 0, 9.46, 0.16);
  const dark = flat(
    canvas(2, 2, (q) => {
      q.fillStyle = '#273451';
      q.fillRect(0, 0, 2, 2);
    }),
    { fog: false },
  );
  for (const y of [8.1, 10.85]) box(end, dark, 20.4, 0.24, 0.52, 0, y, 0.415);
  box(end, dark, 20.8, 0.18, 0.36, 0, 11.69, 0.09);
  for (let i = -10; i < 10; i++)
    bar(end, dark, 0.066, [i, i % 2 ? 10.9 : 11.69, 0.09], [i + 1, i % 2 ? 11.69 : 10.9, 0.09]);
  for (const sign of [-1, 1]) {
    const x = 12.55 * sign;
    box(end, dark, 0.4, 3.93, 0.55, sign * 9.95, 9.7, 0.4);
    box(end, dark, 4.8, 1.45, 0.4, x, 10.2, 0.38);
    box(end, dark, 0.27, 3.9, 0.3, x, 9.1, 0.35);
    for (const j of [-1, 1]) bar(end, dark, 0.086, [x + j * 2, 9.69, 0.38], [x, 7.6, 0.38]);
    for (let j = -4; j <= 4; j++)
      for (const y of [-0.26, 0.26]) box(end, white, 0.36, 0.41, 0.19, x + j * 0.48, 10.2 + y, 0.69);
    panel(end, light, 7, 3.45, x, 10.2, 1);
  }
  batch(end);
}

// All flags share one shader. The attached edge stays still. The wave travels
// toward the free edge, and a slower vertical fold breaks up the silhouette.
function pennant(time, kind) {
  const mat = flat(
    canvas(576, 336, (q) => {
      q.scale(1.5, 1.5);
      q.fillStyle = [red, '#df9c20', navy, '#ac1538'][kind];
      q.fillRect(0, 0, 384, 224);
      q.fillStyle = ['#ffcf30', '#c51735', '#de3b47', '#ffcf30'][kind];
      q.fillRect(0, 8, 384, 10);
      q.fillRect(0, 206, 384, 10);
      q.fillStyle = kind === 3 ? '#f5bf4b' : '#fff3cc';
      if (kind === 3) {
        q.beginPath();
        q.moveTo(192, 34);
        q.lineTo(276, 114);
        q.lineTo(192, 191);
        q.lineTo(108, 114);
        q.fill();
        bolt(q, 195, 111, 5.1, '#971937');
      } else if (kind === 0) {
        q.transform(1, 0, -0.18, 1, 0, 0);
        bolt(q, 220, 111, 6, '#ffdf73');
      } else {
        for (let x = 0; x < 3; x++) q.fillRect(32 + x * 12, 21, 6, 182);
        bolt(q, 218, 110, 6, kind === 1 ? '#942234' : '#ffd777');
      }
      q.setTransform(1.5, 0, 0, 1.5, 0, 0);
      for (let y = 1; y < 224; y += 2) {
        q.fillStyle = '#36162015';
        q.fillRect(0, y, 384, 0.77);
      }
      for (let x = 3; x < 384; x += 3) {
        q.fillStyle = '#fff6e314';
        q.fillRect(x, 0, 0.85, 224);
      }
      q.strokeStyle = '#ffec9b9c';
      q.lineWidth = 1.2;
      q.setLineDash([5, 3]);
      q.strokeRect(5, 5, 374, 214);
      q.fillStyle = '#230e2477';
      q.fillRect(0, 0, 12, 224);
      q.fillStyle = '#efdda7';
      q.fillRect(3, 0, 3, 224);
    }),
    { side: T.DoubleSide },
  );
  mat.onBeforeCompile = (s) => {
    s.uniforms.wind = time;
    s.vertexShader =
      'uniform float wind; varying float folds;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
   float travel = wind*5. - uv.x*7. + position.z*0.35 + position.x;
   transformed.x+=uv.x*(.42*sin(travel)+.13*sin(2.2*travel+uv.y*2.));
   transformed.y+=uv.x*(.14*cos(travel+uv.y)-.16*uv.x);
   folds=.86+.23*cos(travel)+.13*sin(2.2*travel+uv.y*2.);
  `,
      );
    s.fragmentShader =
      'varying float folds;\n' +
      s.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
   diffuseColor.rgb*=folds;
   diffuseColor.rgb+=vec3(.078,.043,.016)*smoothstep(.95,1.16,folds);`,
      );
  };
  mat.customProgramCacheKey = () => 'field-pennants';
  return mat;
}

function kitCase(g, m, z) {
  const tray = group(g, 6.69, 0, z);
  box(tray, navy, 0.97, 0.664, 1.64, 0, 0.417, 0);
  box(tray, '#58657a', 1, 0.132, 1.68, 0, 0.795, 0);
  box(tray, '#9baeb9', 1.02, 0.045, 1.69, 0, 0.727, 0);
  inset(tray, m.atlas, -0.488, 0.406, 0, 1.595, 0.576, 0, 1280, 512, 256);
  inset(tray, m.atlas, 0, 0.866, 0, 1.62, 0.92, 512, 1280, 512, 256).rotation.set(-pi / 2, -pi / 2, 0, 'YXZ');
  for (const sign of both) {
    inset(tray, m.atlas, 0, 0.407, sign * 0.824, 0.884, 0.581, 0, 1280, 512, 256).rotation.y =
      sign < 0 ? pi : 0;
    box(tray, '#a7bacc', 0.039, 0.165, 0.118, -0.516, 0.677, sign * 0.53);
    box(tray, navy, 0.014, 0.057, 0.076, -0.544, 0.687, sign * 0.53);
    for (const side of both) {
      box(tray, '#8194ab', 0.072, 0.098, 0.092, side * 0.474, 0.126, sign * 0.78);
      box(tray, '#c9c7c4', 0.079, 0.089, 0.098, side * 0.469, 0.815, sign * 0.79);
      cyl(tray, '#151b2a', 0.087, 0.087, 0.09, side * 0.401, 0.098, sign * 0.657, 8).rotation.z = pi / 2;
    }
  }
}

function teamTent(g, m, shadow) {
  for (const z of [-4, 4]) {
    for (const x of [5.95, 7.24]) {
      cyl(g, '#bacad4', 0.039, 0.045, 2.361, x, 1.21, z, 8);
      cyl(g, navy, 0.092, 0.104, 0.072, x, 0.042, z, 8);
      cyl(g, '#334861', 0.055, 0.057, 0.117, x, 1.366, z, 8);
      box(g, navy, 0.121, 0.139, 0.148, x, 2.219, z);
      const brace = z > 0 ? -1 : 1;
      bar(g, '#8ca0b0', 0.023, [x, 1.853, z], [x, 2.307, z + brace * 0.6]);
    }
    for (const sign of both) bar(g, '#93a7be', 0.029, [6.6 + sign * 0.65, 2.131, z], [6.65, 2.907, z]);
    kitCase(g, m, z * 0.65);
  }
  for (const s of both) {
    // The outer slope and stitched hem meet at the piping. Leave a solid
    // underside under both prints so the canopy casts a continuous shadow.
    box(g, '#90122d', 0.98, 0.082, 9, 6.65 + 0.43 * s, 2.82, 0).rotation.z = -0.48 * s;
    inset(g, m.atlas, 6.65 + 0.452 * s, 2.861, 0, 8.975, 0.968, 0, 1024, 1536, 174).rotation.set(
      0.48 - pi / 2,
      (s * pi) / 2,
      0,
      'YXZ',
    );
    box(g, '#94162d', 0.075, 0.34, 9, 6.65 + 0.85 * s, 2.45, 0);
    inset(g, m.atlas, 6.65 + 0.893 * s, 2.45, 0, 8.97, 0.337, 0, 1200, 1536, 72).rotation.y = (s * pi) / 2;
    box(g, '#f8bd53', 0.093, 0.029, 9, 6.65 + 0.85 * s, 2.278, 0);
    box(g, '#a8213b', 0.076, 0.037, 9, 6.65 + 0.87 * s, 2.632, 0);
    const end = group(g, 6.65, 2.45, s * 4.484);
    if (s < 0) end.rotation.y = pi;
    const triangle = new T.BufferGeometry();
    triangle.setAttribute(
      'position',
      new T.Float32BufferAttribute([-0.866, 0.151, 0, 0.866, 0.151, 0, 0, 0.615, 0], 3),
    );
    triangle.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
    triangle.computeVertexNormals();
    mesh(end, triangle, '#b52137');
    box(end, '#971529', 1.76, 0.342, 0.052, 0, 0, 0);
    box(end, '#ffbe46', 1.76, 0.035, 0.061, 0, -0.163, 0);
    for (const side of both) {
      bar(end, '#efb467', 0.017, [side * 0.866, 0.158, 0.019], [0, 0.614, 0.019]);
      box(end, '#f4e5be', 0.075, 0.228, 0.031, side * 0.051, 0, 0.035).rotation.z = side * 0.381;
    }
  }
  box(g, '#ffb453', 0.042, 0.033, 9.027, 6.65, 3.073, 0);
  shade(g, shadow, 4.25, 12, 6.15, 0);
}

// Four different sideline footprints. Build and merge each once, then share
// geometry and materials across the rotating pool of field segments.
function wing(m, shadow, kind) {
  const g = new T.Group();
  deck(g, m, kind);
  upperWall(g, m, kind);
  sidelineKit(g, m, kind);
  if (kind === 0) sideline(g, shadow, m);
  if (kind === 1) teamTent(g, m, shadow);
  if (kind === 2) {
    // Broadcast riser with a bolted truss and live ribbon
    for (const z of [-4, 4]) {
      box(g, navy, 1.35, 0.18, 1.45, 6.62, 0.12, z);
      for (const x of [6.17, 7.07]) box(g, '#495671', 0.11, 4.65, 0.13, x, 2.35, z);
      for (let j = 0; j < 5; j++) bar(g, '#abb4cf', 0.05, [6.17, j * 0.84, z], [7.07, (j + 1) * 0.84, z]);
    }
    box(g, navy, 0.3, 1.61, 10, 6.05, 3.8, 0);
    for (const side of both) panel(g, m.low, 3.61, 1.06, 5.88, 3.82, side * 3.094).rotation.y = -pi / 2;
    for (const y of [3.16, 4.44]) box(g, white, 0.32, 0.045, 10, 6.04, y, 0);
    shade(g, shadow, 2.2, 12, 6.5, 0);
  }
  const flags = kind === 3 ? [-11, -1, 9] : kind === 0 ? [11] : [];
  for (const z of flags) {
    const height = kind === 3 ? 5.65 : 4.78;
    cyl(g, '#b4cbe0', 0.04, 0.062, height, 6.49, height / 2, z, 7);
    box(g, navy, 0.37, 0.45, 0.37, 6.49, 0.225, z);
    box(g, gold, 0.38, 0.06, 0.38, 6.49, 0.48, z);
    mesh(g, new T.PlaneGeometry(2.04, 1.19, 12, 3), m.flag, 6.49, height - 0.71, z + 1.02).rotation.y =
      -pi / 2;
  }
  return batch(g);
}

function broadcast(scene) {
  const rig = group(scene);
  box(rig, navy, 0.72, 0.41, 1, 0, 0, 0, 0.07);
  box(rig, gold, 0.74, 0.1, 1.01, 0, 0.07, 0);
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      bar(rig, '#535e78', 0.07, [0, 0, 0], [x * 0.61, 0.18, z * 0.68]);
      cyl(rig, navy, 0.43, 0.43, 0.055, x * 0.61, 0.22, z * 0.68);
      box(rig, z > 0 ? '!#fb4534' : '!#5fffe5', 0.14, 0.07, 0.12, x * 0.61, 0.17, z * 0.99);
    }
  batch(rig);
  const lens = group(rig, 0, -0.34, 0);
  box(lens, navy, 0.45, 0.39, 0.59, 0, 0, 0);
  cyl(lens, '#3a435b', 0.18, 0.2, 0.32, 0, 0, 0.4).rotation.x = pi / 2;
  cyl(lens, '!#69dcff', 0.14, 0.14, 0.035, 0, 0, 0.57).rotation.x = pi / 2;
  batch(lens);
  const blimp = group(scene);
  const envelope = flat(
    canvas(768, 512, (q, w, h) => {
      const light = q.createLinearGradient(0, 0, w, 0);
      for (const [s, c] of [
        [0, '#9191a7'],
        [0.22, '#e7dbcd'],
        [0.48, '#fff4db'],
        [0.61, '#fbf3df'],
        [0.84, '#96728d'],
        [1, '#9191a7'],
      ])
        light.addColorStop(s, c);
      q.fillStyle = light;
      q.fillRect(0, 0, w, h);
      q.fillStyle = '#a71832';
      q.fillRect(0, 0, w, 152);
      q.fillRect(0, 414, w, 98);
      q.fillStyle = '#ffb642';
      q.fillRect(0, 137, w, 13);
      q.fillRect(0, 414, w, 11);
      for (let i = 0; i < w; i += 32) {
        q.fillStyle = '#93425635';
        q.fillRect(i, 0, 3, h);
        q.fillStyle = '#fff5e238';
        q.fillRect(i + 3, 0, 4, h);
      }
      q.fillStyle = '#c81639';
      q.fillRect(149, 143, 96, 290);
      q.translate(196, 258);
      q.rotate(-pi / 2);
      bolt(q, 0, 0, 3.7, '#ffdc65');
    }),
    { fog: false },
  );
  const hull = new T.SphereGeometry(1, 32, 22);
  hull.rotateZ(pi / 2);
  hull.scale(5.3, 1.84, 1.69);
  mesh(blimp, hull, envelope, 0, 0, 0);
  for (const s of both) {
    box(blimp, '#aa1936', 1.52, 1.22, 0.15, -4.4, 1.39 * s, 0).rotation.z = 0.41 * s;
    box(blimp, '#e9a448', 1.6, 0.13, 0.19, -4.55, 1.779 * s, 0).rotation.z = 0.41 * s;
    bar(blimp, navy, 0.044, [s * 0.62, -1.84, 0.28], [s * 0.92, -1.33, 0.28]);
  }
  box(blimp, navy, 1.8, 0.54, 0.84, 0, -1.958, 0, 0.13);
  for (let j = -2; j <= 2; j++) box(blimp, '!#ffe3a2', 0.178, 0.134, 0.096, j * 0.264, -1.947, 0.421);
  batch(blimp);
  for (const part of blimp.children) part.material.fog = false;
  return (r) => {
    const seed = r.visualSeed | 0,
      t = r.t,
      side = seed & 1 ? -1 : 1;
    const p = t * 0.81 + (seed & 15);
    rig.position.set(side * (6.1 + 0.46 * cos(p)), 6.99 + 0.48 * sin(p * 1.3), -14 + 7.5 * sin(p * 0.68));
    rig.rotation.set(0.13 * cos(p * 0.68), 0.09 * sin(p), 0.15 * sin(p * 1.3));
    lens.rotation.y = Math.atan2(r.x - rig.position.x, -rig.position.z) - rig.rotation.y;
    lens.rotation.x = 0.2 + 0.12 * sin(p * 0.68);
    const drift = t * 0.21 + (seed & 255);
    blimp.position.set(-side * (17 + 3.8 * sin(drift)), 17.28 + 0.55 * sin(t * 0.49), -77 + 7 * cos(drift));
    blimp.rotation.set(0, 0.14 * sin(drift), 0.037 * sin(t * 0.68));
  };
}
// A fixed distant silhouette behind the end-zone board. Windows pick up
// the evening light, while the stadium and seats still travel past the lens.
function downtown(scene, rand) {
  const map = canvas(1536, 512, (q, w, h) => {
    for (let layer = 0; layer < 2; layer++) {
      for (let x = 0; x < w;) {
        const width = 45 + Math.floor(rand() * 70);
        const gap = Math.min(1, Math.abs((x + width * 0.5 - w * 0.5) / 310));
        const y = 221 + Math.floor(72 * rand() + layer * 44 - 104 * gap);
        const roof = q.createLinearGradient(x, y, x, 458);
        roof.addColorStop(0, layer ? '#887489' : '#b18c94');
        roof.addColorStop(1, '#493d64');
        q.fillStyle = roof;
        q.fillRect(x, y, width, h - y);
        q.fillRect(x + 6, y - 12, width * 0.62, 14);
        if (x % 2 === 0) q.fillRect(x + 13, y - 37, 3, 33);
        q.fillStyle = '#512e4b57';
        q.fillRect(x + width * 0.7, y, width * 0.3, h - y);
        for (let cx = x + 7; cx < x + 0.66 * width; cx += 9)
          for (let cy = y + 8; cy < h; cy += 12) {
            q.fillStyle = rand() < 0.26 ? '#ffd67f' : '#675783';
            q.fillRect(cx, cy, 5, 5);
          }
        x += width + 2;
      }
    }
    for (const [x, y] of [
      [473, 98],
      [1050, 55],
    ]) {
      const color = q.createLinearGradient(x, y, x, h);
      color.addColorStop(0, '#554875');
      color.addColorStop(1, '#b78f97');
      q.fillStyle = color;
      q.fillRect(x - 32, y + 47, 64, h);
      q.fillRect(x - 22, y + 22, 44, 27);
      q.fillRect(x - 12, y, 24, 23);
      q.fillRect(x - 2, y - 37, 4, 39);
      q.fillStyle = '#ffa47c';
      q.fillRect(x - 3, y - 40, 6, 7);
      for (let j = -3; j <= 3; j++) q.fillRect(x + j * 8 - 2, y + 52, 3, 127 - j * j * 7);
    }
  });
  const mat = flat(map, { fog: false, alphaTest: 0.44 });
  panel(scene, mat, 66, 19.2, 0, 12.38, -98);
  return mat;
}

function airshow(scene) {
  const fleet = group(scene),
    planes = group(fleet);
  const smoke = canvas(512, 64, (q, w, h) => {
    for (let x = 0; x < w; x++) {
      const v = x / w;
      q.fillStyle = 'rgba(255,255,255,' + 0.72 * v * v + ')';
      const thick = 8 + 19 * (1 - v) + 1.4 * cos(v * 57);
      q.fillRect(x, 32 - thick, 1, thick * 2);
    }
  });
  for (const i of [-1, 0, 1]) {
    const plane = group(planes, -Math.abs(i) * 3.32, 1.47 * i, i * 0.42);
    plane.rotation.x = 0.54 + i * 0.12;
    const tint = i === 0 ? '#f4ede3' : i === 1 ? '#ffb633' : '#da2344';
    orb(plane, tint, 1.86, 0.364, 0.381, 0, 0, 0);
    orb(plane, '#145075', 0.67, 0.32, 0.265, 0.24, 0.23, 0);
    cyl(plane, '#c7192f', 0.273, 0.29, 0.35, 1.49, 0, 0, 12).rotation.z = pi / 2;
    box(plane, tint, 1.18, 0.153, 4.82, 0.06, 0, 0, 0.073);
    box(plane, navy, 0.534, 0.114, 1.82, -1.44, 0.08, 0);
    box(plane, red, 0.55, 0.73, 0.11, -1.451, 0.35, 0).rotation.z = 0.46;
    for (const sign of both) box(plane, red, 1.16, 0.168, 0.4, 0.062, 0, sign * 2.1);
    const mat = flat(smoke, {
      color: tint,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      fog: false,
    });
    panel(fleet, mat, 18, 0.94, plane.position.x - 10.59, i * 1.47, plane.position.z);
  }
  batch(planes);
  for (const part of planes.children) part.material.fog = false;
  return (r) => {
    const u = ((r.distance % 250) - 155) / 93;
    fleet.visible = u > 0 && u < 1;
    if (!fleet.visible) return;
    const side = (Math.floor(r.distance / 250) + (r.visualSeed & 1)) % 2 ? 1 : -1;
    fleet.position.set(side * (-44 + 97 * u), 15.46 + 1.92 * sin(pi * u), -83);
    fleet.rotation.set(0, side > 0 ? 0 : pi, 0.072 * cos(pi * u), 'YXZ');
  };
}

// Two home-side attractions share fixed, off-course footprints. Both are
// evaluated from the field section and the game clock when a replay seeks.
function tunnel(scene, shadow) {
  const anchor = group(scene),
    gate = group(anchor);
  const arch = [
    [0, 0, -2.41],
    [0, 2.29, -2.41],
    [0, 3.15, -1.89],
    [0, 3.66, 0],
    [0, 3.15, 1.89],
    [0, 2.29, 2.41],
    [0, 0, 2.41],
  ];
  const outer = arch.map(([x, y, z]) => [x, y * 1.15, z * 1.15]);
  path(gate, '#c71638', 0.527, outer, 28);
  path(gate, '#fec02c', 0.362, arch, 28);
  path(
    gate,
    '!#fff6bd',
    0.076,
    arch.map(([x, y, z]) => [x - 0.353, y, z]),
    24,
  );
  box(gate, navy, 0.94, 0.156, 5.9, 0, 0.08, 0, 0.064);
  for (const s of both) {
    cyl(gate, '#193049', 0.748, 0.885, 0.52, 0, 0.269, s * 2.66, 12);
    cyl(gate, '#ffe9d1', 0.56, 0.58, 0.204, 0, 0.866, s * 2.801, 12);
    cyl(gate, '#ffaf21', 0.563, 0.576, 0.162, 0, 1.154, s * 2.827, 12);
    shade(gate, shadow, 2.5, 2.7, 0, s * 2.67);
  }
  // One continuous hand-painted skin, from pointed tip to pointed tip.
  const cover = canvas(768, 384, (q, w, h) => {
    const gr = q.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#741627');
    gr.addColorStop(0.32, '#ef6d32');
    gr.addColorStop(0.74, '#bf3922');
    gr.addColorStop(1, '#742236');
    q.fillStyle = gr;
    q.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 6)
      for (let x = (y % 12) * 0.5; x < w; x += 7) {
        q.fillStyle = '#59161e45';
        q.fillRect(x, y, 4, 4);
        q.fillStyle = '#fffeb742';
        q.fillRect(x, y + 1, 3, 1);
      }
    q.fillStyle = '#fff5da';
    for (const x of [107, 616]) q.fillRect(x, 0, 45, h);
    q.fillStyle = '#681427';
    for (let y = 0; y < h; y += 96) q.fillRect(0, y - 2, w, 4);
  });
  const ball = group(anchor, 0, 5.36, 0),
    body = new T.BufferGeometry();
  const verts = [],
    uv = [],
    idx = [];
  for (let i = 0; i <= 28; i++)
    for (let j = 0; j <= 24; j++) {
      const u = i / 28,
        x = 2 * u - 1,
        rad = 1.19 * Math.pow(1 - x * x, 0.72),
        a = (j * pi) / 12;
      verts.push(2.29 * x, rad * sin(a), rad * cos(a));
      uv.push(u, j / 24);
      if (i && j) {
        const k = i * 25 + j;
        idx.push(k - 26, k - 1, k, k - 26, k, k - 25);
      }
    }
  body.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
  body.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  body.setIndex(idx);
  body.computeVertexNormals();
  mesh(ball, body, new T.MeshPhongMaterial({ map: cover, shininess: 26, specular: 0x675451 }));
  const seam = [];
  for (let i = -4; i <= 4; i++) {
    const x = 0.172 * i,
      z = 1.192 * Math.pow(1 - (x / 2.29) ** 2, 0.72);
    seam.push([x, 0, z]);
    box(ball, '#fff7e1', 0.081, 0.372, 0.085, x, 0, z + 0.021, 0.035).rotation.y = 0.36 * x;
  }
  path(ball, '#fff5da', 0.042, seam, 12);
  batch(ball);
  batch(gate);
  return {
    anchor,
    place(side, time) {
      anchor.rotation.y = side < 0 ? pi : 0;
      ball.rotation.set(0, side < 0 ? pi + 0.84 : -0.84, side * (0.24 + 0.056 * sin(time * 2.16)), 'YXZ');
      ball.position.y = 5.37 + 0.057 * sin(2.4 * time);
    },
  };
}

function dancer(scene, shadow, wind) {
  const anchor = group(scene),
    base = group(anchor);
  cyl(base, navy, 0.516, 0.619, 0.65, 0, 0.327, 0, 16);
  cyl(base, '#ffce44', 0.534, 0.549, 0.112, 0, 0.576, 0, 16);
  for (let i = 0; i < 14; i++) {
    const a = (i * pi) / 7;
    box(base, '#5f7186', 0.118, 0.231, 0.173, 0.51 * cos(a), 0.269, 0.51 * sin(a)).rotation.y = -a;
  }
  shade(base, shadow, 1.97, 2.3);
  batch(base);
  const sock = group(anchor);
  // A segmented tube bends continuously from the blower up through
  // the face, with a later travelling ripple along either raised arm.
  mesh(sock, new T.CylinderGeometry(0.596, 0.459, 3.86, 18, 19), red, 0, 2.532, 0);
  for (const y of [1.03, 1.26, 3.46, 4.33]) {
    const radius = 0.478 + (y - 0.61) * 0.036;
    cyl(sock, y === 1.26 ? '#ffedcc' : '#ffca28', radius + 0.009, radius, 0.146, 0, y, 0, 18);
  }
  for (const s of both) {
    const arm = mesh(
      sock,
      new T.CylinderGeometry(0.184, 0.217, 1.82, 10, 12),
      '#e81e3c',
      s * 1.146,
      3.406,
      0,
    );
    arm.rotation.z = -s * 0.977;
    cyl(sock, '#ffbf23', 0.19, 0.201, 0.229, s * 1.807, 3.849, 0, 10).rotation.z = arm.rotation.z;
    orb(sock, '#fffdf7', s * 0.204, 3.965, 0.542, 0.157, 0.198, 0.08);
    orb(sock, navy, s * 0.194, 3.946, 0.615, 0.083, 0.134, 0.048);
    orb(sock, '#fffdf7', s * 0.194 - 0.023, 4.006, 0.65, 0.032, 0.041, 0.022);
    for (let j = -1; j <= 1; j++)
      box(sock, '#ffdc48', 0.064, 0.55, 0.051, s * (2.066 + j * 0.084), 4.026, j * 0.138).rotation.z =
        -s * (0.89 + 0.18 * j);
    box(sock, '#ffe483', 0.106, 0.573, 0.056, s * 0.112, 2.079, 0.53).rotation.z = s * 0.24;
  }
  path(
    sock,
    navy,
    0.049,
    [
      [-0.297, 3.768, 0.514],
      [0, 3.637, 0.593],
      [0.297, 3.768, 0.514],
    ],
    10,
  );
  for (let i = -3; i <= 3; i++)
    box(
      sock,
      i % 2 ? '#ed6922' : '#ffcd39',
      0.061,
      0.569,
      0.061,
      i * 0.132,
      4.688,
      0.21 * sin(i * 3.92),
    ).rotation.z = -i * 0.086;
  batch(sock);
  const material = sock.children[0].material;
  material.onBeforeCompile = (s) => {
    s.uniforms.airTime = wind;
    s.vertexShader =
      'uniform float airTime;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
   float h=max(0.,(position.y-.633)*.253);
   float p=airTime*5.87-3.55*h;
   float arm=max(0.,abs(position.x)-.59);
   float flap=sin(airTime*8.-arm*2.47+sign(position.x)*1.51);
   transformed.x+=h*(.75*sin(p)+.26*sin(1.72*p));
   transformed.y+=arm*.39*flap-.26*h*h*(1.+sin(p-.92));
   transformed.z+=.2*h*cos(p)+arm*.19*cos(airTime*6.4+position.x);
  `,
      );
  };
  material.customProgramCacheKey = () => 'field-dancer';
  sock.children[0].frustumCulled = false;
  return {
    anchor,
    place(side, time) {
      anchor.rotation.y = -side * 0.681 + 0.108 * sin(time * 3.8);
    },
  };
}

function variant(seed, i) {
  let x = (seed | 0) ^ Math.imul(i, 0x9e3779b9);
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  return (x ^ (x >>> 15)) & 3;
}

// The crowd and sidelines use one shared mapping, even after a replay seek.
// Assign a stable ID by physical field section, independent of pool slot.
export function fieldSections(r, callback) {
  for (let i = 0; i < 4; i++) {
    const base = ((r.distance + i * half + 3 * half) % (half * 4)) - 3 * half;
    const mirror = i % 2 ? -1 : 1;
    for (let j = 0; j < 4; j++) {
      const side = (j < 2 ? -1 : 1) * mirror,
        z = base + (mirror * (j % 2 ? 1 : -1) * half) / 4;
      if (z >= half / 4 + 8 || z <= -half / 4 - 83) continue;
      const index = 2 * (Math.round((r.distance - z) / (half / 2) - 0.5) + 2) + (side > 0 ? 1 : 0);
      const kind = variant(r.visualSeed, index);
      callback(side, z, kind === 1 || kind === 3, kind, index, i, j);
    }
  }
}

export function football(scene, shadow, audience) {
  let state = 413;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const ticker = { time: { value: 0 }, travel: { value: 0 }, ampl: { value: 1 } };
  const detail = fibres(rand),
    grass = turf(rand, detail, ticker),
    tint = sky(scene, rand),
    flash = flashes(scene);
  const m = {
    high: ribbon(true, ticker),
    fans: seating(audience, rand),
    light: radial('#d7eaff', true),
    atlas: detailing(rand),
  };
  const far = m.fans.clone();
  far.fog = true;
  scoreboard(scene, far, m.light);
  if (scene.fog) {
    scene.fog.near = 29;
    scene.fog.far = 101;
  }
  const wind = { value: 0 },
    fly = broadcast(scene),
    skyline = downtown(scene, rand),
    parade = airshow(scene);
  const attractions = [tunnel(scene, shadow), dancer(scene, shadow, wind)];
  const styles = [0, 1, 2, 3].map((k) =>
    wing({ ...m, low: ribbon(false, ticker, k), flag: pennant(wind, k) }, shadow, k),
  );
  const piece = group(scene);
  shade(piece, grass, width, half).position.y = 0;
  const frame = group(piece);
  for (const sign of [-1, 1]) {
    box(frame, '!#ff571c', 0.22, 0.7, 0.22, 6.06 * sign, 0.35, 22.5 * yard);
    box(frame, white, 0.23, 0.07, 0.23, 6.06 * sign, 0.61, 22.5 * yard);
  }
  batch(frame);
  const chunks = [piece];
  for (let i = 1; i < 4; i++) {
    const clone = piece.clone();
    if (i % 2) clone.rotation.y = pi;
    scene.add(clone);
    chunks.push(clone);
  }
  // A single decal spans each join so the far half is never upside down.
  const decal = flat(
    canvas(512, 512, (q) => {
      bolt(q, 256, 256, 16, '#ffcb24');
    }),
    { transparent: true, depthWrite: false },
  );
  const end = endZone();
  for (let i of [0, 2]) {
    shade(chunks[i], decal, 4.1, 4.1, 0, -half / 2).position.y = 0.006;
    shade(chunks[i], end, 11.93, 10 * yard, 0, half / 2).position.y = 0.006;
  }
  const sections = chunks.map((c) => {
    const wings = [];
    for (const side of [-1, 1])
      for (const row of [-1, 1]) {
        const slot = group(c, 0, 0, (row * half) / 4);
        if (side < 0) slot.rotation.y = pi;
        for (const style of styles) slot.add(style.clone());
        wings.push(slot);
      }
    return wings;
  });
  let runSeed = 0;
  function selectWing(side, z, open, kind, index, i, j) {
    const slot = sections[i][j];
    slot.visible = true;
    const section = Math.floor(index / 2) - 2;
    // Run past one entrance or fan attraction every second seating block.
    if (!(section % 2) && side === (variant(runSeed + 317, section + 2) & 1 ? 1 : -1)) {
      const localZ = [-2.12, 8.48, 9.51, -6.91][kind];
      const center = z + side * localZ;
      if (center > -76 && center < 11) {
        const pick = (section / 2 + (runSeed & 1)) & 1;
        const act = attractions[pick];
        act.anchor.position.set(side * 6.816, 0, center);
        act.anchor.visible = true;
        act.place(side, wind.value);
      }
    }
    if (slot.userData.kind === kind) return;
    slot.userData.kind = kind;
    for (let k = 0; k < 4; k++) slot.children[k].visible = kind === k;
  }
  return {
    move(r, cam) {
      wind.value = r.t;
      fly(r);
      parade(r);
      tint(r.distance, grass, r.t);
      flash(r, cam);
      skyline.color.copy(scene.fog.color).lerp(grass.color, 0.58);
      end.color.copy(grass.color);
      ticker.time.value = r.t;
      ticker.travel.value = r.distance;
      ticker.ampl.value = r.powers.rush || r.blitz ? 1.68 : 0.78 + 0.18 * sin(r.t * 2);
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        c.position.z = ((r.distance + i * half + 3 * half) % (half * 4)) - 3 * half;
        c.visible = c.position.z < half * 0.5 + 11 && c.position.z > -half * 0.5 - 87;
        if (!c.visible) continue;
        for (let j = 0; j < 4; j++) sections[i][j].visible = false;
      }
      runSeed = r.visualSeed | 0;
      for (const a of attractions) a.anchor.visible = false;
      fieldSections(r, selectWing);
    },
    reflect() {},
    dispose() {
      detail.dispose();
    },
  };
}
