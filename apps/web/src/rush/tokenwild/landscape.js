import * as T from 'three';
import { Parts, TAU, random, shade } from './parts.js';
import { B, trap, decor } from './engine.js';

const seed = 0xabbc;
const center = 16,
  side = 46;
// Stage changes only update uniforms. Mesh buffers and the full landscape
// texture stay shared across campaigns and the original home scene.
const acts = [
  // Sunlit Grove, Pine Creek, Amber Ridge, Frost Basin, Moonlit Garden
  [0, 0x9bcd59, 0x238853, 0xc3dd58, 0xffd136, 0xe4c086, 0x31c5d2],
  [0.655, 0x43b58d, 0x166860, 0x5ebb7b, 0x69e5ff, 0xd5b594, 0x219ddf],
  [0.743, 0xe9b55b, 0xa35528, 0xfc922e, 0xff7740, 0xbc7848, 0x2c999e],
  [0.845, 0xbcdff1, 0x337492, 0xe1f5ff, 0x4786ca, 0xa8acbc, 0x70caff],
  [0.816, 0x9383bd, 0x4d4b91, 0xd884ec, 0xffaed6, 0xdc9dbd, 0x6567d0],
  // Tideglass Coast, Cinderworks, Aurora Reach
  [0.83, 0x67c8bd, 0x187b86, 0x98e4cf, 0xffc167, 0xe8ca99, 0x00b9c9],
  [0.88, 0x926762, 0x3f3956, 0xf77739, 0xffb342, 0xbe6544, 0x503e67],
  [0.904, 0xb4acde, 0x554f93, 0xb4fff0, 0xe4faff, 0xc9a0c6, 0x716ac5],
];
function season(floor, land) {
  const tone = { value: 0 },
    lawn = { value: new T.Color() },
    needles = { value: new T.Color() };
  const crown = { value: new T.Color() },
    bloom = { value: new T.Color() },
    soil = { value: new T.Color() },
    water = { value: new T.Color() };
  floor.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { tone, lawn, soil });
    shader.fragmentShader =
      'uniform float tone; uniform vec3 lawn,soil;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      if(tone>0.0){
        vec3 sampleColor=diffuseColor.rgb;
        float green=smoothstep(-0.04,0.07,sampleColor.g-sampleColor.r);
        vec3 turf=lawn*clamp(sampleColor.g*1.72,.22,1.35);
        vec3 pathColor=soil*clamp(sampleColor.r*1.16,.16,1.23);
        diffuseColor.rgb=mix(sampleColor,mix(pathColor,turf,green),tone*(.68+.32*green));
      }
    `,
      );
  };
  land.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { tone, needles, crown, bloom });
    shader.fragmentShader =
      'uniform float tone; uniform vec3 needles,crown,bloom;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      if(tone>0.0){
        vec3 tint=diffuseColor.rgb;
        float leaf=smoothstep(.015,.085,tint.g-max(tint.r,tint.b));
        float bright=smoothstep(.4,.81,tint.r);
        vec3 foliage=mix(needles,crown,smoothstep(.22,.56,tint.g))*clamp(tint.g*2.19,.19,1.1);
        tint=mix(tint,foliage,leaf*tone);
        tint=mix(tint,bloom,(1.0-leaf)*bright*tone*.79);
        diffuseColor.rgb=tint;
      }
    `,
      );
  };
  let current = -1;
  return {
    tone,
    water,
    set(index) {
      if (current === index) return;
      current = index;
      const colors = acts[index] || acts[0];
      tone.value = colors[0];
      [lawn, needles, crown, bloom, soil, water].forEach((uniform, i) => uniform.value.set(colors[i + 1]));
    },
  };
}
function canvas(size = 2560) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.scale(size / side, size / side);
  ctx.translate(7, 7);
  return ctx;
}
function drawField(ctx) {
  const R = random(seed),
    dot = (x, z, r, c, ratio = 1) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.ellipse(x, z, r, r * ratio, R() * TAU, 0, TAU);
      ctx.fill();
    };
  ctx.fillStyle = '#98cf57';
  ctx.fillRect(-7, -7, side, side);
  for (let i = 0; i < 3200; i++) {
    const x = R() * side - 7,
      z = R() * side - 7;
    const r = R() * 1.9 + 0.2;
    const g = ctx.createRadialGradient(x, z, 0, x, z, r);
    const c = ['#e5dd55', '#e5f57b', '#359f4a', '#399c56', '#3ebc62'][i % 5];
    g.addColorStop(0, c + '55');
    g.addColorStop(1, c + '00');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, z - r, r * 2, r * 2);
  }
  for (let x = 0; x < 32; x++)
    for (let z = 0; z < 32; z++) {
      ctx.fillStyle = (x + z) % 2 ? '#ebffb718' : '#40883811';
      ctx.fillRect(x, z, 1, 1);
    }
  for (let i = 0; i < 37700; i++) {
    const x = R() * 40 - 4,
      z = R() * 40 - 4;
    dot(x, z, R() ** 3 * 0.15 + 0.025, i % 2 ? '#477d3122' : '#f3ff9c33', 0.3 + 0.5 * R());
  }
  for (let i = 0; i < 9900; i++) {
    const x = R() * 38 - 3,
      z = R() * 38 - 3;
    const c = i % 3 ? '#52832d44' : '#f8ffa55c';
    for (let j = 0; j < 3; j++) dot(x + R() * 0.17, z + R() * 0.14, 0.016 + R() * 0.035, c, 0.61);
  }
  for (let i = 0; i < 8200; i++) {
    const x = R() * 39 - 3,
      z = R() * 39 - 3,
      d = R() * 0.075 + 0.035;
    ctx.fillStyle = i % 4 ? '#216b373b' : '#fff8aa7d';
    ctx.beginPath();
    for (let j = -1; j <= 1; j++) {
      const u = x + j * d * 0.54,
        v = z + R() * 0.054;
      ctx.moveTo(u, v);
      ctx.lineTo(u + d * 0.24, v);
      ctx.lineTo(u + j * d * 0.43, v - d * R());
    }
    ctx.fill();
  }
}
function paving(ctx) {
  const tile = document.createElement('canvas'),
    R = random(718);
  tile.width = tile.height = 512;
  const brush = tile.getContext('2d');
  brush.fillStyle = '#bd8e52';
  brush.fillRect(0, 0, 512, 512);
  const colors = ['#f2d196', '#eec484', '#f4d096', '#ecc887', '#f2c983', '#efce92'];
  for (let j = 0; j < 12; j++) {
    let x = j % 2 ? -34 : 0;
    const row = 512 / 12;
    while (x < 512) {
      const w = 48 + R() * 43;
      for (const [offset, fill] of [
        [1, '#a57244'],
        [-1, '#ffecbd'],
        [2, colors[Math.floor(R() * 6)]],
      ]) {
        brush.fillStyle = fill;
        brush.beginPath();
        brush.roundRect(x + 2, j * row + offset + 1, w - 3, row - 4, 6 + R() * 5);
        brush.fill();
      }
      for (let k = 0; k < 9; k++) {
        brush.fillStyle = k % 3 ? '#ab7c432f' : '#ffeaa576';
        brush.beginPath();
        brush.ellipse(
          x + 5 + R() * (w - 10),
          j * row + 6 + R() * (row - 12),
          1 + R() * 5,
          1 + R() * 3,
          R(),
          0,
          TAU,
        );
        brush.fill();
      }
      x += w;
    }
  }
  const pattern = ctx.createPattern(tile, 'repeat');
  pattern.setTransform(new DOMMatrix().scale(0.00591));
  return pattern;
}
function grain() {
  // A tiled micro-occlusion layer stays sharp when zooming in without
  // retaining a second large, full-island detail texture.
  const tile = document.createElement('canvas'),
    R = random(8125);
  tile.width = tile.height = 768;
  const ctx = tile.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 768, 768);
  for (let j = 0; j < 5900; j++) {
    const x = R() * 768,
      z = R() * 768,
      r = R() * 6 + 1;
    ctx.fillStyle = j % 3 ? '#3454323e' : '#11463521';
    ctx.beginPath();
    ctx.ellipse(x, z, r, r * 0.39, R() * TAU, 0, TAU);
    ctx.fill();
  }
  for (let j = 0; j < 1400; j++) {
    const x = R() * 768,
      z = R() * 768;
    ctx.fillStyle = '#28573b64';
    ctx.beginPath();
    for (let k = -1; k <= 1; k++) {
      const u = x + k * 4,
        d = 9 + R() * 11;
      ctx.moveTo(u, z);
      ctx.lineTo(u + k * d * 0.44, z - d * 0.53);
      ctx.lineTo(u + 3, z - 1);
      ctx.closePath();
    }
    ctx.fill();
  }
  const map = new T.CanvasTexture(tile);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.channel = 1;
  map.repeat.set(13.17, 13.17);
  map.anisotropy = 4;
  return map;
}
function paintPaths(ctx, base, buildings, dirty, stone) {
  ctx.drawImage(base.canvas, -7, -7, side, side);
  const R = random(889);
  const structures = buildings.filter((b) => b.type !== 'wall' && !decor(b) && !trap(b));
  const pool = structures.map((b) => {
    const d = B[b.type].size * 0.5;
    return [b.x + d, b.z + d];
  });
  const open = pool.splice(0, 1);
  const path = new Path2D();
  // Local streets between nearby machines supplement the spanning paths.
  for (let i = 0; i < pool.length; i++)
    for (const [x, z] of pool.slice(i + 1)) {
      const [u, v] = pool[i];
      if (Math.hypot(x - u, z - v) > 4.55 || Math.min(Math.abs(x - u), Math.abs(z - v)) > 1.1) continue;
      path.moveTo(x, z);
      path.quadraticCurveTo((u + x) * 0.5 + 0.147, (v + z) * 0.5 - 0.147, u, v);
    }
  while (pool.length) {
    let score = Infinity,
      source,
      target;
    for (const a of open)
      for (const b of pool) {
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (d < score) {
          source = a;
          target = b;
          score = d;
        }
      }
    const [x, z] = source,
      [u, v] = target;
    path.moveTo(x, z);
    if (Math.abs(x - u) < 0.2 || Math.abs(z - v) < 0.2) path.lineTo(u, v);
    else {
      const mx = R() < 0.5 ? x : u,
        mz = mx === x ? v : z;
      path.arcTo(mx, mz, u, v, Math.min(0.65, Math.abs(x - u), Math.abs(z - v)));
      path.lineTo(u, v);
    }
    open.push(...pool.splice(pool.indexOf(target), 1));
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, c] of [
    [1.23, '#a3753636'],
    [1.11, '#ad824c4a'],
    [0.978, '#b1874fa9'],
    [0.923, '#c49c5f'],
    [0.877, '#f8d48f'],
    [0.805, stone],
  ]) {
    ctx.lineWidth = w;
    ctx.strokeStyle = c;
    ctx.stroke(path);
  }
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 4100; i++) {
    const x = R() * 32,
      z = R() * 32;
    if (!ctx.isPointInStroke(path, ((x + 7) * ctx.canvas.width) / side, ((z + 7) * ctx.canvas.height) / side))
      continue;
    ctx.fillStyle = i % 2 ? '#b8804159' : '#fff3ca66';
    ctx.beginPath();
    ctx.ellipse(x, z, R() * 0.094, 0.028, R() * TAU, 0, TAU);
    ctx.fill();
  }
  ctx.save();
  ctx.beginPath();
  for (const b of buildings)
    if (b.type === 'wall' || decor(b)) {
      const d = B[b.type].size;
      ctx.roundRect(b.x, b.z, d, d, 0.099);
    }
  ctx.clip();
  ctx.drawImage(base.canvas, -7, -7, side, side);
  ctx.restore();
  for (const b of structures) {
    const d = B[b.type].size;
    for (const [p, c] of [
      [0.225, '#765c3923'],
      [0.153, '#73543243'],
      [0.096, '#866834b0'],
      [0.069, '#dbb580'],
    ]) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.roundRect(b.x - p, b.z - p, d + p * 2, d + p * 2, 0.21);
      ctx.fill();
    }
  }
  dirty.needsUpdate = true;
  return path;
}
function clearStreets(patches, buildings, ctx, path, repaint) {
  const k = ctx.canvas.width / side;
  const occupied = new Uint8Array(32 * 32);
  for (const b of buildings) {
    const d = B[b.type].size;
    for (let x = 0; x < d; x++) for (let z = 0; z < d; z++) occupied[(b.z + z) * 32 + b.x + x] = 1;
  }
  function filled(x, z) {
    return x >= 0 && x < 32 && z >= 0 && z < 32 && occupied[Math.floor(z) * 32 + Math.floor(x)] === 1;
  }
  ctx.lineWidth = 1.42;
  for (const mesh of patches) {
    const plants = mesh.userData.plants,
      attr = mesh.geometry.attributes.position;
    for (let i = 0; i < plants.length; i++) {
      const plant = plants[i],
        { x, z } = plant;
      if (repaint) plant.paved = ctx.isPointInStroke(path, (x + 7) * k, (z + 7) * k);
      const hidden =
        plant.paved ||
        filled(x - 0.296, z - 0.296) ||
        filled(x + 0.296, z - 0.296) ||
        filled(x - 0.296, z + 0.296) ||
        filled(x + 0.296, z + 0.296);
      if (hidden === plant.hidden) continue;
      const end = plants[i + 1]?.start ?? attr.array.length;
      const delta = hidden ? -0.5 : 0.5;
      for (let j = plant.start + 1; j < end; j += 3) attr.array[j] += delta;
      attr.needsUpdate = true;
      plant.hidden = hidden;
    }
  }
}
function shore(a) {
  const r =
    (18.9 +
      0.26 * Math.cos(8 * a) +
      0.36 * Math.sin(17 * a) +
      0.21 * Math.sin(28 * a) +
      0.15 * Math.sin(43 * a)) /
    Math.pow(Math.cos(a) ** 8 + Math.sin(a) ** 8, 1 / 8);
  return [center + Math.cos(a) * r, center + Math.sin(a) * r];
}
function grass(ctx) {
  const xyz = [16, 0, 16],
    uv = [0.5, 0.5],
    idx = [];
  for (let i = 0; i < 240; i++) {
    const [x, z] = shore((i * TAU) / 240);
    xyz.push(x, 0, z);
    uv.push((x + 7) / side, 1 - (z + 7) / side);
    idx.push(0, 1 + ((i + 1) % 240), i + 1);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute('uv1', geo.getAttribute('uv'));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const map = new T.CanvasTexture(ctx.canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new T.Mesh(geo, new T.MeshLambertMaterial({ map, aoMap: grain(), aoMapIntensity: 0.85 }));
  mesh.receiveShadow = true;
  return mesh;
}
function sea(tide, palette) {
  const c = document.createElement('canvas');
  c.width = c.height = 2048;
  const ctx = c.getContext('2d'),
    R = random(seed);
  ctx.scale(2, 2);
  ctx.fillStyle = '#208fbc';
  ctx.fillRect(0, 0, 1024, 1024);
  ctx.beginPath();
  for (let i = 0; i < 240; i++) {
    const [x, z] = shore((i * TAU) / 240);
    ctx.lineTo(((x + 52) * 1024) / 136, ((z + 52) * 1024) / 136);
  }
  ctx.closePath();
  ctx.fillStyle = '#96ffe0';
  ctx.fill();
  ctx.lineJoin = 'round';
  for (const [d, c] of [
    [22, '#2198bf'],
    [14, '#21a9c6'],
    [9, '#20b8c5'],
    [6, '#29cdcc'],
    [4, '#43ddd1'],
    [2.8, '#60ead2'],
    [1.9, '#85f6d5'],
    [1.5, '#efffde'],
    [1.33, '#90e8cf'],
  ]) {
    ctx.strokeStyle = c;
    ctx.lineWidth = (d * 2048) / 136;
    ctx.stroke();
  }
  for (let i = 0; i < 4300; i++) {
    const x = R() * 850 + 80,
      z = R() * 850 + 80;
    ctx.fillStyle = i % 3 ? '#a6fbea37' : '#0057841c';
    ctx.beginPath();
    ctx.ellipse(x, z, 1 + R() * 9, 0.9 + R() * 1.4, -Math.PI / 4, 0, TAU);
    ctx.fill();
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < 3100; i++) {
    const x = R() * 518 + 253,
      z = R() * 518 + 253,
      r = R() * 7 + 1;
    ctx.strokeStyle = i % 3 ? '#7bfff738' : '#d2fff98a';
    ctx.lineWidth = R() * 0.513 + 0.19;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.6, z + r * 0.6);
    ctx.quadraticCurveTo(x + r * 0.23, z + r * 0.18, x + r * 0.6, z - r * 0.6);
    ctx.stroke();
  }
  // White water in broken strands around the shoreline.
  for (let i = 0; i < 530; i++) {
    const a = R() * TAU,
      [x, z] = shore(a),
      r = 1.4 + R() * 0.72;
    const u = ((52 + x + Math.cos(a) * r) * 1024) / 136,
      v = ((52 + z + Math.sin(a) * r) * 1024) / 136;
    ctx.fillStyle = i % 3 ? '#eafffca8' : '#dbfff474';
    ctx.beginPath();
    ctx.ellipse(u, v, 0.67 + R() * 1.27, 0.27 + R() * 0.62, a + Math.PI * 0.5, 0, TAU);
    ctx.fill();
  }
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  const mesh = new T.Mesh(new T.PlaneGeometry(136, 136), new T.MeshBasicMaterial({ map }));
  mesh.renderOrder = 1;
  mesh.material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { tide, tone: palette.tone, water: palette.water });
    shader.fragmentShader =
      'uniform float tide,tone; uniform vec3 water;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec2 surface=vMapUv*136.0;
      vec2 swell=sin(surface.yx*2.3+vec2(tide, -tide)*0.92+sin(surface*4.1));
      vec2 chop=sin(surface.xy*7.7+swell*1.3+tide*1.414);
      vec3 ocean=texture2D(map,vMapUv+(swell*.114+chop*.039)/136.0).rgb;
      float surf=smoothstep(.21,.82,ocean.r);
      ocean=mix(ocean,water*(ocean.g*1.62),tone*(1.0-surf));
      float sheen=pow(max(0.0,0.50*chop.x+0.50*chop.y),12.0);
      diffuseColor.rgb*=ocean+vec3(0.21,0.27,0.30)*sheen;
    `,
      );
  };
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(16, -1.16, 16);
  return mesh;
}
export function landscape(mats) {
  const R = random(seed),
    D = random(2331),
    choose = (arr) => arr[Math.floor(R() * arr.length)];
  const group = new T.Group();
  let o = new Parts(mats, 'land');
  const base = canvas(),
    paint = canvas(),
    pavers = paving(paint);
  drawField(base);
  const floor = grass(paint);
  const tide = { value: 0 },
    palette = season(floor.material, mats.land);
  group.add(sea(tide, palette), floor);
  const stone = [0x8c8f9d, 0x858b8e, 0xa5a9a7, 0xbab9ae, 0xa6a299];
  const leaves = [0xb8d647, 0x86cc45, 0xe0d04d, 0x86d45c, 0x6ac344];
  const leafGeo = new T.OctahedronGeometry(1),
    J = random(690);
  function blossom(x, y, z, r, c, n = 5) {
    for (let i = 0; i < n; i++) {
      const a = (TAU * i) / n;
      o.add(
        leafGeo,
        c,
        x + 0.596 * r * Math.sin(a),
        y,
        z + 0.596 * r * Math.cos(a),
        r * 0.464,
        r * 0.302,
        r * 0.687,
        a,
        -0.25,
      );
    }
    o.ball(0xffbd26, x, y + r * 0.21, z, r * 0.422, r * 0.361, r * 0.422);
  }
  function fern(x, z, r) {
    for (let i = 0; i < 6; i++) {
      const a = (i * TAU) / 6 + 0.051;
      o.add(
        leafGeo,
        [0x57af34, 0x8ad02d, 0x46943e][i % 3],
        x + Math.sin(a) * r * 0.6,
        r * 0.46,
        z + Math.cos(a) * r * 0.6,
        r * 0.274,
        r * 0.104,
        r * 0.837,
        a,
        -0.427 - 0.65 * J(),
      );
    }
  }
  function mushroom(x, z, h) {
    o.cyl(0xffefc6, x, h * 0.42, z, h * 0.268, h * 0.91, h * 0.18, 6);
    o.cyl(0xffd796, x, h * 0.86, z, h * 0.511, h * 0.154, h * 0.749, 9);
    o.ball(0xfb5034, x, h * 0.991, z, h * 0.852, h * 0.539, h * 0.852, 1);
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4;
      o.ball(
        0xfff4d1,
        x + h * 0.395 * Math.cos(a),
        h * 1.433,
        z + h * 0.395 * Math.sin(a),
        h * 0.132,
        h * 0.074,
        h * 0.132,
      );
    }
  }
  function rock(x, z, r, y = 0) {
    const c = choose(stone),
      h = r * (0.5 + R() * 0.5);
    o.ball(c, x, y + r * 0.26, z, r, h, r * 0.82, 0, R() * TAU);
    if (r > 0.31) {
      o.ball(shade(c, 0.84), x - r * 0.64, y + r * 0.137, z + r * 0.493, r * 0.413, r * 0.438, r * 0.473);
      o.ball(shade(c, 1.1), x + r * 0.517, y + r * 0.114, z + r * 0.674, r * 0.373, r * 0.277, r * 0.306);
      if (D() > 0.43)
        for (let j = 0; j < 4; j++) {
          const a = (TAU * j) / 4;
          o.ball(
            j === 2 ? 0x9cbd54 : 0x819e45,
            x + r * 0.241 * Math.sin(a),
            y + r * 0.251 + h * 0.81,
            z + r * 0.182 * Math.cos(a),
            r * 0.283,
            r * 0.135,
            r * 0.237,
          );
        }
    }
    if (y === 0) o.spot(x, 0.008, z, r * 3, r * 2.9);
  }
  function pine(x, z, h, y = 0) {
    if (!y) o.spot(x, 0.011, z, 1.27 * h, 1.12 * h, 0x12442c);
    o.cyl(0x784830, x, y + h * 0.24, z, h * 0.079, h * 0.53, h * 0.053, 7);
    const c = choose([0x248653, 0x3a9956, 0x358956, 0x2b8f6b, 0x54a73e, 0x428e44]);
    for (let j = 0; j < 3; j++)
      o.foliage(
        shade(c, 0.88 + j * 0.32),
        x,
        y + h * (0.19 + 0.21 * j),
        z,
        h * (0.335 - 0.06 * j),
        h * (0.39 + 0.05 * R()),
        9,
        j,
      );
    if (h > 1.6)
      for (let j = 0; j < 7; j++) {
        const a = (j * TAU) / 7,
          r = h * (j % 2 ? 0.231 : 0.154);
        o.foliage(
          shade(c, 1.45 + D() * 0.48),
          x + r * Math.sin(a),
          y + h * (j % 2 ? 0.249 : 0.527),
          z + r * Math.cos(a),
          h * 0.082,
          h * 0.18,
          5,
          j,
        );
      }
  }
  function tree(x, z, h, y = 0) {
    if (!y) o.spot(x, 0.012, z, h * 1.46, h * 1.41);
    o.cyl(0x804737, x, y + h * 0.26, z, 0.102 * h, h * 0.57, 0.06 * h, 7);
    const c = choose(leaves);
    if (y === 0 && J() < 0.32) {
      for (let j = 0; j < 5; j++) {
        const a = (j * TAU) / 5;
        o.ball(
          J() < 0.45 ? 0xff8231 : 0xff6454,
          x + h * 0.388 * Math.cos(a),
          h * (0.577 + J() * 0.109),
          z + h * 0.364 * Math.sin(a),
          0.103,
          0.118,
          0.103,
          1,
        );
      }
    }
    o.ball(shade(c, 0.7), x, y + 0.59 * h, z, 0.44 * h, 0.335 * h, 0.4 * h, 1);
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 3,
        r = i === 3 ? 0.34 * h : 0.266 * h;
      o.ball(
        shade(c, 0.82 + R() * 0.46),
        x + (i === 3 ? 0 : Math.cos(a) * h * 0.22),
        y + h * (i === 3 ? 0.78 : 0.62),
        z + (i === 3 ? 0 : Math.sin(a) * h * 0.22),
        r,
        r * 0.98,
        r,
        1,
        a,
      );
      const u = x + (i === 3 ? 0 : Math.cos(a) * h * 0.22),
        v = z + (i === 3 ? 0 : Math.sin(a) * h * 0.22);
      for (let j = 0; j < 5; j++) {
        const angle = TAU * D(),
          d = 0.541 * D();
        o.ball(
          shade(c, 1.51),
          u + r * d * Math.sin(angle),
          y + h * (i === 3 ? 0.78 : 0.62) + r * (0.954 - d * 0.22),
          v + r * d * Math.cos(angle),
          r * 0.171,
          r * 0.07,
          r * 0.119,
        );
      }
    }
  }
  function bush(x, z, r) {
    o.spot(x, 0.009, z, r * 4, r * 3);
    for (let i = -1; i <= 1; i++) {
      const s = r * (i === 0 ? 1 : 0.65);
      o.ball(choose(leaves), x + i * r * 0.68, s * 0.48, z + i * r * 0.4, s, s * 0.87, s, 0);
    }
    if (r > 0.327 && J() < 0.54)
      for (let i = 0; i < 5; i++) {
        const a = (TAU * i) / 5 + J() * 0.366;
        blossom(
          x + r * 0.689 * Math.sin(a),
          r * (0.97 + 0.05 * J()),
          z + r * 0.689 * Math.cos(a),
          0.088,
          i % 2 ? 0xffece2 : 0xff849a,
        );
      }
  }
  const patches = new Map();
  function patch(x, z) {
    const key = Math.floor(x / 10) + ',' + Math.floor(z / 10);
    if (!patches.has(key)) patches.set(key, new Parts(mats, 'land'));
    o = patches.get(key);
  }
  for (let i = 0; i < 290; i++) {
    const a = (i * TAU) / 290,
      [x, z] = shore(a);
    patch(x, z);
    const r = 0.61 + R() * 0.43,
      ht = 1.25 + R() * 0.24;
    o.cyl(choose([0xb99069, 0xb38764, 0xc9996a, 0xb69a7c]), x, -0.12 - ht / 2, z, r, ht, r * 0.9, 7, a);
    o.cyl(0x845e54, x, -1.03, z, r * 1.16, 0.43, r * 1.08, 7, a);
    o.cyl(choose([0x73b23e, 0x6aa23f, 0x82bd46]), x, -0.124, z, r * 0.96, 0.232, r * 0.95, 7, a);
    if (R() < 0.19) rock(x + Math.cos(a) * 1.36, z + Math.sin(a) * 1.36, 0.2 + R() * 0.64, -1.15);
    const f = R();
    if (f < 0.21) bush(x, z, 0.3 + R() * 0.29);
    else if (f < 0.43) rock(x, z, 0.2 + R() * 0.46, -0.03);
    if (i % 9 === 0)
      for (let k = 0; k < 4; k++) {
        const away = 2.122 + k * 0.448 + J() * 0.246;
        const u = x + Math.cos(a) * away + J() * 0.613 - 0.31,
          v = z + Math.sin(a) * away + J() * 0.613 - 0.31;
        const size = 0.146 + 0.219 * J();
        o.cyl(0x167960, u, -1.126, v, size, 0.058, size * 0.948, 10);
        o.cyl(k % 2 ? 0x70b545 : 0x8dc650, u, -1.092, v, size * 0.908, 0.023, size * 0.895, 10);
        if (k === 1 || k === 3) blossom(u, -1.027, v, size * 0.542, k === 1 ? 0xff8faa : 0xffedee, 7);
      }
  }
  // Forest fringe is thinner along the camera-facing banks.
  const planted = [];
  for (let i = 0; i < 790; i++) {
    const a = R() * TAU,
      [u, v] = shore(a),
      d = R() * 3.31;
    const x = u - d * Math.cos(a),
      z = v - d * Math.sin(a);
    if (x > -0.21 && x < 32.21 && z > -0.21 && z < 32.21) continue;
    const back = (32 - x - z) / 36;
    const h = (1.22 + R() * 2.42) * (0.89 + back * 0.45);
    if (planted.some(([px, pz, s]) => Math.hypot(px - x, pz - z) < (h + s) * 0.211)) continue;
    planted.push([x, z, h]);
    patch(x, z);
    const f = R();
    if (f < 0.6) pine(x, z, h);
    else if (f < 0.82) tree(x, z, h * 0.79);
    else if (f < 0.94) bush(x, z, h * 0.21);
    else rock(x, z, 0.25 + R() * 0.57);
  }
  for (let i = 0; i < 840; i++) {
    const a = R() * TAU,
      r = 15.5 + R() * 8.8,
      x = 16 + Math.cos(a) * r,
      z = 16 + Math.sin(a) * r;
    if (x < -1 || x > 33 || z < -1 || z > 33 || (x > 0.7 && x < 31.3 && z > 0.7 && z < 31.3)) continue;
    patch(x, z);
    if (i % 4 === 0) rock(x, z, R() * 0.225 + 0.07);
    else if (i % 8 === 1 && (x < 0 || x > 32 || z < 0 || z > 32)) bush(x, z, 0.145 + R() * 0.2);
    else if (i % 6 === 3) {
      const s = 0.07 + R() * 0.093;
      o.cyl(0xfff6c6, x, s * 0.64, z, s * 0.41, s * 1.18, s * 0.33, 6);
      o.ball(i % 12 === 3 ? 0xff5435 : 0xff9635, x, s * 1.18, z, s, s * 0.78, s, 1);
      o.ball(0xfff6c6, x + 0.3 * s, s * 1.82, z + 0.27 * s, s * 0.28, s * 0.15, s * 0.28);
    }
  }
  for (let i = 0; i < 1280; i++) {
    const x = R() * 34 - 1,
      z = R() * 34 - 1;
    if (Math.abs(x - 16) < 8 && Math.abs(z - 16) < 8 && R() < 0.863) continue;
    patch(x, z);
    o.plant(x + 0.16, z + 0.145);
    const f = R(),
      c = choose([0xfff7e3, 0xffcf25, 0xff9856, 0xfafcef, 0xffef4c]);
    for (let j = 0; j < 3; j++) {
      const h = 0.05 + R() * 0.11,
        u = x + R() * 0.32,
        v = z + R() * 0.29;
      const blade = choose([0x6aac36, 0xc2dc42, 0x4c9834]);
      o.add(leafGeo, blade, u, h * 0.49, v, 0.029, h * 0.573, 0.023, j * 1.938, 0, 0.43);
      o.add(
        leafGeo,
        shade(blade, 1.24),
        u + 0.027,
        h * 0.37,
        v,
        0.027,
        h * 0.452,
        0.019,
        j * 1.938,
        0,
        -0.583,
      );
      if (f < 0.29) {
        if (j === 0) blossom(u, h, v, 0.07, c);
        else o.ball(c, u, h, v, 0.044, 0.032, 0.044);
      }
    }
  }
  const lawn = [];
  patches.forEach((p) => {
    const g = p.finish();
    group.add(g);
    lawn.push(...g.children.filter((mesh) => mesh.userData.plants));
  });
  const groves = [];
  for (let i = 0; i < 19; i++) {
    const a = (i * TAU) / 19 + 0.131,
      r = 11.82 + 1.05 * Math.sin(i * 2.36);
    groves.push([15.5 + r * Math.sin(a), 15.5 + r * Math.cos(a)]);
  }
  for (let i = 0; i < 30; i++) {
    const a = (i * TAU) / 30 + 0.05,
      r = 13.8 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    groves.push([16 + r * Math.sin(a), 16 + r * Math.cos(a)]);
  }
  for (const grove of groves) {
    const [x, z] = grove;
    o = new Parts(mats, 'land');
    const h = (x + z > 32 ? 0.9 : 1.15) * (1.71 + R() * 1.36);
    if (R() < 0.67) pine(x, z, h);
    else tree(x, z, h * 0.95);
    for (let j = 0; j < 3; j++) {
      const a = TAU * (j / 3 + R() * 0.1);
      const u = x + Math.sin(a) * 1.073,
        v = z + Math.cos(a) * 1.073;
      if (j === 0) pine(u, v, h * 0.61);
      else if (j === 1) bush(u, v, 0.4 + R() * 0.32);
      else rock(u, v, 0.32 + R() * 0.423);
    }
    const wild = J();
    for (let j = 0; j < 5; j++) {
      const a = (j * TAU) / 5 + 0.24,
        u = x + 1.394 * Math.sin(a),
        v = z + 1.394 * Math.cos(a);
      fern(u, v, J() * 0.145 + 0.124);
      if (j === 1 || j === 4) {
        if (wild < 0.46) {
          mushroom(u + 0.18, v + 0.17, 0.258);
          mushroom(u - 0.037, v + 0.348, 0.14);
        } else {
          for (let k = 0; k < 3; k++) {
            const xx = u + (J() - 0.5) * 0.5,
              zz = v + (J() - 0.5) * 0.5,
              h = 0.144 + J() * 0.174;
            o.cyl(0x508c39, xx, h * 0.5, zz, 0.014, h, 0.013, 4);
            blossom(xx, h, zz, 0.097, k === 0 ? 0xffc156 : wild < 0.75 ? 0xff8ca6 : 0xfffaed);
          }
        }
      }
    }
    if (wild > 0.72) {
      const u = x - 0.836,
        v = z - 0.659;
      o.cyl(0x773e27, u, 0.221, v, 0.327, 0.463, 0.266, 8);
      o.cyl(0xeab075, u, 0.468, v, 0.22, 0.037, 0.215, 8);
      o.cyl(0xb97a46, u, 0.492, v, 0.14, 0.017, 0.143, 8);
      o.cyl(0xebbd78, u, 0.504, v, 0.091, 0.018, 0.091, 8);
      mushroom(u + 0.252, v + 0.185, 0.215);
    }
    const g = o.finish();
    grove.push(g);
    group.add(g);
  }
  const waterfalls = [];
  for (const [x, z, turn] of [
    [26, -9, 0.16],
    [-9, 26, 1.42],
    [5, -9, 0.22],
    [-9, 6, 1.29],
  ]) {
    const shelf = new T.Group(),
      b = new Parts(mats, 'land');
    o = b;
    for (const s of [-1, 1])
      for (let j = 1; j < 7; j++) {
        const y = 0.45 + Math.sin(j * 0.53 + 0.26) * 2.48 + R() * 0.75,
          u = s * (0.74 + j * 1.112),
          v = R() * 1.06 - 0.39;
        const r = 1.08 + R() * 0.42;
        b.cyl(choose(stone), u, (y - 1.7) / 2, v, r * 1.32, y + 1.7, r, 7, j);
        b.cyl(0x609741, u, y, v, r * 1.05, 0.31, r * 0.997, 7, j);
        if (j < 5) pine(u, v, 1.38 + R() * 1.93, y + 0.139);
        else tree(u, v, 1.12 + R() * 0.66, y + 0.117);
        for (let k = 0; k < 2; k++) {
          const h = y * (k ? 0.31 : 0.693) - 0.56 + R() * 0.294,
            f = v + r * (k ? 1.571 : 0.856);
          b.cyl(choose(stone), u, (h - 1.34) * 0.5, f, r * 0.828, h + 1.34, r * 0.578, 6, j);
          b.cyl(k ? 0x758474 : 0x78aa47, u, h, f, r * 0.624, 0.221, r * 0.524, 6, j);
          rock(u, f, 0.46 + R() * 0.29, h);
          rock(u + s * 0.335, f + 0.627, 0.461 + R() * 0.649, -1.05);
        }
      }
    b.cyl(0x607c8d, 0, 0.48, 0, 2.08, 3.42, 1.82, 10);
    b.box(0x57d6e5, 0, 2.164, 0.507, 1.82, 0.22, 3.489, 0.106, 0, 0, 0, 'light');
    for (const s of [-1, 1])
      for (let j = 0; j < 5; j++) {
        const z = j * 0.612 - 0.612,
          r = 0.196 + D() * 0.274;
        rock(s * (0.934 + D() * 0.167), z, r, 2.146);
        b.ball(j % 2 ? 0x63aa4f : 0x89bf49, s * 1.17, 2.236, z - 0.107, 0.381, 0.183, 0.343, 0);
      }
    for (let j = 0; j < 12; j++) {
      b.box(
        j % 3 ? 0x83f7fb : 0xd9ffff,
        D() * 1.44 - 0.72,
        2.281,
        D() * 2.12 - 0.301,
        0.047,
        0.011,
        0.24 + D() * 0.56,
        0,
        0,
        0,
        0,
        'light',
      );
    }
    for (let j = -3; j <= 3; j++) {
      const h = 0.65 + R() * 1.386;
      b.cyl(choose(stone), j * 0.828, 1.66 + h * 0.5, -1.521, 0.935, h, 0.829, 7);
      b.cyl(0x547d46, j * 0.828, 1.67 + h, -1.521, 0.86, 0.212, 0.791, 7);
      pine(j * 0.828, -1.521, 1.47 + R(), 1.67 + h);
    }
    shelf.add(b.finish());
    shelf.position.set(x, 0, z);
    shelf.rotation.y = turn;
    group.add(shelf);
    const streams = new Parts(mats);
    for (let j = -6; j <= 6; j++) {
      const h = 3.48 + R() * 0.112;
      streams.box(
        choose([0xaff9fb, 0x52e9f1, 0x7bf5fa]),
        j * 0.146,
        h / 2 - 1.247,
        2.239 + R() * 0.15,
        0.196,
        h,
        0.332,
        0.083,
        -0.007,
        -0.114,
        0,
        'light',
      );
      streams.ball(
        0xddfffe,
        j * 0.181,
        -0.913 + R() * 0.245,
        2.712 + R() * 0.52,
        0.427,
        0.316,
        0.477,
        1,
        0,
        'light',
      );
      streams.ball(
        0xe5fffd,
        j * 0.149,
        2.193 + R() * 0.112,
        2.041 + R() * 0.21,
        0.234,
        0.148,
        0.276,
        1,
        0,
        'light',
      );
      signSpray(streams, j);
    }
    const water = streams.finish();
    shelf.add(water);
    waterfalls.push(water);
  }
  const ripples = [];
  function signSpray(b, j) {
    for (let i = 0; i < 3; i++) {
      const r = R() * 0.104 + 0.026;
      b.ball(
        0xdcffff,
        j * 0.173 + R() * 0.2,
        -0.779 + R() * 0.736,
        2.621 + R() * 0.871,
        r,
        r,
        r,
        0,
        0,
        'light',
      );
    }
  }
  for (let j = 0; j < 3; j++) {
    const b = new Parts(mats);
    for (let i = 0; i < 159; i++) {
      const a = R() * TAU,
        [x, z] = shore(a),
        r = 1.75 + R() * 9;
      b.box(
        0xbcfff6,
        x + Math.cos(a) * r,
        -1.135,
        z + Math.sin(a) * r,
        0.14 + R() * 0.49,
        0.012,
        0.022,
        0,
        Math.PI / 4,
        0,
        0,
        'light',
      );
    }
    const water = b.finish();
    group.add(water);
    ripples.push(water);
  }
  let signature, hidden, lastLayout, roads, streetPath;
  return {
    group,
    update(buildings, t, hideGroves, quality, act = 0, revision) {
      tide.value = t;
      palette.set(act);
      const key = (b) => b.type + ',' + b.x + ',' + b.z;
      const mark = lastLayout === revision && signature != null ? signature : buildings.map(key).join('/');
      lastLayout = revision;
      if (mark !== signature || hidden !== hideGroves) {
        hidden = hideGroves;
        for (const [x, z, g] of groves)
          g.visible =
            !hidden &&
            !buildings.some((b) => {
              const d = B[b.type].size;
              return x > b.x - 2.2 && x < b.x + d + 2.2 && z > b.z - 2.2 && z < b.z + d + 2.2;
            });
      }
      if (mark !== signature) {
        signature = mark;
        // Revealing a trap clears only the tufts under it. Retain the road
        // texture, which is large and never depends on a trap's location.
        const layout = buildings
          .filter((b) => !trap(b))
          .map(key)
          .join('/');
        const repaint = layout !== roads;
        if (repaint) {
          roads = layout;
          streetPath = paintPaths(paint, base, buildings, floor.material.map, pavers);
        }
        clearStreets(lawn, buildings, paint, streetPath, repaint);
      }
      ripples.forEach((g, j) => {
        g.position.x = 0.23 * Math.sin(t * 0.7 + j * 1.89);
        g.position.y = 0.034 * Math.cos(t * 1.3 + j * 1.95);
      });
      waterfalls.forEach((g, j) => {
        g.position.y = 0.08 * Math.cos(t * 5 + j);
      });
    },
  };
}
