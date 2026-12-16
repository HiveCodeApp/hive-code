import { classes, robots, type SwarmRun, type Item, type Upgrade } from './SwarmRun';

type Context = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const ink = '#081634';
const gold = '#ffca46';
const ice = '#77ebff';
const white = '#f3ffff';
const sides = [-1, 1];

function dot(c: Context, x: number, y: number, r: number, color: string) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fillStyle = color;
  c.fill();
}
function box(c: Context, x: number, y: number, w: number, h: number, color: string, r = 3) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = color;
  c.fill();
}
function panel(c: Context, color: string, ...points: number[]) {
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.closePath();
  c.fillStyle = color;
  c.fill();
}
function ring(c: Context, x: number, y: number, r: number, color: string, width: number, fraction = 1) {
  c.beginPath();
  c.arc(x, y, r, -tau / 4, tau * (fraction - 0.25));
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

// Item artwork uses the same 24-unit coordinate space on the reward card and the chassis.
function glyph(c: Context, key: Upgrade) {
  switch (key) {
    case 'coil':
      box(c, -4, -7, 8, 19, ink);
      for (const y of [-2, 3, 8]) {
        box(c, -8, y, 16, 4, '#a283ff');
        box(c, -6, y, 9, 2, '#eddaff');
      }
      dot(c, 0, -7, 6, ink);
      dot(c, 0, -7, 5, '#44dfff');
      dot(c, -1, -8, 2.5, white);
      break;
    case 'wings':
      for (const s of sides) {
        c.save();
        c.scale(s, 1);
        panel(c, ice, 1, -3, 13, -10, 10, 0, 2, 10);
        panel(c, white, 1, -3, 13, -10, 11, -5, 1, 1);
        panel(c, '#3d95ed', 2, 4, 11, -1, 10, 3, 2, 10);
        c.restore();
      }
      break;
    case 'shield':
      panel(c, white, 0, -12, 11, -8, 9, 5, 0, 13, -9, 5, -11, -8);
      panel(c, '#2684fb', 0, -9, 8, -6, 6, 4, 0, 9, -6, 4, -8, -6);
      panel(c, ice, 0, -9, 8, -6, 6, 4, 0, 9);
      break;
    case 'lens':
      dot(c, 0, 0, 12, ink);
      dot(c, 0, 0, 10, '#ff7194');
      dot(c, 0, 0, 7, '#93205e');
      dot(c, 0, 0, 5, '#ff4267');
      dot(c, -3, -3, 3, white);
      break;
    case 'reactor':
      panel(c, '#14c493', 0, -12, 11, -6, 11, 6, 0, 12, -11, 6, -11, -6);
      dot(c, 0, 0, 8, ink);
      dot(c, 0, 0, 6, '#38ffcb');
      dot(c, 0, 0, 3, white);
      break;
    case 'crown':
      panel(c, gold, -13, -8, -6, -2, 0, -11, 6, -2, 13, -8, 10, 9, -10, 9);
      box(c, -10, 5, 20, 4, '#ff932e');
      panel(c, '#ff4768', 0, -5, 4, 0, 0, 4, -4, 0);
      break;
    case 'swarm':
      for (const s of sides) {
        dot(c, 6 * s, 4 * s, 7, ice);
        dot(c, 6 * s, 4 * s, 5, ink);
        dot(c, 6 * s, 4 * s, 2.5, white);
      }
      break;
    case 'power':
      panel(c, gold, 1, -12, 10, -12, 3, -3, 10, -3, -5, 13, -2, 3, -10, 3);
      break;
    case 'haste':
      for (const x of [-12, 0]) panel(c, gold, x, -10, x + 6, -10, x + 12, 0, x + 6, 10, x, 10, x + 6, 0);
      break;
    case 'pull':
      ring(c, 0, 1, 8, '#ff6c83', 6, 1);
      box(c, -11, -11, 22, 12, ink, 0);
      for (const s of sides) {
        box(c, 8 * s - 3, -10, 6, 12, '#ff6c83', 0);
        box(c, 8 * s - 3, -10, 6, 5, white, 0);
      }
      break;
    case 'heal':
      box(c, -12, -4, 24, 8, '#61ffb7');
      box(c, -4, -12, 8, 24, '#61ffb7');
      break;
    case 'speed':
      panel(c, white, 0, -13, 6, -5, 6, 0, 11, 7, 4, 5, -4, 5, -11, 7, -6, 0, -6, -5);
      dot(c, 0, -3, 3, '#329bff');
      panel(c, gold, -4, 7, 4, 7, 0, 13);
      break;
    case 'crit':
      panel(c, '#ff8c64', 0, -13, 4, -4, 13, 0, 4, 4, 0, 13, -4, 4, -13, 0, -4, -4);
      dot(c, 0, 0, 3, white);
      break;
    case 'reach':
      ring(c, 0, 0, 9, ice, 3);
      for (const s of sides) {
        box(c, -1.5, s * 9 - 4, 3, 8, white);
        box(c, s * 9 - 4, -1.5, 8, 3, white);
      }
      break;
    case 'salvage':
      panel(c, '#38ffae', 0, -13, 10, 0, 0, 13, -10, 0);
      panel(c, '#bbffe1', 0, -13, 0, 3, -10, 0);
      break;
  }
}
function preview(canvas: HTMLCanvasElement, units: number, draw: (c: Context) => void) {
  const c = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const scale = Math.min(width, height) / units;
  c.clearRect(0, 0, width, height);
  c.save();
  c.translate(width / 2, height / 2);
  c.scale(scale, scale);
  draw(c);
  c.restore();
}
export function itemIcon(canvas: HTMLCanvasElement, key: Upgrade) {
  preview(canvas, 29, (c) => glyph(c, key));
}
function entrance(run: SwarmRun | undefined, key: Upgrade) {
  if (!run || (run.ranks[key] ?? 0) > 1) return 1;
  return Math.min(1, (run.elapsed - (run.equippedAt[key] ?? -1)) / 0.2);
}

function robot(
  c: Context,
  id: number,
  classId: number | undefined,
  items: readonly Item[],
  ranks: SwarmRun['ranks'],
  run?: SwarmRun,
) {
  const { color } = robots[id];
  const suit = classId === undefined ? color : classes[classId].color;
  const time = run?.elapsed ?? 0;
  function equip(key: Upgrade, x: number, y: number, size: number) {
    const start = run?.equippedAt[key];
    const t = start === undefined ? 1 : Math.min(1, (time - start) / 0.2);
    c.save();
    c.translate(x, y);
    const upgraded = items.some((item) => item === key) && ranks[key] === 2;
    c.globalAlpha *= entrance(run, key);
    const scale = size * (0.75 + 0.25 * entrance(run, key));
    c.scale(scale, scale);
    glyph(c, key);
    if (upgraded) {
      c.globalAlpha *= t;
      if (key === 'wings') {
        c.scale(0.43, 0.43);
        c.translate(15, -9);
      }
      panel(c, gold, 8, -15, 10, -10, 15, -8, 10, -6, 8, -1, 6, -6, 1, -8, 6, -10);
      dot(c, 8, -8, 2, white);
    }
    c.restore();
  }
  dot(c, 0, 0, 24, color + '1f');
  if (items.includes('wings')) equip('wings', 0, 3, 2.65);
  if (classId === 1) {
    const flap = 2 * Math.sin(time * 10);
    panel(c, '#ff8c34', -7, 8, -27, 6 + flap, -21, 12 + flap, -27, 17 + flap, -7, 13);
    panel(c, suit, -8, 9, -28, 1 + flap, -24, 10 + flap, -8, 13);
  }
  for (const s of sides) {
    if (ranks.speed) {
      c.save();
      c.globalAlpha *= entrance(run, 'speed');
      const flame = 27 + 1.5 * Math.sin(time * 22);
      panel(c, ice, 7 * s - 4, 17, 7 * s + 4, 17, 7 * s, flame);
      c.restore();
    }
    box(c, 7 * s - 5, 9, 10, 11, ink, 4);
    box(c, 7 * s - 4, 10, 8, 7, suit);
    if (id === 2) panel(c, color, 9 * s, -8, 17 * s, -22, 18 * s, -6);
    if (id === 0) {
      box(c, 11 * s - 1, -20, 2, 10, ink);
      dot(c, 11 * s, -19, 3.5, ink);
      dot(c, 11 * s, -19, 2.6, color);
    }
    box(c, 17 * s - 5, -6, 10, 14, ink, 5);
    box(c, 17 * s - 4, -5, 8, 11, color, 5);
    if (classId === 2) {
      box(c, 18 * s - 6, -9, 12, 20, ink, 4);
      box(c, 18 * s - 5, -8, 10, 16, suit);
      box(c, 18 * s - 5, -6, 10, 3, white);
    }
  }
  box(c, -18, -15, 36, 29, ink, 12);
  box(c, -16.5, -14, 33, 26, '#85a9d6', 10);
  box(c, -16.5, -14, 33, 23, white, 10);
  box(c, -13, -10, 26, 17, ink, 8);
  box(c, -11, -9, 22, 7, '#18305d', 6);
  for (const s of sides) {
    box(c, 5.5 * s - 2.3, -6, 4.6, 9, color);
    dot(c, 5.5 * s - 0.6, -4, 1, white);
  }
  if (classId === 0) {
    box(c, -13, -17, 26, 7, '#207cab', 4);
    box(c, -17, -14, 34, 4, suit);
    box(c, -13, -14, 14, 1.5, white);
  } else if (classId === 1) box(c, -13, 8, 26, 5, suit);
  else if (classId === 2) panel(c, suit, -13, -14, 0, -18, 13, -14, 0, -8);
  if (id === 1) {
    box(c, -8, -20, 16, 10, ink, 5);
    box(c, -5, -17, 10, 4, color);
    box(c, -2, -20, 4, 10, color);
  }
  if (ranks.heal) {
    c.save();
    c.globalAlpha *= entrance(run, 'heal');
    box(c, -11, 10, 22, 5, '#93ffb7');
    c.restore();
  }
  if (ranks.pull) equip('pull', -16, 11, 0.42);
  if (ranks.salvage) equip('salvage', 15, 11, 0.42);
  if (items.includes('reactor')) equip('reactor', 0, 12, 0.6);
  if (items.includes('shield')) equip('shield', -20, 4, 0.77);
  if (items.includes('lens')) equip('lens', 6, -2, 0.7);
  if (items.includes('coil')) equip('coil', 22, -8, 0.83);
  if (items.includes('crown')) equip('crown', 0, -21, 0.91);
}
export function portrait(
  canvas: HTMLCanvasElement,
  id: number,
  classId?: number,
  items: readonly Item[] = [],
  ranks: SwarmRun['ranks'] = {},
) {
  preview(canvas, items.length || ranks.speed ? 72 : 54, (c) => robot(c, id, classId, items, ranks));
}
function enemy(c: Context, r: number, kind: string, hit = false) {
  c.save();
  c.scale(r / 13, r / 13);
  const color = hit ? '#fff' : kind === 'runner' ? '#ffb650' : kind === 'tank' ? '#e68bff' : '#ff526f';
  dot(c, 0, 1, 20, color + '18');
  for (const side of [-1, 1]) {
    box(c, side * 13 - 3, -5, 6, 11, '#9a2853');
    box(c, side * 13 - 3, -6, 6, 8, color);
    if (kind === 'boss') box(c, side * 8 - 3, -17, 6, 13, '#ffd65c');
  }
  box(c, -12, -10, 24, 22, '#6a1943', 8);
  box(c, -12, -11, 24, 20, color, 8);
  box(c, -10, -7, 20, 14, '#301636', 6);
  for (const side of [-1, 1]) {
    c.save();
    c.rotate(-side * 0.37);
    box(c, side * 5 - 3, -1, 6, 4, '#ffce8d');
    c.restore();
  }
  c.restore();
}

export function paint(
  c: Context,
  run: SwarmRun,
  reduced: boolean,
  stick: { x: number; y: number; dx: number; dy: number } | null,
  dpr: number,
) {
  const { width, height } = c.canvas;
  const scale = Math.min(width / 490, height / 525);
  const w = width / scale,
    h = height / scale;
  const p = run.player;
  c.clearRect(0, 0, width, height);
  c.save();
  c.translate(width / 2, height / 2);
  c.scale(scale, scale);
  c.translate(-p.x, -p.y);
  const x0 = Math.floor((p.x - w / 2) / 64),
    y0 = Math.floor((p.y - h / 2) / 64);
  for (let x = x0; x <= x0 + w / 64 + 1; x++) {
    for (let y = y0; y <= y0 + h / 64 + 1; y++) {
      const n = Math.abs(x * 317 + y * 71);
      box(c, x * 64, y * 64, 62, 62, n % 7 === 0 ? '#87c6ff10' : '#73afff07', 5);
      c.fillStyle = '#96d8ff4a';
      c.fillRect(x * 64 - 2, y * 64 - 2, 3, 3);
      if (n % 3 === 0) dot(c, x * 64 + (n % 60), y * 64 + (n % 43), 1.4, '#6eaafa80');
    }
  }
  if (run.phase === 'ready') {
    for (let i = 0; i < 14; i++) {
      c.save();
      const angle = (i * tau) / 14 + 0.15;
      c.translate(0.43 * w * Math.cos(angle), 0.43 * h * Math.sin(angle));
      c.rotate(0.4 * Math.sin(i));
      enemy(c, 15 + (i % 3) * 6, i % 3 === 0 ? 'runner' : 'scout');
      c.restore();
    }
  }
  const accent = robots[run.robot].color;
  // The perimeter stays at the damage radius while the countdown closes around it.
  for (const strike of run.strikes) {
    const { x, y, age, delay, radius } = strike;
    const charging = age < delay;
    c.save();
    c.translate(x, y);
    c.globalAlpha = reduced ? 1 : Math.min(1, age * 10, (delay + 0.25 - age) * 4);
    dot(c, 0, 0, radius, charging ? '#ff274f38' : '#ff6648a8');
    ring(c, 0, 0, radius, '#ff4869', 3);
    ring(c, 0, 0, radius, '#ffe5a4', 4, Math.min(1, age / delay));
    dot(c, 0, -radius - 13, 12, '#cf2649');
    box(c, -2, -radius - 21, 4, 10, white);
    dot(c, 0, -radius - 7, 2, white);
    for (let i = 0; i < 3; i++) {
      c.rotate(tau / 4);
      panel(c, '#ffcf87', -6, -radius - 11, 6, -radius - 11, 0, -radius - 3);
    }
    c.restore();
  }
  for (const drop of run.drops) {
    c.save();
    c.translate(drop.x, drop.y);
    c.globalAlpha = reduced ? 1 : Math.min(1, drop.age * 10, (24 - drop.age) * 3);
    c.rotate(Math.PI / 4);
    dot(c, 0, 0, 12, '#00ffab25');
    box(c, -5, -5, 10, 10, '#1be699', 2);
    box(c, -4, -4, 6, 6, '#b1ffe2', 1);
    c.restore();
  }
  for (const e of run.enemies) {
    c.save();
    c.globalAlpha = reduced ? 1 : Math.min(1, e.age * 7);
    c.translate(e.x, e.y);
    enemy(c, e.radius, e.kind, e.hit > 0);
    if (e.kind === 'boss') {
      box(c, -40, -56, 80, 6, '#401633');
      box(c, -40, -56, (80 * e.hp) / e.max, 6, '#ff6075');
    }
    c.restore();
  }
  for (const h of run.hazards) {
    dot(c, h.x, h.y, 9, '#ff526f66');
    dot(c, h.x, h.y, 6, '#ff4360');
    dot(c, h.x, h.y, 3, '#fff4b7');
  }
  for (const e of run.effects) {
    const progress = e.age * 4;
    c.save();
    c.globalAlpha = 1 - progress;
    c.lineWidth = e.critical ? 4 : 2;
    c.strokeStyle = e.critical ? gold : e.type === 'burst' ? '#ff907f' : accent;
    c.beginPath();
    if (e.end) {
      c.moveTo(e.x, e.y);
      c.lineTo(e.end.x, e.end.y);
    } else {
      c.arc(e.x, e.y, (e.type === 'pulse' ? (e.radius ?? 185) : 26) * (reduced ? 1 : progress), 0, tau);
    }
    c.stroke();
    c.restore();
  }
  const { ranks } = run;
  const motion = reduced ? undefined : run;
  for (const d of run.drones) {
    dot(c, d.x, d.y, 12, accent + '25');
    if (ranks.haste) {
      c.globalAlpha = entrance(motion, 'haste');
      for (const s of sides) box(c, d.x + s * 8 - 2, d.y - 5, 4, 10, gold);
    }
    if (ranks.reach) {
      c.globalAlpha = entrance(motion, 'reach');
      ring(c, d.x, d.y, 11, ice, 1);
    }
    c.globalAlpha = 1;
    dot(c, d.x, d.y, 8, accent);
    dot(c, d.x, d.y, 6, '#15314b');
    dot(c, d.x, d.y, 3, white);
    if (ranks.power) {
      c.globalAlpha = entrance(motion, 'power');
      dot(c, d.x, d.y, 4.5, gold);
    }
    if (ranks.crit) {
      c.globalAlpha = entrance(motion, 'crit');
      dot(c, d.x, d.y, 3, '#ff7055');
    }
    c.globalAlpha = 1;
  }
  if (run.phase !== 'ready') {
    c.translate(p.x, p.y);
    if (run.immune > 0) {
      c.globalAlpha = reduced ? 1 : Math.min(1, run.immune * 6);
      dot(c, 0, 0, 28, '#ff4a7288');
    }
    if (run.shield) {
      c.globalAlpha = reduced ? 1 : Math.min(entrance(motion, 'shield'), run.waveTime * 6);
      dot(c, 0, 0, 32, '#7be9ff24');
      ring(c, 0, 0, 32, '#79ecffbb', 2);
    }
    if (!reduced) c.globalAlpha = Math.min(1, run.elapsed * 8);
    robot(c, run.robot, run.classId, run.items, ranks, motion);
  }
  c.restore();
  if (stick) {
    c.save();
    c.scale(dpr, dpr);
    const k = 32 / Math.max(32, Math.hypot(stick.dx, stick.dy));
    dot(c, stick.x, stick.y, 36, '#ffffff33');
    dot(c, stick.x + stick.dx * k, stick.y + stick.dy * k, 13, '#ffffffe0');
    c.restore();
  }
}
