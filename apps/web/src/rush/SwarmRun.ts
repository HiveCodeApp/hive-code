export const robots = [
  { name: 'Pip', color: '#59ffdb', unlock: 0, skill: 'Extra drone' },
  { name: 'Patch', color: '#ffc758', unlock: 25, skill: 'Repair every 12s' },
  { name: 'Nova', color: '#c295ff', unlock: 75, skill: 'Pulse every 4s' },
];
export const classes = [
  { name: 'Ranger', color: '#72dbff', skill: '+50 range, 15% slower fire' },
  { name: 'Courier', color: '#ffc758', skill: '+50% fire while moving, −1 HP' },
  { name: 'Warden', color: '#bf9cff', skill: 'Splash shots, −45 range' },
];
const items = {
  coil: ['Arc coil', 'Shots jump to a second bot nearby'],
  wings: ['Jet wings', '+20% speed, +1 damage while moving'],
  shield: ['Aegis', 'Block the first hit each wave'],
  lens: ['Prism lens', '+25% crit chance, crits deal 3× damage'],
  reactor: ['Flux core', 'Every 5 pickups blast nearby bots'],
  crown: ['Hive crown', 'Double current drones, −25% fire rate'],
};
export type Item = keyof typeof items;
export const itemBoosts: Record<Item, string> = {
  coil: 'Chain lightning jumps twice',
  wings: 'Moving bonus rises to +3 damage',
  shield: 'Recover 2 HP when shield breaks',
  lens: 'Critical hits deal 5× damage',
  reactor: 'Blast every 3 pickups',
  crown: 'Restore full fire rate and add 2 drones',
};
export const itemKeys = Object.keys(items) as Item[];
export const itemLimit = 3;
const perks = {
  swarm: ['Reinforcements', 'Add one drone'],
  power: ['Overcharge', '+1 damage per shot'],
  haste: ['Rapid fire', '+20% base fire rate'],
  pull: ['Magnet', '+50 pickup range'],
  heal: ['Armor plating', '+1 max HP, heal 2 (5 ranks)'],
  speed: ['Thrusters', '+15% move speed'],
  crit: ['Lucky shot', '+10% critical chance'],
  reach: ['Scope', '+25 firing range'],
  salvage: ['Scrapper', '+25% energy from pickups'],
};
export const upgrades = { ...perks, ...items };
export type Upgrade = keyof typeof upgrades;
type Phase = 'ready' | 'running' | 'paused' | 'upgrade' | 'over';
export type Point = { x: number; y: number };
type Enemy = Point & {
  kind: 'boss' | 'scout' | 'tank' | 'runner';
  hp: number;
  max: number;
  speed: number;
  radius: number;
  age: number;
  hit: number;
};
type Effect = Point & {
  type: 'beam' | 'burst' | 'pickup' | 'pulse';
  age: number;
  end?: Point;
  radius?: number;
  critical?: boolean;
};
const key = 'arcade.swarm.v1';
export const waveDuration = 18;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function offset(p: Point, radius: number, angle: number) {
  return { x: p.x + radius * Math.cos(angle), y: p.y + radius * Math.sin(angle) };
}
function approach(a: Point, b: Point, step: number) {
  const amount = Math.min(1, step / (distance(a, b) || 1));
  a.x += (b.x - a.x) * amount;
  a.y += (b.y - a.y) * amount;
}

export class SwarmRun {
  best = 0;
  defeated = 0;
  robot = 0;
  classId = 0;
  reward: 'upgrade' | 'item' | 'boost' = 'upgrade';
  items: Item[] = [];
  ranks: Partial<Record<Upgrade, number>> = {};
  equippedAt: Partial<Record<Upgrade, number>> = {};
  shield = false;
  range = 148;
  crit = 0;
  phase: Phase = 'ready';
  wave = 1;
  level = 1;
  hp = 5;
  max = 5;
  kills = 0;
  xp = 0;
  elapsed = 0;
  waveTime = 0;
  immune = 0;
  power = 1;
  rate = 1;
  speed = 164;
  pull = 94;
  player = { x: 0, y: 0 };
  drones: (Point & { cooldown: number })[] = [];
  enemies: Enemy[] = [];
  drops: (Point & { age: number; value: number })[] = [];
  hazards: (Point & { angle: number; age: number })[] = [];
  strikes: (Point & { age: number; radius: number; delay: number })[] = [];
  effects: Effect[] = [];
  options: Upgrade[] = [];
  private spawnIn = 0;
  private abilityIn = 0;
  private volleyIn = 0;
  private strikeIn = 7;
  private charge = 0;
  private bonusXp = 0;

  constructor(
    private storage?: Pick<Storage, 'getItem' | 'setItem'>,
    private random = Math.random,
  ) {
    try {
      const data = JSON.parse((storage ?? localStorage).getItem(key) ?? 'null');
      if (Number.isSafeInteger(data?.best) && data.best > 0) this.best = data.best;
      if (Number.isSafeInteger(data?.defeated) && data.defeated > 0) this.defeated = data.defeated;
    } catch {
      // Private windows can still keep unlocks during the session.
    }
  }

  private save() {
    this.best = Math.max(this.best, this.wave);
    try {
      (this.storage ?? localStorage).setItem(
        key,
        JSON.stringify({ best: this.best, defeated: this.defeated }),
      );
    } catch {
      // Storage is optional.
    }
  }

  get target() {
    return 3 + 2 * (this.level - 1);
  }

  get boss() {
    return this.enemies.find((e) => e.kind === 'boss' && e.hp > 0);
  }

  start(robot = this.robot, classId = this.classId) {
    if (!robots[robot] || this.defeated < robots[robot].unlock || !classes[classId]) return;
    Object.assign(this, new SwarmRun(this.storage, this.random), {
      best: this.best,
      defeated: this.defeated,
      robot,
      classId,
    });
    if (classId === 0) {
      this.range += 50;
    } else if (classId === 1) this.hp = --this.max;
    else this.range -= 45;
    this.updateRate();
    this.phase = 'running';
    this.abilityIn = robot === 1 ? 12 : 4;
    this.recruit(robot === 0 ? 3 : 2);
    this.beginWave();
  }

  pause() {
    if (this.phase === 'running') this.phase = 'paused';
  }

  resume() {
    if (this.phase === 'paused') this.phase = 'running';
  }

  private updateRate() {
    const base = this.classId === 0 ? 0.85 : 1;
    const crown = this.ranks.crown === 1 ? 0.75 : 1;
    this.rate = base * crown * (1 + (this.ranks.haste ?? 0) * 0.2);
  }

  choose(index: number) {
    const choice = this.options[index];
    if (this.phase !== 'upgrade' || !choice) return;
    this.ranks = { ...this.ranks, [choice]: (this.ranks[choice] ?? 0) + 1 };
    this.equippedAt[choice] = this.elapsed;
    this.updateRate();
    if (this.ranks[choice] === 2 && choice in items) {
      if (choice === 'crown') this.recruit(2);
      this.phase = 'running';
      return;
    }
    if (choice in items) this.items = [...this.items, choice as Item];
    switch (choice) {
      case 'swarm':
        this.recruit(1);
        break;
      case 'power':
        this.power++;
        break;
      case 'pull':
        this.pull += 50;
        break;
      case 'heal':
        this.hp = Math.min(++this.max, this.hp + 2);
        break;
      case 'speed':
        this.speed *= 1.15;
        break;
      case 'reach':
        this.range += 25;
        break;
      case 'crit':
        this.crit += 0.1;
        break;
      case 'lens':
        this.crit += 0.25;
        break;
      case 'wings':
        this.speed *= 1.2;
        break;
      case 'shield':
        this.shield = true;
        break;
      case 'crown':
        this.recruit(this.drones.length);
        break;
    }
    this.phase = 'running';
  }

  private draft(waveClear: boolean) {
    const limits: Partial<Record<Upgrade, number>> = {
      speed: 3,
      pull: 4,
      heal: 5,
      crit: 7,
      reach: 4,
      salvage: 4,
    };
    const gear = waveClear && this.items.length < itemLimit;
    const boosts =
      waveClear && !gear && (this.wave - 1) % 5 === 0
        ? this.items.filter((item) => this.ranks[item] === 1)
        : [];
    const pool: Upgrade[] = gear
      ? itemKeys.filter((item) => !this.items.includes(item))
      : (Object.keys(perks) as Upgrade[]).filter((u) => (this.ranks[u] ?? 0) < (limits[u] ?? Infinity));
    this.reward = gear ? 'item' : boosts.length ? 'boost' : 'upgrade';
    this.options = [...boosts];
    while (this.options.length < 3)
      this.options.push(...pool.splice(Math.floor(this.random() * pool.length), 1));
    this.phase = 'upgrade';
  }

  private recruit(count: number) {
    for (let i = 0; i < count; i++) this.drones.push({ ...this.player, cooldown: i * 0.16 });
  }

  private spawn(boss = false, radius = 320) {
    const roll = this.random();
    const kind = boss
      ? 'boss'
      : this.wave >= 3 && roll < 0.18
        ? 'tank'
        : this.wave >= 2 && roll > 0.73
          ? 'runner'
          : 'scout';
    const base = Math.ceil(this.wave ** 1.35 * 0.75);
    const hp = boss
      ? Math.ceil(14 * this.wave ** 1.8)
      : kind === 'tank'
        ? 3 * base
        : kind === 'runner'
          ? Math.ceil(base / 2)
          : base;
    const pace = Math.min(150, 55 + 6 * this.wave);
    this.enemies.push({
      ...offset(this.player, radius, this.random() * 2 * Math.PI),
      kind,
      hp,
      max: hp,
      age: 0,
      hit: 0,
      radius: boss ? 34 : kind === 'tank' ? 19 : kind === 'runner' ? 10 : 13,
      speed: pace * (boss ? 0.85 : kind === 'runner' ? 1.55 : kind === 'tank' ? 0.7 : 1),
    });
  }

  private beginWave() {
    this.waveTime = 0;
    this.shield = !!this.ranks.shield;
    this.spawnIn = 0.6;
    if (this.wave > 1) this.recruit(1);
    if (this.wave % 5 === 0) {
      this.spawn(true, 215);
      this.volleyIn = 2;
    }
    for (let i = 0; i < 5; i++) this.spawn(false, 155 + 28 * i);
    this.save();
  }

  private hurt() {
    if (this.immune > 0) return;
    this.immune = 1;
    if (this.shield) {
      this.shield = false;
      if (this.ranks.shield === 2) this.hp = Math.min(this.max, this.hp + 2);
      this.effects.push({ ...this.player, age: 0, type: 'pulse', radius: 32 });
      return;
    }
    this.hp--;
    if (this.hp === 0) this.phase = 'over';
  }

  private pulse(center: Point, radius: number, damage: number) {
    this.effects.push({ x: center.x, y: center.y, age: 0, type: 'pulse', radius });
    for (const e of this.enemies) {
      if (e !== center && distance(center, e) < radius) {
        e.hp -= damage;
        e.hit = 0.13;
      }
    }
  }

  private shoot(from: Point, target: Enemy, damage: number, critical: boolean) {
    target.hp -= damage;
    target.hit = 0.13;
    this.effects.push({
      x: from.x,
      y: from.y,
      type: 'beam',
      age: 0,
      critical,
      end: { x: target.x, y: target.y },
    });
  }

  // Limit each collision step so a fast runner can't pass through the player on slow frames.
  step(seconds: number, x = 0, y = 0) {
    while (seconds > 0 && this.phase === 'running') {
      const dt = Math.min(seconds, 1 / 45);
      this.tick(dt, x, y);
      seconds -= dt;
    }
  }

  private tick(dt: number, x: number, y: number) {
    this.elapsed += dt;
    this.waveTime += dt;
    this.immune = Math.max(0, this.immune - dt);
    const input = Math.hypot(x, y);
    const moving = input >= 0.5;
    const stride = (dt * this.speed) / Math.max(1, input);
    const p = this.player;
    p.x += stride * x;
    p.y += stride * y;
    this.effects = this.effects.filter((e) => (e.age += dt) < 0.25);
    if ((this.strikeIn -= dt) <= 0) {
      const strike = { age: 0, radius: Math.min(72, 44 + 3 * this.wave), delay: 1.1 };
      this.strikes.push({ ...p, ...strike });
      // Mark the path ahead, but never track the player after the warning appears.
      if (moving && this.wave >= 4) {
        const angle = Math.atan2(y, x);
        const lead = this.speed * Math.min(1, input);
        this.strikes.push({ ...offset(p, lead, angle), ...strike });
        if (this.wave >= 7) {
          const flank = this.random() < 0.5 ? -0.8 : 0.8;
          this.strikes.push({ ...offset(p, lead, angle + flank), ...strike });
        }
      }
      this.strikeIn = Math.max(1.8, 6 / (1 + (this.wave - 1) * 0.32));
    }
    this.strikes = this.strikes.filter((s) => {
      const warning = s.age < s.delay;
      s.age += dt;
      if (warning && s.age >= s.delay && distance(s, p) <= s.radius) this.hurt();
      return s.age < s.delay + 0.25;
    });
    if ((this.spawnIn -= dt) <= 0 && this.enemies.length < 110) {
      this.spawn();
      this.spawnIn = this.wave === 1 ? 0.48 : Math.max(0.09, 1 / (1.85 + this.wave * 0.72));
    }
    const boss = this.boss;
    if (boss && (this.volleyIn -= dt) <= 0) {
      for (let i = 0; i < 12; i++) {
        const angle = this.elapsed + (i * Math.PI) / 6;
        this.hazards.push({ ...offset(boss, 32, angle), angle, age: 0 });
      }
      this.volleyIn = 2.4;
    }
    this.hazards = this.hazards.filter((h) => {
      h.x += 124 * dt * Math.cos(h.angle);
      h.y += 124 * dt * Math.sin(h.angle);
      if (distance(p, h) < 17) {
        this.hurt();
        return false;
      }
      return (h.age += dt) < 4;
    });
    if (this.hp > 0 && (this.abilityIn -= dt) <= 0 && this.robot) {
      if (this.robot === 1) {
        this.hp = Math.min(this.max, this.hp + 1);
        this.abilityIn = 12;
      } else {
        this.pulse(p, 185, 3 * this.power);
        this.abilityIn = 4;
      }
    }
    const damage = this.power + (moving && this.ranks.wings ? (this.ranks.wings === 2 ? 3 : 1) : 0);
    const rate = this.rate * (moving && this.classId === 1 ? 1.5 : 1);
    for (const [i, drone] of this.drones.entries()) {
      const ring = Math.floor(i / 10);
      const angle =
        this.elapsed * (ring % 2 ? -1.7 : 1.7) +
        ((i % 10) * 2 * Math.PI) / Math.min(10, this.drones.length - ring * 10);
      approach(drone, offset(p, 45 + 21 * ring, angle), 460 * dt);
      if ((drone.cooldown -= dt) > 0) continue;
      let target: Enemy | undefined;
      let range = this.range;
      for (const e of this.enemies) {
        const d = distance(e, drone) - e.radius;
        if (e.hp > 0 && d < range) {
          target = e;
          range = d;
        }
      }
      if (target) {
        const critical = this.crit > 0 && this.random() < this.crit;
        const hit = critical ? damage * (this.ranks.lens === 2 ? 5 : this.ranks.lens ? 3 : 2) : damage;
        this.shoot(drone, target, hit, critical);
        if (this.classId === 2) this.pulse(target, 54, Math.ceil(hit / 2));
        let source = target;
        for (let jump = 0; jump < (this.ranks.coil ?? 0); jump++) {
          const next = this.enemies.find(
            (e) => e !== source && e !== target && e.hp > 0 && distance(source, e) < 100,
          );
          if (!next) break;
          this.shoot(source, next, hit, critical);
          source = next;
        }
        drone.cooldown = 0.94 / rate;
      }
    }
    const before = this.kills;
    this.enemies = this.enemies.filter((e) => {
      e.age += dt;
      e.hit = Math.max(0, e.hit - dt);
      if (e.hp <= 0) {
        this.kills++;
        this.defeated++;
        this.effects.push({ x: e.x, y: e.y, type: 'burst', age: 0 });
        this.drops.push({
          x: e.x,
          y: e.y,
          age: 0,
          value: e.kind === 'boss' ? 12 : e.kind === 'tank' ? 3 : 1,
        });
        return false;
      }
      const d = distance(e, p);
      if (d > 580) {
        if (e.kind !== 'boss') return false;
        Object.assign(e, offset(p, 345, this.random() * 2 * Math.PI));
        e.age = 0;
      }
      approach(e, p, e.speed * dt);
      if (d < e.radius + 11) {
        this.hurt();
        if (e.kind !== 'boss') approach(e, p, -48);
      }
      return true;
    });
    if (this.kills !== before) this.save();
    if (this.phase === 'over') return;
    this.drops = this.drops.filter((drop) => {
      const d = distance(drop, p);
      if (this.level === 1 || d < this.pull) approach(drop, p, 420 * dt);
      if (d < 17) {
        this.bonusXp += drop.value * (this.ranks.salvage ?? 0);
        this.xp += drop.value + Math.floor(this.bonusXp / 4);
        this.bonusXp %= 4;
        if (this.ranks.reactor && ++this.charge >= (this.ranks.reactor === 2 ? 3 : 5)) {
          this.pulse(p, 155, this.power * 2);
          this.charge = 0;
        }
        this.effects.push({ ...p, type: 'pickup', age: 0 });
        return false;
      }
      return (drop.age += dt) < 24 && d < 820;
    });
    if (this.waveTime >= waveDuration && !this.boss) {
      this.wave++;
      this.beginWave();
      this.draft(true);
    } else if (this.xp >= this.target) {
      this.xp -= this.target;
      this.level++;
      this.draft(false);
    }
  }
}
