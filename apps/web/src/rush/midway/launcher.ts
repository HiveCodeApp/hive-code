import type { Point, Stage } from './tour';
import type { Power } from './powers';

type Brush = CanvasRenderingContext2D;
const turn = Math.PI * 2;
const gold = ['#a44a14', '#ffcd54', '#fffbd6', '#ffb725', '#df7312', '#773211', '#ffb849'];
const red = ['#850927', '#ff5052', '#ff99a0', '#ec1b28', '#bc0b20', '#710e29', '#d63137'];
const blue = ['#071c58', '#1984df', '#7fddff', '#2269cc', '#15419d', '#101d51', '#486ed7'];
const scatter = ['#4e056f', '#b445f5', '#ffbcff', '#bc25e8', '#7c0fc3', '#590778', '#d444e5'];
const turbo = ['#03587e', '#12dfed', '#b4ffff', '#02c9ef', '#0168be', '#0c418f', '#28ffff'];
const trim = '#541c2a';

function lacquer(c: Brush, radius: number, colors: string[]) {
  const g = c.createLinearGradient(0, -radius, 0, radius);
  colors.forEach((color, index) => g.addColorStop(index / (colors.length - 1), color));
  return g;
}

function oval(c: Brush, x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, turn);
  c.fillStyle = fill;
  c.fill();
}

// The back edge curves towards the viewer. Each rim overlaps the previous layer.
function section(c: Brush, x: number, end: number, r: number, back: number, colors: string[]) {
  c.beginPath();
  c.ellipse(x, 0, r * 0.45, r, 0, Math.PI / 2, Math.PI * 1.5);
  c.ellipse(end, 0, back * 0.58, back, 0, -Math.PI / 2, Math.PI / 2);
  c.closePath();
  c.fillStyle = lacquer(c, back, colors);
  c.fill();
  c.strokeStyle = trim;
  c.lineWidth = 1.6;
  c.stroke();
}

function star(c: Brush, x: number, y: number, size: number) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * turn) / 10;
    const r = size * (i % 2 === 0 ? 1 : 0.53);
    c.lineTo(x + Math.sin(a) * r, y - Math.cos(a) * r);
  }
  c.closePath();
  c.fillStyle = '#fff6ab';
  c.fill();
}

function puff(c: Brush, x: number, t: number) {
  c.save();
  c.globalAlpha *= (1 - t) ** 2;
  const glow = c.createRadialGradient(x, 0, 0, x, 0, 45);
  glow.addColorStop(0, '#fffbe5');
  glow.addColorStop(0.35, '#ffdc69');
  glow.addColorStop(1, '#ff852000');
  oval(c, x, 0, 45, 45, glow);
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.74;
    const d = 25 + t * (i % 2 ? 50 : 68);
    star(c, x - d * Math.cos(a), d * Math.sin(a), i % 2 ? 9 : 6);
  }
  c.restore();
}

// Capture the origin once per throw so changing aim mid-flight cannot bend the path.
export function mount(stage: Stage, aim: Point) {
  const scale = Math.min(stage.width / 690, stage.height / 600);
  const x = stage.width - 72 * scale;
  const y = stage.height - 47 * scale;
  const angle = Math.max(0.18, Math.min(1.9, Math.atan2(Math.max(55 * scale, y - aim.y), x - aim.x)));
  const lift = Math.sin(angle);
  const reach = 1.14 - lift * lift * 0.44;
  return {
    scale,
    x,
    y,
    angle,
    lift,
    reach,
    origin: { x: x - 116 * reach * Math.cos(angle) * scale, y: y - 116 * reach * lift * scale },
  };
}

export function launcher(
  c: Brush,
  stage: Stage,
  aim: Point,
  round: number,
  age: number,
  reduced: boolean,
  power?: Power,
) {
  const { scale, x, y, angle, lift, reach } = mount(stage, aim);
  const idle = reduced ? 0 : Math.sin(performance.now() * 0.003);
  const kick = !reduced && age < 0.25 ? Math.sin(age * 31) * Math.exp(-age * 15) : 0;
  const tip = -116 + kick * 29;
  const paint = power === 'turbo' ? turbo : power === 'scatter' ? scatter : round === 1 ? blue : red;
  const accent = round === 1 ? red : blue;

  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  c.lineJoin = 'round';
  oval(c, 0, 46, 78, 20, '#351531');
  oval(c, 0, 42, 74, 18, '#bb5717');
  oval(c, 0, 38, 74, 18, '#ffda69');
  oval(c, 0, 36, 69, 17, '#452037');
  oval(c, 0, 33, 60, 28, lacquer(c, 48, blue));
  oval(c, 0, 23, 52, 19, '#142356');

  c.save();
  c.rotate(angle);
  c.scale(reach, 1 + kick * 0.09);
  // Flared bell, banded throat and a glossy star on the painted body.
  section(c, tip + 6, tip + 32, 31, 22, paint);
  section(c, tip, tip + 10, 32, 32, gold);
  section(c, tip + 22, -49, 25, 22, accent);
  section(c, tip + 25, tip + 31, 25, 25, gold);
  section(c, -78, -68, 29, 30, gold);
  section(c, -70, -4, 30, 42, paint);
  star(c, -46, 4, 18);
  c.lineWidth = 2;
  c.strokeStyle = '#fbb139';
  c.stroke();
  section(c, -16, -6, 43, 43, gold);
  section(c, -6, 7, 41, 40, accent);
  oval(c, 7, 0, 23, 40, lacquer(c, 40, gold));
  oval(c, 9, 0, 20, 35, '#541725');
  oval(c, 10, 0, 18, 33, lacquer(c, 33, paint));
  for (let i = 0; i < 8; i++) {
    const a = (turn * i) / 8;
    const px = 11 + Math.sin(a) * 14;
    const py = Math.cos(a) * 26;
    oval(c, px, py, 2.7, 3.4, '#ffb737');
    oval(c, px, py - 0.6, 1.7, 2.4, '#fffbd4');
  }
  oval(c, 14, 0, 9, 15, lacquer(c, 15, gold));
  oval(c, 17, 0, 5, 9, trim);
  if (!reduced && age < 0.2) puff(c, tip - 13, age / 0.2);
  c.restore();

  // The cord hangs in screen space even as the toy pivots.
  const anchorX = 17 * reach * Math.cos(angle);
  const anchorY = 17 * reach * lift;
  const pullX = 43 + idle * 1.5 + 22 * kick;
  const pullY = 24 + kick * 8;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(anchorX, anchorY);
  c.quadraticCurveTo(anchorX + 18, pullY + 2, pullX, pullY);
  c.strokeStyle = trim;
  c.lineWidth = 7;
  c.stroke();
  c.strokeStyle = '#ffd36c';
  c.lineWidth = 4;
  c.stroke();
  const knob = c.createRadialGradient(pullX - 5, pullY - 6, 0, pullX, pullY, 16);
  knob.addColorStop(0, '#fffbd0');
  knob.addColorStop(0.25, '#ff605b');
  knob.addColorStop(0.75, '#df112d');
  knob.addColorStop(1, trim);
  oval(c, pullX, pullY, 16, 16, knob);
  c.restore();
}
