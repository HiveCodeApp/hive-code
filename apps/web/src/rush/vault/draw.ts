import { cast, clamp, distance } from './board';
import {
  burstRadius,
  fuse,
  windup,
  type Effect,
  type Mine,
  type Shot,
  type Tank,
  type VaultRun,
} from './run';
import { hasGrain, makeTable } from './table';
import { height, vaults, width, type Point } from './vaults';
import { box, disc, enamel, gradient, rim, ring, table, token, toy, unit, type Ink } from './workshop';

const tau = Math.PI * 2;
const fade = (n: number) => clamp(n, 0, 1);

function sparkle(c: Ink, x: number, y: number, r: number) {
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const d = i % 2 ? r * 0.25 : r;
    c.lineTo(x + Math.cos((i * tau) / 8) * d, y + Math.sin((i * tau) / 8) * d);
  }
  c.closePath();
  c.fillStyle = '#fffed7';
  c.fill();
}

function shadow(c: Ink, x: number, y: number, rx: number, ry: number) {
  c.save();
  c.translate(x, y);
  c.scale(rx, ry);
  const g = c.createRadialGradient(0, 0, 0.5, 0, 0, 1);
  g.addColorStop(0, '#25112396');
  g.addColorStop(1, '#25112300');
  disc(c, 0, 0, 1, g);
  c.restore();
}

function disk(c: Ink, mine: Mine, reduced: boolean) {
  const warning = mine.left < 1;
  const pulse = reduced ? 0.5 : Math.sin(mine.left * (warning ? 38 : 8));
  const lamp = pulse > 0 ? '#ffefa8' : '#ff3a18';
  c.save();
  c.translate(mine.x * unit, mine.y * unit);
  if (!reduced) c.globalAlpha *= fade((fuse - mine.left) * 9);
  if (warning) {
    c.save();
    c.globalAlpha *= reduced ? 1 : fade((1 - mine.left) * 6);
    disc(c, 0, 0, burstRadius * unit, '#ef261b25');
    c.setLineDash([7, 6]);
    ring(c, 0, 0, burstRadius * unit, '#ca231ea6', 2);
    c.restore();
  }
  shadow(c, 1, 3, 19, 15);
  disc(c, 0, 1.8, 13, '#111522');
  disc(c, 0, 0, 12.5, gradient(c, 0, -13, 0, 25, '#596c89', '#11172a', '#3c3844'));
  c.setLineDash([5, 3.3]);
  ring(c, 0, 0, 10.7, '#ffbf25', 2.8);
  c.setLineDash([]);
  disc(c, 0, 0, 7.8, '#53152e');
  disc(c, 0, -1, 5.8, lamp);
  disc(c, -1.5, -2.8, 2, '#fff');
  c.restore();
}

function particles(c: Ink, e: Effect, upright: number, reduced: boolean) {
  const t = e.age / e.duration;
  if (reduced && (e.kind === 'smoke' || (e.kind === 'track' && e.chassis !== 'phantom'))) return;
  c.save();
  c.translate(e.x * unit, e.y * unit);
  if (!reduced) c.globalAlpha *= fade((1 - t) * 3);
  if (e.kind === 'track') {
    c.rotate(e.angle);
    c.globalAlpha *= reduced ? 0.36 : 0.3 * fade((1 - t) * 3.5) * fade(e.age * 10);
    c.fillStyle = e.chassis === 'phantom' ? '#ffffff' : '#4e2716';
    for (const y of [15, -15]) {
      c.fillRect(-2.4, y - 4.6, 4.8, 9.2);
    }
  } else if (e.kind === 'smoke') {
    const size = 4.8 + 8 * t;
    c.globalAlpha *= (0.85 - 0.42 * t) * fade(t * 14);
    c.translate(0, -3 * t);
    const puff = c.createRadialGradient(-size * 0.18, -size * 0.22, 0, 0, 0, size);
    puff.addColorStop(0, '#f0eef6eb');
    puff.addColorStop(0.46, '#c6c4ced8');
    puff.addColorStop(0.76, '#8d879f73');
    puff.addColorStop(1, '#68607000');
    disc(c, 0, 0, size, puff);
  } else if (e.label) {
    c.rotate(upright);
    if (e.kind === 'coin' && !reduced) {
      c.save();
      c.globalAlpha *= fade(1 - t * 2);
      c.translate(0, -32 * t);
      c.scale(Math.cos(t * tau), 1);
      token(c, 15.6, t);
      c.restore();
      sparkle(c, -23 * t, -30 * t, 10 * (1 - t));
      sparkle(c, 28 * t, -18 * t, 8 * (1 - t));
    }
    const number = e.label;
    const lift = reduced ? 0 : 22 * Math.sin(t * Math.PI * 0.5);
    const top = upright ? e.x > width - 1.6 : e.y < 1.6;
    c.font = '900 19px "Inter Variable", sans-serif';
    const half = c.measureText(number).width / 2;
    const center = (upright ? e.y : e.x) * unit;
    const limit = (upright ? height : width) * unit;
    c.translate(clamp(center, half, limit - half) - center, (top ? 1 : -1) * (23 + lift));
    c.textAlign = 'center';
    c.lineWidth = 4.5;
    c.lineJoin = 'round';
    c.strokeStyle = '#142239';
    c.strokeText(number, 0, 5);
    c.fillStyle =
      e.kind === 'coin' || !number.startsWith('+')
        ? '#ffdf4b'
        : e.chassis === 'violet'
          ? '#edd5ff'
          : '#e9ffff';
    c.fillText(number, 0, 5);
  } else if (e.kind === 'fire') {
    c.rotate(e.angle);
    sparkle(c, 6, 0, reduced ? 6 : 18 * (1 - t));
  } else if (e.kind === 'chip' || e.kind === 'bounce') {
    const size = e.kind === 'chip' ? 8 : 16;
    c.rotate(e.angle);
    if (!reduced) ring(c, 0, 0, 3 + t * size, '#fffcba', 2 * (1 - t));
    sparkle(c, 0, 0, reduced ? 7 : size * (1 - t));
    for (const i of [-1, 1]) sparkle(c, 12 * t, i * 19 * t, 6 * (1 - t));
  } else {
    const blast = e.kind === 'blast';
    const radius = blast ? burstRadius * unit : e.kind === 'block' ? 32 : 48;
    const spread = reduced ? radius * 0.4 : radius * (1 - (1 - t) ** 3);
    if (e.kind === 'hit' && e.chassis && t < 0.25 && !reduced) {
      c.save();
      c.globalAlpha *= 1 - t * 4;
      toy(c, e.chassis, e.angle, e.angle, 0, 0);
      c.restore();
    }
    if (!reduced) ring(c, 0, 0, spread, '#fff6b0', 5 * (1 - t));
    for (let n = 0; n < 12; n++) {
      const a = (n * tau) / 12 + 0.3;
      const x = Math.cos(a) * spread;
      const y = Math.sin(a) * spread;
      disc(
        c,
        x * 0.64,
        y * 0.64,
        (1 - t) * radius * (n % 2 ? 0.36 : 0.29),
        t > 0.55 ? '#6b4f51b8' : '#fb6227',
      );
      disc(c, x * 0.49, y * 0.49, (1 - t) * radius * 0.3, t > 0.55 ? '#fffade9c' : '#ffd447');
      if (n % 2) sparkle(c, x * 1.18, y * 1.18, 9 * (1 - t));
      else {
        c.save();
        c.translate(x, y + (reduced ? 0 : 36 * t * (t - 1)));
        c.rotate(a + (reduced ? 0 : 6 * t));
        c.fillStyle = e.chassis ? enamel[e.chassis][1] : '#ffab14';
        c.fillRect(-4, -4, 8, 8);
        c.restore();
      }
    }
    disc(c, 0, 0, radius * Math.max(0, 0.64 - t * 1.3), '#fffee2');
  }
  c.restore();
}

function projectile(c: Ink, shot: Shot, reduced: boolean) {
  c.save();
  c.translate(shot.x * unit, shot.y * unit);
  shadow(c, 1, 6, 13, 6);
  c.rotate(shot.angle);
  const stripe = shot.owner.seat === 0 ? '#009ceb' : shot.owner.seat === 1 ? '#933add' : '#e13016';
  if (shot.kind !== 'shell') {
    const skip = shot.kind === 'bank';
    const tail = reduced ? 31 : 33 + 5 * Math.sin(shot.age * 56);
    const flame = gradient(
      c,
      -tail,
      0,
      tail,
      0,
      skip ? '#00a661' : '#fb2600',
      skip ? '#aaff46' : '#ff9d00',
      '#fffcca',
    );
    c.fillStyle = flame;
    c.beginPath();
    c.moveTo(-9, -4);
    c.lineTo(-tail * 0.75, -7);
    c.lineTo(-tail * 0.6, -3);
    c.lineTo(-tail, 0);
    c.lineTo(-tail * 0.6, 3);
    c.lineTo(-tail * 0.75, 7);
    c.lineTo(-9, 4);
    c.fill();
    box(c, -18, -2, 12, 4, 2, '#ffffcb');
    box(c, -11, -6, 6, 12, 1.8, skip ? '#006048' : '#a91832');
  }
  // A short ivory capsule and coloured collar stay legible over the grain.
  box(c, -7, -4.8, 16.5, 10.3, 5, '#38212c');
  box(c, -6, -4.5, 14.9, 8.7, 4.3, gradient(c, 0, -5, 0, 10, '#ffe9a4', '#ffffff', '#fff4dc', '#8d7d75'));
  box(c, -8.7, -4.8, 5.8, 9.9, 1.3, '#392b34');
  box(c, -8, -4.2, 4.2, 7.9, 1, shot.kind === 'bank' ? '#4cda82' : stripe);
  box(c, -7.9, -3.3, 4, 1.5, 0.75, '#fffff0ae');
  c.restore();
}

function wreckMark(c: Ink, t: Tank, time: number, reduced: boolean) {
  c.save();
  c.translate(t.x * unit, t.y * unit);
  c.rotate(0.72);
  if (!reduced) c.globalAlpha *= fade((time - t.downAt - 0.12) * 5);
  shadow(c, 0, 1, 19, 19);
  for (let i = 0; i < 2; i++) {
    box(c, -14, -2.7, 28, 6.4, 2, '#6e341d73');
    box(c, -14, -3.5, 28, 5.6, 2, '#fff9e3');
    c.rotate(Math.PI / 2);
  }
  c.restore();
}

function guide(c: Ink, game: VaultRun, tank: Tank, cursor: Point | undefined) {
  const contact = cast(game.blocks, tank, tank.aim);
  const length = Math.min(contact.length, cursor ? distance(tank, cursor) : 5);
  const dx = Math.cos(tank.aim),
    dy = Math.sin(tank.aim);
  const color = tank.seat ? '#ab54f8' : '#007de1';
  c.save();
  c.translate(tank.x * unit, tank.y * unit);
  // Dots stop at the pointer. A short reflected tail appears at nearby walls.
  for (let d = 0.93; d < length - 0.34; d += 0.62) {
    c.globalAlpha = 0.92 - Math.min(0.62, d * 0.09);
    disc(c, d * dx * unit, d * dy * unit, 3.7, '#fffbea');
    disc(c, d * dx * unit, d * dy * unit, 2.7, color);
  }
  if (contact.length < length + 0.35) {
    c.translate((contact.x - tank.x) * unit, (contact.y - tank.y) * unit);
    c.globalAlpha = 0.92;
    for (let d = 0; d < 1.55; d += 0.26) {
      const x = Math.cos(contact.turn) * d * unit,
        y = Math.sin(contact.turn) * d * unit;
      disc(c, x, y, 3.1, '#593b29');
      disc(c, x, y, 2.2, '#ffe05b');
    }
  }
  c.restore();
}

function crosshair(c: Ink, cursor: Point) {
  const color = '#007de1';
  c.save();
  c.translate(cursor.x * unit, cursor.y * unit);
  ring(c, 0, 0, 7.4, '#05395f9c', 8);
  ring(c, 0, 0, 7.4, '#fff', 6.5);
  ring(c, 0, 0, 7.4, color, 3.3);
  disc(c, 0, 0, 2.2, '#91fffc');
  c.rotate(Math.PI / 4);
  for (let i = 0; i < 4; i++) {
    box(c, 11, -5, 16, 10, 5, '#12395780');
    box(c, 11, -4.5, 15, 9, 4.5, '#fff');
    box(c, 13, -2.7, 11, 5.4, 2.7, color);
    c.rotate(tau / 4);
  }
  c.restore();
}

export function painter(canvas: HTMLCanvasElement, game: VaultRun) {
  const c = canvas.getContext('2d')!;
  let base: ReturnType<typeof makeTable> | undefined;
  let saved = game.blocks;
  let textured = false;
  let roster = game.tanks;
  let previous: HTMLCanvasElement | undefined;
  let loadedAt = 0;
  let tall = false;
  let scale = 0;
  function resize() {
    const portrait = canvas.clientHeight > canvas.clientWidth;
    const density = Math.min(
      2.25,
      Math.max(0.9, (devicePixelRatio * (portrait ? canvas.clientHeight : canvas.clientWidth)) / table.w),
    );
    if (portrait === tall && scale === density) return;
    tall = portrait;
    scale = density;
    canvas.width = Math.round((tall ? table.h : table.w) * scale);
    canvas.height = Math.round((tall ? table.w : table.h) * scale);
    base = undefined;
    previous = undefined;
  }

  function draw(cursor: Point | undefined, reduced: boolean) {
    const grain = hasGrain();
    if ((roster !== game.tanks || (base && textured !== grain)) && !reduced) {
      loadedAt = performance.now();
      previous = document.createElement('canvas');
      previous.width = canvas.width;
      previous.height = canvas.height;
      previous.getContext('2d')!.drawImage(canvas, 0, 0);
    }
    roster = game.tanks;
    if (!base || saved !== game.blocks || textured !== grain) {
      saved = game.blocks;
      textured = grain;
      base = makeTable(saved, game.level, scale);
    }
    const upright = tall ? Math.PI / 2 : 0;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    if (tall) {
      c.translate(0, canvas.height);
      c.rotate(-upright);
    }
    c.drawImage(base.canvas, 0, 0);
    c.scale(base.canvas.width / table.w, base.canvas.height / table.h);
    c.translate(rim, rim);
    c.save();
    c.clip(base.lanes, 'evenodd');
    for (const e of game.effects) if (e.kind === 'track') particles(c, e, upright, reduced);
    for (const t of game.tanks) if (!t.alive) wreckMark(c, t, game.time, reduced);
    c.restore();
    const coin = vaults[game.level].coin;
    if (!game.collected) {
      c.save();
      c.translate(coin.x * unit, coin.y * unit);
      c.rotate(upright);
      const beat = reduced ? 0 : Math.sin(game.time * 3);
      shadow(c, 0, 11, 19, 8);
      c.translate(0, -3 + beat * 1.7);
      c.scale(0.93 + beat * 0.07, 1);
      token(c, 15.6, reduced ? 0 : Math.max(0, beat - 0.8) * 2.1);
      sparkle(c, 11, -12, 6 + 3 * beat);
      c.restore();
    }
    const playing = game.phase === 'play' || game.phase === 'ready';
    const fadeOut = reduced || playing ? 1 : fade(1 - game.phaseTime * 5);
    if (playing)
      for (const t of game.tanks)
        if (t.seat >= 0 && t.alive) guide(c, game, t, t.seat === 0 ? cursor : undefined);
    c.save();
    c.globalAlpha = fadeOut;
    for (const m of game.mines) disk(c, m, reduced);
    c.restore();
    for (const t of game.tanks) {
      if (!t.alive) continue;
      c.save();
      c.translate(t.x * unit, t.y * unit);
      if (t.kind === 'phantom' && game.phase === 'play')
        c.globalAlpha = Math.max(0.2, fade(2 - game.time), fade(t.recoil * 9));
      shadow(c, 2, 7, 31, 25);
      toy(c, t.kind, t.base, t.aim, reduced ? 0 : t.tread, reduced ? 0 : t.recoil);
      if (t.charge > 0) {
        c.globalAlpha *= fadeOut;
        const amount = reduced ? 1 : fade(1 - t.charge / windup);
        c.rotate(t.aim);
        c.translate(31, 0);
        disc(c, 0, 0, 5 + 9 * amount, t.kind === 'banker' ? '#00ff8073' : '#ff462fb8');
        sparkle(c, 0, 0, 5 + 11 * amount);
      }
      c.restore();
    }
    for (const e of game.effects) if (e.kind !== 'track') particles(c, e, upright, reduced);
    c.save();
    c.globalAlpha = fadeOut;
    for (const shot of game.shots) projectile(c, shot, reduced);
    c.restore();
    if (playing) {
      if (cursor && game.tanks.some((t) => t.seat === 0 && t.alive)) crosshair(c, cursor);
      for (const t of game.tanks) {
        if (!t.alive || t.seat < 0 || (!game.duo && game.time >= 1.75)) continue;
        c.save();
        c.translate(t.x * unit, t.y * unit);
        c.rotate(upright);
        const top = tall ? t.x > width - 1.25 : t.y < 1.25;
        c.translate(0, top ? 39 : -39);
        if (!reduced && !game.duo) c.globalAlpha *= fade(4 * (1.75 - game.time));
        c.fillStyle = '#0d203be6';
        c.beginPath();
        c.roundRect(-19, -9, 38, 18, 7);
        c.fill();
        c.font = '900 11px "Inter Variable", sans-serif';
        c.textAlign = 'center';
        c.fillStyle = t.seat ? '#e9bcff' : '#85fcff';
        c.fillText(game.duo ? 'P' + (t.seat + 1) : 'YOU', 0, 4);
        c.restore();
      }
    }
    const elapsed = performance.now() - loadedAt;
    if (previous && elapsed < 220 && !reduced) {
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1 - elapsed / 220;
      c.drawImage(previous, 0, 0);
      c.restore();
    } else {
      previous = undefined;
    }
  }

  function point(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    return {
      x: ((tall ? 1 - y : x) * table.w - rim) / unit,
      y: ((tall ? x : y) * table.h - rim) / unit,
    };
  }
  return {
    resize,
    draw,
    point,
    get tall() {
      return tall;
    },
  };
}
