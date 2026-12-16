export type Mode = 'relay' | 'click' | 'track';

const lockTime = 0.65;
const goldLimit = 4;
const epsilon = 1e-9;

export class AimRun {
  mode: Mode = 'relay';
  remaining = 0;
  score = 0;
  streak = 0;
  bestStreak = 0;
  hits = 0;
  shots = 0;
  target = { id: 0, x: 0, y: 0, z: -10, gold: false };
  private clickHits = 0;
  private reaction = 0;
  private tracked = 0;
  private goldTime = 0;
  private lock = 0;
  private age = 0;
  private origin = 0;
  private stride = 0;
  private rate = 0;

  constructor(private random = Math.random) {}

  get meanMs() {
    return this.clickHits ? Math.round((1000 * this.reaction) / this.clickHits) : 0;
  }

  get tracking() {
    return this.goldTime ? this.tracked / this.goldTime : 0;
  }

  get relayHits() {
    return this.target.gold ? 5 : this.clickHits % 5;
  }

  get charge() {
    return this.lock / lockTime;
  }

  start(mode: Mode) {
    this.mode = mode;
    this.remaining = 45;
    this.score = this.streak = this.bestStreak = 0;
    this.hits = this.shots = this.clickHits = 0;
    this.reaction = this.tracked = this.goldTime = 0;
    this.spawn(mode === 'track', true);
  }

  click(onHead: boolean) {
    if (!this.remaining || this.target.gold) return;
    this.shots++;
    if (!onHead) {
      this.streak = 0;
      return;
    }
    this.clickHits++;
    this.reaction += this.age;
    this.reward();
    this.spawn(this.mode === 'relay' && this.clickHits % 5 === 0);
  }

  step(dt: number, onHead: boolean) {
    if (!this.remaining || dt <= 0 || !Number.isFinite(dt)) return;
    let left = Math.min(dt, this.remaining);
    this.remaining -= left;
    if (this.remaining < epsilon) this.remaining = 0;
    while (left > 0) {
      const gold = this.target.gold;
      const elapsed = gold
        ? Math.min(left, goldLimit - this.age, onHead ? lockTime - this.lock : Infinity)
        : left;
      this.age += elapsed;
      this.target.x = this.origin + this.stride * Math.sin(this.age * this.rate);
      if (!gold) return;

      this.goldTime += elapsed;
      if (onHead) this.tracked += elapsed;
      this.lock = Math.max(0, this.lock + elapsed * (onHead ? 1 : -0.25));
      const complete = this.lock >= lockTime - epsilon;
      if (!complete && this.age < goldLimit - epsilon) return;

      // A gold attempt counts once, on completion or timeout. A long frame
      // can advance the next target, but contact belonged to the previous one.
      this.shots++;
      if (complete) this.reward();
      else this.streak = 0;
      this.spawn(this.mode === 'track');
      left -= elapsed;
      onHead = false;
    }
  }

  private reward() {
    const gold = this.target.gold;
    const delay = gold ? (this.age - lockTime) / 2 : this.age;
    const speed = Math.round(50 * Math.max(0, 1 - delay));
    this.score += (gold ? 200 : 100) + speed + 5 * Math.min(10, this.streak);
    this.hits++;
    this.streak++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
  }

  private spawn(gold: boolean, first = false) {
    const id = this.target.id + 1;
    this.age = this.lock = 0;
    const moving = gold || (!first && this.random() < 0.24);
    const amplitude = moving ? (gold ? 1.7 + this.random() * 0.5 : 0.55 + this.random() * 0.4) : 0;
    this.stride = this.random() < 0.5 ? amplitude : -amplitude;
    this.rate = gold ? 1.9 + this.random() * 0.35 : 1.6;
    if (first) {
      this.origin = 0;
      this.target = { id, x: 0, y: 0, z: -10, gold };
      return;
    }

    // Pick the horizontal gap in projected space. Keep small adjustments
    // near the previous depth so strafing the player doesn't erase the gap.
    const micro = !gold && this.random() < 0.4;
    const depth = micro
      ? Math.max(7, Math.min(15, -this.target.z + this.random() * 2 - 1))
      : 7 + this.random() * 8;
    const previous = this.target.x / -this.target.z;
    const limit = 6.4 - amplitude;
    const gap = micro ? 0.07 + this.random() * 0.08 : 0.22 + this.random() * 0.4;
    let direction = this.random() < 0.5 ? -1 : 1;
    if (direction * previous > 0 && (direction * previous + gap) * depth > limit) direction *= -1;
    this.origin = Math.max(-limit, Math.min(limit, depth * (previous + direction * gap)));
    const y = (this.random() - this.random()) * 0.1;
    this.target = { id, x: this.origin, y, z: -depth, gold };
  }
}
