import * as T from './engine.js';

// A shallow projected map of the playable strip. Heights are preserved so
// objects in contact with the surface cast a tighter shadow than a high ball.
// The moving world is already camera-relative. Snapping a second camera
// onto a finite shadow frustum would lose precision on long runs.
export function groundPass(scene, field) {
  const target = new T.WebGLRenderTarget(1024, 1536, {
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  });
  const black = new T.Color(0);
  const cast = new T.ShaderMaterial({
    side: T.DoubleSide,
    vertexShader: `
   varying vec2 vHeight;
   void main(){
    vec4 v=vec4(position,1.);
    #ifdef USE_INSTANCING
     v=instanceMatrix*v;
    #endif
    vec3 w=(modelMatrix*v).xyz;
    vec2 offset=w.xz+vec2(-.335,.333)*w.y;
    gl_Position=vec4(offset.x/9.,(offset.y+11.)/18.,w.y*.302-.936,1.);
    vHeight=vec2(w.y,w.x);
   }`,
    fragmentShader: `
   varying vec2 vHeight;
   void main(){
    if(vHeight.x<.047||abs(vHeight.y)>8.1)discard;
    float strength=1./(1.+.348*vHeight.x);
    gl_FragColor=vec4(strength,0.,0.,1.);
   }`,
  });
  const sample = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      blocks: { value: target.texture },
      tint: { value: new T.Vector3(...(field ? [0.026, 0.064, 0.166] : [0.137, 0.059, 0.196])) },
    },
    vertexShader: `varying vec2 p;void main(){
   p=vec2(uv.x,1.-uv.y);
   gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }`,
    fragmentShader: `varying vec2 p;uniform sampler2D blocks;uniform vec3 tint;
  void main(){
    vec2 d=vec2(.0025,.00125);
    float body=texture2D(blocks,p).r;
    vec4 close=vec4(texture2D(blocks,p+d).r,texture2D(blocks,p-d).r,
                    texture2D(blocks,p+vec2(d.x,-d.y)).r,texture2D(blocks,p+vec2(-d.x,d.y)).r);
    vec2 w=2.57*d;
    float soft=texture2D(blocks,p+vec2(w.x,0.)).r+texture2D(blocks,p-vec2(w.x,0.)).r+
               texture2D(blocks,p+vec2(0.,w.y)).r+texture2D(blocks,p-vec2(0.,w.y)).r;
    float edge=smoothstep(.0,.141,p.y)*(1.-smoothstep(.87,1.,p.y))*(1.-smoothstep(.4,.5,abs(p.x-.5)));
    float alpha=body*.122+dot(close,vec4(.143))+soft*.0765;
    gl_FragColor=sRGBTransferEOTF(vec4(tint,.585*alpha*edge));
    #include <colorspace_fragment>

  }`,
  });
  const mat = new T.Mesh(new T.PlaneGeometry(18, 36), sample);
  mat.position.set(0, 0.015, -11);
  mat.rotation.x = -Math.PI / 2;
  mat.renderOrder = 1;
  scene.add(mat);
  // Put the opaque models on a separate layer. Billboards, light shafts,
  // the GPU crowd and markings on the playing surface are excluded.
  scene.traverse((m) => {
    if (
      m.isMesh &&
      m.material.isMeshPhongMaterial &&
      !m.material.transparent &&
      m.name !== 'surface' &&
      m.geometry.type !== 'PlaneGeometry'
    )
      m.layers.enable(1);
  });
  return {
    dispose() {
      cast.dispose();
      target.dispose();
    },
    draw(renderer, cam, active) {
      mat.visible = active;
      if (!active) return;
      const { background, overrideMaterial } = scene,
        mask = cam.layers.mask;
      const prev = renderer.getRenderTarget();
      try {
        scene.overrideMaterial = cast;
        scene.background = black;
        cam.layers.set(1);
        renderer.setRenderTarget(target);
        renderer.render(scene, cam);
      } finally {
        scene.background = background;
        scene.overrideMaterial = overrideMaterial;
        cam.layers.mask = mask;
        renderer.setRenderTarget(prev);
      }
    },
    hide() {
      mat.visible = false;
    },
  };
}
