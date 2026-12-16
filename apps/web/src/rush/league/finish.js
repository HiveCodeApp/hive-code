import * as T from './engine.js';
import { canvas, mesh, pi } from './art.js';

// The packed fabric map has separate knit, grain and glint channels. Local
// projection keeps texture on the object, even through flips and replay.
function microtexture() {
  const tex = canvas(512, 512, (q, w, h) => {
    const data = q.createImageData(w, h),
      a = data.data;
    let seed = 433;
    const rnd = () => {
      seed = (Math.imul(1664525, seed) + 1013904223) | 0;
      return (seed >>> 0) / 4294967296;
    };
    for (let y = 0, j = 0; y < h; y++)
      for (let x = 0; x < w; x++, j += 4) {
        const line = y % 16,
          dx = ((x + ((y >> 4) & 1) * 8) % 16) - 8,
          dy = line - 8;
        const thread = Math.sin((dx + Math.cos(dy * 0.4)) * 0.7854);
        const d = Math.sqrt(dx * dx + dy * dy * 1.6);
        a[j] = 126 + thread * 28 + (rnd() - 0.5) * 42 + (d < 3.2 ? -96 : d < 4.3 ? 34 : 0);
        a[j + 1] = 255 * rnd();
        a[j + 2] =
          120 +
          66 * Math.cos(x * 0.0982 + y * 0.024544) +
          51 * Math.sin(y * 0.19635 + x * 0.12272) +
          18 * rnd();
        a[j + 3] = 255;
      }
    q.putImageData(data, 0, 0);
  });
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.colorSpace = '';
  tex.anisotropy = 4;
  return tex;
}
export function finish(scene, field) {
  const fabric = microtexture(),
    seen = new Set();
  const lights = { value: new T.Vector3(...(field ? [1, 0.793, 0.625] : [0.893, 0.87, 1])) };
  scene.traverse((m) => {
    const mat = m.material;
    if (
      !mat ||
      !mat.isMeshPhongMaterial ||
      mat.transparent ||
      seen.has(mat) ||
      Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile')
    )
      return;
    seen.add(mat);
    mat.customProgramCacheKey = () => 'arena-surface-v3';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.rushWeave = { value: fabric };
      shader.uniforms.houseLight = lights;
      const vary = 'varying vec3 vArena; varying vec2 vSurface;\n';
      shader.vertexShader =
        vary +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          `
    #include <project_vertex>
    vec4 venuePos=vec4(transformed,1.);
    #ifdef USE_INSTANCING
     venuePos=instanceMatrix*venuePos;
    #endif
    vArena=(modelMatrix*venuePos).xyz;
    vSurface=vec2(position.x+.756*position.z,position.y-.367*position.z);
   `,
        );
      shader.fragmentShader =
        vary +
        'uniform sampler2D rushWeave;uniform vec3 houseLight;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
    vec3 N=normalize(normal);
    vec3 V=normalize(vViewPosition);
    float edge=clamp(1.-dot(V,N),0.,1.);
    float lift=clamp(N.y*.51+.42,0.,1.);
    float floorBounce=smoothstep(.015,1.02,vArena.y);
    float fade=1.-smoothstep(5.,23.,length(vViewPosition));
    vec3 grain=texture2D(rushWeave,vSurface*2.35).rgb-.5;
    float fibre=grain.r*.24+grain.g*.069+grain.b*.036;
    float softRim=edge*edge*(.055+.174*lift)*fade;
    // Cool ambient occlusion, warm overhead bounce, grazing specular.
    vec3 shade=mix(vec3(.762,.774,.868),vec3(1.06,1.04,1.065),lift);
    shade*=.74+.26*floorBounce;
    outgoingLight*=shade*(1.+fibre*fade);
    outgoingLight+=houseLight*softRim*(.46+.49*sqrt(max(0.,dot(diffuseColor.rgb,vec3(.34)))));
    vec3 r=reflect(-V,N);
    float panel=pow(clamp(1.-5.6*abs(r.y-.617),0.,1.),3.);
    panel*=.24+.76*smoothstep(.12,.86,cos(r.x*29.));
    outgoingLight+=panel*houseLight*min(.27,.034+specular.r*.89)*fade;
    #include <opaque_fragment>
   `,
        );
    };
  });
  return { dispose: () => fabric.dispose() };
}

// A soft shadow built from projected joints gives the soles, elbows, knees
// and bouncing ball independent contact with the lane at any camera angle.
export function footwork(scene, nodes, field) {
  const pts = nodes.map(() => new T.Vector3());
  const temp = new T.Vector3();
  const shader = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      alpha: { value: 0.49 },
      joint: { value: pts },
      tint: { value: new T.Vector3(...(field ? [0.017, 0.061, 0.093] : [0.085, 0.026, 0.133])) },
    },
    vertexShader: `varying vec2 xy;void main(){
   xy=(uv-.5)*vec2(5.4,-5.8);
   gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }`,
    fragmentShader: `uniform float alpha;uniform vec3 joint[11];uniform vec3 tint;varying vec2 xy;
   float bone(vec3 a,vec3 b,float radius){
    vec2 span=b.xy-a.xy;
    float u=clamp(dot(xy-a.xy,span)/max(.00001,dot(span,span)),0.,1.);
    vec3 p=mix(a,b,u);
    float blur=.042+.089*p.z;
    float d=length(xy-p.xy);
    return (1.-smoothstep(max(.0,radius-blur),radius+blur,d))*(1./(1.+p.z*.49));
   }
   void main(){
    float shade=max(bone(joint[0],joint[1],.228),bone(joint[1],joint[2],.154));
    shade=max(shade,bone(joint[0],joint[3],.129));
    shade=max(shade,bone(joint[3],joint[4],.085));
    shade=max(shade,bone(joint[0],joint[5],.129));
    shade=max(shade,bone(joint[5],joint[6],.085));
    shade=max(shade,bone(joint[1],joint[7],.091));
    shade=max(shade,bone(joint[1],joint[8],.091));
    shade=max(shade,bone(joint[9],joint[10],.137));
    gl_FragColor=sRGBTransferEOTF(vec4(tint,shade*alpha));
    #include <colorspace_fragment>

   }`,
  });
  const shadow = mesh(scene, new T.PlaneGeometry(5.4, 5.8), shader);
  shadow.rotation.x = -pi / 2;
  return (r, pitch, cast) => {
    shader.uniforms.alpha.value = cast && r.ground < 0.08 ? 0.31 : 0.49;
    shadow.position.set(r.x, r.ground + 0.045, 0);
    shadow.rotation.x = -pi / 2 + pitch;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      node.getWorldPosition(temp);
      const h = Math.max(0, temp.y - r.ground);
      pts[i].set(temp.x - r.x - 0.335 * h, temp.z + 0.333 * h, h);
    }
  };
}
