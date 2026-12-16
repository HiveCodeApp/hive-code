import { height, width, type Chassis } from './vaults';

export type Ink = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;
export const unit = 48;
export const rim = 22;
const w = width * unit;
const h = height * unit;
export const table = { w: w + 2 * rim, h: h + 2 * rim };

export function gradient(c: Ink, x: number, y: number, dx: number, dy: number, ...stops: string[]) {
  const g = c.createLinearGradient(x, y, x + dx, y + dy);
  stops.forEach((color, i) => g.addColorStop(i / (stops.length - 1), color));
  return g;
}

export function box(c: Ink, x: number, y: number, w: number, h: number, r: number, fill: Paint) {
  c.fillStyle = fill;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}

export function disc(c: Ink, x: number, y: number, radius: number, fill: Paint) {
  c.fillStyle = fill;
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.fill();
}

export function ring(c: Ink, x: number, y: number, radius: number, color: Paint, size = 1) {
  c.lineWidth = size;
  c.strokeStyle = color;
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.stroke();
}

export function gold(c: Ink, r: number) {
  return gradient(c, -r * 0.4, -r, r, r * 2, '#ffe76d', '#fff9be', '#ffb01b', '#ffdd4a', '#b86007');
}

export function token(c: Ink, r: number, shine: number) {
  c.save();
  c.scale(r / 16, r / 16);
  c.rotate(-0.18);
  disc(c, 0, 2, 16, '#8d4514');
  for (let i = -12; i <= 12; i += 3) {
    c.fillStyle = '#fda610';
    c.fillRect(i, Math.sqrt(244 - i * i), 1.4, 2.2);
  }
  const face = gold(c, 16);
  disc(c, 0, 0, 16, face);
  ring(c, 0, 0, 15.5, '#995607', 1);
  ring(c, 0, 0, 13, '#fff39e', 1.6);
  disc(c, 0, 0, 12.3, gradient(c, -4, -13, 12, 26, '#da7907', '#ffba13', '#ffd831'));
  ring(c, 0, 0, 12, '#b6690b', 0.9);
  c.font = '950 19px "Inter Variable", sans-serif';
  c.textAlign = 'center';
  for (const offset of [1.4, 0]) {
    c.fillStyle = offset ? '#9f4602' : '#fffbad';
    c.fillText('B', 0, 7 + offset);
    for (const x of [-3.8, 0.5]) {
      c.fillRect(x, -9.5 + offset, 2, 3.2);
      c.fillRect(x, 5.5 + offset, 2, 3.8);
    }
  }
  if (shine > 0) {
    c.globalAlpha *= shine;
    disc(c, 0, 0, 15, '#fffddf');
  }
  c.restore();
}

export const enamel = {
  blue: ['#87fcff', '#00baff', '#0054a6', '#042954'],
  violet: ['#f5c1ff', '#b278ff', '#652dc6', '#291059'],
  guard: ['#ffb992', '#ff4f3d', '#bb1024', '#5c101c'],
  rover: ['#ffe5ae', '#ff8e2a', '#d44115', '#72241b'],
  miner: ['#fffeb7', '#ffe328', '#e88300', '#974606'],
  dash: ['#ffc9ec', '#ff61b2', '#be1379', '#691039'],
  banker: ['#dcffb6', '#6dda3e', '#019570', '#005344'],
  ace: ['#ffd684', '#555e71', '#252332', '#100e1c'],
  phantom: ['#ffffff', '#dbeaff', '#7484aa', '#2d3f64'],
};

// The chassis, tracks and turret turn independently. Keep the turret center
// at the actual aim origin and extrude the lower chassis toward the viewer.
export function toy(c: Ink, kind: Chassis, base: number, aim: number, tread: number, recoil: number) {
  const [light, color, edge, dark] = enamel[kind];
  const pilot = kind === 'blue' || kind === 'violet';
  c.save();
  c.translate(0, 2.5);
  c.rotate(base);
  const metal = gradient(c, 0, -19, 0, 38, edge, color, light, color, edge);
  const trim = gold(c, 17);
  box(c, -19, -13, 38, 26, 7, dark);
  for (const y of [-15.2, 15.2]) {
    box(c, -21, y - 5.2, 42, 10.4, 4.6, '#10101e');
    c.save();
    c.beginPath();
    c.roundRect(-20, y - 4.4, 40, 8.8, 4);
    c.clip();
    const rubber = gradient(c, 0, y - 4, 0, 8, '#444861', '#21263a', '#343648');
    for (let x = -24 + ((tread * unit) % 4.6); x < 21; x += 4.6) {
      box(c, x, y - 4.4, 3.7, 8.8, 0.65, rubber);
      box(c, x, y - 4, 0.85, 7, 0.42, '#c2cecbad');
    }
    c.restore();
    // Broad enamel fenders leave a narrow strip of moving rubber exposed.
    const lip = y > 0 ? 9 : -17;
    box(c, -20, lip + 1, 40, 8, 2.5, dark);
    box(c, -19.4, lip, 38.8, 7.2, 2, gradient(c, 0, lip, 0, 7, light, color, edge));
    if (pilot || kind === 'ace') box(c, -18, lip + 2.6, 36, 1.7, 0.8, pilot ? trim : '#ff8a26');
  }
  box(c, -18.5, -11, 37, 22, 5, metal);
  for (const side of [1, -1]) {
    disc(c, 16, side * 9, 3, dark);
    disc(c, 16, side * 9, 2.1, '#ffffde');
    box(c, -18, side * 9 - 2.7, 3, 5.4, 1.2, '#fa503d');
  }
  for (let x = -16; x <= -11; x += 2) box(c, x, -5, 1.3, 10, 0.6, '#051d3da8');
  c.restore();
  c.save();
  c.rotate(aim);
  box(c, -14, -13.5, 28.5, 27, 7.8, dark);
  c.restore();
  c.save();
  c.rotate(aim);
  c.translate(-recoil * 20, 0);
  box(c, 6, -4.6, 25, 10.2, 2.6, dark);
  box(c, 10, -4.6, 21, 8.6, 2, gradient(c, 0, -4.6, 0, 8.6, color, light, color, edge, dark));
  box(
    c,
    25,
    -5.6,
    6,
    11.2,
    1.8,
    gradient(
      c,
      0,
      -6,
      0,
      12,
      pilot ? '#ee8c0f' : '#394456',
      '#ffffcf',
      pilot ? '#ffc538' : '#647896',
      pilot ? '#995010' : '#13213a',
    ),
  );
  box(c, 30, -4, 1.7, 8, 1.2, '#131b2f');
  c.restore();
  c.save();
  c.translate(0, -2);
  const enamelTop = gradient(c, -6, -13, 12, 25, light, color, color, edge);
  c.rotate(aim);
  box(c, -13.2, -12.6, 26.4, 25.2, 6.8, enamelTop);
  box(c, -11, -10.3, 20.5, 20.6, 5.5, '#ffffff1a');
  box(c, -11.5, -8.5, 1.6, 17, 1, '#ffffff69');
  c.restore();
  if (pilot) {
    disc(c, 0, -1.3, 8, dark);
    c.save();
    c.translate(0, -2);
    token(c, 7, 0);
    c.restore();
  } else {
    disc(c, 0, -1.3, 7.2, edge);
    disc(c, 0, -2.1, 6.5, '#14233a');
    const glyph = { guard: '■', rover: '◆', miner: '+', dash: '»', banker: '×', phantom: '•', ace: '▲' }[
      kind
    ];
    c.fillStyle = light;
    c.textAlign = 'center';
    c.font = '900 11px "Inter Variable", sans-serif';
    c.fillText(glyph, 0, 1.6);
  }
}
