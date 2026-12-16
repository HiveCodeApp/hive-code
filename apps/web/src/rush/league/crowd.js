import * as T from './engine.js';
import { fieldSections } from './football.js';

// The lower rows get full faces and rounded outlines. Upper sections use a
// cheaper profile with the same limb pivots and shirt colors.
function spectator(level) {
  const v = [],
    info = [],
    ii = [],
    near = level === 2,
    middle = level > 0;
  function form(rows, count, material, limb = 0, x = 0, z = 0, cap = false) {
    const start = v.length / 3;
    for (let j = 0; j < rows.length; j++) {
      const [h, w, d, shade = 1, dz = 0] = rows[j];
      for (let k = 0; k < count; k++) {
        const a = ((k + 0.5) * Math.PI * 2) / count,
          b = start + j * count + k,
          e = start + j * count + ((k + 1) % count);
        v.push(x + w * Math.sin(a), h, z + dz + d * Math.cos(a));
        info.push(material, limb, shade * (0.88 + 0.16 * Math.cos(a - 0.65)));
        if (j) ii.push(b - count, e - count, b, e - count, e, b);
      }
    }
    if (cap) {
      const tip = start + (rows.length - 1) * count;
      for (let k = 1; k < count - 1; k++) ii.push(tip, tip + k, tip + k + 1);
    }
  }
  function patch(x, y, z, w, h, mat, tilt = 0, shade = 1) {
    const b = v.length / 3;
    for (const s of [-1, 1])
      for (const t of [-1, 1]) {
        v.push(x + s * w, y + t * h + s * tilt, z - x * s * w * 6);
        info.push(mat, 0, shade);
      }
    ii.push(b, b + 1, b + 2, b + 1, b + 2, b + 3);
  }
  const n = near ? 8 : middle ? 6 : 3;
  if (near)
    for (const s of [-1, 1]) {
      form(
        [
          [0.025, 0.092, 0.121, 0.48, 0.037],
          [0.39, 0.083, 0.116, 0.77, 0.041],
          [0.485, 0.094, 0.115, 0.85, 0.067],
          [0.79, 0.119, 0.138, 0.57],
        ],
        5,
        0,
        0,
        0.109 * s,
      );
    }
  else
    form(
      [
        [0.02, 0.245, 0.18, 0.47],
        [0.8, 0.26, 0.2, 0.73],
      ],
      3,
      0,
    );
  form(
    near
      ? [
          [0.685, 0.215, 0.162, 0.52],
          [0.777, 0.22, 0.168, 0.79],
          [0.823, 0.209, 0.162, 0.87],
          [0.966, 0.226, 0.178, 0.98],
          [1.12, 0.259, 0.188, 1.02],
          [1.191, 0.237, 0.17, 1.1],
          [1.234, 0.154, 0.125, 1.15],
        ]
      : middle
        ? [
            [0.685, 0.231, 0.17, 0.58],
            [1.115, 0.273, 0.196, 1.01],
            [1.237, 0.166, 0.144, 1.12],
          ]
        : [
            [0.665, 0.272, 0.192, 0.65],
            [1.196, 0.306, 0.215, 1.07],
          ],
    n,
    1,
  );
  if (near) {
    form(
      [
        [1.205, 0.218, 0.163, 1],
        [1.25, 0.137, 0.107, 1.08],
        [1.268, 0.104, 0.103, 0.94],
      ],
      7,
      3,
    );
    // Seam tape and chest insignia.
    patch(-0.082, 1.102, 0.17, 0.029, 0.031, 3);
    patch(0.009, 1.021, 0.181, 0.058, 0.018, 3);
    patch(0.009, 0.976, 0.182, 0.058, 0.012, 3);
  }
  form(
    near
      ? [
          [1.222, 0.074, 0.084, 0.54, 0.031],
          [1.273, 0.095, 0.108, 0.74, 0.058],
          [1.312, 0.123, 0.128, 0.92, 0.059],
          [1.369, 0.142, 0.137, 1.02, 0.058],
          [1.442, 0.145, 0.146, 1.13, 0.047],
          [1.5, 0.127, 0.127, 1.15, 0.041],
        ]
      : middle
        ? [
            [1.224, 0.092, 0.089, 0.61, 0.034],
            [1.34, 0.137, 0.15, 1.02, 0.052],
            [1.479, 0.145, 0.156, 1.15, 0.038],
          ]
        : [
            [1.236, 0.147, 0.149, 0.75, 0.035],
            [1.51, 0.172, 0.16, 1.19, 0.038],
          ],
    n,
    2,
  );
  form(
    near
      ? [
          [1.339, 0.129, 0.094, 0.64, -0.041],
          [1.417, 0.157, 0.134, 0.8, -0.016],
          [1.487, 0.163, 0.166, 0.98, 0.037],
          [1.558, 0.144, 0.148, 1.16, 0.026],
          [1.61, 0.076, 0.089, 1.29, 0.021],
        ]
      : middle
        ? [
            [1.407, 0.147, 0.121, 0.77, -0.022],
            [1.493, 0.165, 0.173, 0.91, 0.026],
            [1.6, 0.093, 0.111, 1.18, 0.031],
          ]
        : [
            [1.439, 0.172, 0.178, 0.81, 0.027],
            [1.602, 0.091, 0.092, 1.15, 0.025],
          ],
    n,
    4,
    0,
    0,
    0,
    true,
  );
  if (middle) {
    form(
      near
        ? [
            [1.468, 0.161, 0.169, 0.86, 0.032],
            [1.515, 0.167, 0.169, 1.07, 0.035],
            [1.587, 0.129, 0.136, 1.21, 0.034],
          ]
        : [
            [1.468, 0.166, 0.189, 0.86, 0.053],
            [1.549, 0.156, 0.158, 1.09, 0.032],
          ],
      near ? 7 : 5,
      5,
      0,
      0,
      0,
      true,
    );
    if (near) {
      form(
        [
          [1.466, 0.145, 0.13, 0.72, 0.149],
          [1.49, 0.147, 0.134, 0.92, 0.149],
        ],
        7,
        5,
        0,
        0,
        0,
        true,
      );
      for (const s of [-1, 1]) {
        form(
          [
            [1.342, 0.019, 0.024, 0.81],
            [1.385, 0.031, 0.037, 0.95],
            [1.402, 0.018, 0.027, 1.12],
          ],
          4,
          2,
          0,
          s * 0.136,
          0.018,
        );
        patch(s * 0.056, 1.406, 0.186, 0.023, 0.009, 7, 0, 0.95);
        patch(s * 0.056, 1.407, 0.189, 0.012, 0.013, 0);
        patch(s * 0.056, 1.434, 0.183, 0.027, 0.006, 4, -s * 0.005, 0.8);
      }
      form(
        [
          [1.35, 0.025, 0.026, 0.83],
          [1.393, 0.01, 0.017, 1.05],
        ],
        4,
        2,
        0,
        0,
        0.185,
      );
      patch(0, 1.319, 0.19, 0.038, 0.011, 8);
    } else {
      patch(-0.055, 1.412, 0.195, 0.014, 0.012, 0);
      patch(0.055, 1.412, 0.195, 0.014, 0.012, 0);
    }
  }
  for (const s of [-1, 1]) {
    if (near) {
      form(
        [
          [-0.079, 0.064, 0.065, 0.76],
          [0.018, 0.094, 0.091, 1.06],
          [0.091, 0.088, 0.088, 0.99],
          [0.177, 0.079, 0.079, 0.86],
        ],
        6,
        1,
        s,
      );
      form(
        [
          [0.152, 0.082, 0.082, 0.96],
          [0.18, 0.081, 0.081, 0.87],
        ],
        6,
        3,
        s,
      );
      form(
        [
          [0.169, 0.069, 0.067, 0.85],
          [0.254, 0.064, 0.061, 0.88],
          [0.314, 0.067, 0.064, 1.02],
          [0.469, 0.043, 0.046, 1.13],
        ],
        6,
        2,
        s,
      );
      form(
        [
          [0.443, 0.052, 0.054, 0.87],
          [0.475, 0.05, 0.054, 1.04],
        ],
        5,
        3,
        s,
      );
      form(
        [
          [0.464, 0.043, 0.043, 0.98],
          [0.514, 0.066, 0.053, 1.07],
          [0.575, 0.056, 0.046, 1.12],
          [0.612, 0.026, 0.031, 1.16],
        ],
        6,
        2,
        s,
        0,
        0,
        true,
      );
    } else {
      form(
        [
          [-0.056, 0.101, 0.102, 0.87],
          [0.211, 0.079, 0.08, 1.03],
        ],
        middle ? 5 : 3,
        1,
        s,
      );
      form(
        middle
          ? [
              [0.179, 0.077, 0.072, 0.87],
              [0.263, 0.067, 0.07, 0.96],
              [0.481, 0.05, 0.052, 1],
              [0.585, 0.062, 0.057, 1.17],
            ]
          : [
              [0.195, 0.088, 0.083, 0.91],
              [0.568, 0.077, 0.072, 1.11],
            ],
        middle ? 4 : 3,
        2,
        s,
        0,
        0,
        true,
      );
    }
  }
  if (middle)
    for (let j = 0; j <= 4; j++) {
      const b = v.length / 3;
      for (const s of [-1, 1]) {
        v.push(0.096 * s, 0.51 + j * 0.16, 0);
        info.push(6, 2, 0.85 + 0.15 * (j % 2));
      }
      if (j) ii.push(b - 2, b - 1, b, b - 1, b + 1, b);
    }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
  g.setAttribute('seatData', new T.Float32BufferAttribute(info, 3));
  g.setIndex(ii);
  return g;
}
const vertexShader = `
attribute vec3 seatData;
uniform float clockTime;
uniform float reaction;
uniform float travel;
uniform vec3 haze;
uniform float daylight;
varying vec3 vTint;
vec3 armVector(vec3 p,vec2 a){
 vec2 c=cos(a),s=sin(a);
 p.yz=mat2(c.x,s.x,-s.x,c.x)*p.yz;
 p.xy=mat2(c.y,-s.y,s.y,c.y)*p.xy;
 return p;
}
void main(){
 // A packed instance record stores seat coordinates, scale, three colours,
 // a depth value for bowl shading and an individual animation offset.
 vec4 seat=instanceMatrix[0];
 vec4 kit=instanceMatrix[1];
 vec4 skin=instanceMatrix[2];
 vec4 accent=instanceMatrix[3];
 float seed=kit.w, id=seatData.x, side=seat.w;
 float phase=seed*78.38;
 float clock=mod(clockTime,8192.);
 float ripple=sin((seat.z+modelMatrix[3].z-travel)*.208-clock*3.26+skin.w*.48+side*1.11);
 float wave=smoothstep(.76,.99,ripple);
 float pop=sin(phase+clock*(4.6+2.4*seed));
 float cheer=clamp(reaction*(.9+.27*pop)+wave*.96,0.,1.);
 float hop=max(0.,pop)*(.009+cheer*.14)*step(.22,seed);
 vec3 p=position;
 float style=fract(seed*13.81);
 float fan=fract(seed*7.51);
 float clap=.5+.5*sin(phase+clock*(10.4+seed*3.));
 float limb=seatData.y;
 float turn=sin(clock*2.4+phase)*.051;
 if(abs(limb)>.1){
  float hand=sign(limb);
  float upright=smoothstep(.71,.98,seed+hand*.154+.098*pop);
  float reach=mix(upright,1.,cheer);
  float swing=sin(phase+clock*(7.+seed*2.));
  float clapping=step(.46,fan);
  float sway=sin(clock*4.88+phase+hand);
  // Keep each link at its actual length. A clapping fan bends the upper
  // arm inward first, then brings the palms together in front of the chest.
  vec2 upper=vec2(mix(2.73,2.17,clapping)+.105*swing,mix(-.29,.27,clapping)*hand);
  vec2 lower=vec2(mix(1.49+.21*pop,.90-.19*clap,clapping),hand*mix(-.15,-.09-.47*clap,clapping));
  upper=mix(upper,vec2(.49+.22*swing,hand*(.55+.31*sway)),reach);
  lower=mix(lower,vec2(.05+.19*sway,hand*(.14+.29*swing)),reach);
  if(limb>1.5){
   if(seed<.891){p=vec3(0.);}
   else{
    float u=p.y-.51;
    p.x+=u*.66;
    p.z+=u*.32*sin(clock*15.+phase+u*6.);
    p.y-=.64*u*u;
   }
  }
  vec3 hinge=vec3(0.,.26,0.);
  if(p.y<=.26)p=armVector(p,upper);
  else p=armVector(hinge,upper)+armVector(p-hinge,lower);
  p+=vec3(hand*.218,1.136,.027);
 }else{
  if(abs(id-8.)<.4)p.y=1.319+(p.y-1.319)*(.7+cheer*.94);
  if(p.y>1.267){
   float nod=.12*pop-.094*cheer;
   p.z+=(p.y-1.31)*nod;
   p.x+=(p.y-1.29)*.126*sin(phase+clock*3.2);
   if(abs(id-4.)<.3){
    p.y+=smoothstep(1.472,1.592,p.y)*(.104*style-.052);
    p.x*=1.+.085*style;
   }
  }
 }
 if(abs(id-5.)<.31&&style<.72){p=vec3(0.,1.47,0.);}
 // Half the stand is seated at rest. Fans rise in groups on a score.
 float squat=(1.-smoothstep(.1,.5,seed))*.332*(1.-cheer);
 p.z+=squat*smoothstep(.05,.43,p.y)*(1.-smoothstep(.46,.88,p.y));
 p.y-=squat*smoothstep(.42,.88,p.y);
 p.x=p.x*(.926+.13*fract(seed*25.8))+turn*max(0.,p.y-.43);
 p.y*=accent.w*(.986+.014*pop);
 p.y+=hop;
 p.z+=.064*pop*min(1.,p.y);
 float face=-clamp((seat.z+modelMatrix[3].z)*.06,-.85,.76)*side+.084*pop+.15*(fan-.5);
 p.xz=mat2(cos(face),-sin(face),sin(face),cos(face))*p.xz;
 if(abs(side)>.1)p=vec3(-side*p.z,p.y,side*p.x);
 vec4 mv=modelViewMatrix*vec4(seat.xyz+p,1.);
 gl_Position=projectionMatrix*mv;
 vec3 col=id<.5?vec3(.158,.171,.24):id<1.5?kit.rgb:id<2.5?skin.rgb:id<3.5?accent.rgb:
   id<4.5?mix(vec3(.083,.054,.087),vec3(.547,.338,.155),smoothstep(.41,.94,fract(seed*12.))):
   id<5.5?(seed>.36?accent.rgb:vec3(.142,.103,.131)):
   id<6.5?mix(accent.rgb,vec3(1.),.3):id<7.5?vec3(.96,.91,.86):vec3(.244,.095,.11);
 float overhead=.56+.25*smoothstep(.62,1.57,p.y)+.23*daylight;
 float shade=mix(.71,1.,smoothstep(.33,1.52,p.y));
 float beam=max(0.,sin(clock*1.6+seat.z*.17+modelMatrix[3].z*.17-travel*.17+side*2.));
 col*=seatData.z*(1.-.26*skin.w)*(.76+cheer*.13+.06*beam)*shade*overhead;
 col+=vec3(.034,.026,.025)*smoothstep(1.25,1.7,p.y)*(.5+.5*beam);
 col+=mix(vec3(.057,.048,.114),vec3(.066,.056,.094),daylight);
 float dist=smoothstep(19.,89.,-mv.z);
 vTint=mix(col,haze,.74*dist+.036);
}`;
const fragmentShader = `varying vec3 vTint;
void main(){
 gl_FragColor=sRGBTransferEOTF(vec4(vTint,1.));
 #include <colorspace_fragment>
}`;
const swatch = (s) => s.split(' ').map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
const skin = swatch('f7bd93 8e4737 f19965 e6ae82 af6542 783822 e49677 cc8155');
const shirts = [
  swatch(
    '551db5 8836ba ffa41b 382968 ffca22 efe8e0 8350cc d68611 f6b51a ffbe22 513a9d 583e86 f2bf4d b795e5 252d5a 495aaa d64968 33195d',
  ),
  swatch(
    'c71627 ca2532 f84347 f6ecde d71c29 971831 ffca30 e11732 cd0922 831e37 d9ddf1 343658 c7171e e12c40 e3a623 e32e38 a11b23 36549c',
  ),
];
const gear = [swatch('ffbd11 ffe03c 7e4ab0 fef4de'), swatch('ffcc2f fc3740 ffefa2 fffefe')];
function populate(groups, key, side, field, open, end = false) {
  for (const part of groups) part.count = 0;
  let seed = Math.imul(0x9e3779b1, key ^ 0x9abc1375);
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  const pick = (palette) => palette[Math.floor(rand() * palette.length)];
  const span = field ? 28.16 : 30.72,
    per = end ? 39 : field ? 45 : 48,
    rows = end ? (field ? 8 : 11) : field ? 10 : 8;
  for (let tier = 0; tier < (open || end ? 1 : 2); tier++)
    for (let row = 0; row < rows; row++) {
      const x = field ? 7.95 + tier * 4.55 + 0.475 * (row + 0.5) : 8.02 + 5.3 * tier + 0.61 * row;
      const y = field ? 1.3 + tier * 6.85 + 0.532 * row : 1.14 + 7.6 * tier + 0.71 * row;
      const part = groups[end || tier ? 0 : row < 4 ? 2 : 1],
        a = part.instanceMatrix.array;
      for (let i = 0; i < per; i++) {
        const z = ((i + 0.5) / per - 0.5) * (end ? 25 : span) + (rand() - 0.5) * 0.083;
        if (
          !end &&
          (field ? Math.abs(z) < 0.7 : Math.abs(z + side * 11) < 0.84 || Math.abs(z - side * 4) < 0.84)
        )
          continue;
        if (rand() < (field ? 0.048 : 0.037)) continue;
        const off = part.count++ * 16;
        a[off] = end ? z : side * x;
        a[off + 1] = end ? 0.45 + row * 0.634 : y;
        a[off + 2] = end ? -row * 0.58 : z;
        a[off + 3] = side;
        a.set(pick(shirts[+field]), off + 4);
        a[off + 7] = rand();
        a.set(pick(skin), off + 8);
        a[off + 11] = (tier + row / rows) * 0.53;
        a.set(pick(gear[+field]), off + 12);
        a[off + 15] = 0.85 + 0.24 * rand();
      }
    }
  for (const part of groups) part.instanceMatrix.needsUpdate = true;
}
export function stand(scene, field) {
  const dark = [0.318, 0.234, 0.457],
    sky = [0.319, 0.313, 0.42];
  const uniforms = {
    clockTime: { value: 0 },
    reaction: { value: 0 },
    travel: { value: 0 },
    daylight: { value: +field },
    haze: { value: new T.Vector3(...(field ? sky : dark)) },
  };
  const material = new T.ShaderMaterial({ vertexShader, fragmentShader, uniforms, side: T.DoubleSide });
  const fine = spectator(2),
    mid = spectator(1),
    coarse = spectator(0),
    bowl = new T.Group(),
    blocks = new Map();
  scene.add(bowl);
  const make = (size = field ? 900 : 768) => {
    const p = new T.InstancedMesh(coarse, material, size);
    p.frustumCulled = false;
    p.name = 'Grandstand';
    bowl.add(p);
    return p;
  };
  const end = make(429);
  end.position.z = field ? -77 : -62;
  populate([end], 11, 0, field, true, true);
  function section(side, z, open, kind, index, slot, block) {
    const id = slot * 4 + block;
    if (!blocks.has(id))
      blocks.set(id, [make(field ? 450 : 384), make(field ? 270 : 192), make(field ? 180 : 192)]);
    const m = blocks.get(id);
    const key = (Math.imul(index + 3, 747796405) ^ visualSeed) | 0;
    if (key !== m.seatKey || m.open !== open || m.side !== side) {
      populate(m, key, side, field, open);
      m.seatKey = key;
      m.open = open;
      m.side = side;
    }
    // Preserve the original order of the seeded seat draws. Switch the
    // geometry by bank so the distant and upper tiers stay inexpensive.
    const near = z > -24 && z < 18 && quality > 0.77;
    m[0].geometry = coarse;
    m[1].geometry = near ? mid : coarse;
    m[2].geometry = near ? fine : z > -38 && z < 21 ? mid : coarse;
    for (const part of m) {
      part.visible = part.count > 0;
      part.position.z = z;
    }
  }
  let visualSeed = 0,
    quality = 1;
  const tint = new T.Color();
  return {
    bowl,
    dispose() {
      fine.dispose();
      mid.dispose();
      coarse.dispose();
    },
    move(r, q) {
      tint.copy(scene.fog.color).convertLinearToSRGB();
      uniforms.haze.value.set(tint.r, tint.g, tint.b);
      quality = q;
      visualSeed = r.visualSeed;
      uniforms.clockTime.value = r.t;
      uniforms.travel.value = r.distance % ((Math.PI * 2) / 0.208);
      const age = r.t - (r.cheerAt ?? -100);
      uniforms.reaction.value = Math.min(1, age * 9) * Math.max(0, Math.min(1, (2.2 - age) * 0.8));
      for (const m of blocks.values()) for (const part of m) part.visible = false;
      if (field) fieldSections(r, section);
      else
        for (let i = 0; i < 5; i++) {
          const z = ((r.distance + 30.72 * i + 122.88) % 153.6) - 115.2;
          if (z > 24 || z < -99) continue;
          for (let side of [-1, 1]) {
            section(
              side,
              z,
              false,
              0,
              Math.round((r.distance - z + 7.68) / 30.72) * 2 + (side + 1) / 2,
              i,
              side + 1,
            );
          }
        }
    },
  };
}
