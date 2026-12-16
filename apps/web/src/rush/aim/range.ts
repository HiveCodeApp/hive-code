import * as T from 'three';

const floor = -1.6;
const plaster = 0xffedcf,
  limestone = 0xfff7e2,
  steel = 0x376578,
  enamel = 0x429696,
  brass = 0xffbc48;
const tau = Math.PI * 2;

export function createRange(scene: T.Scene): void {
  const sun = new T.DirectionalLight(0xfff1d9, 2.35);
  sun.position.set(-6, 10, 7);
  scene.add(sun, new T.HemisphereLight(0xe7f5ff, 0xead0bc, 2.05));
  scene.background = new T.Color(0x9adeff);
  scene.fog = new T.Fog(0xd8efff, 21, 60);

  const sky = new T.SphereGeometry(56, 32, 32);
  const skyColors = [];
  const horizon = new T.Color(0xfff6df),
    blue = new T.Color(0x72ceff),
    zenith = new T.Color(0x2484d7);
  const tint = new T.Color();
  for (let i = 0; i < sky.attributes.position.count; i++) {
    const y = sky.attributes.position.getY(i) / 56;
    tint.copy(horizon).lerp(blue, T.MathUtils.smoothstep(y, -0.06, 0.35));
    tint.lerp(zenith, T.MathUtils.smoothstep(y, 0.25, 0.9));
    skyColors.push(tint.r, tint.g, tint.b);
  }
  sky.setAttribute('color', new T.Float32BufferAttribute(skyColors, 3));
  scene.add(
    new T.Mesh(
      sky,
      new T.MeshBasicMaterial({
        side: T.BackSide,
        depthWrite: false,
        fog: false,
        vertexColors: true,
      }),
    ),
  );

  // Bake the sun and cool reflected light into the facets. The entire static
  // courtyard, including its skyline and paint, shares one opaque draw call.
  const positions: number[] = [],
    colors: number[] = [];
  const frame = new T.Matrix4(),
    transform = new T.Matrix4(),
    part = new T.Object3D();
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3(),
    normal = new T.Vector3();
  const sunward = sun.position.clone().normalize();
  const shade = new T.Color(0xbacde6),
    light = new T.Color(0xfffaed),
    paint = new T.Color();
  const cube = new T.BoxGeometry().toNonIndexed();
  const drum = new T.CylinderGeometry(1, 1, 1, 16).toNonIndexed();
  const tuft = new T.DodecahedronGeometry();
  const roof = new T.ConeGeometry(Math.SQRT2, 1, 4).toNonIndexed();

  function triangle(p: T.Vector3, q: T.Vector3, r: T.Vector3, color: T.Color) {
    positions.push(p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z);
    for (let j = 0; j < 3; j++) colors.push(color.r, color.g, color.b);
  }

  function place(
    shape: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
    roll = 0,
    pitch = 0,
  ) {
    part.position.set(x, y, z);
    part.rotation.set(pitch, yaw, roll, 'YXZ');
    part.scale.set(w, h, d);
    part.updateMatrix();
    transform.multiplyMatrices(frame, part.matrix);
    paint.setHex(color);
    const vertices = shape.attributes.position;
    for (let i = 0; i < vertices.count; i += 3) {
      a.fromBufferAttribute(vertices, i).applyMatrix4(transform);
      b.fromBufferAttribute(vertices, i + 1).applyMatrix4(transform);
      c.fromBufferAttribute(vertices, i + 2).applyMatrix4(transform);
      T.Triangle.getNormal(a, b, c, normal);
      const sunlight = T.MathUtils.clamp(0.08 + 1.38 * normal.dot(sunward), 0, 1);
      triangle(a, b, c, tint.copy(shade).lerp(light, sunlight).multiply(paint));
    }
  }

  function box(color: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    place(cube, color, x, y, z, w, h, d);
  }

  // Two irregular ridgelines with a lower, offset fold on the nearer slopes.
  for (const radius of [46, 37]) {
    const ridge = [],
      fold = [];
    for (let i = 0; i < 76; i++) {
      const angle = (tau * i) / 76;
      const y =
        (radius === 46 ? 12 : 7) +
        2.6 * Math.sin(5 * angle + radius) +
        1.6 * Math.cos(11 * angle) +
        1.1 * Math.sin(i * 43);
      ridge.push(new T.Vector3(Math.sin(angle) * radius, y, -Math.cos(angle) * radius));
      fold.push(
        new T.Vector3(Math.sin(angle + 0.04) * (radius - 4), -3, -Math.cos(angle + 0.04) * (radius - 4)),
      );
    }
    for (let i = 0; i < ridge.length; i++) {
      const j = (i + 1) % ridge.length;
      triangle(ridge[i], fold[i], ridge[j], tint.setHex(ridge[i].y < ridge[j].y ? 0x77a5cc : 0x5485af));
      triangle(fold[i], fold[j], ridge[j], tint.setHex(0x6799ba));
    }
  }
  for (let i = 0; i < 10; i++) {
    const angle = (i * tau) / 10 + 0.15;
    frame
      .makeRotationY(angle)
      .setPosition(-40 * Math.sin(angle), 15 + 4 * Math.sin(i * 7), -40 * Math.cos(angle));
    place(tuft, 0xffffff, 0, 0, 0, 8, 0.8, 2);
    place(tuft, 0xffffff, -1, 0.8, 0, 3.2, 1.8, 1.8);
    place(tuft, 0xfffdf6, 2, 0.5, 0, 2.6, 1.1, 1.7);
  }

  // The town wraps around the roof, including the view back through the loggia.
  for (let i = 0; i < 36; i++) {
    const angle = (tau * i) / 36,
      r = 28 + 3 * Math.sin(i * 19);
    const h = 3.1 + 1.6 * Math.cos(7 * angle) + 1.2 * Math.sin(i * 8);
    frame.makeRotationY(angle).setPosition(-r * Math.sin(angle), 0, -r * Math.cos(angle));
    box([0xffe3c1, limestone, 0xffd49e, 0xd9edef][i % 4], 0, h / 2 - 2, 0, 5, h + 4, 4);
    box(limestone, 0, h, 0, 5.3, 0.25, 4.3);
    if (i % 3) place(roof, 0xda8f64, 0, h + 0.65, 0, 2.73, 1.1, 2.22, Math.PI / 4);
    else box(plaster, 1, h + 0.6, -0.4, 1.8, 1.2, 1.8);
    for (const x of [-1.45, 0, 1.45]) box(0x598293, x, h - 1, 2, 0.66, 1.1, 0.1);
    if (i % 4 === 1) place(tuft, 0x447e71, 2.3, h - 0.3, 2.4, 0.77, 3.2, 0.77);
  }
  frame.identity();

  // Limestone pavers, a pair of painted rails and short distance graduations.
  const paving = new T.PlaneGeometry().rotateX(-Math.PI / 2).toNonIndexed();
  place(paving, 0xc1b29f, 0, floor - 0.01, -5, 26, 1, 28);
  for (let x = -5; x <= 5; x++) {
    for (let z = -5; z <= 5; z++) {
      const stone = [0xe3d5bf, 0xe6d8c3, 0xe1d3be, 0xe5d6c0][Math.abs(7 * x + 13 * z) % 4];
      place(paving, stone, x * 2.35, floor, z * 2.5 - 5, 2.334, 1, 2.484);
    }
  }
  function line(color: number, x: number, z: number, w: number, d: number) {
    place(paving, color, x, floor + 0.004, z, w, 1, d);
  }
  const arc = new T.RingGeometry(2.96, 3.04, 32, 1, tau / 8, tau / 4).toNonIndexed();
  place(arc, limestone, 0, floor + 0.004, 0, 1, 1, 1, 0, 0, -Math.PI / 2);
  line(brass, 0, -3.22, 0.13, 0.28);
  for (const side of [-1, 1]) {
    line(limestone, side * 7.9, -9, 0.09, 14);
    line(0xe7ad55, side * 8.12, -9, 0.18, 14);
    for (let i = 2; i <= 16; i++) {
      const width = i % 5 ? 0.23 : 0.9;
      line(limestone, side * (7.82 - width / 2), -i, width, 0.09);
    }
    for (const z of [-5, -10, -15]) {
      line(limestone, side * 2.65, z, 0.86, 0.085);
      line(limestone, side * 3.12, z + 0.23, 0.08, 0.55);
    }
    line(steel, side * 2, 0, 0.14, 2.65);
    line(brass, side * 1.78, 0, 0.14, 2.65);
    line(limestone, 0, side * 1.28, 3.4, 0.09);
  }

  // Keep the face-height band of the far parapet free of high-contrast detail.
  box(plaster, 0, -0.15, -17.9, 23, 2.9, 0.8);
  box(0xd7ba96, 0, -1.37, -17.45, 22, 0.46, 0.2);
  box(0xcba986, 0, 1.21, -17.44, 22, 0.16, 0.17);
  box(limestone, 0, 1.37, -17.87, 23, 0.21, 1.19);
  for (const side of [-1, 1]) {
    const x = side * 8.55;
    box(0xf8dfbc, x, 0.48, -18.55, 4.8, 4.16, 2.72);
    box(0xcaa884, x, 2.43, -17.14, 4.8, 0.19, 0.16);
    box(limestone, x, 2.65, -18.55, 5.16, 0.25, 3.16);
    box(0xc8af92, x, -1.4, -17.05, 4.8, 0.4, 0.3);
    for (const dx of [-2.13, 2.13]) box(plaster, x + dx, 0.5, -17.1, 0.32, 3.8, 0.3);
    box(steel, x, 1.82, -17.12, 1.95, 0.28, 0.27);
    for (let i = -2; i <= 2; i++) box(0xb2faf2, x + i * 0.33, 1.82, -16.97, 0.24, 0.09, 0.06);
  }

  // Carve actual openings through the arcades so the reveals have depth
  // when strafing. Work in a local frame with +Z facing into the court.
  const arch = new T.Shape();
  arch.moveTo(-2.5, floor);
  arch.lineTo(-1.68, floor);
  arch.absarc(0, 0.57, 1.68, Math.PI, 0, true);
  arch.lineTo(1.68, floor);
  arch.lineTo(2.5, floor);
  arch.lineTo(2.5, 3.08);
  arch.lineTo(-2.5, 3.08);
  arch.closePath();
  const opening = new T.ExtrudeGeometry(arch, { depth: 1, bevelEnabled: false, curveSegments: 7 });
  function arcade(count: number, open: boolean) {
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * 5;
      place(opening, plaster, x, 0, -0.86, 1, 1, 0.86);
      for (const side of [-1, 1]) {
        box(limestone, x + side * 2.09, 0.54, -0.4, 0.94, 0.17, 1.03);
        box(0xd4bb9a, x + side * 2.09, -1.35, -0.4, 0.93, 0.5, 1.04);
      }
      box(limestone, x, 2.26, 0.04, 0.44, 0.44, 0.18);
      if (open && x !== 0) {
        box(plaster, x, -0.99, -1, 5, 1.22, 0.38);
        box(limestone, x, -0.35, -1, 5, 0.13, 0.51);
        continue;
      }
      box(0xccced0, x, 0.66, -2.12, 5, 4.52, 0.35);
      if (open || i % 2 === 1) {
        box(steel, x, -0.13, -1.87, 2.8, 2.94, 0.25);
        for (const side of [-1, 1]) {
          box(enamel, x + side * 0.65, -0.18, -1.72, 1.26, 2.84, 0.12);
          box(0x79bdbc, x + side * 0.65, 0.73, -1.64, 1.14, 0.1, 0.05);
          box(steel, x + side * 0.18, -0.32, -1.62, 0.09, 0.46, 0.11);
        }
        box(brass, x, 1.36, -1.73, 0.82, 0.09, 0.2);
      }
    }
    box(0xd1b595, 0, 2.95, 0.04, 5 * count, 0.22, 0.13);
    box(limestone, 0, 3.16, -0.36, 5 * count, 0.24, 1.24);
    box(steel, 0, 3.76, -0.32, 5 * count, 0.09, 0.1);
    for (let i = -count; i <= count; i++) box(steel, i * 2.5, 3.51, -0.32, 0.08, 0.55, 0.1);
  }
  for (const side of [-1, 1]) {
    frame.makeRotationY((-side * Math.PI) / 2).setPosition(side * 10.5, 0, -5);
    arcade(5, false);
  }
  frame.makeRotationY(Math.PI).setPosition(0, 0, 7.5);
  arcade(5, true);
  frame.identity();

  // A glazed, ribbed relay cupola above the old stucco signal house.
  const tower = -6.9;
  box(plaster, tower, 2, -21.7, 4.3, 6.5, 4.2);
  box(limestone, tower, 5.21, -21.7, 4.72, 0.31, 4.64);
  for (const dx of [-1.12, 0, 1.12]) {
    box(steel, tower + dx, 4.12, -19.55, 0.71, 1.23, 0.14);
    for (let i = 0; i < 4; i++) box(enamel, tower + dx, 3.7 + i * 0.25, -19.43, 0.72, 0.12, 0.16);
  }
  place(drum, steel, tower, 5.82, -21.7, 1.79, 1.03, 1.79);
  place(drum, brass, tower, 5.49, -21.7, 1.87, 0.16, 1.87);
  for (let i = 0; i < 12; i++) {
    const angle = (i * tau) / 12;
    place(
      cube,
      0x94ece6,
      tower + 1.79 * Math.sin(angle),
      5.96,
      -21.7 + 1.79 * Math.cos(angle),
      0.69,
      0.41,
      0.08,
      angle,
    );
  }
  place(drum, limestone, tower, 6.36, -21.7, 2, 0.21, 2);
  const dome = new T.SphereGeometry(1, 16, 5, 0, tau, 0, Math.PI / 2).toNonIndexed();
  place(dome, 0x248ca6, tower, 6.46, -21.7, 1.88, 1.67, 1.88);
  place(drum, brass, tower, 8.16, -21.7, 0.29, 0.32, 0.29);
  box(steel, tower, 9.04, -21.7, 0.08, 1.7, 0.08);
  place(cube, brass, tower + 0.77, 9.46, -21.7, 1.55, 0.52, 0.07, 0.23, -0.11);

  // A sunshade and cypresses break up the opposite roof line.
  for (const x of [5.25, 7.1, 9.15]) {
    const height = x === 7.1 ? 3.25 : 2.3;
    place(tuft, 0x417d65, x, height + 1.4, -21.5, 0.91, height, 0.95);
  }
  for (const x of [6.61, 10.04]) box(steel, x, 3.5, -17.6, 0.12, 1.62, 0.12);
  for (let i = 0; i < 9; i++) {
    const color = i % 2 ? limestone : brass;
    place(cube, color, 6.32 + i * 0.5, 4.48, -18.62, 0.5, 0.11, 3.45, 0, 0, 0.18);
    box(color, 6.32 + i * 0.5, 4.05, -16.92, 0.5, 0.32, 0.09);
  }
  for (const x of [-9.3, -5.1, 4.9, 9.5]) {
    for (let i = 0; i < 6; i++) {
      const size = 0.43 + 0.16 * Math.sin(i * 4);
      place(
        tuft,
        [0x468666, 0x69a95e, 0x97bf65][i % 3],
        x + i * 0.31 - 0.78,
        Math.abs(x) > 8 ? 2.85 : 1.66,
        Math.abs(x) > 8 ? -17.21 : -17.74,
        size,
        size,
        size,
      );
    }
  }

  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  scene.add(new T.Mesh(geometry, new T.MeshBasicMaterial({ vertexColors: true })));

  // Feather out contact shade over the paving and paint in one translucent pass.
  const shadowPositions: number[] = [],
    shadowColors: number[] = [];
  const ink = new T.Color(0x293f65);
  function shadow(x: number, z: number, w: number, d: number, dx: number, dz: number, opacity: number) {
    for (const [along, across] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
      [1, 1],
      [0, 1],
    ]) {
      shadowPositions.push(x + w * along + dx * across, floor + 0.009, z + d * along + dz * across);
      shadowColors.push(ink.r, ink.g, ink.b, opacity * (1 - across));
    }
  }
  shadow(-11, -17.48, 22, 0, 0, 0.92, 0.37);
  shadow(-11, 7.5, 22, 0, 0, -2.9, 0.38);
  shadow(-10.5, -17.5, 0, 25, 3.8, 0, 0.48);
  for (const side of [-1, 1]) {
    shadow(12.5 * side, -17.5, 0, 25, -3.5 * side, 0, 0.67);
    for (let i = 0; i <= 5; i++) shadow(side * 10.5, -18.35 + i * 5, 0, 1.7, -side * 0.9, 0, 0.42);
  }
  const shadows = new T.BufferGeometry();
  shadows.setAttribute('position', new T.Float32BufferAttribute(shadowPositions, 3));
  shadows.setAttribute('color', new T.Float32BufferAttribute(shadowColors, 4));
  scene.add(
    new T.Mesh(
      shadows,
      new T.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        forceSinglePass: true,
      }),
    ),
  );
}
