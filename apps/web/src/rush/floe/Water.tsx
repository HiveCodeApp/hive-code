import { memo, useLayoutEffect, useRef } from 'react';
import type { Stage } from './levels';
import type { Position } from './run';

// One surface in board coordinates. Reflections and impact rings run across
// old tile boundaries. The shore follows the remaining ice, including corners.
const unit = 24;
const center = (unit - 1) / 2;
// Deep water through sunlit foam, in the same order as the four skies.
// Keep the reflected fire separate so it stays warm on every coast.
const palettes = [
  [
    0x051745, 0x082765, 0x093680, 0x064998, 0x075dab, 0x0876c2, 0x098fd5, 0x0db2df, 0x28d6ea, 0x6df6ff,
    0xcaffff, 0xffffff,
  ],
  [
    0x041d42, 0x052e59, 0x044669, 0x045678, 0x006c91, 0x0389a8, 0x08a6b6, 0x17c5c0, 0x37e4d4, 0x89ffe3,
    0xd5fff4, 0xffffff,
  ],
  [
    0x120f45, 0x191d69, 0x26268a, 0x3535a6, 0x3b4abd, 0x4c5cd6, 0x5778eb, 0x8b8efa, 0xabb6ff, 0xffccfb,
    0xffede5, 0xffffff,
  ],
  [
    0x060e38, 0x0b1952, 0x0e216e, 0x102f92, 0x1643ad, 0x205acc, 0x3375ea, 0x549cfa, 0x6bceff, 0xacffff,
    0xe9fbff, 0xffffff,
  ],
];

type Pool = { tile: number; x: number; y: number; born: number; size: number; open: boolean };

function surface(canvas: HTMLCanvasElement, board: Stage) {
  const ctx = canvas.getContext('2d')!;
  const palette = palettes[board.sea];
  const { width, height } = canvas;
  const image = ctx.createImageData(width, height);
  const pixels = image.data;
  const pools = new Map<number, Pool>();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let timer: number;
  let moving = false;
  let cheap = false;
  let fox = board.start;
  let lastFox = fox;
  let hop = 0;
  let splash: Pool | undefined;

  function paint() {
    window.clearTimeout(timer);
    const now = performance.now();
    const still = reduced.matches || !moving;
    const time = reduced.matches ? 0 : now / 1000;
    // As the fox hops, a few wave crests catch the firelight. Only the water
    // beneath and beside the fox reflects it, with a longer trail to the south.
    const t = still ? 1 : Math.min(1, (now - hop) / 125);
    const fireX = center + unit * ((lastFox % board.width) * (1 - t) + (fox % board.width) * t);
    const fireY =
      unit * (Math.floor(lastFox / board.width) * (1 - t) + Math.floor(fox / board.width) * t + 0.7);
    const rings: Pool[] = [];
    if (splash && !still && now >= splash.born && now - splash.born < 1050) rings.push(splash);
    let changing = t < 1;
    pixels.fill(0);
    for (const pool of pools.values()) {
      const age = now - pool.born;
      const fraction = pool.open ? (age - 65) / 310 : 1 - age / 165;
      pool.size = still ? Number(pool.open) : Math.min(1, Math.max(0, fraction));
      if (still) pool.born = now - 1050;
      if (!pool.open && !pool.size) pools.delete(pool.tile);
      else if (!still && pool.open && age < 1050) rings.push(pool);
      changing ||= !still && (pool.open ? pool.size < 1 : pool.size > 0);
    }

    const wet = (id: number) => (pools.get(id)?.size ?? 0) > 0.6;
    for (const pool of pools.values()) {
      const { tile, x, y, size } = pool;
      if (!size) continue;
      const north = wet(tile - board.width),
        south = wet(tile + board.width);
      const west = x > 0 && wet(tile - 1),
        east = x + unit < width && wet(tile + 1);
      const nearby = rings.filter((r) => Math.abs(r.x - x) <= unit * 2 && Math.abs(r.y - y) <= unit * 2);
      const radius = (1 - (1 - size) ** 2) * unit * 0.74;
      const sea = board.cells[tile] === '.';
      // Freshly melted water catches more light. Blend that light into the
      // sea on both sides of each join, following the moving wave crests.
      const changes = (other: number) => (board.cells[other] === '.') !== sea;
      const blendN = north && changes(tile - board.width),
        blendS = south && changes(tile + board.width),
        blendW = west && changes(tile - 1),
        blendE = east && changes(tile + 1);
      const blend = blendN || blendS || blendW || blendE;
      const lit =
        !splash && Math.abs(x + center - fireX) < 2 * unit && Math.abs(y + center - fireY) < 2 * unit;
      for (let v = 0; v < unit; v++) {
        const py = y + v;
        const current = Math.sin(py * 0.23 + time * 0.91);
        const swell = Math.sin(py * 0.57 - time * 1.45 + current);
        const dy = v < unit / 2 ? v : unit - 1 - v;
        const edgeY = Math.min(north ? unit : v, south ? unit : unit - 1 - v);
        const joinY = Math.min(blendN ? v : unit, blendS ? unit - 1 - v : unit);
        for (let u = 0; u < unit; u++) {
          const px = x + u;
          const wave = Math.sin(px * 0.16 + current * 1.6 + time) + swell;
          const light = Math.sin(px * 0.079 - py * 0.85 + wave * 0.7 - time * 1.1);
          const dx = u < unit / 2 ? u : unit - 1 - u;
          const edgeX = Math.min(west ? unit : u, east ? unit : unit - 1 - u);
          let edge = Math.min(edgeX, edgeY);
          if (
            edgeX > dx &&
            edgeY > dy &&
            !wet(tile + (u < unit / 2 ? -1 : 1) + (v < unit / 2 ? -board.width : board.width))
          ) {
            edge = Math.min(edge, dx + dy + 1);
          }
          let alpha = 255;
          if (size < 1) {
            const distance = Math.hypot(u - center, v - center);
            const front = radius - distance + wave * 0.7;
            if (front < 0) continue;
            alpha = Math.min(255, Math.round(front * 128));
            edge = Math.min(edge, front);
          }
          let shade = 4.55 + wave * 0.96 + light * 0.76;
          // A cold shadow underneath the lip, then a broken line of foam.
          if (!north && v < 4) shade -= (4 - v) * 0.65;
          if (edge < 1) shade = 1.6 + 0.55 * wave;
          else if (edge < 4 + light) {
            const crest = Math.abs(edge - 2.2 - wave * 0.6);
            shade += crest < 0.72 && light > -0.64 ? 4.45 : 1.3;
          } else if (light > 0.87 && swell > 0.35) shade += 2.4;
          // Short, bright glints travel across the longer bands of reflected sky.
          if (edge > 1 && light > 0.93 && wave > 0.5) shade += 2.7;
          if (blend) {
            const distance = Math.min(joinY, blendW ? u : unit, blendE ? unit - 1 - u : unit) + 0.5;
            const weight = ((sea ? -distance : distance) + wave) / 6;
            shade *= 0.81 + 0.19 * Math.min(1, Math.max(-1, weight));
          } else if (sea) shade *= 0.62;
          for (const ripple of nearby) {
            const age = (now - ripple.born) / 1050;
            const distance = Math.hypot(px - ripple.x - center, (py - ripple.y - center) * 1.28);
            const front = distance - age * 42 + wave * 0.63;
            if (Math.abs(front) < 1.1 || Math.abs(front + 7) < 0.72) shade += (1 - age) * 7.5;
            else if (Math.abs(front + 2) < 1) shade -= (1 - age) * 3;
          }
          const rgb = palette[Math.max(0, Math.min(palette.length - 1, Math.floor(shade)))];
          const k = (py * width + px) * 4;
          pixels[k] = rgb >> 16;
          pixels[k + 1] = (rgb >> 8) & 255;
          pixels[k + 2] = rgb & 255;
          pixels[k + 3] = alpha;
          if (lit && edge > 1 && light > 0.38 && shade < 9) {
            const dx = (px - fireX + current * 4) / 21;
            const dy = (py - fireY) / (py < fireY ? 10 : 26);
            const glow = 1 - dx * dx - dy * dy;
            if (glow > 0) {
              const reflection = Math.min(1, glow * (light - 0.38) * 2.1);
              pixels[k] += (255 - pixels[k]) * reflection;
              pixels[k + 1] += (182 - pixels[k + 1]) * reflection;
              pixels[k + 2] += (85 - pixels[k + 2]) * reflection;
            }
          }
        }
      }
    }
    ctx.putImageData(image, 0, 0);
    if (!still && pools.size && (!cheap || changing || rings.length)) {
      timer = window.setTimeout(paint, changing ? 40 : rings.length ? 60 : 110);
    }
  }
  reduced.addEventListener('change', paint);
  return {
    update({ ice, at, sun, fallen }: Position, active: boolean, eco: boolean) {
      moving = active;
      cheap = eco;
      const now = performance.now();
      if (fox !== at) {
        const d = Math.abs(fox - at);
        lastFox = d === 1 || d === board.width ? fox : at;
        fox = at;
        hop = now;
      }
      board.ice.forEach((original, tile) => {
        const sea =
          board.mode === 'slide' && (board.cells[tile] === '.' || (board.cells[tile] === '=' && !sun));
        if (!original && !sea) return;
        const open = sea || !ice[tile],
          previous = pools.get(tile);
        if (open === !!previous?.open) return;
        const size = previous?.size ?? 0;
        pools.set(tile, {
          tile,
          open,
          size,
          x: (tile % board.width) * unit,
          y: Math.floor(tile / board.width) * unit,
          born: now - (sea ? 1050 : open ? (size ? 65 + size * 310 : 0) : (1 - size) * 165),
        });
      });
      const pool = pools.get(at);
      if (!fallen) splash = undefined;
      else if (pool && !splash) splash = { ...pool, born: now + 95 };
      paint();
    },
    dispose() {
      window.clearTimeout(timer);
      reduced.removeEventListener('change', paint);
    },
  };
}

export const Water = memo(function Water({
  board,
  pos,
  active,
  eco,
}: {
  board: Stage;
  pos: Position;
  active: boolean;
  eco: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const water = useRef<ReturnType<typeof surface>>(undefined);
  useLayoutEffect(() => {
    const layer = surface(canvas.current!, board);
    water.current = layer;
    return layer.dispose;
  }, [board]);
  useLayoutEffect(() => water.current?.update(pos, active, eco), [board, pos, active, eco]);
  return (
    <canvas
      className="ff-water"
      ref={canvas}
      aria-hidden
      width={board.width * unit}
      height={board.height * unit}
    />
  );
});
