import { rushTime, type Crater, type Point, type Stage, type Target, type Tour, type Throw } from './tour';
import { rails, lookouts, launchPads, craters, waveTime } from './waves';
import { launcher, mount } from './launcher';
import { isPower, shotPattern } from './powers';
import { badge, cord, powerColor, powerMeter } from './powerArt';

type Brush = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const ink = '#421a35';
const colors = ['#ff344e', '#2f80ff', '#18d097', '#a84aff', '#ff4dba', '#ffba05', '#ff6933'];

function circle(c: Brush, x: number, y: number, r: number, color: string | CanvasGradient) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fill();
}

function star(c: Brush, x: number, y: number, r: number) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5,
      d = i % 2 ? r * 0.53 : r;
    c.lineTo(x + Math.sin(a) * d, y - Math.cos(a) * d);
  }
  c.closePath();
  c.fillStyle = '#fff8ac';
  c.fill();
}

function label(c: Brush, text: string, x: number, y: number, size: number, fill = '#fff9de') {
  c.fillStyle = fill;
  c.strokeStyle = ink;
  c.lineJoin = 'round';
  c.lineWidth = size * 0.22;
  c.font = '950 ' + size + 'px "Inter Variable", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.strokeText(text, x, y + 1);
  c.fillText(text, x, y);
}

function balloon(c: Brush, kind: number, r: number) {
  c.save();
  c.scale(r, r * 1.1);
  c.beginPath();
  c.moveTo(0, 1);
  c.bezierCurveTo(0.15, 1.14, -0.23, 1.29, -0.07, 1.55);
  c.strokeStyle = '#594154aa';
  c.lineWidth = 0.025;
  c.stroke();
  c.fillStyle = colors[kind];
  c.beginPath();
  c.moveTo(0, 0.86);
  c.lineTo(-0.12, 1.12);
  c.lineTo(0.12, 1.12);
  c.fill();
  const g = c.createRadialGradient(-0.22, -0.35, 0, 0, 0, 1);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.34, colors[kind]);
  g.addColorStop(1, ink);
  // Blend into the surface to keep the balloon's own saturated rim.
  circle(c, 0, 0, 1, colors[kind]);
  c.globalAlpha *= 0.42;
  circle(c, 0, 0, 1, g);
  c.strokeStyle = '#ffffff';
  c.lineWidth = 0.04;
  c.stroke();
  c.beginPath();
  c.arc(0, 0, 0.78, 3.62, 4.52);
  c.lineWidth = 0.12;
  c.lineCap = 'round';
  c.stroke();
  c.restore();
  if (kind === 5) star(c, 0, -r * 0.53, r * 0.36);
}

type Art = { sprites: HTMLImageElement; extras: HTMLImageElement; terrain: HTMLImageElement };

function crater(c: Brush, img: HTMLImageElement, { x, y, radius: r }: Crater) {
  groundShadow(c, x, y + 0.75 * r, 2.16 * r, 0.64 * r, '#32115b');
  const scale = r / 75;
  c.drawImage(img, 245, 315, 267, 147, x - 134 * scale, y - 55 * scale, 267 * scale, 147 * scale);
}

// Keep the sky above the opening and only the inside of the curved front
// lip below it. Clipping before local transforms keeps the rim fixed.
function clipToCrater(c: Brush, { x, y, halfWidth, lip }: Crater, width: number) {
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(0, y);
  c.lineTo(x - halfWidth, y);
  c.quadraticCurveTo(x, y + 2 * lip, x + halfWidth, y);
  c.lineTo(width, y);
  c.lineTo(width, 0);
  c.closePath();
  c.clip();
}

function king(c: Brush, img: HTMLImageElement, item: Target, sink = 0) {
  const { x, y } = item.base!;
  // Size the body from the opening, independently of the ringable arm tips.
  const r = item.hole!.radius * 0.59;
  c.drawImage(img, 530, 258, 222, 237, x - 1.97 * r, y - 2.18 * r + sink * r, 3.94 * r, 4.21 * r);
}

function tentacle(c: Brush, item: Target) {
  const { x, y } = item.base!;
  const r = item.radius;
  const side = item.kind - 1;
  c.save();
  c.globalAlpha = item.opacity;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(x, y);
  c.bezierCurveTo(
    x + (side || 1) * 3.8 * r,
    y + side ** 2 * r * 0.15,
    item.x - (side || 1) * 1.4 * r,
    item.y + 1.4 * r,
    item.x,
    item.y,
  );
  for (const [weight, color] of [
    [0.9, '#671452'],
    [0.76, '#be248e'],
    [0.54, '#ff6cd3'],
    [0.19, '#ffb3ef'],
  ] as const) {
    c.lineWidth = r * weight;
    c.strokeStyle = color;
    c.stroke();
  }
  c.restore();
}

function prop(c: Brush, img: HTMLImageElement, item: Target) {
  const r = item.radius;
  switch (item.prop) {
    case 'bandit':
      c.drawImage(img, 20, 0, 214, 259, -1.74 * r, -2.5 * r, 2.97 * r, 3.6 * r);
      break;
    case 'cart':
      c.drawImage(img, 260, 40, 249, 212, -1.32 * r, -1.21 * r, 2.64 * r, 2.25 * r);
      break;
    case 'worm':
      c.drawImage(img, 74, 261, 125, 247, -1.12 * r, -1.2 * r, 2.24 * r, 4.43 * r);
      break;
    case 'rocket':
      c.beginPath();
      c.moveTo(-0.31 * r, 1.55 * r);
      c.quadraticCurveTo(-0.55 * r, 2.07 * r, 0, 2.65 * r);
      c.quadraticCurveTo(0.55 * r, 2.07 * r, 0.31 * r, 1.55 * r);
      c.fillStyle = '#ff8b10';
      c.fill();
      circle(c, 0, 1.86 * r, 0.26 * r, '#fffc96');
      c.drawImage(img, 545, 0, 189, 254, -1.04 * r, -1.01 * r, 2.08 * r, 2.8 * r);
      break;
    case 'arm': {
      const shine = c.createRadialGradient(-r * 0.25, -r * 0.43, 0, 0, 0, r);
      shine.addColorStop(0, '#fff');
      shine.addColorStop(0.31, '#ff8fe8');
      shine.addColorStop(1, '#bc0864');
      circle(c, 0, 0, r, '#691058');
      circle(c, 0, 0, r * 0.93, '#ffdd65');
      circle(c, 0, 0, r * 0.81, shine);
      star(c, 0, -r * 0.38, r * 0.32);
      break;
    }
  }
  const offset = item.prop === 'arm' ? 0.24 : item.prop === 'cart' ? 0.42 : 0.75;
  label(c, String(item.value), 0, r * offset, Math.min(28, r * 0.62), '#ffed69');
}

function toy(c: Brush, art: Art, round: number, item: Target) {
  const img = art.sprites;
  const r = item.radius;
  if (item.prop === 'ticket') return ticket(c, item);
  if (item.prop && item.prop !== 'lookout') return prop(c, art.extras, item);
  if (round === 0) balloon(c, item.kind, r);
  else if (round === 1) {
    c.drawImage(img, item.kind * 256, 0, 256, 270, -1.71 * r, -2.55 * r, 3.42 * r, 3.6 * r);
  } else {
    c.drawImage(img, item.kind * 256, 273, 256, 239, -1.16 * r, -1.12 * r, 2.32 * r, 2.17 * r);
  }
  label(
    c,
    String(item.value),
    0,
    round === 0 ? r * 0.13 : r * 0.88,
    Math.max(17, Math.min(28, r * 0.64)),
    item.value >= 500 ? '#ffec65' : undefined,
  );
}

function rail(c: Brush, y: number, w: number) {
  const paint = c.createLinearGradient(0, y, 0, y + 28);
  ['#fff8aa', '#f09229', '#77290e', '#a84419', '#481924'].forEach((color, i) =>
    paint.addColorStop(i / 4, color),
  );
  c.fillStyle = paint;
  c.fillRect(0, y, w, 28);
  for (let x = 20; x < w; x += 54) {
    circle(c, x, y + 16, 5, '#62131d');
    circle(c, x, y + 15, 3, '#ffce62');
  }
}

function groundShadow(c: Brush, x: number, y: number, rx: number, ry: number, tint: string) {
  c.save();
  c.translate(x, y);
  c.scale(rx, ry);
  const shade = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, tint + 'b0');
  shade.addColorStop(0.6, tint + '66');
  shade.addColorStop(1, tint + '00');
  circle(c, 0, 0, 1, shade);
  c.restore();
}

function frontier(c: Brush, img: HTMLImageElement, stage: Stage) {
  const { width: w, height: h } = stage;
  const [back, front] = rails(stage);
  for (const track of [back, front]) {
    const rear = track === back;
    const length = track.right - track.left;
    const legs = Math.max(2, Math.round(length / (rear ? 218 : 188)));
    for (let i = 0; i < legs; i++) {
      const u = (i + 0.5) / legs;
      const x = track.left + u * length;
      const top = track.y + u * track.drop;
      const width = track.thickness * 4.6;
      // The two sets of trestles stand on different parts of the plain.
      const foot = rear ? h * 0.59 + u * track.drop * 0.6 : h - 97 + u * track.drop * 0.54;
      groundShadow(c, x, foot, width * 0.7, 13, '#611e17');
      c.drawImage(img, 36, 88, 194, 160, x - width / 2, top + 5, width, foot - top - 1);
    }
    // Run the back bridge behind the side structures.
    const extra = track.left * 0.52;
    c.save();
    c.translate(track.left, track.y);
    c.transform(1, track.drop / length, 0, track.thickness / 28, 0, 0);
    c.translate(-extra, 0);
    rail(c, 0, length + extra * 2);
    c.restore();
    if (rear)
      for (const { x, y, radius: r, mesa } of lookouts(stage)) {
        const floor = h * (mesa ? 0.635 : 0.655);
        const width = r * (mesa ? 7.4 : 4.55);
        groundShadow(c, x, floor, width * 0.65, width * 0.12, '#612013');
        // Match the painted deck to its target and the feet to the sand.
        if (mesa) {
          const height = (floor - y) / 0.84;
          c.drawImage(img, 256, 16, 251, 230, x - width / 2, y - 0.09 * height, width, height);
        } else {
          const height = (floor - y) / 0.76;
          c.drawImage(img, 34, 11, 198, 237, x - width / 2, y - 0.2 * height, width, height);
        }
      }
  }
  for (const side of [0, 1]) {
    const size = Math.min(w * 0.18, 148);
    c.save();
    c.translate(side ? w : 0, h - 76);
    c.scale(side ? -1 : 1, 1);
    groundShadow(c, 0.22 * size, -6, size * 0.65, 12, '#5e220e');
    c.drawImage(img, 516, 30, 240, 201, -size * 0.31, -size * 0.84, size, size * 0.84);
    c.restore();
  }
}

function spaceport(c: Brush, img: HTMLImageElement, stage: Stage, time: number, reduced: boolean) {
  for (const { x, y, direction, size, signal, age } of launchPads(stage, time)) {
    c.save();
    c.translate(x, y);
    c.scale(direction * size, size);
    groundShadow(c, -0.54, 0.51, 0.57, 0.115, '#2c105e');
    groundShadow(c, 0, 0.56, 0.7, 0.16, '#2c105e');
    c.drawImage(img, 550, 253, 189, 245, -0.92, -0.39, 0.72, 0.95);
    c.drawImage(img, 10, 298, 239, 196, -0.5, -0.17, 1, 0.82);
    if (signal) {
      const pulse = reduced ? 1 : 0.78 + 0.22 * Math.sin(age * 16);
      c.globalAlpha = signal * pulse;
      const flare = c.createRadialGradient(-0.56, -0.31, 0, -0.56, -0.31, 0.43);
      flare.addColorStop(0, '#fff');
      flare.addColorStop(0.27, '#ffec56');
      flare.addColorStop(1, '#ff6a0000');
      circle(c, -0.56, -0.31, 0.43, flare);
      hoop(c, 0, 0, 0.29);
      c.lineCap = 'round';
      c.strokeStyle = '#fff991';
      c.lineWidth = 0.045;
      for (const rise of [0.94, 1.07]) {
        const py = -rise - (reduced ? 0 : age * 0.15);
        c.beginPath();
        c.moveTo(-0.11, py + 0.08);
        c.lineTo(0, py);
        c.lineTo(0.11, py + 0.08);
        c.stroke();
      }
    }
    c.restore();
  }
}

function hoop(c: Brush, x: number, y: number, r: number, half?: 'back' | 'front') {
  c.beginPath();
  c.ellipse(x, y, r, r * 0.33, 0, half === 'back' ? Math.PI : 0, half === 'front' ? Math.PI : tau);
  for (const [weight, color] of [
    [0.22, '#903515'],
    [0.17, '#ffae0c'],
    [0.07, '#fffba6'],
  ] as const) {
    c.lineWidth = r * weight;
    c.strokeStyle = color;
    c.stroke();
  }
}

function projectile(c: Brush, round: number, x: number, y: number, r: number) {
  if (round === 2) return hoop(c, x, y, 1.7 * r);
  const shade = c.createRadialGradient(x - r * 0.34, y - r * 0.46, 0, x, y, r);
  shade.addColorStop(0, '#fff');
  shade.addColorStop(0.32, round === 0 ? '#fe4950' : '#66dfff');
  shade.addColorStop(1, round === 0 ? '#980a26' : '#1938a7');
  circle(c, x, y, r, shade);
  star(c, x, y, r * 0.65);
}

function burst(c: Brush, item: Target, t: number) {
  for (let i = 0; i < 14; i++) {
    const a = (tau * i) / 14 + item.id;
    const d = item.radius * (0.55 + t * (i % 2 ? 1.2 : 1.8));
    const x = Math.sin(a) * d,
      y = Math.cos(a) * d + 56 * t * t;
    if (i % 3 === 0) star(c, x, y, 10);
    else circle(c, x, y, 5, colors[i % 7]);
  }
}

function ticket(c: Brush, item: Target) {
  const r = item.radius;
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    c.fillStyle = '#fffbea';
    c.lineWidth = 2;
    c.strokeStyle = '#eaa231';
    c.beginPath();
    c.moveTo(r * 0.6, 0);
    c.lineTo(r * 1.85, -r * 0.62);
    c.quadraticCurveTo(r * 1.65, r * 0.3, r * 0.6, r * 0.4);
    c.fill();
    c.stroke();
    c.restore();
  }
  const fill = c.createLinearGradient(0, -r, 0, r);
  ['#fff8b0', '#ffbe24', '#ff8b08'].forEach((v, i) => fill.addColorStop(i / 2, v));
  c.fillStyle = fill;
  c.strokeStyle = '#742635';
  c.lineWidth = 3;
  c.beginPath();
  c.roundRect(-r, -r * 0.82, 2 * r, 1.64 * r, r * 0.18);
  c.fill();
  c.stroke();
  c.lineWidth = 2;
  c.strokeStyle = '#fff4ac';
  c.strokeRect(-r * 0.88, -r * 0.7, 1.76 * r, 1.4 * r);
  star(c, 0, -0.45 * r, r * 0.24);
  label(c, String(item.value), 0, r * 0.16, r * 0.63);
}

function flight(c: Brush, shot: Throw, aim: Point, round: number, elapsed: number) {
  const from = mount(shot.stage, shot).origin;
  const u = (elapsed - shot.time) / (shot.impact - shot.time);
  const dx = aim.x - from.x,
    dy = aim.y - from.y;
  const arc = shot.power === 'turbo' ? 0 : round === 2 ? 340 : 190;
  const path = (p: number) => ({ x: from.x + p * dx, y: from.y + p * dy - arc * p * (1 - p) });
  const spot = path(u);
  const tail = path(Math.max(0, u - (shot.power === 'turbo' ? 0.88 : 0.32)));
  const trail = c.createLinearGradient(tail.x, tail.y, spot.x, spot.y);
  trail.addColorStop(0, '#ffffff00');
  trail.addColorStop(1, shot.power ? powerColor(shot.power) : round === 1 ? '#98fcffed' : '#ffe275ef');
  c.strokeStyle = trail;
  c.lineWidth = 13 * (1 - u * 0.65);
  c.beginPath();
  c.moveTo(tail.x, tail.y);
  if (shot.power === 'turbo') c.lineTo(spot.x, spot.y);
  else c.quadraticCurveTo((tail.x + spot.x) / 2, (tail.y + spot.y) / 2 - 5, spot.x, spot.y);
  c.stroke();
  const size = Math.min(1, shot.stage.width / 690);
  projectile(c, round, spot.x, spot.y, size * (26 - u * (round === 2 ? 1 : 15)));
}

function catchRing(c: Brush, art: Art, item: Target, t: number) {
  const r = item.radius;
  const worm = item.prop === 'worm';
  const slide = Math.min(1, t / 0.16);
  const y = r * ((worm ? 1.05 : 0.52) - 1.4 * (1 - slide) ** 2);
  const size = r * (1.25 - (worm ? 0.44 : 0.12) * slide);

  c.save();
  c.translate(item.x, item.y);
  if (worm) c.rotate(item.lean!);
  const spring = Math.max(0, t - 0.13) ** 2;
  c.translate(0, spring * (worm ? 920 : item.prop === 'rocket' ? -1620 : -430));
  hoop(c, 0, y, size, 'back');
  toy(c, art, 2, item);
  hoop(c, 0, y, size, 'front');
  c.restore();
}

function impact(c: Brush, img: Art, shot: Throw, t: number, round: number, reduced: boolean, w: number) {
  if (!shot.points) {
    if (t > 0.27) return;
    // The empty impact ring marks where a shot actually landed.
    c.save();
    c.globalAlpha = reduced ? 1 : 1 - t / 0.27;
    const r = reduced ? 14 : 6 + 80 * t;
    c.lineWidth = 3;
    c.strokeStyle = '#fff';
    c.beginPath();
    c.arc(shot.x, shot.y, r, 0, tau);
    c.stroke();
    c.beginPath();
    for (const side of [-1, 1]) {
      c.moveTo(shot.x - 7, shot.y - side * 7);
      c.lineTo(shot.x + 7, shot.y + side * 7);
    }
    c.strokeStyle = ink;
    c.lineWidth = 6;
    c.stroke();
    c.strokeStyle = '#ffae90';
    c.lineWidth = 3;
    c.stroke();
    c.restore();
    return;
  }
  if (!reduced && t < 0.48)
    for (const item of shot.hits) {
      c.save();
      c.globalAlpha = 1 - t / 0.48;
      if (isPower(item.prop)) {
        c.translate(item.x, item.y);
        burst(c, item, t / 0.48);
        badge(c, item.prop, item.radius * (1 - t * 1.95), t);
        c.restore();
        continue;
      }
      if (round === 2) {
        c.save();
        if (item.hole) clipToCrater(c, item.hole, w);
        if (shot.jackpot && item === shot.hits.find((t) => t.prop === 'arm'))
          king(c, img.extras, item, 5.4 * (t / 0.48) ** 2);
        catchRing(c, img, item, t);
        c.restore();
      }
      c.translate(item.x, item.y);
      burst(c, item, t / 0.48);
      if (item.prop === 'ticket') {
        c.rotate(t * 9);
        c.scale(1 - t * 2, 1 - t * 2);
        ticket(c, item);
      } else if (round === 1) {
        c.translate(0, item.radius);
        c.scale(1, Math.max(0, 1 - t * 4));
        c.translate(0, -item.radius);
        toy(c, img, round, item);
      } else if (round === 0) {
        const s = Math.max(0, 1 - t * 8);
        c.scale(s, s);
        balloon(c, item.kind, item.radius);
      }
      c.restore();
    }
  c.save();
  c.globalAlpha = reduced ? 1 : Math.max(0, Math.min(1, 0.3 + t * 20, (0.72 - t) * 4));
  c.translate(Math.min(w - 84, Math.max(84, shot.x)), Math.max(108, shot.y - (reduced ? 0 : 106 * t)));
  if (round === 2 && !reduced) c.translate(0, shot.y < 196 ? 66 : -50);
  const bounce = reduced ? 1 : 1 + 0.18 * Math.sin(Math.min(Math.PI, t * 16));
  c.scale(bounce, bounce);
  label(c, '+' + shot.points.toLocaleString('en-US'), 0, 0, 31, '#ffed5c');
  if (shot.bonus) label(c, shot.bonus, 0, 29, 20);
  c.restore();
}

function reticle(c: Brush, aim: Point, age: number, reduced: boolean) {
  c.save();
  c.translate(aim.x, aim.y);
  c.lineCap = 'round';
  const r = 16 + (!reduced && age < 0.15 ? 8 * (1 - age / 0.15) : 0);
  for (const [color, size] of [
    [ink, 6],
    ['#fff', 3],
  ] as const) {
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    for (let i = 0; i < 4; i++) {
      c.rotate(tau / 4);
      c.moveTo(0, r - 4);
      c.lineTo(0, r + 6);
    }
    c.strokeStyle = color;
    c.lineWidth = size;
    c.stroke();
  }
  circle(c, 0, 0, 3, ink);
  circle(c, 0, 0, 1.5, 'white');
  c.restore();
}

export function paint(
  c: Brush,
  img: Art,
  tour: Tour,
  stage: Stage,
  targets: Target[],
  aim: Point | undefined,
  reduced: boolean,
) {
  const { width: w, height: h } = stage;
  const { round, boardTime: elapsed } = tour;
  c.clearRect(0, 0, w, h);
  if (round === 1) {
    frontier(c, img.terrain, stage);
    const track = h - 50;
    for (let x = 0; x < w; x += 44) {
      c.fillStyle = '#793b25';
      c.fillRect(x, track, 16, 14);
    }
    c.fillStyle = '#482137';
    c.fillRect(0, track, w, 8);
    c.fillStyle = '#ffdb87';
    c.fillRect(0, track, w, 3);
  }
  if (round === 2) {
    // Project aerial traffic onto the plain before drawing fixed scenery.
    c.save();
    for (const item of targets) {
      if (item.prop && item.prop !== 'rocket') continue;
      const floor = h * (0.585 + item.depth * 0.125);
      const altitude = Math.max(0, floor - item.y) / h;
      c.globalAlpha = item.opacity * Math.max(0.09, 0.58 - altitude);
      groundShadow(c, item.x, floor, item.radius * (1.18 + altitude), item.radius * 0.31, '#28125e');
    }
    c.restore();
    spaceport(c, img.terrain, stage, waveTime(elapsed, rushTime), reduced);
    for (const base of craters(stage)) crater(c, img.extras, base);
  }
  let drawnKing = false;
  for (const item of targets) {
    c.save();
    c.globalAlpha = item.opacity;
    if (isPower(item.prop)) {
      cord(c, item);
      c.translate(item.x, item.y);
      badge(c, item.prop, item.radius, reduced ? 0 : elapsed);
      c.restore();
      continue;
    }
    if (item.hole) clipToCrater(c, item.hole, w);
    if (item.prop === 'arm' && !drawnKing) {
      for (const arm of targets) if (arm.prop === 'arm') tentacle(c, arm);
      king(c, img.extras, item);
      drawnKing = true;
    }
    if (item.prop === 'bandit') {
      c.fillStyle = '#6f3516';
      c.fillRect(item.x - 8, item.y, 16, Math.max(0, h - 50 - item.y));
      c.fillStyle = '#ffb65c';
      c.fillRect(item.x - 5, item.y, 3, Math.max(0, h - 50 - item.y));
    }
    if (item.clipY !== undefined) {
      c.beginPath();
      c.rect(0, 0, w, item.clipY);
      c.clip();
    }
    c.translate(item.x, item.y);
    if (item.prop === 'worm') c.rotate(item.lean!);
    else if (!reduced) {
      const tilt = item.prop === 'ticket' ? 0.15 : round === 1 ? 0.035 : 0.1;
      c.rotate(Math.sin(elapsed * 5 + item.id) * tilt);
      const scale = 0.78 + item.opacity * 0.22;
      c.scale(scale, scale);
    }
    toy(c, img, round, item);
    c.restore();
  }
  rail(c, h - 36, w);
  for (let x = 0; x < w; x += 48) {
    c.fillStyle = '#c72031';
    c.fillRect(x, h - 18, 48, 18);
    c.fillStyle = '#ffedb0';
    c.fillRect(x, h - 18, 24, 18);
    const lit = reduced || Math.sin(elapsed * (tour.rush ? 15 : 6) + x / 48) > 0;
    circle(c, x + 24, h - 28, 6, '#92421e');
    circle(c, x + 24, h - 28, 4.5, lit ? '#ffffd3' : '#ffc644');
  }
  const age = elapsed - (tour.throws.at(-1)?.time ?? -Infinity);
  const cursor = aim ?? { x: w / 2, y: h / 2 };
  launcher(c, stage, cursor, round, age, reduced, tour.power);
  for (const shot of tour.throws) {
    c.save();
    const hole = shot.hits[0]?.hole;
    if (hole && shot.stage !== stage) {
      // A rotation can change the crater spacing during a catch. Keep the
      // sinking toy aligned to its own opening in the resized playfield.
      const next = craters(stage)[hole.lane];
      const scale = next.radius / hole.radius;
      c.translate(next.x, next.y);
      c.scale(scale, scale);
      c.translate(-hole.x, -hole.y);
    } else c.scale(w / shot.stage.width, h / shot.stage.height);
    if (shot.landed) impact(c, img, shot, elapsed - shot.impact, round, reduced, shot.stage.width);
    else if (!reduced) for (const aim of shot.aims) flight(c, shot, aim, round, elapsed);
    c.restore();
  }
  powerMeter(c, tour, stage, reduced);
  if (tour.power === 'scatter') {
    c.save();
    for (const point of shotPattern(cursor, stage, round, tour.power).slice(1)) {
      c.beginPath();
      c.arc(point.x, point.y, 10, 0, tau);
      c.strokeStyle = ink;
      c.lineWidth = 5;
      c.stroke();
      c.strokeStyle = powerColor('scatter');
      c.lineWidth = 3;
      c.stroke();
      circle(c, point.x, point.y, 2, '#fff');
    }
    c.restore();
  }
  reticle(c, cursor, age, reduced);
}
