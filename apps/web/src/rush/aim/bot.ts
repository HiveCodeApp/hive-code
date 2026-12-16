import * as T from 'three';

// Each panel owns its edges so bevels stay crisp when the parts are batched.
class Panels {
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private paint = new T.Color();

  face(color: T.ColorRepresentation, a: T.Vector3, b: T.Vector3, c: T.Vector3, d?: T.Vector3) {
    const i = this.positions.length / 3;
    const { r, g, b: blue } = this.paint.set(color);
    for (const p of d ? [a, b, c, d] : [a, b, c]) {
      this.positions.push(p.x, p.y, p.z);
      this.colors.push(r, g, blue);
    }
    this.indices.push(i, i + 1, i + 2);
    if (d) this.indices.push(i, i + 2, i + 3);
  }

  geometry() {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    return geometry;
  }
}

function helmet(tracking: boolean) {
  // Cut the visor and lights into the sphere itself. Even the corners lie on
  // the hit radius. Baked sunlight keeps the two target colors distinct in shade.
  const shell = new Panels();
  const shade = new T.Color(tracking ? 0xe67204 : 0xbf0c34);
  const sun = new T.Color(tracking ? 0xffcf0b : 0xff3428);
  const glint = new T.Color(tracking ? 0xfff5ac : 0xffb187);
  const key = new T.Vector3(-0.48, 0.72, 0.5).normalize();
  const meridians = [5, 18, 31, 47, 59, 70, 81, 95, 110, 125, 140, 155, 170, 180];
  const columns = [...meridians.map((x) => -x).reverse(), 0, ...meridians];
  const rows = [-90, -75, -60, -45, -31, -17, -6, 5, 15, 30, 45, 60, 75, 90];
  const rings = rows.map((y) =>
    columns.map((x) => {
      const corner = Math.abs(x) === 47 && (y === 15 || y === -17);
      const brow = y === -6 || y === 5 ? Math.min(2, Math.abs(x) * 0.16 - 4) : 0;
      const yaw = T.MathUtils.degToRad(corner ? Math.sign(x) * 40 : x);
      return new T.Vector3().setFromSphericalCoords(0.16, T.MathUtils.degToRad(90 - y - brow), yaw);
    }),
  );
  for (let j = 0; j < rows.length - 1; j++) {
    for (let i = 0; i < columns.length - 1; i++) {
      const a = rings[j][i],
        b = rings[j][i + 1],
        c = rings[j + 1][i + 1],
        d = rings[j + 1][i];
      const x = Math.abs((columns[i] + columns[i + 1]) / 2);
      const y = rows[j];
      const light = a.clone().add(b).add(c).add(d).normalize().dot(key);
      const paint = shade.clone().lerp(sun, T.MathUtils.clamp(light + 0.57, 0, 1));
      if (light > 0.84) paint.lerp(glint, (light - 0.84) * 5);
      if (x < 47 && y >= -17 && y < 15) {
        const eye = y === -6 && x > 5 && x < 31;
        paint.set(eye ? 0xcaffff : y === 5 ? 0x192b47 : 0x07142a);
      } else if (x > 59 && x < 70 && y === -6) paint.set(0xfff8dd);
      shell.face(paint, a, b, c, d);
    }
  }
  return new T.Mesh(shell.geometry(), new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
}

function chassis() {
  const body = new Panels();
  const ink = 0x142339,
    joint = 0x33485e,
    bone = 0xfff8df,
    trim = 0xa8bfcb,
    mint = 0x28ffdf;
  // Eight-sided shells with a tapered waist and chamfered ends.
  function part(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    depth: number,
    taper = 1,
    roll = 0,
    pitch = 0,
  ) {
    const center = new T.Vector3(x, y, z);
    const rotation = new T.Euler(pitch, 0, roll);
    const point = (u: number, v: number, t: number) =>
      new T.Vector3((u * w) / 2, (v * h) / 2, (t * depth) / 2).applyEuler(rotation).add(center);
    const outline = [
      [-0.56, 1],
      [0.56, 1],
      [1, 0.56],
      [1, -0.56],
      [0.56, -1],
      [-0.56, -1],
      [-1, -0.56],
      [-1, 0.56],
    ];
    const ring = (v: number, width: number, bevel: number) =>
      outline.map(([u, t]) => point(u * width * bevel, v, t * bevel));
    const rings = [ring(-1, taper, 0.74), ring(-0.72, taper, 1), ring(0.72, 1, 1), ring(1, 1, 0.74)];
    const top = point(0, 1, 0),
      bottom = point(0, -1, 0);
    for (let i = 0; i < 8; i++) {
      const k = (i + 1) % 8;
      body.face(color, bottom, rings[0][k], rings[0][i]);
      body.face(color, top, rings[3][i], rings[3][k]);
      for (let j = 0; j < 3; j++)
        body.face(color, rings[j][i], rings[j][k], rings[j + 1][k], rings[j + 1][i]);
    }
  }

  part(ink, 0, -0.195, 0, 0.16, 0.15, 0.15);
  part(mint, 0, -0.198, 0, 0.17, 0.023, 0.16);
  part(ink, 0, -0.42, -0.022, 0.49, 0.39, 0.27, 0.61);
  part(bone, 0, -0.37, 0.035, 0.45, 0.25, 0.246, 0.69);
  // Two forward chevrons on the breastplate.
  const badge = (x: number, y: number) => new T.Vector3(x, -0.37 + y, 0.159);
  for (const x of [-0.055, 0.005]) {
    for (const s of [-1, 1]) {
      const a = badge(x + 0.03, 0),
        b = badge(x + 0.065, 0);
      const c = badge(x + 0.035, s * 0.05),
        d = badge(x, s * 0.05);
      if (s > 0) body.face(ink, a, b, c, d);
      else body.face(ink, d, c, b, a);
    }
  }
  part(joint, 0, -0.616, -0.02, 0.235, 0.19, 0.18);
  part(ink, 0, -0.724, -0.023, 0.34, 0.176, 0.212, 0.76);
  part(trim, 0, -0.694, 0.078, 0.145, 0.052, 0.035);
  for (const s of [-1, 1]) {
    // Loose elbows and staggered feet give the hovering runner a ready stance.
    part(ink, s * 0.294, -0.46, -0.028, 0.117, 0.294, 0.14, 0.86, s * 0.22);
    part(bone, s * 0.277, -0.336, -0.016, 0.165, 0.18, 0.202, 1.14, s * 0.27);
    part(joint, s * 0.329, -0.59, -0.019, 0.116, 0.114, 0.125);
    part(bone, s * 0.322, -0.691, 0.047, 0.132, 0.216, 0.154, 0.74, -s * 0.14, -0.55);
    part(ink, s * 0.298, -0.813, 0.135, 0.115, 0.138, 0.132, 0.88, -s * 0.2, -0.48);
    const stride = s * 0.066;
    part(ink, s * 0.124, -0.92, -0.024 + stride / 2, 0.15, 0.335, 0.163, 0.78, s * 0.2, -stride * 3);
    part(trim, s * 0.154, -1.066, -0.025 + stride, 0.125, 0.135, 0.142);
    part(ink, s * 0.166, -1.232, -0.05 + stride, 0.127, 0.313, 0.147, 0.82, s * 0.06, 0.16);
    part(bone, s * 0.165, -1.207, -0.008 + stride, 0.149, 0.212, 0.155, 0.75, s * 0.06, 0.16);
    part(ink, s * 0.176, -1.392, -0.03 + stride, 0.167, 0.112, 0.232, 1.08);
    part(mint, s * 0.176, -1.449, -0.03 + stride, 0.15, 0.025, 0.207);
  }
  return new T.Mesh(body.geometry(), new T.MeshLambertMaterial({ vertexColors: true }));
}

function shadow() {
  const height = -1.596;
  const disc = new T.RingGeometry(0, 1, 24, 6);
  const p = disc.getAttribute('position');
  const colors = [];
  for (let i = 0; i < p.count; i++) {
    const radius = Math.hypot(p.getX(i), p.getY(i));
    colors.push(1, 1, 1, 0.38 * Math.max(0, 1 - radius ** 2) ** 3);
  }
  disc.setAttribute('color', new T.Float32BufferAttribute(colors, 4));
  disc.rotateX(-Math.PI / 2);
  const material = new T.MeshBasicMaterial({
    color: 0x162344,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new T.Mesh(disc, material);
  mesh.name = 'shadow';
  mesh.scale.set(0.52, 1, 0.34);
  mesh.position.y = height;
  return mesh;
}

/** Local origin is the center of the 0.16 m target. The runner faces +Z. */
export function createBot(tracking: boolean): T.Group {
  const bot = new T.Group();
  bot.add(helmet(tracking), chassis(), shadow());
  return bot;
}
