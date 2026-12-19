export type Ink = CanvasRenderingContext2D;
export type Paint = [top: string, front: string, side: string];

// Orthographic projection. One unit in the drawing context is one hop.
export const skew = 0.22;
export const depth = 0.72;
export const rise = 0.8;

export function polygon(c: Ink, fill: string, ...points: number[]) {
  c.fillStyle = fill;
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.fill();
}

export function flat(c: Ink, x: number, r: number, w: number, d: number, color: string, z = 0) {
  const u = x + skew * r;
  const v = depth * (skew * x - r) - z * rise;
  const a = (w + skew * d) / 2;
  const b = (w - skew * d) / 2;
  const p = (depth * (skew * w + d)) / 2;
  const q = (depth * (skew * w - d)) / 2;
  polygon(c, color, u - a, v - q, u - b, v - p, u + a, v + q, u + b, v + p);
}

// Each block is centered at (x, row), resting on z.
export function block(
  c: Ink,
  x: number,
  r: number,
  z: number,
  w: number,
  d: number,
  h: number,
  paint: Paint,
) {
  const u = x + skew * r;
  const v = depth * (skew * x - r) - z * rise;
  const a = (w + skew * d) / 2;
  const b = (w - skew * d) / 2;
  const p = (depth * (skew * w + d)) / 2;
  const q = (depth * (skew * w - d)) / 2;
  const y = v - rise * h;
  polygon(c, paint[2], u + a, v + q, u + b, v + p, u + b, y + p, u + a, y + q);
  polygon(c, paint[1], u - a, v - q, u + b, v + p, u + b, y + p, u - a, y - q);
  polygon(c, paint[0], u - a, y - q, u - b, y - p, u + a, y + q, u + b, y + p);
}
