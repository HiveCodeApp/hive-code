import { launchHeight, handFor } from './scoring.js';
import { isDefender } from './matchups.js';
import { deckHeight, pace, placeRow } from './run-course.js';
export const laneWidth = 2.55;
export const colors = {
  magnet: '#ff4b90',
  shield: '#3deaff',
  double: '#b69cff',
  flight: '#ffda29',
  rush: '#ffab19',
};
export const names = {
  magnet: 'Magnet',
  shield: 'Shield',
  double: '2× score',
  flight: 'Flight',
  rush: 'Rush',
};
export const kits = [
  ['Home', 0, '#6122bf', '#ffc126', '#c21026', '#ffc932'],
  ['Inferno', 75, '#c52018', '#ffce17', '#ef5405', '#ffda23'],
  ['Glacier', 180, '#d9edff', '#1174e2', '#deeaff', '#1748c9'],
  ['Black gold', 350, '#17182a', '#ffce38', '#171826', '#ffd73d'],
  ['Neon', 245, '#14263d', '#29ffd0', '#210e3c', '#ff71c4'],
  ['Champion', 520, '#f7cb4b', '#4916a0', '#fff5d8', '#d51435'],
];
export const tidbits = {
  jump: 'Jump the orange training equipment',
  slide: 'Slide under the blue training bars',
  wall: 'Switch lanes to beat defenders and avoid red equipment',
  vault: 'Double jump the gold equipment cases',
};
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const slideDuration = 0.82;
const closeCall = 0.15;
const powers = ['shield', 'magnet', 'double', 'flight', 'rush'];
const jump1 = 9.6,
  jump2 = 9.15;
// Each stadium section offers one fresh challenge. Targets only count
// actions taken inside the section, not earlier rewards or banked coins.
function objective(chapter, mode) {
  const round = Math.min(3, Math.floor((chapter - 1) / 4));
  const [key, label, target] = [
    ['coins', 'Collect coins', 20 + 6 * round],
    round ? ['rush', 'Rush distance (m)', 40 + 10 * round] : ['gates', 'Clear or smash gates', 3],
    ['skill', mode ? 'Land a dive' : 'Land a dunk', 1],
    ['score', 'Score points', 3500 + round * 1500],
  ][(chapter - 1) % 4];
  return { key, label, target, count: 0, done: false };
}
export class Run {
  constructor(mode, emit = () => {}, random = Math.random, trial = 0) {
    this.mode = mode;
    this.emit = emit;
    this.random = random;
    this.x =
      this.lane =
      this.y =
      this.vy =
      this.jumps =
      this.slide =
      this.slidePose =
      this.lean =
      this.air =
        0;
    this.t = this.distance = this.points = this.coins = this.meter = this.grace = this.chain = 0;
    this.dribble = this.fromHand = 1;
    this.plant = 0;
    this.plantAt = -1;
    this.speed = 13;
    this.powers = { shield: 0, magnet: 0, double: 0, flight: 0, rush: 0 };
    this.items = [];
    this.gate = 0;
    this.route = 0;
    this.next = 24;
    this.chapter = 1;
    this.objective = objective(1, mode);
    this.stageStart = 0;
    this.rushDistance = 0;
    this.lastLaunch = this.lastFork = -1;
    this.dead = false;
    this.hint = 0;
    this.nextPower = 0;
    this.drive = [];
    this.bag = [];
    this.ground = this.jumpAge = this.trickAge = this.buffer = this.comboTime = this.duckPose = 0;
    this.holding = false;
    this.play = this.launch = this.lastPlay = null;
    this.trick = '';
    this.stars = null;
    this.stats = {
      sweeps: 0,
      assists: 0,
      clutch: 0,
      clears: 0,
      near: 0,
      goals: 0,
      perfect: 0,
      bestChain: 0,
      coins: 0,
      smashes: 0,
      bounties: 0,
    };
    this.cheerAt = -100;
    this.impacts = [];
    this.signature = 4;
    this.chance = this.pass = this.lastAssist = null;
    this.shot = null;
    this.blitz = 0;
    this.visualSeed = 0;
    this.trial = trial;
    this.startAt = Math.max(0, (trial - 1) * 250);
    this.distance = this.startAt;
    this.won = this.finished = false;
    if (trial > 1) {
      this.chapter = trial;
      this.objective = objective(trial, mode);
      this.next += this.startAt;
      this.gate = 8;
      this.lastLaunch = this.lastFork = trial - 2;
      this.meter = trial === 4 ? 30 : 0;
    }
    for (let i = 0; i < 8; i++) if (i !== 4) this.add('coin', 0, this.startAt + 5 + i * 2.4, 0.86);
    this.add('shield', 0, this.startAt + 14.6, 1.1);
    this.fill();
  }
  add(type, lane, at, y = 0) {
    const o = { type, x: lane * laneWidth, at, y, d: at - this.distance };
    this.items.push(o);
    return o;
  }
  fill() {
    while (this.next < this.distance + 110) this.row();
  }
  row() {
    placeRow(this);
  }
  get force() {
    return this.blitz > 0 || this.powers.rush > 0 || this.powers.flight > 0 || this.grace > 0;
  }
  get combo() {
    return Math.min(5, 1 + Math.floor(this.chain / 4));
  }
  get multi() {
    return this.combo * (this.powers.double ? 2 : 1) * (this.powers.rush ? 2 : 1);
  }
  progress(key, count = 1) {
    const task = this.objective;
    if (task.done || task.key !== key) return;
    task.count = Math.min(task.target, task.count + count);
    if (task.count < task.target) return;
    task.done = true;
    this.stats.bounties++;
    const bonus = 500 * this.multi,
      coins = Math.min(20, 4 + 2 * this.chapter);
    this.points += bonus;
    this.coins += coins;
    this.stats.coins = this.coins;
    this.emit('bounty', { bonus, coins });
  }
  charge(n) {
    if (this.powers.rush || this.meter === 30) return;
    this.meter = Math.min(30, this.meter + n);
    if (this.meter === 30) this.emit('ready');
  }
  special() {
    if (this.signature < 4 || this.shot || this.pass || this.blitz || this.powers.flight || this.launch)
      return;
    if (this.mode) {
      this.blitz = 2.35;
      this.emit('blitz');
    } else {
      const target = this.items.find(
        (o) =>
          !o.done &&
          !o.gone &&
          tidbits[o.type] &&
          o.d > 0.45 &&
          o.d < 48 &&
          (!this.trial || o.at <= this.trial * 250),
      );
      if (!target) {
        this.emit('waitShot');
        return;
      }
      const row = this.items.filter((o) => o.row === target.row && o.at === target.at && tidbits[o.type]);
      const aim = row.sort((a, b) => Math.abs(a.x - this.x) - Math.abs(b.x - this.x))[0];
      const span = clamp((aim.d - 0.44) / (this.speed + 26), 0.012, 0.46);
      this.shot = {
        at: aim.at,
        x: aim.x,
        y: { jump: 0.55, slide: 2, wall: 2.7, vault: 1.53 }[aim.type],
        start: this.t,
        span,
        hit: false,
      };
      this.emit('bankShot');
    }
    this.signature = 0;
  }
  takeChance() {
    const c = this.chance;
    if (!c || !c.ready || this.pass || this.shot || this.launch || this.blitz || this.powers.flight) return;
    // Both plays commit from the center line. The athlete is free to
    // change lanes as soon as the shot leaves their hand.
    const o = c.target;
    const hit = this.t + clamp(o.d / this.speed - 0.205, 0.416, 1.255);
    this.pass = {
      start: this.t,
      hit,
      at: o.at,
      x: o.x,
      y: o.y,
      from: this.x,
      side: Math.sign(o.x),
      perfect: c.perfect,
      done: false,
    };
    o.done = true;
    this.chance = null;
    if (!this.mode && !this.jumps) {
      this.slide = this.buffer = this.jumpAge = 0;
      this.vy = 6;
      this.jumps = 1;
    }
    this.emit('throw', this.pass);
  }
  offer(o, dx) {
    const left = (o.line - this.distance) / this.speed;
    if (left < -0.035) {
      o.done = true;
      return;
    }
    if (left > 1.12 || this.launch || this.blitz || this.pass || this.shot || this.powers.flight) return;
    const progress = clamp(1 - left / 1.12, 0, 1);
    const ready = Math.abs(this.x) < 1.05 && this.lane === 0 && !this.slide;
    this.chance = { target: o, progress, perfect: progress >= 0.51, ready };
  }
  updateSpecial(dt) {
    const pass = this.pass;
    if (pass) {
      if (!pass.release && this.t - pass.start >= 0.165) pass.release = this.distance + 0.25;
      if (!pass.done && this.t >= pass.hit) {
        pass.done = true;
        this.lastAssist = { ...pass };
        this.streak();
        this.cheerAt = this.t;
        const value = (pass.perfect ? 1200 : 500) * this.multi;
        this.points += value;
        this.stats.assists++;
        if (pass.perfect) this.stats.clutch++;
        this.charge(pass.perfect ? 8 : 4);
        this.emit('assist', { ...pass, value });
      }
      if (this.t > pass.hit + 0.41) this.pass = null;
    }
    if (this.blitz > 0) {
      this.blitz = Math.max(0, this.blitz - dt);
      if (!this.blitz) this.grace = Math.max(this.grace, 0.6);
    }
    const ball = this.shot;
    if (!ball) return;
    if (!ball.hit && (this.t - ball.start >= ball.span || ball.at - this.distance <= 0.75)) {
      ball.hit = true;
      let cleared = 0;
      for (const o of this.items) {
        if (o.at !== ball.at || o.done || o.gone || !tidbits[o.type]) continue;
        o.gone = true;
        cleared++;
        this.stats.smashes++;
        if (o.row) o.row.scored = true;
        this.impact(o);
        this.emit('shatter', o);
      }
      if (cleared) {
        this.points += cleared * 150 * this.multi;
        this.progress('gates');
      }
    }
    if (this.t - ball.start > ball.span + 0.32) this.shot = null;
  }
  streak() {
    const old = this.combo;
    this.chain++;
    this.signature = Math.min(4, this.signature + 1);
    this.comboTime = 5;
    this.stats.bestChain = Math.max(this.stats.bestChain, this.chain);
    if (this.combo > old) this.emit('combo', this.chain);
  }
  input(action) {
    if (this.dead || this.finished) return;
    if (action === 'throw') return this.takeChance();
    if (action === 'special') return this.special();
    if (action === 'release') {
      this.holding = false;
      return;
    }
    if (action === 'left' || action === 'right') {
      const lane = clamp(this.lane + (action === 'left' ? -1 : 1), -1, 1);
      if (lane !== this.lane) {
        this.plant = action === 'left' ? -1 : 1;
        this.plantAt = this.t;
        this.fromHand = this.dribble;
        this.dribble = this.launch && !this.mode ? handFor(this.launch.x) : this.plant;
        this.lane = lane;
        this.emit('step');
      }
      return;
    }
    if (action === 'rush' && this.meter >= 30) {
      this.powers.rush = 5;
      this.meter = 0;
      this.emit('power', 'rush');
      return;
    }
    if (this.powers.flight > 0) return;
    if (action === 'duck') {
      this.holding = true;
      action = 'slide';
    }
    // The first matching input in a launch window locks the timing grade.
    // Later taps cannot downgrade a perfect or accidentally cancel a dive.
    if (this.launch && (action === 'jump' || action === 'slide')) {
      if (this.play?.action === action) {
        this.launch.skill = true;
        this.launch.perfect = this.play.perfect;
        this.trick = this.mode ? 'dive' : 'dunk';
        this.trickAge = 0;
        this.play = null;
        this.emit('trick', this.trick);
      }
      return;
    }
    if (action === 'jump') {
      this.holding = false;
      if (this.jumps === 1 && this.jumpAge < 0.115) {
        this.buffer = 0.14;
      } else if (this.jumps === 2) {
        // Queue an early press before landing, never award a third air jump.
        if (this.vy < 0 && this.y - this.ground < 1.1) this.buffer = 0.135;
      } else {
        const vault = !this.jumps && this.slide > 0;
        this.slide = 0;
        this.jumpAge = this.buffer = 0;
        this.vy = this.jumps ? jump2 : vault ? 11.65 : jump1;
        this.jumps++;
        this.emit('jump', this.jumps);
      }
    }
    if (action === 'slide') {
      this.buffer = 0;
      this.vy = -30;
      this.slide = slideDuration;
      this.emit('slide');
    }
  }
  tick(dt) {
    // An exact 30 Hz frame can leave a sub-epsilon remainder after four
    // substeps. Integrating it can round a fresh takeoff back onto the deck.
    while (dt > 1e-10 && !this.dead && !this.finished) {
      const s = Math.min(dt, 1 / 120);
      this.step(s);
      dt -= s;
    }
  }
  surface() {
    for (const o of this.items) {
      if (o.type !== 'ramp' && o.type !== 'deck') continue;
      const z = this.distance - o.at;
      const ramp = o.type === 'ramp';
      if (Math.abs(z) > (ramp ? 4 : 8)) continue;
      // Assist a sideways step onto a runway. The rise starts just beyond
      // the edge, avoiding a full-height teleport at the lane boundary.
      const lateral = clamp((1.95 - Math.abs(this.x - o.x)) / 1.29, 0, 1);
      return deckHeight * (ramp ? (z + 4) / 8 : 1) * lateral;
    }
    return 0;
  }
  move(dt) {
    const delta = this.lane * laneWidth - this.x;
    // Quick push-off followed by an exponential plant instead of a hard stop.
    const cut = dt * Math.min(this.slide ? 23 : 21.6, Math.abs(delta) * 28 + 0.85);
    this.x += Math.sign(delta) * Math.min(Math.abs(delta), cut);
    this.lean += (clamp(delta / 1.3, -1, 1) - this.lean) * (1 - Math.exp(-18 * dt));
    this.ground = this.surface();
    this.slide = Math.max(this.holding ? 0.05 : 0, this.slide - dt);
    this.trickAge += dt;
    if (!this.launch && this.trickAge > 0.58 && (!this.lastPlay || this.t - this.lastPlay.t > 0.26))
      this.trick = '';
    this.jumpAge += dt;
    if (this.launch) {
      const o = this.launch,
        u = clamp(1 - (o.at - this.distance) / o.span, 0, 1);
      this.y = launchHeight(this.mode, o.base, o.startY, u);
      const end = this.mode ? 0.042 : o.base + 1.095;
      this.vy = ((end - o.startY + (this.mode ? 2.77 : 4.04) * (1 - 2 * u)) * this.speed) / o.span;
      this.air += dt;
      this.jumps = 1;
      this.slide = 0;
    } else if (this.powers.flight) {
      this.y += (4.2 - this.y) * (1 - Math.exp(-10 * dt));
      this.vy = this.slide = this.buffer = 0;
      this.jumps = 1;
      this.air += dt;
    } else {
      this.y += (this.vy - 12.5 * dt) * dt;
      this.vy -= 25 * dt;
      if (this.y < this.ground || (this.y === this.ground && this.vy <= 0)) {
        this.y = this.ground;
        this.vy = this.jumps = this.air = 0;
      } else {
        this.air += dt;
        if (this.air > 0.09 && !this.jumps) this.jumps = 1;
      }
      if (this.buffer > 0) {
        this.buffer -= dt;
        if (!this.jumps || (this.jumps === 1 && this.jumpAge >= 0.115)) this.input('jump');
      }
    }
    const low = !!this.slide && this.y - this.ground < 0.3;
    // A tap slides. Holding the same key carries that slide into a low run.
    const crouched = low && this.holding && this.slide <= 0.2;
    this.duckPose += ((crouched ? 1 : 0) - this.duckPose) * (1 - Math.exp(-23 * dt));
    this.slidePose += ((low ? 1 : 0) - this.slidePose) * (1 - Math.exp(-32 * dt));
  }
  impact(o) {
    if (isDefender(o, this.mode)) this.impacts.push({ t: this.t, at: o.at, x: o.x });
  }
  step(dt) {
    while (this.impacts.length && this.t - this.impacts[0].t > 0.6) this.impacts.shift();
    const p = this.powers;
    this.t += dt;
    this.speed = pace(this.distance) + (p.rush ? 5 : this.blitz ? 3 : 0);
    const ds = this.speed * dt;
    this.distance += ds;
    this.points += ds * 5 * this.multi;
    if (this.trial && this.distance >= this.trial * 250) {
      this.distance = this.trial * 250;
      this.finished = true;
      this.won = this.objective.done;
      this.emit(this.won ? 'victory' : 'whistle');
      return;
    }
    if (this.distance >= this.chapter * 250) {
      this.objective = objective(++this.chapter, this.mode);
      this.stageStart = this.points;
      this.rushDistance = 0;
      this.emit('chapter', this.chapter);
    }
    if (p.rush && this.objective.key === 'rush') {
      this.rushDistance += ds;
      this.progress('rush', Math.floor(this.rushDistance) - this.objective.count);
    }
    this.grace = Math.max(0, this.grace - dt);
    if (this.chain && !this.force) {
      this.comboTime = Math.max(0, this.comboTime - dt);
      if (!this.comboTime) this.chain = 0;
    }
    for (const k of powers) {
      if (p[k] <= 0) continue;
      p[k] = Math.max(0, p[k] - dt);
      if (!p[k] && (k === 'rush' || k === 'flight')) this.grace = 0.92;
    }
    this.move(dt);
    this.updateSpecial(dt);
    if (this.play) {
      const d = this.launch.at - this.distance;
      this.play.time = Math.max(0, d / this.speed);
      this.play.progress = clamp(1 - d / this.launch.span, 0, 1);
      this.play.direction = Math.sign(this.launch.x - this.lane * laneWidth);
      this.play.perfect = this.play.progress >= 0.5;
    }
    // Compact in place; instanced renderers retain the same item objects.
    let live = 0;
    this.stars = this.chance = null;
    for (const o of this.items) {
      o.d = o.at - this.distance;
      if (o.d < -19 || o.gone) continue;
      if (!this.dead && !o.done && o.type !== 'ramp' && o.type !== 'deck') {
        const dx = Math.abs(o.x - this.x);
        if (o.type === 'target') this.offer(o, dx);
        else if (o.type === 'star') this.collectStar(o, dx);
        else if (o.type === 'coin') this.collect(o, dx, dt);
        else if (colors[o.type]) this.power(o, dx);
        else if (o.type === 'spring' || o.type === 'goal') this.challenge(o, dx);
        else this.hazard(o, dx);
      }
      if (!o.gone) this.items[live++] = o;
    }
    this.items.length = live;
    if (this.objective.key === 'score')
      this.progress('score', Math.floor(this.points - this.stageStart) - this.objective.count);
    if (!this.dead) this.fill();
  }
  collectStar(o, dx) {
    if (o.d > 18 || o.d < -0.81 || dx > 1.11 || this.powers.flight) return;
    this.stars = o.series;
    if (o.d > 0.83) return;
    if (o.i === 2) {
      if (this.mode ? !(this.slide && this.y <= deckHeight + 0.29) : this.y < deckHeight + 1.03) return;
    } else if (Math.abs(this.y + 0.98 - o.y) > 1.05) return;
    o.gone = true;
    this.points += 75 * this.multi;
    o.series.total++;
    this.emit('star', o);
    if (o.series.total === 3) {
      this.stats.sweeps++;
      this.streak();
      this.signature = 4;
      const reward = 1000 * this.multi;
      this.points += reward;
      this.coins += 10;
      this.stats.coins = this.coins;
      this.cheerAt = this.t;
      this.emit('sweep', reward);
    }
  }
  collect(o, dx, dt) {
    if (o.d > 8 || o.d < -0.9) return;
    const pull = this.powers.magnet || this.powers.rush || this.powers.flight;
    if (pull) {
      const f = 1 - Math.exp(-dt * 12);
      o.x += (this.x - o.x) * f;
      o.y += (this.y + 1 - o.y) * f;
    }
    if (o.d >= 0.88 || (!pull && (dx > 1.04 || Math.abs(o.y - this.y - 0.93) > 1.18))) return;
    o.gone = true;
    this.coins++;
    this.stats.coins = this.coins;
    this.points += 25 * this.multi;
    this.charge(1);
    this.emit('coin', o);
    this.progress('coins');
  }
  power(o, dx) {
    if (o.choice && !o.warned && o.d <= this.speed * 1.26 && o.d > 0) {
      o.warned = true;
      this.emit('choice', o.choice);
    }
    if (o.d > 1.1 || o.d < -0.8 || dx > 1.16 || (this.y - o.y > 1.25 && !this.force)) return;
    o.gone = true;
    this.powers[o.type] = o.type === 'shield' ? 18 : o.type === 'flight' ? 5 : 9;
    this.emit('power', o.type);
  }
  challenge(o, dx) {
    if (o.type === 'spring') {
      if (!o.warned && !this.powers.flight && o.d > 0 && o.d <= 1.5 * this.speed) {
        o.warned = true;
        this.emit('approach', o);
      }
      if (o.d > 0.3 || o.d < -0.65 || dx > 1.15 || this.y > o.y + 0.65 || this.powers.flight) return;
      o.done = true;
      this.vy = this.mode ? 4 : 8;
      this.y = Math.max(this.y, o.y);
      this.slide = this.buffer = this.jumpAge = 0;
      this.jumps = 1;
      if (o.goal) {
        this.launch = o.goal;
        this.lastPlay = null;
        this.launch.startY = this.y;
        this.launch.span = this.launch.at - this.distance;
        if (!this.mode && handFor(this.launch.x) !== this.dribble) {
          this.fromHand = this.dribble;
          this.dribble = handFor(this.launch.x);
          this.plantAt = this.t;
        }
        this.play = {
          action: this.mode ? 'slide' : 'jump',
          direction: Math.sign(this.launch.x - o.x),
          time: this.launch.span / this.speed,
          perfect: false,
          progress: 0,
        };
      }
      this.emit('spring', o);
      return;
    }
    if (o.d > 0) return;
    o.done = true;
    if (this.launch !== o) return;
    this.launch = this.play = null;
    if (dx > 1.19) {
      this.trick = '';
      this.emit('miss', o);
      return;
    }
    this.lastPlay = {
      base: o.base,
      x: o.x,
      at: o.at,
      t: this.t,
      y: o.y,
      skill: !!o.skill,
      perfect: !!o.perfect,
    };
    o.skill = !!o.skill;
    o.perfect = !!o.perfect;
    this.stats.goals++;
    if (o.perfect) this.stats.perfect++;
    if (o.skill) this.streak();
    o.bonus = (o.perfect ? 1500 : o.skill ? 750 : 300) * this.multi;
    this.points += o.bonus;
    this.cheerAt = this.t;
    this.emit('goal', o);
    if (o.skill) this.progress('skill');
  }
  hazard(o, dx) {
    if (o.d < -1 || o.d > 21) return;
    const row = o.row || o;
    if (o.d < 20 && o.d > 16 && this.distance > this.hint && this.distance < 209 && dx < 1.26) {
      this.emit('hint', o.type);
      this.hint = this.distance + 13;
    }
    if (o.d > this.speed * closeCall + 0.43) return;
    if (o.d > 0.43) {
      if (dx <= 1.08) o.close = true;
      return;
    }
    if (o.d < -0.4) {
      o.done = true;
      if (o.close && !row.scored && !this.force) {
        this.streak();
        row.scored = true;
        this.stats.near++;
        o.bonus = 125 * this.multi;
        this.points += o.bonus;
        this.emit('near', o);
        const added = Math.min(5, 30 - this.meter);
        if (added) {
          this.charge(added);
          this.emit('cut', added);
        }
      }
      return;
    }
    if (dx > 1.08) return;
    const safe =
      o.type === 'jump'
        ? this.y > 0.65
        : o.type === 'slide'
          ? this.slide > 0 && this.y < 0.35
          : o.type === 'vault'
            ? this.y > 2.06
            : false;
    if (safe) {
      o.done = true;
      if (!row.scored) {
        row.scored = true;
        this.streak();
        this.stats.clears++;
        o.bonus = 50 * this.multi;
        this.points += o.bonus;
        this.emit('clear', o);
        this.progress('gates');
      }
      return;
    }
    const p = this.powers;
    if (this.force || p.shield) {
      if (!this.force) {
        p.shield = 0;
        this.grace = 1;
        this.chain = this.comboTime = 0;
        this.emit('block');
      }
      const first = !row.scored;
      row.scored = true;
      o.gone = true;
      this.stats.smashes++;
      o.bonus = (this.blitz ? 250 : 75) * this.multi;
      this.points += o.bonus;
      this.impact(o);
      this.emit('smash', o);
      if (first) this.progress('gates');
    } else {
      this.dead = o.type;
      this.emit('crash', o);
    }
  }
}
