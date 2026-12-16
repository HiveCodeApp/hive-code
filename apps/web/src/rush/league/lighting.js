import * as T from './engine.js';
import { canvas, flat, mesh, put, pi, cos, sin } from './art.js';

// A small planar reflection pass gives the lacquered court the colours of
// the live action. Omit the floor in that pass and filter vertically for gloss.
export function surfaceLighting(field, material) {
  const reflection = field
    ? null
    : new T.WebGLRenderTarget(896, 504, { minFilter: T.LinearFilter, magFilter: T.LinearFilter });
  const uniforms = {
    floorReflection: { value: reflection?.texture },
    gloss: { value: 0 },
    gameTime: { value: 0 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'varying vec4 clip;\nvarying vec3 world;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
    clip=gl_Position;world=(modelMatrix*vec4(transformed,1.)).xyz;`,
      );
    shader.fragmentShader =
      'varying vec4 clip; varying vec3 world;uniform sampler2D floorReflection; uniform float gloss,gameTime;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
    float side=smoothstep(3.75,7.55,abs(world.x));
    float pool=.5+.5*cos(12.56637*vMapUv.y);
    diffuseColor.rgb*=1.01-.34*side+.13*pool;
    float wash=sin(6.283*vMapUv.y+1.65*gameTime+world.x*.62);
    diffuseColor.rgb+=pow(max(0.,wash),9.)*.08*vec3(.72,.78,1.);
    ${
      field
        ? ''
        : `
    if(gloss>.0){
      vec2 coord=.5+.5*clip.xy/clip.w;
      vec2 stepY=vec2(0.,.002+.004*coord.y);
      vec3 bounce=.34*texture2D(floorReflection,coord).rgb;
      bounce+=.22*texture2D(floorReflection,coord+stepY).rgb+.22*texture2D(floorReflection,coord-stepY).rgb;
      bounce+=.11*texture2D(floorReflection,coord+2.8*stepY).rgb+.11*texture2D(floorReflection,coord-2.8*stepY).rgb;
      diffuseColor.rgb=mix(diffuseColor.rgb,bounce,gloss*(.13+.19*smoothstep(.14,.91,coord.y)));
    }`
    }
  `,
      );
  };
  material.customProgramCacheKey = () => (field ? 'turf' : 'parquet');
  return { reflection, uniforms };
}
export function flashes(scene) {
  const tex = canvas(128, 128, (q, w, h) => {
    const gr = q.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, '#fff');
    gr.addColorStop(0.2, '#aeeaffaa');
    gr.addColorStop(1, '#4565ff00');
    q.fillStyle = gr;
    q.fillRect(0, 0, w, h);
    q.fillStyle = 'white';
    q.fill(new Path2D('M64 6L67 60L122 64L68 67L64 122L61 68L6 64L60 60Z'));
  });
  const m = flat(tex, { transparent: true, blending: T.AdditiveBlending, depthWrite: false });
  const fans = new T.InstancedMesh(new T.PlaneGeometry(), m, 56);
  fans.frustumCulled = false;
  scene.add(fans);
  const temp = new T.Object3D();
  return (r, cam) => {
    fans.count = 0;
    for (let j = 0; j < 56; j++) {
      const pulse = Math.max(0, sin(j * 54.27 + r.t * (2.32 + (j % 9) * 0.31))) ** 36;
      if (pulse < 0.03) continue;
      const h = 2 + ((j * 8.73) % 11),
        side = j % 2 ? 1 : -1;
      temp.position.set(side * (7 + h * 0.79), h, -70 + ((r.distance + j * 48.331) % 69));
      temp.scale.setScalar(pulse * (r.powers.rush ? 3.1 : 1.72));
      temp.quaternion.copy(cam.quaternion);
      temp.updateMatrix();
      fans.setMatrixAt(fans.count++, temp.matrix);
    }
    fans.instanceMatrix.needsUpdate = true;
  };
}
export function beams(g, field) {
  const ramp = canvas(256, 512, (q, w, h) => {
    const gr = q.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#f8ffff87');
    gr.addColorStop(0.23, field ? '#78afff32' : '#9d94ff38');
    gr.addColorStop(1, '#4e68ff00');
    q.fillStyle = gr;
    q.fill(new Path2D('M111 0L145 0L256 512H0Z'));
  });
  const mat = flat(ramp, {
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
  });
  for (const s of [-1, 1])
    for (let z of [-9, 7]) {
      const beam = mesh(g, new T.PlaneGeometry(5, 22), mat, s * 7, 8, z);
      beam.rotation.z = -s * 0.66;
    }
}
