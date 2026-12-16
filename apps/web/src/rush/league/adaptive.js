// Only Auto changes resolution. Keep reflections, projected shadows and
// bloom on the first step. All decisions use seconds, not display frames.
const ratios = [1, 0.9, 0.82, 0.68];
export class AutoDetail {
  constructor() {
    this.level = 0;
    this.sample = this.count = this.late = this.stable = this.elapsed = 0;
    this.lastIncrease = -100;
    this.recheck = 10;
    this.unchanged = 0;
    this.previous = 0;
  }
  update(dt) {
    if (!(dt > 0)) return;
    // One expensive upload or returning from a background tab should never
    // trigger a resize. A sustained sequence of missed frames should.
    dt = Math.min(0.052, dt);
    this.elapsed += dt;
    this.sample += dt;
    this.late += +(dt > 0.021);
    this.count++;
    if (this.sample < 0.82) return;
    const mean = this.sample / this.count,
      late = this.late / this.count,
      window = this.sample;
    this.sample = this.count = this.late = 0;
    const strained = mean > 0.022 && late > 0.23;
    const comfortable = mean < 0.0185 && late < 0.08;
    this.stable = comfortable ? this.stable + window : 0;

    // A locked 30 Hz display still reports 33 ms after a scale reduction.
    // Stop there if the reduction had no effect, until workload changes.
    if (this.previous && Math.abs(mean - this.previous) < 0.0013 && mean < 0.0346) this.unchanged = mean;
    this.previous = 0;
    if (this.unchanged && Math.abs(mean - this.unchanged) > 0.0034) this.unchanged = 0;
    if (strained && !this.unchanged && this.level < ratios.length - 1) {
      if (this.elapsed - this.lastIncrease < 2.7) this.recheck = Math.min(90, this.recheck * 3);
      this.lastIncrease = -100;
      this.previous = mean;
      return ratios[++this.level];
    }
    if (this.level > 0 && this.stable >= (mean < 0.012 ? this.recheck * 0.42 : this.recheck)) {
      this.lastIncrease = this.elapsed;
      this.stable = 0;
      return ratios[--this.level];
    }
  }
}
