import { center, type Orbit } from './orbit';
type C = CanvasRenderingContext2D;
function disc(c: C, x: number, y: number, r: number, fill: string | CanvasGradient) {
  c.fillStyle = fill;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}
function star(c: C, x: number, y: number, r: number, color: string) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5,
      s = i % 2 ? r * 0.49 : r;
    c.lineTo(x + s * Math.sin(a), y - s * Math.cos(a));
  }
  c.closePath();
  c.fillStyle = color;
  c.fill();
}
function metal(c: C, x: number, y: number, w: number, h: number) {
  const g = c.createLinearGradient(x, y, x + (w < h ? w : 0), y + (w < h ? 0 : h));
  ['#fff3af', '#ecbb64', '#ad5b28', '#ffe197'].forEach((v, i) => g.addColorStop(i / 3, v));
  return g;
}
export function backdrop(run: Orbit) {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 960;
  const c = canvas.getContext('2d')!;
  c.scale(2, 2);
  const sky = c.createLinearGradient(0, 0, 800, 480);
  ['#114965', '#142448', '#372258', '#0c4557'].forEach((v, i) => sky.addColorStop(i / 3, v));
  c.fillStyle = sky;
  c.fillRect(0, 0, 800, 480);
  for (let i = 1; i <= 760; i++) {
    const x = (i * 317.23) % 800,
      y = (i * i * 17.41) % 480;
    disc(c, x, y, i % 11 ? 0.68 : 1.35, '#b6eeff80');
    if (i % 47 === 0) star(c, x, y, 4, '#ffefbcaa');
  }
  c.strokeStyle = '#c1eeff26';
  c.lineWidth = 1;
  for (let i = 0; i < 8; i++) {
    c.beginPath();
    c.ellipse(400, 240, 90 + i * 55, 55 + i * 34, -0.42, 0, Math.PI * 2);
    c.stroke();
  }
  for (const i of run.chart.pits) {
    const { x, y } = center(i);
    const well = c.createRadialGradient(x, y, 17, x, y, 46);
    well.addColorStop(0, '#ff49759e');
    well.addColorStop(1, '#ed419400');
    disc(c, x, y, 46, well);
    disc(c, x, y, 25, '#fd8a92');
    disc(c, x, y - 1, 24, '#672847');
    disc(c, x, y + 2, 21, '#040418');
    c.strokeStyle = '#ffacbe99';
    c.setLineDash([8, 9]);
    c.beginPath();
    c.arc(x, y, 32, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
  }
  for (const [a, b, d, e] of run.chart.rails) {
    const x = a * 80 - 7,
      y = b * 80 - 7,
      w = (d - a) * 80 + 14,
      h = (e - b) * 80 + 14;
    c.shadowColor = '#000b';
    c.shadowBlur = 14;
    c.shadowOffsetY = 12;
    c.fillStyle = '#6f381f';
    c.beginPath();
    c.roundRect(x, y + 4, w, h, 7);
    c.fill();
    c.shadowColor = 'transparent';
    c.fillStyle = metal(c, x, y, w, h);
    c.beginPath();
    c.roundRect(x, y, w, h, 7);
    c.fill();
    for (const [u, v] of [
      [a, b],
      [d, e],
    ]) {
      disc(c, u * 80, v * 80, 3, '#80472c');
      disc(c, u * 80, v * 80 - 1, 2, '#fff4b0');
    }
  }
  const { x, y } = center(run.chart.goal);
  c.shadowColor = '#ffc21b';
  c.shadowBlur = 32;
  disc(c, x, y, 32, '#ffe16a');
  c.shadowColor = 'transparent';
  disc(c, x, y, 29, '#b65513');
  disc(c, x, y, 25, '#4f270d');
  star(c, x, y, 20, '#ffdf52');
  c.font = 'bold 14px system-ui';
  c.fillStyle = '#fff6b6';
  c.textAlign = 'center';
  c.fillText('PRIZE', x, y + (y > 240 ? -39 : 49));
  return canvas;
}
export function paint(
  c: C,
  base: HTMLCanvasElement,
  run: Orbit,
  fade: number,
  stars: number[],
  drag?: number[],
) {
  c.drawImage(base, 0, 0, 800, 480);
  run.chart.stars.forEach((i, k) => {
    const { x, y } = center(i);
    c.globalAlpha = stars[k];
    c.shadowColor = '#38ffef';
    c.shadowBlur = 22;
    star(c, x, y, 16, '#52fff1');
    star(c, x, y, 9, '#fff');
    c.shadowColor = 'transparent';
  });
  c.globalAlpha = 1;
  const { x, y } = run.ball;
  c.save();
  c.translate(x, y);
  c.scale(fade, fade);
  disc(c, 1, 5, 15, '#0007');
  const g = c.createRadialGradient(-5, -7, 1, 0, 0, 15);
  ['white', '#ffbd89', '#ff5132', '#a51028', '#ff986f'].forEach((v, i) => g.addColorStop(i / 4, v));
  disc(c, 0, 0, 14, g);
  disc(c, -5, -7, 3, 'white');
  c.restore();
  if (drag) {
    const [a, b, dx, dy] = drag;
    disc(c, a, b, 38, '#ffffff31');
    disc(c, a + dx * 34, b + dy * 34, 13, '#ffffffbd');
  }
}
