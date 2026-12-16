import * as T from './engine.js';

// Evaluate the same arc at every point along the ribbon. Replays can seek
// freely, including across a catch, without needing a history of positions.
export function flightPath(scene, field) {
  const geo = new T.PlaneGeometry(1, 1, 1, 26);
  const uniform = { fade: { value: 1 }, heat: { value: 0 } };
  const m = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    uniforms: uniform,
    vertexShader: `varying vec2 t;
   void main(){
    t=uv;
    vec4 p=modelViewMatrix*vec4(position,1.);
    vec3 span=(modelViewMatrix*vec4(normal,0.)).xyz;
    vec2 tangent=normalize(span.xy-span.z*p.xy/min(p.z,-.03)+vec2(.0001));
    p.xy+=vec2(tangent.y,-tangent.x)*(uv.x-.5)*(.12+.36*uv.y);
    gl_Position=projectionMatrix*p;
   }`,
    fragmentShader: `varying vec2 t; uniform float fade,heat;
   void main(){
    float u=t.x*2.-1.;
    float width=abs(u-.12*sin(14.7*t.y));
    float tail=pow(t.y,.76);
    float streak=(1.-smoothstep(.0,.16,width))*tail;
    float edge=1.-smoothstep(.0,1.,width);
    float wire=1.-smoothstep(.0,.048,abs(u+.48*sin(15.4*t.y)));
    vec3 col=mix(vec3(1.,.38,.08),vec3(1.,.70,.05),heat);
    col=mix(col,vec3(1.,1.,.89),streak+.57*wire);
    gl_FragColor=sRGBTransferEOTF(vec4(col,fade*tail*min(.99,.6*edge*edge+.33*wire+.68*streak)));
    #include <colorspace_fragment>

   }`,
  });
  const strip = new T.Mesh(geo, m);
  strip.visible = false;
  strip.frustumCulled = false;
  scene.add(strip);
  const pos = geo.attributes.position,
    dir = geo.attributes.normal;
  pos.setUsage(T.DynamicDrawUsage);
  dir.setUsage(T.DynamicDrawUsage);
  return (r, origin, ball) => {
    strip.visible = false;
    const p = r.pass;
    if (!p || !origin) return;
    const release = p.start + 0.165,
      age = r.t - release,
      span = p.hit - release;
    if (age <= 0.004 || age >= span + 0.126) return;
    strip.visible = true;
    uniform.heat.value = +p.perfect;
    uniform.fade.value = Math.min(1, age * 13) * Math.min(1, (span + 0.126 - age) / 0.126);
    const h = field ? 0.65 : 1.23,
      now = Math.min(age / span, 1);
    const dx = p.x - origin.x,
      dy = p.y - origin.y,
      dz = r.distance - p.at - origin.z;
    const correctionX = ball.x - (origin.x + now * dx);
    const correctionY = ball.y - (origin.y + now * dy + 4 * now * (1 - now) * h);
    const correctionZ = ball.z - (origin.z + now * dz);
    for (let i = 0; i <= 26; i++) {
      const u = Math.max(0, now - (Math.min(now, 0.247 / span) * i) / 26),
        k = (1 - i / 26) ** 3;
      for (let j = 2 * i; j < 2 * i + 2; j++) {
        pos.setXYZ(
          j,
          origin.x + u * dx + k * correctionX,
          origin.y + u * dy + 4 * u * (1 - u) * h + k * correctionY,
          origin.z + u * dz + k * correctionZ,
        );
        dir.setXYZ(j, dx, dy + 4 * (1 - 2 * u) * h, dz);
      }
    }
    pos.needsUpdate = dir.needsUpdate = true;
  };
}
