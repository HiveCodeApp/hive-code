import maple from './maple.webp';
import { height, width, type Block } from './vaults';
import { box, disc, gold, gradient, rim, ring, table, unit, type Ink } from './workshop';

const w = width * unit;
const h = height * unit;
const lumber = new Image();
lumber.src = maple;
export const hasGrain = () => lumber.complete && lumber.naturalWidth > 0;

// Cut the case, floor and blocks from the same sheet, then stain each vault.
// Face shading stays in table space so adjacent pieces share a light source.
const finishes = [
  { stain: '#fff4d000', glaze: '#fff9d8', accent: '#086a6a', ink: '#9f5221', edge: '#955620' },
  { stain: '#a4becf', glaze: '#c7e0ee', accent: '#1c5384', ink: '#34536c', edge: '#66688a' },
  { stain: '#cd9161', glaze: '#dfa886', accent: '#a64520', ink: '#722c1c', edge: '#884020' },
  { stain: '#b09285', glaze: '#805649', accent: '#00736c', ink: '#ffdf94', edge: '#5c3541' },
];

function sequence(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Vary the cut and orientation per piece without sliding the grain on a retry.
function veneer(c: Ink, seed: number, x: number, y: number, width: number, height: number, across: boolean) {
  if (!hasGrain()) return;
  const random = sequence(seed * 7919);
  c.save();
  c.translate(x + width / 2, y + height / 2);
  if (across) c.rotate(Math.PI / 2);
  const a = across ? height : width;
  const b = across ? width : height;
  const sw = a * 2.6,
    sh = b * 2.6;
  c.drawImage(
    lumber,
    random() * (lumber.width - sw),
    random() * (lumber.height - sh),
    sw,
    sh,
    -a / 2,
    -b / 2,
    a,
    b,
  );
  c.restore();
}

function floor(c: Ink, chapter: number) {
  const { stain, glaze, ink } = finishes[chapter];
  c.save();
  c.beginPath();
  c.rect(0, 0, w, h);
  c.clip();
  c.fillStyle = '#ffcf8d';
  c.fillRect(0, 0, w, h);
  if (hasGrain()) {
    c.save();
    if (chapter % 2) {
      c.translate(w, 0);
      c.scale(-1, 1);
    }
    if (chapter >= 2) {
      c.translate(0, h);
      c.scale(1, -1);
    }
    c.drawImage(lumber, 0, 0, w, h);
    c.restore();
  }
  if (chapter) {
    c.save();
    c.globalCompositeOperation = 'color';
    c.fillStyle = stain;
    c.fillRect(0, 0, w, h);
    c.restore();
  }
  c.save();
  c.globalCompositeOperation = 'multiply';
  c.fillStyle = glaze;
  c.fillRect(0, 0, w, h);
  c.restore();

  // The stamp and four runs of thin brass inlay sit under the treads.
  c.save();
  c.translate(w / 2, h / 2);
  c.globalAlpha = chapter === 3 ? 0.18 : 0.14;
  ring(c, 0, 0, 98, ink, 3);
  ring(c, 0, 0, 88, ink, 1.6);
  c.fillStyle = ink;
  for (let j = 0; j < 60; j++) {
    c.fillRect(-1, -96, 2, j % 5 === 0 ? 8 : 4);
    c.rotate(Math.PI / 30);
  }
  c.rotate(0.19);
  c.font = '900 132px "Inter Variable", sans-serif';
  c.textAlign = 'center';
  c.fillText('B', 0, 48);
  for (const x of [-18, 7]) c.fillRect(x, -62, 10, 124);
  c.restore();
  for (const sx of [1, -1])
    for (const sy of [1, -1]) {
      c.save();
      c.translate(sx === 1 ? 0 : w, sy === 1 ? 0 : h);
      c.scale(sx, sy);
      c.globalAlpha = 0.2;
      c.strokeStyle = ink;
      for (let j = 0; j < 2; j++) {
        const x = 98 - j * 38;
        const y = 17 + j * 9;
        c.beginPath();
        c.moveTo(-5, 38 + j * 11);
        c.lineTo(22 + j * 9, y);
        c.lineTo(x, y);
        c.lineTo(x + 18, y + 18);
        c.lineTo(x + 50, y + 18);
        c.lineWidth = 1.6;
        c.stroke();
        ring(c, x + 53, y + 18, 3.4, ink, 2);
      }
      c.restore();
    }
  const wash = c.createRadialGradient(w * 0.43, h * 0.3, 10, w * 0.47, h * 0.39, w * 0.62);
  wash.addColorStop(0, '#ffffed4d');
  wash.addColorStop(0.6, '#fff9e319');
  wash.addColorStop(1, '#431b123d');
  c.fillStyle = wash;
  c.fillRect(0, 0, w, h);
  c.shadowBlur = 14 * c.getTransform().a;
  c.shadowColor = '#291309bd';
  c.lineWidth = 10;
  c.strokeStyle = '#39180590';
  c.strokeRect(-4, -2, w + 8, h + 6);
  c.restore();
}

function frame(c: Ink, chapter: number) {
  const { edge, accent } = finishes[chapter];
  box(c, -rim, -rim, table.w, table.h, 15, '#36201c');
  c.save();
  c.beginPath();
  c.roundRect(-rim + 1, -rim + 1, table.w - 2, table.h - 3, 14);
  c.clip();
  // The different-length pieces on the rim leave one straight inner edge.
  for (let side = 0; side < 4; side++) {
    const length = side % 2 === 0 ? w : h;
    const random = sequence(71 + side);
    for (let x = -rim; x < length + rim;) {
      const size = Math.min(length + rim - x, unit * [1, 1.5, 2.5, 1.5][Math.floor(random() * 4)]);
      veneer(c, x + 83 * side, x, -rim, size, rim, size < 65);
      c.fillStyle = [edge + '58', '#fff1ac4a', '#45190671', '#33161a2d'][Math.floor(random() * 4)];
      c.fillRect(x, -rim, size, rim);
      c.fillStyle = '#502a155c';
      c.fillRect(x, -rim, 1.3, rim);
      c.fillStyle = '#fff6cf88';
      c.fillRect(x + 1.3, -rim, 1.3, rim);
      x += size;
    }
    c.fillStyle = gradient(c, 0, -rim, 0, rim, '#fffedf91', '#ffdc7d18', '#60200928', '#28141295');
    c.fillRect(0, -rim, length, rim);
    c.fillStyle = '#ffedb2bd';
    c.fillRect(0, -6, length, 1.5);
    c.fillStyle = '#542709a6';
    c.fillRect(0, -4.5, length, 4.5);
    for (const x of [52, length - 98]) {
      box(c, x, -16, 46, 7, 3, '#4a260f8c');
      box(c, x + 1, -15, 44, 5, 2.5, accent);
      box(c, x + 1, -15, 44, 1.7, 1, '#fff7d747');
    }
    c.translate(length, 0);
    c.rotate(Math.PI / 2);
  }
  c.restore();
  for (const x of [-7, w + 7])
    for (const y of [-7, h + 7]) {
      c.save();
      c.translate(x, y);
      disc(c, 0, 1.2, 12, '#542613');
      disc(c, 0, 0, 11, gold(c, 12));
      ring(c, 0, 0, 8.3, '#9f5412', 1.3);
      disc(c, 0, 0, 6.5, accent);
      c.rotate(Math.PI / 4);
      box(c, -3.2, -3.2, 6.4, 6.4, 1, '#fff2ad');
      c.restore();
    }
}

// Cork is a pressed mosaic. Keep the pattern anchored to the grid so a
// broken neighbour doesn't change the grain of the pieces left standing.
function cork(c: Ink, seed: number) {
  const random = sequence(seed * 6727);
  c.fillStyle = '#df9969';
  c.fillRect(-unit / 2, -40, unit, unit + 20);
  const tones = ['#874832', '#c97950', '#ffe3aa', '#edb27e', '#ac593c', '#fde3bf'];
  for (let i = 0; i < 166; i++) {
    const x = random() * unit - 24;
    const y = random() * 63 - 39;
    const size = 1 + random() * 4;
    c.fillStyle = tones[Math.floor(random() * tones.length)];
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + size, y - random() * size);
    c.lineTo(x + (random() - 0.3) * size, y + size * 0.7);
    c.lineTo(x - size * 0.6, y + random() * size);
    c.fill();
  }
}

const topEdge = (stacked: boolean) => (stacked ? -44 : -36);

function block(c: Ink, b: Block, chapter: number, stacked = false) {
  const soft = b.kind === '+';
  const index = Math.floor(b.y) * width + Math.floor(b.x) + 1;
  c.save();
  c.translate(b.x * unit, b.y * unit);
  if (b.kind === 'o') {
    disc(c, 0, 1.5, 21.5, '#fffec5b3');
    disc(c, 0, -0.5, 21.5, '#50342795');
    disc(c, 0, -0.5, 20, gradient(c, 0, -19, 0, 38, '#100f19', '#291c18', '#906142'));
    ring(c, 0, -1, 17, '#ffdf8b32', 1.7);
    disc(c, 0, -2, 15, '#0e0910');
    c.restore();
    return;
  }

  const edge = soft ? '#6e3427' : finishes[chapter].edge;
  const cap = topEdge(stacked);
  const lip = stacked ? -3 : 8;
  const depth = 24 - lip;
  box(c, -23.9, cap, 47.8, 24 - cap, 3.5, edge);
  c.save();
  c.beginPath();
  c.roundRect(-23.3, cap + 0.4, 46.6, 23.2 - cap, 3.1);
  c.clip();
  if (soft) cork(c, index);
  else veneer(c, index, -24, cap, 48, 24 - cap, true);

  // A shaded vertical face, bright chamfer, then the unpainted top.
  c.fillStyle = gradient(c, 0, lip, 0, depth, '#6c320752', edge + 'b9', '#2c100dbc');
  c.fillRect(-24, lip - 4, 48, depth + 5);
  c.fillStyle = gradient(c, -24, 0, 48, 0, '#6320004f', '#ffde9c20', '#330d0a45');
  c.fillRect(-24, lip - 2, 48, depth + 2);
  if (stacked) {
    box(c, -24, 8, 48, 4.4, 2, '#3f1e0d8c');
    box(c, -23, 12, 46, 2, 1, '#fff1b680');
  }
  box(c, -24, cap, 48, lip - cap + 0.7, 3, '#47230f54');
  box(
    c,
    -23.2,
    cap,
    46.4,
    lip - cap,
    2.7,
    gradient(c, -18, cap, 14, 43, '#fff9d9', soft ? '#f8c08a' : '#ffe9a4', soft ? '#934e2b' : '#b6762c'),
  );
  c.save();
  c.beginPath();
  c.roundRect(-22, cap + 1.8, 44, lip - cap - 3.4, 2.2);
  c.clip();
  if (soft) cork(c, index);
  else veneer(c, index + 100, -23, cap, 46, lip - cap, index % 4 !== 0);
  c.fillStyle = soft
    ? gradient(c, -18, cap, 19, 53, '#fff9d669', '#ffe4d042', '#bd5d1640')
    : gradient(c, -13, cap, 17, 49, '#fffbc684', '#ffec8254', '#edaa2246');
  c.fillRect(-24, cap, 48, lip - cap);
  if (soft) {
    c.scale(index % 2 ? 1 : -1, 1);
    c.lineJoin = 'round';
    c.strokeStyle = '#7e391f';
    c.lineWidth = 2.7;
    c.beginPath();
    c.moveTo(-6, cap);
    c.lineTo(1, -22);
    c.lineTo(-5, -16);
    c.lineTo(5, -11);
    c.lineTo(0, -5);
    c.lineTo(5, lip);
    c.moveTo(5, -11);
    c.lineTo(14, -15);
    c.lineTo(24, -11);
    c.stroke();
    c.translate(0.9, -1);
    c.strokeStyle = '#fff0bc';
    c.lineWidth = 1.2;
    c.stroke();
  }
  c.restore();
  c.fillStyle = gradient(c, -24, 0, 48, 0, '#ffffff30', '#fffef200', '#76320c22');
  c.fillRect(-24, cap, 48, 24 - cap);
  c.restore();
  c.restore();
}

export function makeTable(blocks: Block[], level: number, scale: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(table.w * scale);
  canvas.height = Math.round(table.h * scale);
  const c = canvas.getContext('2d')!;
  c.scale(canvas.width / table.w, canvas.height / table.h);
  c.translate(rim, rim);
  const chapter = Math.floor(level / 5);
  frame(c, chapter);
  floor(c, chapter);
  for (const b of blocks) if (b.kind === 'o') block(c, b, chapter);
  c.save();
  c.shadowBlur = 10 * scale;
  c.shadowOffsetX = 3 * scale;
  c.shadowOffsetY = 5 * scale;
  c.shadowColor = '#28150295';
  for (const b of blocks) if (b.kind !== 'o') box(c, b.x * unit - 23, b.y * unit - 23, 46, 47, 3, '#471d10');
  c.restore();
  // Step up the middle of wooden runs. Only permanent neighbours count,
  // so destroying cork never moves the top of a nearby stack.
  const stride = width + 1;
  const walls = new Map<number, Block>();
  for (const b of blocks) if (b.kind !== 'o') walls.set(b.y * stride + b.x, b);
  const lanes = new Path2D();
  lanes.rect(0, 0, w, h);
  for (const [slot, b] of walls) {
    const stacked = b.kind === '#' && walls.get(slot - 1)?.kind === '#' && walls.get(slot + 1)?.kind === '#';
    block(c, b, chapter, stacked);
    // Tread marks stay on the floor. Merge touching faces for the even-odd
    // clip so no overlapping caps open a slit between consecutive blocks.
    const top = walls.has(slot - stride) ? -unit / 2 : topEdge(stacked);
    lanes.rect((b.x - 0.5) * unit, b.y * unit + top, unit, unit / 2 - top);
  }
  return { canvas, lanes };
}
