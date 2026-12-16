import { bonusWave, waves, type Bonus } from './waves';
import { isPower, powerNames, powerSeconds, powerTarget, shotPattern, type Power } from './powers';

export const stops = [
  {
    name: 'Balloon Bay',
    tip: 'Aim ahead of the rising clusters.',
    rule: 'Burst two gold stars to call in flying tickets.',
    goal: 2,
  },
  {
    name: 'Duck Junction',
    tip: 'Check the high ledges and the bandits up front.',
    rule: 'Land two bullseyes to send in the gold carts.',
    goal: 2,
  },
  {
    name: 'Cosmic Rings',
    tip: 'Watch for glowing launch pads and aliens in craters.',
    rule: 'Ring all three saucer colors to wake the Octo King.',
    goal: 3,
  },
];
export const roundSeconds = 20;
const readySeconds = 3;
export const rushTime = roundSeconds - 5;
const bestKey = 'arcade.midway.best';
export type Point = { x: number; y: number };
export type Stage = { width: number; height: number };
export type Crater = Point & { lane: number; radius: number; halfWidth: number; lip: number };

// The projected front rim is a parabola. Use the same curve for aiming and drawing.
export function rimY(hole: Crater, x: number) {
  const u = (x - hole.x) / hole.halfWidth;
  return hole.y + hole.lip * Math.max(0, 1 - u * u);
}

export type Target = Point & {
  id: number;
  kind: number;
  value: number;
  radius: number;
  opacity: number;
  depth: number;
  clipY?: number;
  prop?: Power | 'ticket' | 'lookout' | 'bandit' | 'cart' | 'worm' | 'rocket' | 'arm';
  base?: Point;
  hole?: Crater;
  lean?: number;
};
export type Throw = Point & {
  time: number;
  impact: number;
  stage: Stage;
  reduced: boolean;
  power?: Power;
  aims: Point[];
  landed: boolean;
  hits: Target[];
  points: number;
  bonus: string;
  jackpot?: boolean;
};

export function stageSize(w: number, h: number): Stage {
  const scale = Math.max(480 / w, 600 / h);
  return { width: w * scale, height: h * scale };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function previousBest() {
  try {
    const n = Number(localStorage.getItem(bestKey));
    if (Number.isSafeInteger(n) && n > 0) return n;
  } catch {
    /* Storage is optional. */
  }
  return 0;
}

export class Tour {
  phase: 'title' | 'ready' | 'play' | 'results' = 'title';
  paused = false;
  round = 0;
  elapsed = 0;
  scores = stops.map(() => 0);
  best = previousBest();
  record = false;
  attempts = 0;
  hits = 0;
  streak = 0;
  longest = 0;
  stamps = new Set<number>();
  throws: Throw[] = [];
  private cleared = new Set<number>();
  private bonuses: Bonus[] = [];
  private seed = 0;
  private boost?: { mode: Power; until: number };
  private anchor?: Point;
  private stationary = 0;

  get active() {
    return this.phase === 'ready' || this.phase === 'play';
  }
  get total() {
    return this.scores.reduce((a, b) => a + b, 0);
  }
  get remaining() {
    return Math.max(0, (this.phase === 'ready' ? readySeconds : roundSeconds) - this.elapsed);
  }
  get preview() {
    return this.phase === 'ready' && this.elapsed >= 1;
  }
  get boardTime() {
    return this.phase === 'ready' ? this.elapsed - readySeconds : this.elapsed;
  }
  get rush() {
    return this.phase === 'play' && this.elapsed >= rushTime;
  }
  get multiplier() {
    return Math.min(3, 1 + Math.floor(this.streak / 4));
  }
  get powerRemaining() {
    return this.phase === 'play' && this.boost ? Math.max(0, this.boost.until - this.elapsed) : 0;
  }
  get power() {
    return this.powerRemaining ? this.boost?.mode : undefined;
  }
  get flight() {
    return this.power === 'turbo' ? 0.055 : [0.145, 0.155, 0.18][this.round];
  }
  get repeatDelay() {
    return this.power === 'turbo' ? 0.08 : this.rush ? 0.125 : 0.165;
  }
  start(seed = Math.random()) {
    this.round = this.attempts = this.hits = this.longest = 0;
    this.record = this.paused = false;
    this.seed = seed;
    this.scores.fill(0);
    this.prepare();
  }

  private prepare() {
    this.elapsed = this.streak = 0;
    this.phase = 'ready';
    this.throws = [];
    this.stamps.clear();
    this.cleared.clear();
    this.bonuses = [];
    this.boost = undefined;
    this.stationary = 0;
    this.anchor = undefined;
  }

  advance(seconds: number) {
    const impacts: Throw[] = [];
    if (!this.active || this.paused || seconds <= 0) return impacts;
    this.elapsed += seconds;
    // Turbo can overtake a normal throw that's already in the air.
    for (const shot of this.throws) {
      if (!shot.landed && shot.impact <= this.elapsed) impacts.push(shot);
    }
    impacts.sort((a, b) => a.impact - b.impact);
    for (const shot of impacts) this.land(shot);
    this.throws = this.throws.filter((item) => this.elapsed - item.impact < 0.72);
    if (this.remaining > 0) return impacts;
    // Let any last throw land and display the result before closing the booth.
    const last = this.throws.at(-1);
    if (last && this.elapsed < last.impact + 0.24) return impacts;
    if (this.phase === 'ready') {
      this.phase = 'play';
      this.elapsed = 0;
    } else if (this.round + 1 < stops.length) {
      this.round++;
      this.prepare();
    } else {
      this.phase = 'results';
      this.elapsed = roundSeconds;
      this.best = Math.max(this.best, previousBest());
      if (this.total > this.best) {
        this.record = true;
        this.best = this.total;
        try {
          localStorage.setItem(bestKey, String(this.total));
        } catch {
          /* Keep the session best. */
        }
      }
    }
    return impacts;
  }

  targets(stage: Stage, reduced = false, time = this.boardTime) {
    const targets = waves(stage, this.round, time, reduced, rushTime, this.seed, this.bonuses);
    const badge = powerTarget(stage, this.round, time, this.seed, reduced);
    if (badge) targets.push(badge);
    return targets.filter((item) => !this.cleared.has(item.id));
  }

  private reward(shot: Throw) {
    const start = shot.impact;
    const last = this.bonuses.at(-1);
    if (this.round === 0) shot.bonus = 'Ticket rush!';
    else if (this.round === 1) shot.bonus = 'Gold rush!';
    else {
      shot.points += 1500;
      // Keep an unfinished King in play if another set is completed.
      if (last && last.end > start && !last.caught) {
        last.end += 2;
        shot.bonus = 'Octo +2s!';
        return;
      }
      shot.bonus = 'Ring the arms!';
    }
    this.bonuses.push(bonusWave(this.round, start, shot.reduced, last));
  }

  toss(aim: Point, stage: Stage, reduced = false, repeat = false) {
    if (this.paused || this.phase !== 'play' || !this.remaining) return;
    // A still press gets a short volley. Sweeping to another target keeps
    // the spring cycling without rewarding a parked cursor on a busy rail.
    if (!repeat || !this.anchor || distance(aim, this.anchor) >= 22) {
      this.anchor = { x: aim.x, y: aim.y };
      this.stationary = 0;
    }
    const turbo = this.power === 'turbo';
    if (
      this.stationary >= (turbo ? 8 : 4) ||
      this.elapsed - (this.throws.at(-1)?.time ?? -1) < (turbo ? 0.075 : 0.105)
    )
      return;
    const shot: Throw = {
      x: aim.x,
      y: aim.y,
      time: this.elapsed,
      impact: this.elapsed + this.flight,
      power: this.power,
      aims: shotPattern(aim, stage, this.round, this.power),
      stage,
      reduced,
      landed: false,
      hits: [],
      points: 0,
      bonus: '',
    };
    this.stationary++;
    this.throws.push(shot);
    this.attempts++;
    return shot;
  }

  private land(shot: Throw) {
    shot.landed = true;
    const targets = this.targets(shot.stage, shot.reduced, shot.impact);
    // All three pellets see the same board. A volley is one attempt and can
    // only claim a toy once, even if a star also bursts it.
    const direct = new Map<Target, Point>();
    for (const aim of shot.aims) {
      if (aim.x < 0 || aim.x > shot.stage.width) continue;
      const target = targets.findLast(
        (item) =>
          item.opacity >= 0.45 &&
          distance(aim, item) <= item.radius &&
          aim.y <= (item.hole ? rimY(item.hole, aim.x) : (item.clipY ?? Infinity)),
      );
      if (target && !direct.has(target)) direct.set(target, aim);
    }
    if (!direct.size) {
      this.streak = 0;
      return;
    }
    this.hits++;
    this.streak++;
    this.longest = Math.max(this.longest, this.streak);
    const hits = new Set(direct.keys());
    let rewards = 0;
    for (const [target, aim] of direct) {
      if (isPower(target.prop)) {
        this.boost = { mode: target.prop, until: shot.impact + powerSeconds };
        this.stationary = 0;
        shot.bonus = powerNames[target.prop] + '!';
      } else if (target.prop === 'ticket') shot.bonus = 'Ticket!';
      else if (target.prop === 'cart') shot.bonus = 'Gold!';
      else if (target.prop === 'rocket') shot.bonus = 'Lift-off!';
      else if (target.prop === 'worm') shot.bonus = 'Gotcha!';
      else if (target.prop === 'arm') {
        shot.bonus = 'Arm ringed!';
        if (targets.every((t) => t.prop !== 'arm' || direct.has(t))) {
          const king = this.bonuses.at(-1)!;
          king.caught = true;
          shot.jackpot = true;
          // Keep the center hole clear while the jackpot animation sinks.
          king.end = shot.impact + 0.56;
        }
      } else if (this.round === 0 && target.kind === 5) {
        for (const other of targets) {
          if (!other.prop && other.opacity >= 0.45 && distance(other, target) < target.radius * 4.6)
            hits.add(other);
        }
        this.stamps.add(this.stamps.size);
      } else if (this.round === 1 && distance(aim, target) < target.radius * 0.34) {
        shot.bonus = 'Bullseye!';
        shot.points += target.value;
        this.stamps.add(this.stamps.size);
      } else if (this.round === 2) {
        this.stamps.add(target.kind);
      }
      if (this.stamps.size === stops[this.round].goal) {
        this.stamps.clear();
        rewards++;
      }
    }
    shot.hits.push(...hits);
    if (hits.size > 1) shot.bonus = (shot.power === 'scatter' ? 'Scatter ×' : 'Burst ×') + hits.size;
    for (const item of hits) {
      this.cleared.add(item.id);
      shot.points += item.value;
    }
    shot.points *= this.multiplier * (shot.impact >= rushTime ? 2 : 1);
    for (let i = 0; i < rewards; i++) this.reward(shot);
    if (shot.jackpot) {
      shot.bonus = 'Octo jackpot!';
      shot.points += 3000;
    }
    this.scores[this.round] += shot.points;
  }
}
