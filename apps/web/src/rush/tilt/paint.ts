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
  ['#efffff', '#86e9ff', '#4350b3', '#f5dfff'].forEach((v, i) => g.addColorStop(i / 3, v));
  return g;
}
export function backdrop(run: Orbit) {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 960;
  const c = canvas.getContext('2d')!;
  c.scale(2, 2);
  const sky = c.createLinearGradient(0, 0, 0, 480);
  ['#080d32', '#442077', '#251041', '#080f32'].forEach((v, i) => sky.addColorStop(i / 3, v));
  c.fillStyle = sky;
  c.fillRect(0, 0, 800, 480);
  for (let i = 1; i <= 340; i++) {
    const x = (i * 317.23) % 800,
      y = (i * i * 17.41) % 480;
    disc(c, x, y, i % 11 ? 0.68 : 1.35, '#b6eeff80');
    if (i % 47 === 0) star(c, x, y, 4, '#ffefbcaa');
  }
  // Striped setting sun behind a mountain silhouette and perspective grid.
  c.save();
  c.beginPath();
  c.arc(400, 213, 132, 0, Math.PI * 2);
  c.clip();
  const sun = c.createLinearGradient(0, 80, 0, 290);
  sun.addColorStop(0, '#ffbe68');
  sun.addColorStop(1, '#f02082');
  c.fillStyle = sun;
  c.fillRect(260, 80, 280, 80);
  for (let i = 0; i < 10; i++) c.fillRect(260, 163 + i * 14, 280, 12 - i * 0.9);
  c.restore();
  c.fillStyle = '#211348';
  c.strokeStyle = '#fc659f';
  c.beginPath();
  c.moveTo(0, 300);
  for (const [x, y] of [
    [0, 214],
    [65, 180],
    [160, 250],
    [226, 206],
    [365, 275],
    [450, 243],
    [508, 257],
    [640, 176],
    [690, 211],
    [734, 188],
    [800, 215],
  ])
    c.lineTo(x, y);
  c.lineTo(800, 300);
  c.fill();
  c.stroke();
  c.strokeStyle = '#9772ff66';
  c.beginPath();
  for (let i = -20; i <= 20; i++) {
    c.moveTo(400 + i * 22, 300);
    c.lineTo(400 + i * 85, 480);
  }
  for (let i = 0; i < 10; i++) {
    c.moveTo(0, 300 + i * i * 2.4);
    c.lineTo(800, 300 + i * i * 2.4);
  }
  c.stroke();
  c.fillStyle = '#09082255';
  c.fillRect(0, 0, 800, 480);
  for (const [x, y] of run.chart.bumpers) {
    c.save();
    c.translate(x, y);
    c.shadowColor = '#baff20';
    c.shadowBlur = 16;
    disc(c, 0, 0, 20, '#c4ff52');
    c.shadowBlur = 0;
    disc(c, 0, 0, 17, '#162333');
    disc(c, 0, 0, 14, '#365134');
    c.fillStyle = '#eaff78';
    c.fill(new Path2D('M 4 -13 L -9 2 L -2 2 L -5 13 L 9 -3 L 2 -3 Z'));
    c.restore();
  }
  for (const i of run.chart.pits) {
    const { x, y } = center(i);
    const well = c.createRadialGradient(x, y, 17, x, y, 52);
    well.addColorStop(0, '#ff49759e');
    well.addColorStop(1, '#ed419400');
    disc(c, x, y, 52, well);
    disc(c, x, y, run.radius + 4, '#ff457e');
    disc(c, x, y - 1, run.radius + 3, '#672847');
    disc(c, x, y + 2, run.radius, '#040418');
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
    c.fillStyle = '#25275a';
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
      disc(c, u * 80, v * 80, 3, '#2c1954');
      disc(c, u * 80, v * 80 - 1, 2, '#c9fbff');
    }
  }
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
  const goal = center(run.chart.goal);
  c.save();
  c.translate(goal.x, goal.y);
  disc(c, 0, 0, 32, '#887ba7');
  disc(c, 0, 0, 29, '#141329');
  c.strokeStyle = '#ffdb64';
  c.lineWidth = 5;
  stars.forEach((alpha, i) => {
    c.globalAlpha = 1 - alpha;
    c.beginPath();
    c.arc(0, 0, 30, (i * 2 * Math.PI) / 3 + 0.07, ((i + 1) * 2 * Math.PI) / 3 - 0.07);
    c.stroke();
  });
  const locked = Math.max(...stars);
  c.globalAlpha = locked;
  c.strokeStyle = '#ddd4ff';
  c.lineWidth = 4;
  c.beginPath();
  c.arc(0, -4, 8, Math.PI, 2 * Math.PI);
  c.stroke();
  c.fillStyle = '#ddd4ff';
  c.fillRect(-12, -4, 24, 17);
  disc(c, 0, 4, 3, '#1a153c');
  c.globalAlpha = 1 - locked;
  c.shadowColor = '#ffc21b';
  c.shadowBlur = 20;
  star(c, 0, 0, 20, '#ffdf52');
  c.restore();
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
