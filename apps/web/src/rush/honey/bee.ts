import { block, flat, polygon, type Ink, type Paint } from './blocks';

const gold: Paint = ['#fff376', '#ffcb28', '#ff8c13'];
const plum: Paint = ['#524057', '#37263e', '#241b36'];
const brass: Paint = ['#fff6bf', '#ffb431', '#bc5d20'];
const glass: Paint = ['#f2fffc', '#a7ebff', '#55bedd'];

export function bee(c: Ink, time: number, looking: number, lost: boolean) {
  // A double-loop key above the striped clockwork motor.
  block(c, -0.2, 0.58, 0.49, 0.085, 0.085, 0.29, brass);
  for (const s of [-1, 1]) {
    const x = -0.2 + s * 0.11;
    block(c, x, 0.58, 0.7, 0.21, 0.09, 0.2, brass);
    block(c, x, 0.526, 0.76, 0.085, 0.02, 0.09, plum);
  }
  block(c, 0, 0.29, 0.16, 0.59, 0.63, 0.4, plum);
  block(c, 0, 0.39, 0.15, 0.6, 0.14, 0.42, gold);
  for (const s of [-1, 1]) {
    const flap = 0.045 * Math.sin(time * 30);
    block(c, s * 0.47, 0.24, 0.46 + flap, 0.37, 0.31, 0.09, glass);
    block(c, s * 0.44, -0.02, 0.36 + flap, 0.24, 0.19, 0.08, glass);
    flat(c, s * 0.4, 0.2, 0.15, 0.05, '#c4f1ff', 0.56 + flap);
    block(c, s * 0.22, -0.19, 0, 0.17, 0.19, 0.17, plum);
  }
  block(c, 0, -0.14, 0.12, 0.75, 0.46, 0.54, gold);
  for (const s of [-1, 1]) {
    block(c, s * 0.21, -0.11, 0.65, 0.048, 0.05, 0.16, plum);
    block(c, s * 0.241, -0.11, 0.79, 0.11, 0.105, 0.11, plum);
    const x = s * 0.192 + looking * 0.036;
    const blink = time % 3.7 > 3.59;
    if (lost) {
      for (const dx of [-0.05, 0, 0.05]) {
        block(c, x + dx, -0.38, 0.39 + dx, 0.06, 0.025, 0.06, plum);
        block(c, x + dx, -0.38, 0.39 - dx, 0.06, 0.025, 0.06, plum);
      }
    } else {
      block(c, x, -0.38, blink ? 0.4 : 0.34, 0.115, 0.037, blink ? 0.02 : 0.185, plum);
      if (!blink) block(c, x - 0.018, -0.41, 0.447, 0.044, 0.02, 0.05, ['white', 'white', 'white']);
    }
    block(c, s * 0.286, -0.375, 0.265, 0.105, 0.018, 0.058, ['#ff9674', '#ff7761', '#ed684f']);
  }
  polygon(c, '#492538', -0.147, -0.053, -0.026, -0.034, -0.046, 0.017, -0.125, 0.005);
}

// The Arcade cover can render the same model at print resolution.
export function drawBee(c: Ink, x: number, y: number, size: number) {
  c.save();
  c.translate(x, y);
  c.scale(size / 1.38, size / 1.38);
  c.translate(-0.05, 0.45);
  bee(c, 0, 0, false);
  c.restore();
}
