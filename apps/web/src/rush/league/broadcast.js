import * as T from './engine.js';

// Linear light for the bright pass, then a soft shoulder and a small amount
// of colour bleed at display resolution. UI lives above the WebGL canvas.
const vs = `varying vec2 vUV;
void main(){vUV=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const light = `uniform sampler2D picture;
 uniform vec2 pixel; varying vec2 vUV;
 vec3 readHighlight(vec2 p){
  vec3 c=texture2D(picture,p).rgb;
  float l=dot(c,vec3(.286,.598,.116));
  return smoothstep(.38,.925,l)*c;
 }
 void main(){
  vec2 d=1.59*pixel;
  vec3 col=readHighlight(vUV+d)+readHighlight(vUV-d);
  col+=readHighlight(vUV+vec2(-d.x,d.y))+readHighlight(vUV+vec2(d.x,-d.y));
  gl_FragColor=vec4(.2*(col+readHighlight(vUV)),1.);
 }`;
const blur = `uniform sampler2D light; uniform vec2 dir; varying vec2 vUV;
 void main(){
  vec3 c=texture2D(light,vUV).rgb*.22703;
  c+=.316215*(texture2D(light,vUV+1.38462*dir).rgb+texture2D(light,vUV-1.38462*dir).rgb);
  c+=.07027*(texture2D(light,vUV+3.23077*dir).rgb+texture2D(light,vUV-3.23077*dir).rgb);
  gl_FragColor=vec4(c,1.);
 }`;
const grade = `uniform sampler2D picture,light;uniform float warm,drive; varying vec2 vUV;
 void main(){
  vec3 color=texture2D(picture,vUV).rgb;
  vec3 glow=texture2D(light,vUV).rgb;
  vec2 q=(vUV-.5)*vec2(1.66,1.31);
  float edge=smoothstep(.24,1.39,dot(q,q));
  float y=dot(color,vec3(.247,.648,.105));
  float shadow=1.-smoothstep(.0,.33,y);
  vec3 sky=mix(vec3(.010,.004,.021),vec3(.007,.009,.017),warm);
  vec3 sun=mix(vec3(1.044,1.011,.996),vec3(1.042,1.006,.985),warm);
  color=mix(vec3(y),color,1.074);
  color*=sun*(1.-.156*shadow);
  color+=sky*shadow*.64;
  color*=1.-edge*.245;
  color+=glow*(.238+.083*drive)*(1.-min(vec3(.9),color*.85));
  color+=vec3(.05,.018,.003)*edge*drive;
  // Tiny deterministic triangular dither protects gradients in dim stands.
  float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  gl_FragColor=sRGBTransferOETF(vec4(clamp(color,.0,1.),1.))+vec4(vec3(noise*.0034),.0);
 }`;

export function broadcast(field) {
  const buffer = new T.WebGLRenderTarget(1, 1, { minFilter: T.LinearFilter, magFilter: T.LinearFilter });
  buffer.texture.colorSpace = T.SRGBColorSpace;
  const small = () =>
    new T.WebGLRenderTarget(1, 1, {
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      depthBuffer: false,
    });
  const a = small(),
    b = small(),
    quad = new T.PlaneGeometry(2, 2);
  const picture = { value: buffer.texture },
    pixel = { value: new T.Vector2() },
    dx = { value: new T.Vector2() },
    dy = { value: new T.Vector2() },
    drive = { value: 0 };
  const stages = [];
  function stage(frag, uniforms) {
    const m = new T.ShaderMaterial({
      uniforms,
      vertexShader: vs,
      fragmentShader: frag,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new T.Mesh(quad, m);
    mesh.frustumCulled = false;
    const layer = new T.Scene();
    layer.add(mesh);
    stages.push(m);
    return layer;
  }
  const filter = stage(light, { picture, pixel });
  const h = stage(blur, { light: { value: a.texture }, dir: dx });
  const v = stage(blur, { light: { value: b.texture }, dir: dy });
  const result = stage(grade, { picture, light: { value: a.texture }, warm: { value: +field }, drive });
  const stats = { calls: 0, triangles: 0 };
  return {
    stats,
    draw(renderer, scene, cam, r, on) {
      if (!on) {
        renderer.render(scene, cam);
        Object.assign(stats, renderer.info.render);
        return;
      }
      const { width: w, height: k } = renderer.domElement;
      if (buffer.width !== w || buffer.height !== k) {
        const x = Math.max(4, Math.ceil(w / 5)),
          y = Math.max(4, Math.ceil(k / 5));
        buffer.samples = w * k < 4650000 ? Math.min(2, renderer.capabilities.maxSamples) : 0;
        buffer.setSize(w, k);
        a.setSize(x, y);
        b.setSize(x, y);
        pixel.value.set(1 / w, 1 / k);
        dx.value.set(1.28 / x, 0);
        dy.value.set(0, 1.28 / y);
      }
      drive.value = r.powers.rush || r.blitz ? 1 : Math.max(0, 1 - (r.t - (r.cheerAt ?? -100)) * 1.39);
      try {
        renderer.setRenderTarget(buffer);
        renderer.render(scene, cam);
        Object.assign(stats, renderer.info.render);
        renderer.setRenderTarget(a);
        renderer.render(filter, cam);
        renderer.setRenderTarget(b);
        renderer.render(h, cam);
        renderer.setRenderTarget(a);
        renderer.render(v, cam);
      } finally {
        renderer.setRenderTarget(null);
      }
      renderer.render(result, cam);
    },
    dispose() {
      for (const x of [buffer, a, b, quad, ...stages]) x.dispose();
    },
  };
}
