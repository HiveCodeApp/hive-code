import * as T from 'three';
import { routes } from './course';

const tau = 2 * Math.PI;
const noise = (i: number) => T.MathUtils.euclideanModulo(Math.sin(i * 27.18 + 2) * 8943.23, 1);

// The islands sit outside the tilting playfield. Nearby foliage and far cliffs move
// at different rates as the camera follows the ball.
export function islands(view: T.Scene, level: number) {
  const { group, precision, bottom, decks } = routes[level];
  const frozen = group === 'Glacier' || (precision && decks.some((d) => d.surface === 'ice'));
  const dusk = !frozen && level % 3 === 2;
  const horizon = frozen ? '#dafaff' : dusk ? '#ffd5af' : '#c6f4ff';
  view.fog = new T.FogExp2(horizon, 0.016);
  const sky = new T.Mesh(
    new T.SphereGeometry(180, 32, 20),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        zenith: { value: new T.Color(frozen ? '#4645b8' : dusk ? '#925bd3' : '#1385ee') },
        haze: { value: new T.Color(horizon) },
      },
      vertexShader: `varying float altitude;
      void main(){altitude=position.y/180.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 zenith,haze; varying float altitude;
      void main(){gl_FragColor=vec4(mix(haze,zenith,smoothstep(-.08,.31,altitude)),1.);
      #include <colorspace_fragment>
      }`,
    }),
  );
  const water = new T.Mesh(
    new T.PlaneGeometry(360, 360),
    new T.ShaderMaterial({
      uniforms: {
        clock: { value: 0 },
        sea: { value: new T.Color(frozen ? '#5388c6' : dusk ? '#bc769f' : '#13c6d0') },
        haze: { value: new T.Color(horizon) },
      },
      vertexShader: `varying vec3 p;
      void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `varying vec3 p; uniform vec3 sea,haze; uniform float clock;
      void main(){
        float a=sin(p.z*2.+p.x*.5+clock)+cos(p.x*.88+p.z*4.7-clock*.7);
        float b=sin(.25*p.x+.31*p.z+clock*.32)+cos(.23*p.z);
        vec3 c=sea*(.83+.11*b)+vec3(.38)*smoothstep(1.72,1.98,a);
        gl_FragColor=vec4(mix(c,haze,smoothstep(17.,92.,distance(p,cameraPosition))),1.);
        #include <colorspace_fragment>
      }`,
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, precision ? bottom - 16 : -16, -34);
  view.add(sky, water);
  const matrix = new T.Object3D(),
    tone = new T.Color();
  const batches = new Map<T.BufferGeometry, Array<[T.Matrix4, T.Color]>>();
  const rock = new T.CylinderGeometry(0.85, 1, 1, 10);
  const crown = new T.IcosahedronGeometry(1, 0);
  const puff = new T.SphereGeometry(1, 8, 5);
  const pole = new T.CylinderGeometry(0.75, 1, 1, 8);
  const disc = new T.CylinderGeometry(1, 0.95, 1, 16);
  function part(
    shape: T.BufferGeometry,
    paint: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    matrix.position.set(x, y, z);
    matrix.scale.set(w, h, d);
    matrix.rotation.set(rx, ry, rz, 'YXZ');
    matrix.updateMatrix();
    if (!batches.has(shape)) batches.set(shape, []);
    batches.get(shape)!.push([matrix.matrix.clone(), tone.set(paint).clone()]);
  }
  function palm(x: number, y: number, z: number, s: number) {
    if (frozen) {
      part(pole, '#725478', x, y + 0.85 * s, z, 0.26 * s, 1.7 * s, 0.26 * s);
      for (let i = 0; i < 3; i++) {
        const r = (1.65 - 0.34 * i) * s;
        part(crown, '#17869b', x, y + (1.6 + i) * s, z, r, 1.1 * s, r);
        part(crown, '#f7ffff', x, y + (2 + i) * s, z, r * 0.91, 1.05 * s, r * 0.91);
      }
      return;
    }
    part(pole, '#b17244', x, y + 1.55 * s, z, 0.24 * s, 3.2 * s, 0.24 * s, 0, 0, 0.12);
    for (let j = 0; j < 9; j++) {
      const a = j * 2.4,
        r = j % 2 ? 1.1 : 0.8;
      part(
        crown,
        j % 2 ? '#38b968' : '#a7dd39',
        x + s * (Math.sin(a) * r - 0.18),
        y + s * (j % 2 ? 3.2 : 3.65),
        z + Math.cos(a) * r * s,
        0.5 * s,
        0.22 * s,
        1.5 * s,
        j % 2 ? 0.16 : -0.4,
        a,
      );
    }
    for (let j = 0; j < 3; j++)
      part(
        puff,
        '#ff8542',
        x + (j * 0.28 - 0.48) * s,
        y + 2.92 * s,
        z + 0.32 * s,
        0.21 * s,
        0.24 * s,
        0.21 * s,
      );
  }
  for (let i = 0; i < 40; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * ((precision ? 35 : 24) + noise(i) * 29),
      z = 12 - i * 2.96;
    const y = -10 + noise(i + 17) * 14;
    const w = 3 + noise(i + 62) * 5;
    const h = 18 + y - (precision ? bottom : 0);
    part(rock, frozen ? '#4866a5' : '#95778a', x, y - h / 2, z, w, h, w, 0, i);
    for (let j = 0; j < 8; j++) {
      const a = (tau * j) / 8;
      part(
        rock,
        frozen ? '#799fda' : j % 2 ? '#bd9090' : '#d8a187',
        x + Math.sin(a) * w * 0.82,
        y - h * 0.57,
        z + Math.cos(a) * w * 0.82,
        0.29 * w,
        h * (0.81 + 0.24 * noise(i + j)),
        0.28 * w,
        0,
        a,
      );
    }
    part(disc, frozen ? '#55c5e7' : '#277e69', x, y - 0.38, z, w, 0.85, w);
    part(disc, frozen ? '#effaff' : '#7bc746', x, y + 0.04, z, w * 0.95, 0.26, w * 0.95);
    palm(x - 0.43 * w, y, z, 0.7 + noise(i + 9));
    palm(x + 0.25 * w, y, z + 0.4 * w, 0.65 + noise(i + 2) * 0.6);
    if (i % 3 === 0) {
      // Solar relay nodes mark the archipelago.
      part(disc, '#446794', x, y + 0.52, z - 1, 1.5, 1, 1.5);
      part(pole, '#fcffed', x, y + 2.4, z - 1, 0.66, 4, 0.66);
      part(disc, '#3a71ac', x, y + 4, z - 1, 1.75, 0.5, 1.75);
      part(disc, '#f8ffff', x, y + 4.5, z - 1, 1.9, 0.58, 1.9);
      part(puff, '#ff703b', x, y + 5.1, z - 1, 0.7, 0.72, 0.7);
      part(pole, '#f7faf6', x, y + 6, z - 1, 0.07, 2, 0.07);
      part(puff, '#ffe672', x, y + 7, z - 1, 0.24, 0.24, 0.24);
    }
  }
  for (let i = 0; i < 30; i++) {
    const x = (noise(i + 3) - 0.5) * 185,
      y = 4 + noise(i + 71) * 18,
      z = -82 - noise(i + 25) * 55;
    for (let j = 0; j < 6; j++)
      part(
        puff,
        dusk ? '#ffdfce' : '#fffaff',
        x + j * 3,
        y + noise(i * j) * 1.5,
        z,
        5,
        1.7 + noise(i + j) * 3,
        4,
      );
  }
  for (const [shape, parts] of batches) {
    const batch = new T.InstancedMesh(shape, new T.MeshLambertMaterial(), parts.length);
    parts.forEach(([transform, color], i) => {
      batch.setMatrixAt(i, transform);
      batch.setColorAt(i, color);
    });
    view.add(batch);
  }
  return (camera: T.Camera, time: number) => {
    sky.position.copy(camera.position);
    water.material.uniforms.clock.value = time;
  };
}
