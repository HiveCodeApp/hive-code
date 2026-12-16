import { powerNames, powerSeconds, type Power } from './powers';
import type { Stage, Target, Tour } from './tour';

type Brush = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const shades = {
  scatter: ['#ffa8fb', '#be38f2', '#6b129f', '#330755'],
  turbo: ['#9bffff', '#00d6de', '#0075ae', '#092f72'],
};

export function powerColor(mode: Power) {
  return shades[mode][0];
}

function disc(c: Brush, x: number, y: number, r: number, color: string | CanvasGradient) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fill();
}

function symbol(c: Brush, mode: Power) {
  c.save();
  c.translate(0, -0.12);
  c.fillStyle = '#fff9ae';
  c.strokeStyle = '#612049';
  c.lineJoin = 'round';
  c.lineWidth = 0.08;
  if (mode === 'turbo') {
    c.beginPath();
    c.moveTo(0.04, -0.6);
    c.lineTo(-0.42, 0.06);
    c.lineTo(-0.07, 0.06);
    c.lineTo(-0.15, 0.55);
    c.lineTo(0.43, -0.16);
    c.lineTo(0.09, -0.16);
    c.lineTo(0.27, -0.6);
    c.closePath();
    c.stroke();
    c.fill();
  } else {
    for (const side of [-1, 0, 1]) {
      c.save();
      c.translate(0, 0.42);
      c.rotate(side * 0.6);
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(-0.083, -0.54);
      c.lineTo(0.083, -0.54);
      c.closePath();
      c.fill();
      disc(c, 0, -0.77, 0.16, '#fff9ae');
      disc(c, -0.038, -0.82, 0.073, 'white');
      c.restore();
    }
  }
  c.restore();
}

export function cord(c: Brush, item: Target) {
  c.beginPath();
  c.moveTo(item.base!.x, item.base!.y);
  c.lineTo(item.x, item.y);
  c.strokeStyle = '#672443';
  c.lineWidth = 7;
  c.stroke();
  c.strokeStyle = '#ffcc58';
  c.lineWidth = 4;
  c.stroke();
}

export function badge(c: Brush, mode: Power, r: number, time: number) {
  c.save();
  c.scale(r, r);
  const palette = shades[mode];
  const halo = c.createRadialGradient(0, 0, 0.94, 0, 0, 1.48);
  halo.addColorStop(0, '#fff98ccd');
  halo.addColorStop(1, '#ffa50a00');
  disc(c, 0, 0, 1.48, halo);
  disc(c, 0, 0.05, 1.065, '#641639');
  const trim = c.createLinearGradient(0, -1, 0, 1);
  ['#fffac4', '#ffb109', '#ffe68b', '#d27208'].forEach((color, i) => trim.addColorStop(i / 3, color));
  disc(c, 0, 0, 1.02, trim);
  disc(c, 0, 0, 0.862, palette[3]);
  const enamel = c.createRadialGradient(-0.27, -0.62, 0, 0, 0, 0.93);
  palette.forEach((color, i) => enamel.addColorStop(i / 3, color));
  disc(c, 0, 0, 0.8, enamel);
  for (let i = 0; i < 16; i++) {
    const a = (i * tau) / 16;
    disc(
      c,
      Math.sin(a) * 0.93,
      Math.cos(a) * 0.93,
      0.055,
      Math.sin(i * 2 + time * 9) > 0 ? '#ffffff' : '#ffef86',
    );
  }
  symbol(c, mode);
  c.beginPath();
  c.roundRect(-1.13, 0.37, 2.26, 0.61, 0.19);
  c.fillStyle = palette[3];
  c.strokeStyle = '#ffdd69';
  c.lineWidth = 0.07;
  c.fill();
  c.stroke();
  c.scale(0.01, 0.01);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#fffce6';
  c.font = '950 41px "Inter Variable", sans-serif';
  c.fillText(powerNames[mode].toUpperCase(), 0, 69, 200);
  c.restore();
}

export function powerMeter(c: Brush, tour: Tour, stage: Stage, reduced: boolean) {
  const mode = tour.power;
  if (!mode) return;
  const left = tour.powerRemaining;
  const width = Math.min(195, stage.width * 0.212);
  const height = Math.min(46, width * 0.34);
  const palette = shades[mode];
  c.save();
  c.globalAlpha = reduced ? 1 : Math.min(1, (powerSeconds - left) * 10, left * 5);
  const x = Math.min(stage.width * 0.625, stage.width / 2 + 72);
  c.translate(x, stage.height - 32);
  c.beginPath();
  c.roundRect(-width / 2, -height / 2, width, height, height * 0.44);
  c.fillStyle = palette[3];
  c.fill();
  c.strokeStyle = '#ffe490';
  c.lineWidth = 2.5;
  c.stroke();
  c.fillStyle = 'white';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = '900 ' + height * 0.47 + 'px "Inter Variable", sans-serif';
  c.fillText(powerNames[mode] + '  ' + Math.ceil(left) + 's', 0, -height * 0.065, width * 0.84);
  c.lineCap = 'round';
  c.lineWidth = height * 0.09;
  for (const [index, fraction] of [1, left / powerSeconds].entries()) {
    c.strokeStyle = index === 0 ? '#ffffff40' : palette[0];
    c.beginPath();
    c.moveTo(-width * 0.36, height * 0.285);
    c.lineTo(width * 0.72 * (fraction - 0.5), height * 0.285);
    c.stroke();
  }
  c.restore();
}
