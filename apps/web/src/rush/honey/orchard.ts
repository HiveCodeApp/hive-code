import { block, flat, polygon, depth, skew, type Ink, type Paint } from './blocks';

const leaves: Paint = ['#9bd95c', '#54b65b', '#318d60'];
const trunk: Paint = ['#e69c5b', '#aa6043', '#723e46'];
const rubber: Paint = ['#494358', '#302a44', '#272135'];
const chrome: Paint = ['#fcffff', '#d3f1f7', '#89b8cd'];
const apples: Paint = ['#ff9880', '#fc4956', '#ad3454'];
const oranges: Paint = ['#ffea69', '#ff982a', '#d56028'];
const colors: Paint[] = [
  ['#ff837c', '#ec405b', '#a62351'],
  ['#ffdd57', '#ff941a', '#c45a29'],
  ['#8becff', '#19b3d2', '#1675a7'],
  ['#d4b1ff', '#8c66e4', '#6646b4'],
];
const shadow = '#16365040';

function flower(c: Ink, x: number, r: number, z: number, color: string) {
  flat(c, x, r, 0.095, 0.26, color, z);
  flat(c, x, r, 0.26, 0.095, color, z);
  flat(c, x, r, 0.084, 0.084, '#ffbf37', z);
}

// Variants are keyed by cell, so the orchard stays still while the camera moves.
export function meadow(c: Ink, x: number, variant: number) {
  const r = (variant % 7) * 0.1 - 0.3;
  flat(c, x + 0.25, r, 0.12, 0.075, '#deff9b85');
  flat(c, x + 0.13, r - 0.1, 0.056, 0.064, '#42794145');
  if (variant % 4 === 0) {
    flat(c, x - 0.22, r, 0.25, 0.19, '#52aa50');
    flower(c, x - 0.24, r, 0.058, variant % 3 ? '#fffeda' : '#ff96bd');
  }
  if (Math.abs(x) === 4) flat(c, x + Math.sign(x) * 0.46, 0, 0.08, 1.01, '#47782d55');
}

export function shrub(c: Ink, x: number, variant: number, tree: boolean) {
  const base = tree ? 0.68 : 0;
  flat(c, x + 0.16, -0.08, tree ? 1.26 : 0.92, 0.81, shadow);
  if (tree) block(c, x, 0, 0, 0.29, 0.29, base, trunk);
  const blossom = tree && variant % 5 === 0;
  block(
    c,
    x,
    0,
    base,
    tree ? 1.09 : 0.78,
    0.77,
    tree ? 0.67 : 0.37,
    blossom ? ['#ffd0cc', '#ff8f9f', '#d35c80'] : ['#7ac34b', '#25905a', '#187362'],
  );
  block(
    c,
    x - 0.08,
    0.035,
    base + (tree ? 0.66 : 0.36),
    tree ? 0.82 : 0.48,
    0.54,
    tree ? 0.33 : 0.15,
    blossom ? ['#ffe0d2', '#ffb0bd', '#ed789d'] : leaves,
  );
  if (blossom) return;
  for (const s of [-1, 1]) {
    block(
      c,
      x + 0.21 * s,
      -0.4,
      base + (tree ? 0.36 : 0.19) + 0.06 * s,
      0.14,
      0.12,
      0.14,
      variant % 2 ? apples : oranges,
    );
  }
}

export function cart(c: Ink, x: number, width: number, sign: number, variant: number) {
  const body = colors[variant % colors.length];
  const cab = x + sign * (width / 2 - 0.32);
  const load = x - sign * 0.28;
  flat(c, x + 0.13, -0.07, width, 0.72, '#24173a59');
  block(c, x, 0, 0.105, width + 0.025, 0.72, 0.08, chrome);
  block(c, x, 0, 0.185, width, 0.68, 0.155, body);
  // Timber crate filled with fruit behind a tiny glazed cab.
  block(c, load, 0, 0.33, width - 0.63, 0.63, 0.2, trunk);
  block(c, load, 0, 0.47, width - 0.58, 0.68, 0.085, ['#ffdb83', '#ee9c52', '#be6350']);
  for (const r of [0.137, -0.137]) {
    for (const dx of [-0.145, 0.145]) {
      block(c, load + dx, r, 0.55, 0.245, 0.235, 0.21, variant % 2 ? apples : oranges);
      flat(c, load + dx, r, 0.115, 0.075, '#519647', 0.76);
    }
  }
  block(c, cab - sign * 0.052, 0, 0.34, 0.405, 0.596, 0.3, ['#d2ffff', '#365377', '#538ab0']);
  block(c, cab - sign * 0.052, 0, 0.64, 0.49, 0.69, 0.09, body);
  block(c, cab + sign * 0.22, 0, 0.29, 0.18, 0.65, 0.115, body);
  for (const s of [-1, 1]) {
    const wheel = x + s * (width / 2 - 0.235);
    block(c, wheel, -0.344, 0, 0.26, 0.133, 0.26, rubber);
    block(c, wheel, -0.416, 0.073, 0.114, 0.025, 0.114, chrome);
    block(c, x + sign * (width / 2 - 0.02), s * 0.215, 0.245, 0.08, 0.125, 0.107, [
      '#ffffea',
      '#fff980',
      '#ffdb47',
    ]);
  }
}

export function raft(c: Ink, x: number, width: number, sign: number) {
  flat(c, x + 0.06, -0.04, width + 0.045, 0.86, '#13749195');
  flat(c, x - sign * (width / 2 + 0.12), 0.16, 0.24, 0.056, '#c3fff6');
  flat(c, x - sign * (width / 2 + 0.18), -0.23, 0.32, 0.04, '#8df8f6');
  const segment = width / 3;
  for (let i = -1; i <= 1; i++) {
    const leaf = x + segment * i;
    block(c, leaf, 0, 0, segment - 0.015, 0.787, 0.105, ['#a2e965', '#4ca954', '#329865']);
    flat(c, leaf, 0, segment - 0.12, 0.68, i ? '#78d35a' : '#8dda57', 0.108);
    flat(c, leaf, 0.16, 0.072, 0.33, '#b4e970', 0.109);
  }
  flower(c, x - sign * segment, 0.086, 0.13, '#fff8f9');
  flower(c, x - sign * segment + 0.19, -0.144, 0.13, '#ff9bc6');
}

export function sprinkler(c: Ink, x: number, phase: 'off' | 'warning' | 'on', time: number) {
  block(c, x, 0, 0, 0.46, 0.38, 0.075, rubber);
  block(c, x, 0, 0.07, 0.35, 0.28, 0.085, chrome);
  flat(c, x, 0, 0.23, 0.15, phase === 'off' ? '#385477' : '#ff491c', 0.16);
  if (phase === 'warning') {
    const y = depth * skew * x + 0.04 * Math.cos(time * 13);
    polygon(c, '#ff3b25', x, y - 0.85, x + 0.31, y - 0.33, x - 0.31, y - 0.33);
    c.fillStyle = '#fffeca';
    c.fillRect(x - 0.032, y - 0.676, 0.064, 0.16);
    c.fillRect(x - 0.032, y - 0.477, 0.064, 0.064);
  }
  if (phase !== 'on') return;
  const h = 0.58 + 0.1 * Math.cos(time * 13 + x);
  block(c, x, 0, 0.16, 0.26, 0.18, h, ['#c4ffff', '#55e9ff', '#25a6ec']);
  block(c, x, 0, h + 0.115, 0.45, 0.32, 0.12, ['#f6fffa', '#a8fafd', '#4dc7ff']);
  for (const s of [-1, 1]) {
    const t = (time * 3 + s * 0.25 + 0.5) % 1;
    block(c, x + s * (0.2 + t * 0.22), 0, h + 0.24 - t * t * h, 0.095, 0.09, 0.12, chrome);
  }
}
