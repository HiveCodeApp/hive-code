import * as T from 'three';
import { bend, deckDepth, elevation, routes, type Deck } from './course';

// Sample across each tile as well as along it so a bank has a continuous silhouette.
export function platform(deck: Deck, level: number) {
  const { slide, ring } = deck;
  // Unwrap a ring into radius and arc length for the checker grid.
  const left = ring?.inner ?? deck.left,
    right = ring?.outer ?? deck.right;
  const start = ring ? 0 : deck.start,
    end = ring ? Math.PI * (left + right) : deck.end;
  const positions: number[] = [],
    colors: number[] = [];
  const ice = deck.surface === 'ice',
    boost = deck.surface === 'boost';
  const { precision, group } = routes[level];
  const tier = Math.round(-deck.height / 5.5) % 3;
  const [dark, light] = slide
    ? ['#ff9841', '#ffcf56']
    : ice
      ? ['#68d9ff', '#adf5ff']
      : boost
        ? ['#11348e', '#1954b3']
        : precision && tier === 1
          ? ['#148e89', '#4cc8ae']
          : precision && tier === 2
            ? ['#4865ce', '#749ef4']
            : routes[level].colors;
  const color = new T.Color();
  const tileSize = group === 'Classic' ? 1.22 : 2;
  const cells = Math.ceil((right - left) / tileSize),
    rows = ring ? 2 * Math.round(end / (2 * tileSize)) : Math.ceil((end - start) / tileSize);
  const detail = ring || deck.bank || deck.bend || deck.sweep ? 4 : 1;
  const surface = (x: number, z: number, h = 0) => {
    const px = x + bend(deck, z);
    return [px, elevation(deck, z, px) + h, -z];
  };
  const grid = (x: number, z: number, h = 0) => {
    if (!ring) return surface(x, z, h);
    const angle = (z * 2 * Math.PI) / end;
    return [x * Math.sin(angle), deck.height + h, x * Math.cos(angle) - ring.z];
  };
  function quad(a: number[], b: number[], c: number[], d: number[], paint: string) {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    color.set(paint);
    for (let i = 0; i < 6; i++) colors.push(color.r, color.g, color.b);
  }
  const rim = slide ? '#f1502c' : ice ? '#ffffff' : boost ? '#ffe943' : '#fff0b7';
  function side(x: number, z: number, x2: number, z2: number) {
    const heights = [0.028, -0.13, -0.23, -0.52, -deckDepth];
    const paints = [rim, '#d88032', '#804450', '#492e58'];
    for (let i = 0; i < 4; i++) {
      const hi = heights[i],
        lo = heights[i + 1];
      quad(grid(x, z, hi), grid(x2, z2, hi), grid(x2, z2, lo), grid(x, z, lo), paints[i]);
    }
  }
  for (let j = 0; j < rows * detail; j++) {
    const step = (end - start) / (rows * detail),
      z = start + j * step,
      z2 = z + step;
    for (let i = 0; i < cells * detail; i++) {
      const w = (right - left) / (cells * detail),
        x = left + w * i,
        x2 = x + w;
      quad(
        grid(x, z),
        grid(x2, z),
        grid(x2, z2),
        grid(x, z2),
        (Math.floor(i / detail) + Math.floor(j / detail)) % 2 ? dark : light,
      );
      if (!ring && !j) side(x2, start, x, start);
      if (!ring && j === rows * detail - 1) side(x, end, x2, end);
    }
    side(left, z, left, z2);
    side(right, z2, right, z);
    if (!precision && group !== 'Classic' && !deck.danger) {
      for (const x of [left + 0.28, right - 0.39]) {
        quad(
          grid(x, z, 0.02),
          grid(x + 0.11, z, 0.02),
          grid(x + 0.11, z2, 0.02),
          grid(x, z2, 0.02),
          ice ? '#3b8fe8' : '#fff9db',
        );
      }
    }
    for (const x of [left, right - 0.13]) {
      quad(grid(x, z, 0.027), grid(x + 0.13, z, 0.027), grid(x + 0.13, z2, 0.027), grid(x, z2, 0.027), rim);
    }
  }
  // Paint markings in the same deck coordinates as the contact test. Bake
  // them into the platform mesh so extra tiles don't cost extra draw calls.
  function stripe(x: number, z: number, x2: number, z2: number, width: number, paint: string) {
    const scale = width / (2 * Math.hypot(x2 - x, z2 - z));
    const dx = (z2 - z) * scale,
      dz = (x - x2) * scale;
    quad(
      surface(x + dx, z + dz, 0.048),
      surface(x2 + dx, z2 + dz, 0.048),
      surface(x2 - dx, z2 - dz, 0.048),
      surface(x - dx, z - dz, 0.048),
      paint,
    );
  }
  const center = (left + right) / 2;
  if (deck.target) {
    const { x, z } = deck.target;
    const size = Math.min(1, (x - left) / 1.45, (right - x) / 1.45, (z - start) / 1.45, (end - z) / 1.45);
    for (const [inner, outer, paint] of [
      [1.22, 1.39, '#ffffff'],
      [0.88, 1.22, '#ffbb17'],
      [0.72, 0.88, '#ffffff'],
    ] as const) {
      const point = (r: number, i: number) =>
        surface(
          x + size * r * Math.cos((i * Math.PI) / 20),
          z + size * r * Math.sin((i * Math.PI) / 20),
          0.052,
        );
      for (let i = 0; i < 40; i++)
        quad(point(inner, i), point(outer, i), point(outer, i + 1), point(inner, i + 1), paint);
    }
  }
  if (deck.lip) {
    const { x, z, dx, dz } = deck.lip;
    for (const sign of [-1, 1]) {
      stripe(
        x - dx * 0.46 + dz * sign * 1.15,
        z - dz * 0.46 + dx * sign * 1.15,
        x + dx * 0.4,
        z + dz * 0.4,
        0.26,
        '#fffbe3',
      );
    }
  }
  if (boost) {
    for (const z of [start + 0.45, start + 1.67, start + 2.89]) {
      for (const sign of [-1, 1])
        stripe(center + sign * (right - left) * 0.33, z, center, z + 0.75, 0.39, '#fff04b');
    }
  }
  if (ice) {
    for (let z = start + 1.6; z < end - 1; z += 3.6) {
      const offset = Math.min(2.4, (right - left) * 0.25);
      for (const x of [center - offset, center + offset]) {
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          const dx = Math.cos(a),
            dz = Math.sin(a);
          stripe(x, z, x + dx * 0.7, z + dz * 0.7, 0.085, '#ffffff');
          for (const side of [-1, 1]) {
            stripe(
              x + dx * 0.38,
              z + dz * 0.38,
              x + dx * 0.56 + dz * 0.16 * side,
              z + dz * 0.56 - dx * 0.16 * side,
              0.075,
              '#ffffff',
            );
          }
        }
      }
    }
  }
  if (deck.danger) {
    const [a, b] = deck.danger;
    const columns = Math.round((b - a) / 2),
      rows = Math.round((end - start) / 2);
    const w = (b - a) / columns,
      h = (end - start) / rows;
    const rect = (x: number, z: number, w: number, h: number, dy: number, paint: string) =>
      quad(surface(x, z, dy), surface(x + w, z, dy), surface(x + w, z + h, dy), surface(x, z + h, dy), paint);
    rect(a, start, b - a, end - start, 0.018, '#710f38');
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < columns; i++) {
        const x = a + w * i,
          z = start + h * j;
        rect(x + 0.065, z + 0.065, w - 0.13, h - 0.13, 0.034, '#ef1536');
        for (const sign of [-1, 1])
          stripe(
            x + w * 0.26,
            z + h * (0.5 - 0.25 * sign),
            x + w * 0.74,
            z + h * (0.5 + 0.25 * sign),
            0.19,
            '#fff5df',
          );
      }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }));
}
