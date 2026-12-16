import { angleDelta, bankAim, body, cast, clamp, distance, heading, orb, slide, waypoint } from './board';
import { vaults, type Block, type Chassis, type Point } from './vaults';

export const burstRadius = 1.7;
export const fuse = 10;
export const windup = 0.34;
const step = 1 / 120;
const bestKey = 'arcade.vault.best.';
const stageKey = 'arcade.vault.unlocked';

export type Controls = {
  x?: number;
  y?: number;
  aim?: Point;
  angle?: number;
  turn?: number;
  fire?: boolean;
  mine?: boolean;
};
type Phase = 'title' | 'ready' | 'play' | 'clear' | 'lost' | 'over' | 'won';
export type VaultCue =
  | 'fire'
  | 'rival'
  | 'rush'
  | 'bounce'
  | 'clash'
  | 'blast'
  | 'drop'
  | 'blink'
  | 'coin'
  | 'life'
  | 'clear'
  | 'lost';
type EffectKind =
  'fire' | 'blast' | 'chip' | 'block' | 'hit' | 'bounce' | 'coin' | 'points' | 'track' | 'smoke';
export type Effect = Point & {
  kind: EffectKind;
  age: number;
  duration: number;
  angle: number;
  chassis?: Chassis;
  label?: string;
};
export type Tank = Point & {
  kind: Chassis;
  seat: number;
  alive: boolean;
  base: number;
  aim: number;
  vx: number;
  vy: number;
  tread: number;
  recoil: number;
  charge: number;
  downAt: number;
  fireAfter: number;
  dropAfter: number;
  thinkAfter: number;
  steer: number;
  target: number | undefined;
  sidestep: number;
};
export type Shot = Point & {
  owner: Tank;
  kind: keyof typeof rounds;
  angle: number;
  speed: number;
  bounces: number;
  banked: boolean;
  age: number;
  gone: boolean;
};
export type Mine = Point & { owner: Tank; left: number; armed: boolean };

// Distances are in board squares, time in seconds. The same shell takes
// about four seconds to cross an empty table, regardless of who fired it.
const rounds = {
  shell: { speed: 5, turns: 1 },
  dart: { speed: 9.5, turns: 0 },
  bank: { speed: 8.5, turns: 2 },
};
const player = { speed: 3.25, shot: 'shell', cooldown: 0.18, spread: 0, limit: 5 } as const;
const specs = {
  blue: player,
  violet: player,
  guard: { speed: 0, shot: 'shell', cooldown: 2.45, spread: 0.1, limit: 1 },
  rover: { speed: 1.45, shot: 'shell', cooldown: 2.2, spread: 0.085, limit: 1 },
  miner: { speed: 2.1, shot: 'shell', cooldown: 2.9, spread: 0.115, limit: 1 },
  dash: { speed: 1.9, shot: 'dart', cooldown: 2.15, spread: 0.05, limit: 1 },
  banker: { speed: 0, shot: 'bank', cooldown: 2.7, spread: 0, limit: 2 },
  phantom: { speed: 2.35, shot: 'shell', cooldown: 1.95, spread: 0.066, limit: 3 },
  ace: { speed: 2.55, shot: 'dart', cooldown: 1.85, spread: 0.052, limit: 2 },
} as const;

function read(key: string, max = Number.MAX_SAFE_INTEGER) {
  try {
    const value = Number(localStorage.getItem(key));
    if (Number.isSafeInteger(value) && value > 0 && value <= max) return value;
  } catch {
    // Records are optional in a private window.
  }
  return 0;
}

function save(key: string, value: number) {
  try {
    if (read(key, key === stageKey ? vaults.length - 1 : undefined) < value)
      localStorage.setItem(key, String(value));
  } catch {
    // The in-memory session survives navigation inside the gallery.
  }
}

export class VaultRun {
  phase: Phase = 'title';
  paused = false;
  duo = false;
  level = 0;
  startLevel = 0;
  unlocked = read(stageKey, vaults.length - 1);
  best = [read(bestKey + 1), read(bestKey + 2)];
  lives = 3;
  coins = 0;
  collected = false;
  scores = [0, 0];
  knockouts = [0, 0];
  banked = 0;
  time = 0;
  phaseTime = 0;
  tanks: Tank[] = [];
  blocks: Block[] = [];
  shots: Shot[] = [];
  mines: Mine[] = [];
  effects: Effect[] = [];
  private cues: VaultCue[] = [];
  private pending = 0;

  constructor(private random = Math.random) {}

  get active() {
    return this.phase !== 'title' && this.phase !== 'won' && this.phase !== 'over';
  }
  get score() {
    return this.scores[0] + this.scores[1];
  }
  get enemies() {
    return this.tanks.filter((t) => t.seat < 0 && t.alive).length;
  }

  start(duo: boolean, level = 0) {
    this.duo = duo;
    this.startLevel = level;
    this.lives = 3;
    this.coins = this.banked = this.pending = 0;
    this.paused = false;
    this.scores = [0, 0];
    this.knockouts = [0, 0];
    this.cues = [];
    this.load(level);
  }

  private load(level: number, retry = false) {
    this.level = level;
    this.phase = 'ready';
    this.time = this.phaseTime = 0;
    this.effects = [];
    this.shots = [];
    this.mines = [];
    if (!retry) {
      this.collected = false;
      this.blocks = vaults[level].blocks.slice();
    }
    const spawns = vaults[level].spawns.filter((s) => this.duo || s.kind !== 'violet');
    const blue = spawns.find((s) => s.kind === 'blue')!;
    const previous = this.tanks;
    const foes = spawns.filter(
      (t, i) => t.kind !== 'blue' && t.kind !== 'violet' && (!retry || previous[i].alive),
    );
    this.tanks = spawns.map((s, index) => {
      const seat = s.kind === 'blue' ? 0 : s.kind === 'violet' ? 1 : -1;
      if (retry && seat < 0 && !previous[index].alive) return { ...previous[index], downAt: -1 };
      const target =
        seat < 0
          ? blue
          : (foes.find((t) => cast(this.blocks, s, heading(s, t)).length > distance(s, t)) ?? foes[0]);
      const angle = heading(s, target);
      return {
        ...s,
        seat,
        alive: true,
        base: angle,
        aim: angle,
        target: angle,
        steer: angle,
        vx: 0,
        vy: 0,
        tread: 0,
        recoil: 0,
        charge: 0,
        downAt: -1,
        // Let a first shot travel down the opening lane before a guard can cancel it.
        fireAfter: seat >= 0 ? 0 : (level === 0 ? 3.45 : 1.25) + (index % 4) * 0.46,
        dropAfter: seat >= 0 ? 0 : 2 + this.random() * 2,
        thinkAfter: 0,
        sidestep: index % 2 ? 1 : -1,
      };
    });
  }

  private effect(kind: EffectKind, p: Point, duration: number, angle = 0, chassis?: Chassis, label?: string) {
    this.effects.push({ kind, x: p.x, y: p.y, duration, age: 0, angle, chassis, label });
  }

  private drive(tank: Tank, controls: Controls, alive: Tank[]) {
    const dx = controls.x ?? 0;
    const dy = controls.y ?? 0;
    const scale = specs[tank.kind].speed / Math.max(1, Math.hypot(dx, dy));
    const old = { x: tank.x, y: tank.y };
    tank.vx += (dx * scale - tank.vx) * 0.2;
    tank.vy += (dy * scale - tank.vy) * 0.2;
    tank.x += tank.vx * step;
    tank.y += tank.vy * step;
    slide(tank, this.blocks, alive);
    const moved = distance(old, tank);
    if (moved > 0.0003) {
      const turn = angleDelta(tank.base, heading(old, tank));
      const reverse = Math.abs(turn) > Math.PI / 2;
      const delta = reverse ? turn - Math.sign(turn) * Math.PI : turn;
      tank.base += clamp(delta, -step * 10, step * 10);
      const before = tank.tread;
      tank.tread += moved;
      if (Math.floor(before * 4) !== Math.floor(tank.tread * 4))
        this.effect('track', tank, 16, tank.base, tank.kind);
    }
    if (controls.aim && distance(tank, controls.aim) > 0.04) tank.aim = heading(tank, controls.aim);
    else if (controls.angle !== undefined) tank.aim = controls.angle;
    else if (controls.turn) tank.aim += controls.turn * step * 2.85;
    tank.recoil = Math.max(0, tank.recoil - step);
    if (controls.fire && tank.fireAfter <= this.time) this.fire(tank);
    if (
      controls.mine &&
      tank.dropAfter <= this.time &&
      this.mines.filter((m) => m.owner === tank).length < 2
    ) {
      this.mines.push({ owner: tank, x: tank.x, y: tank.y, armed: false, left: fuse });
      tank.dropAfter =
        this.time + (tank.seat < 0 ? (tank.kind === 'miner' ? 3.4 : 5) + this.random() * 2 : 0.35);
      this.cues.push('drop');
    }
  }

  private fire(tank: Tank) {
    const spec = specs[tank.kind];
    if (this.shots.filter((s) => s.owner === tank).length >= spec.limit) return;
    const round = rounds[spec.shot];
    const angle = tank.aim + (this.random() * 2 - 1) * spec.spread;
    const offset = Math.min(0.5, cast(this.blocks, tank, angle).length - 0.0001);
    const shot = {
      x: tank.x + Math.cos(angle) * offset,
      y: tank.y + Math.sin(angle) * offset,
      owner: tank,
      kind: spec.shot,
      angle,
      speed: round.speed,
      age: 0,
      bounces: round.turns,
      banked: false,
      gone: false,
    };
    this.shots.push(shot);
    this.effect('fire', shot, 0.14, angle, tank.kind);
    this.cues.push(tank.seat >= 0 ? 'fire' : spec.shot === 'shell' ? 'rival' : 'rush');
    tank.recoil = 0.18;
    tank.fireAfter = this.time + spec.cooldown * (tank.seat < 0 ? 0.85 + this.random() * 0.35 : 1);
  }

  private computer(tank: Tank, pilots: Tank[]): Controls {
    const spec = specs[tank.kind];
    const pilot = pilots.reduce((a, b) => (distance(tank, a) < distance(tank, b) ? a : b));
    const range = distance(tank, pilot);
    const direction = heading(tank, pilot);
    const direct = cast(this.blocks, tank, direction).length >= range;
    if (tank.thinkAfter <= this.time) {
      tank.thinkAfter = this.time + 0.22 + this.random() * 0.16;
      tank.target = tank.kind === 'banker' && !direct ? bankAim(this.blocks, tank, pilot) : direction;
      if (spec.speed) {
        if (this.random() < 0.13) tank.sidestep *= -1;
        const chase = tank.kind === 'miner' || tank.kind === 'phantom' || tank.kind === 'ace' ? 2.2 : 5.5;
        tank.steer =
          !direct || range > chase + 1.6
            ? heading(tank, waypoint(this.blocks, tank, pilot))
            : direction + tank.sidestep * (Math.PI / 2 + clamp((chase - range) * 0.52, -1.2, 1.2));
        const mine = this.mines.find((m) => distance(tank, m) < burstRadius + 0.62);
        if (mine) tank.steer = distance(tank, mine) < 0.05 ? direction + Math.PI : heading(mine, tank);
        else if (tank.kind === 'phantom' || tank.kind === 'dash' || tank.kind === 'ace') {
          const incoming = this.shots.find(
            (s) =>
              s.owner.seat >= 0 &&
              distance(tank, s) < 3 &&
              Math.abs(angleDelta(s.angle, heading(s, tank))) < 0.28,
          );
          if (incoming) tank.steer = incoming.angle + (tank.sidestep * Math.PI) / 2;
        }
      }
    }
    const turn = angleDelta(tank.aim, tank.target ?? direction);
    // Fast shots commit to a direction for a visible wind-up. A pilot can
    // dodge the glint even at close range.
    let fire = false;
    if (tank.charge > 0) {
      tank.charge = Math.max(0, tank.charge - step);
      fire = tank.charge === 0;
    } else {
      tank.aim += clamp(turn, -step * 3.6, step * 3.6);
      if (
        tank.fireAfter <= this.time &&
        Math.abs(turn) <= step * 3.6 &&
        (direct || (tank.kind === 'banker' && tank.target !== undefined)) &&
        cast(this.blocks, tank, tank.aim).length > 0.95 &&
        this.shots.filter((s) => s.owner === tank).length < spec.limit
      ) {
        if (spec.shot === 'shell') fire = true;
        else tank.charge = windup;
      }
    }
    return {
      x: Math.cos(tank.steer),
      y: Math.sin(tank.steer),
      fire,
      mine: tank.kind === 'miner' || (tank.kind === 'ace' && range < 5),
    };
  }

  private knockout(tank: Tank, owner: Tank, points: number) {
    tank.alive = false;
    tank.downAt = this.time;
    this.effect('hit', tank, 0.63, tank.base, tank.kind);
    this.cues.push('blast');
    if (tank.seat >= 0 || owner.seat < 0) return;
    this.knockouts[owner.seat]++;
    this.scores[owner.seat] += points;
    const i = Number(this.duo);
    if (this.score > this.best[i]) {
      this.best[i] = this.score;
      save(bestKey + (i + 1), this.score);
    }
    if (points === 200) this.banked++;
    const bonus = points === 200 ? 'BANK ' : points === 300 ? 'MINE ' : '';
    this.effect('points', tank, 0.82, 0, owner.kind, bonus + '+' + points);
  }

  private moveShots(alive: Tank[]) {
    for (const shot of this.shots) {
      shot.age += step;
      const wall = cast(this.blocks, shot, shot.angle);
      const travel = shot.speed * step;
      if (wall.length <= travel) {
        if (shot.bounces === 0) {
          shot.gone = true;
          this.effect('chip', wall, 0.22);
          continue;
        }
        shot.bounces--;
        shot.angle = wall.turn;
        shot.banked = true;
        const left = travel - wall.length + 0.0001;
        shot.x = wall.x + Math.cos(shot.angle) * left;
        shot.y = wall.y + Math.sin(shot.angle) * left;
        this.effect('bounce', wall, 0.25, shot.angle);
        this.cues.push('bounce');
      } else {
        shot.x += Math.cos(shot.angle) * travel;
        shot.y += Math.sin(shot.angle) * travel;
      }
      if (shot.kind === 'shell' && Math.floor((shot.age - step) * 16) !== Math.floor(shot.age * 16))
        this.effect('smoke', shot, 0.62);
    }
    for (let i = 0; i < this.shots.length; i++) {
      const shot = this.shots[i];
      if (shot.gone) continue;
      for (let j = i + 1; j < this.shots.length; j++) {
        const other = this.shots[j];
        if (!other.gone && distance(shot, other) <= orb * 2) {
          other.gone = shot.gone = true;
          this.effect('bounce', shot, 0.32, shot.angle);
          this.cues.push('clash');
          break;
        }
      }
      if (shot.gone) continue;
      const mine = this.mines.find((m) => distance(shot, m) < 0.35);
      if (mine) {
        mine.left = 0;
        shot.gone = true;
      } else {
        const tank = alive.find(
          (t) => t.alive && (shot.owner !== t || shot.banked) && distance(shot, t) < body + orb,
        );
        if (tank) {
          this.knockout(tank, shot.owner, shot.banked ? 200 : 100);
          shot.gone = true;
        }
      }
    }
    this.shots = this.shots.filter((s) => !s.gone);
  }

  private tickMines(alive: Tank[]) {
    for (const mine of this.mines) {
      const was = mine.left;
      mine.left -= step;
      if (!mine.owner.alive || distance(mine, mine.owner) > 1.3) mine.armed = true;
      if (alive.some((t) => t.alive && (mine.armed || t !== mine.owner) && distance(t, mine) < 1.14))
        mine.left = Math.min(mine.left, 0.42);
      if (mine.left < 1 && Math.ceil(was * 6) > Math.ceil(mine.left * 6)) this.cues.push('blink');
    }
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const mine = this.mines[i];
      if (mine.left > 0) continue;
      this.mines.splice(i, 1);
      this.effect('blast', mine, 0.56);
      this.cues.push('blast');
      for (const other of this.mines)
        if (distance(mine, other) < burstRadius) other.left = Math.min(other.left, 0.09);
      for (const tank of alive)
        if (tank.alive && distance(mine, tank) < burstRadius) this.knockout(tank, mine.owner, 300);
      this.shots = this.shots.filter((s) => distance(mine, s) >= burstRadius);
      const intact = this.blocks.filter((b) => {
        if (b.kind !== '+' || distance(mine, b) >= burstRadius + 0.45) return true;
        this.effect('block', b, 0.5);
        return false;
      });
      if (intact.length !== this.blocks.length) this.blocks = intact;
    }
  }

  private battle(input: Controls[]) {
    const alive = this.tanks.filter((t) => t.alive);
    const pilots = alive.filter((t) => t.seat >= 0);
    for (const t of alive) {
      this.drive(t, t.seat < 0 ? this.computer(t, pilots) : (input[t.seat] ?? {}), alive);
      if (t.seat >= 0 && !this.collected && distance(t, vaults[this.level].coin) < 0.62) {
        this.collected = true;
        this.coins = (this.coins + 1) % 3;
        if (!this.coins) this.lives++;
        this.effect('coin', vaults[this.level].coin, 0.75, 0, t.kind, this.coins ? '+1' : '+1 LIFE');
        this.cues.push(this.coins ? 'coin' : 'life');
      }
    }
    this.moveShots(alive);
    this.tickMines(alive);
    const cleared = !alive.some((t) => t.alive && t.seat < 0);
    if (cleared || !pilots.some((t) => t.alive)) {
      this.phase = cleared ? 'clear' : 'lost';
      this.phaseTime = 0;
      if (cleared) this.unlocked = Math.max(this.unlocked, Math.min(vaults.length - 1, this.level + 1));
      else this.lives--;
      if (cleared) save(stageKey, this.unlocked);
      this.cues.push(this.phase);
    }
  }

  advance(seconds: number, input: Controls[] = []) {
    if (!this.active || this.paused || !Number.isFinite(seconds) || seconds <= 0) return [];
    this.pending += Math.min(seconds, 0.2);
    while (this.pending + 1e-9 >= step && this.active) {
      this.pending -= step;
      this.phaseTime += step;
      if (this.phase === 'ready') {
        for (const t of this.tanks) {
          const aim = input[t.seat]?.aim;
          if (aim && distance(aim, t) > 0.04) t.aim = heading(t, aim);
        }
        if (this.phaseTime < 1.65 && !input.some((c) => c.x || c.y || c.turn || c.fire || c.mine)) continue;
        this.phase = 'play';
        this.phaseTime = 0;
      }
      this.time += step;
      for (const e of this.effects) e.age += step;
      this.effects = this.effects.filter((e) => e.age < e.duration);
      if (this.phase === 'play') this.battle(input);
      else if (this.phaseTime >= 1.85) {
        if (this.phase === 'lost' && !this.lives) this.phase = 'over';
        else if (this.phase === 'clear' && this.level === vaults.length - 1) this.phase = 'won';
        else {
          this.load(this.level + Number(this.phase === 'clear'), this.phase === 'lost');
          // Present the new board and release held inputs before accepting a
          // new shot, even if a long frame spans the whole transition.
          this.pending = 0;
        }
      }
    }
    return this.cues.splice(0);
  }
}
