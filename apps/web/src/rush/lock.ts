export const lockCount = 100;
export const halfWidth = 0.038;
export const modes = ['Classic', 'Sequences'] as const;
type Mode = (typeof modes)[number];

// Layouts are in sweep order. The first lock always leads, but the hand
// sometimes has to pass other numbers before reaching the next one.
const sequences = [
  [[1]],
  [[1, 2]],
  [
    [1, 3, 2],
    [1, 2, 3],
  ],
  [
    [1, 3, 2, 4],
    [1, 4, 3, 2],
    [1, 2, 4, 3],
  ],
  [
    [1, 3, 5, 2, 4],
    [1, 4, 2, 5, 3],
    [1, 5, 3, 4, 2],
    [1, 3, 2, 5, 4],
  ],
];
export const locksPerStage = 14;

type Marker = { angle: number; number?: number };

// Unwrapped turns from twelve o'clock. Only the renderer wraps the angles,
// so a target across twelve is judged exactly like one anywhere else.
export class LockRun {
  phase: 'ready' | 'running' | 'paused' | 'early' | 'late' | 'won' = 'ready';
  remaining = lockCount;
  direction = 1;
  origin = 0;
  markers: Marker[];
  private started = 0;

  constructor(public mode: Mode = 'Classic') {
    this.markers = this.group(0.38);
  }

  get stage() {
    if (this.mode === 'Classic') return 1 + [90, 72, 40].filter((n) => this.remaining <= n).length;
    return Math.min(sequences.length, 1 + Math.floor((lockCount - this.remaining) / locksPerStage));
  }

  get speed() {
    return 0.27 + (0.42 * (lockCount - this.remaining)) / (lockCount - 1);
  }

  get target() {
    return this.markers[0].angle;
  }

  private group(first: number): Marker[] {
    if (this.mode === 'Classic') return [{ angle: first }];
    const progress = lockCount - this.remaining - (this.stage - 1) * locksPerStage;
    // Shorten a group only at a real stage boundary or the end of the round.
    const left = this.stage === sequences.length ? this.remaining : locksPerStage - progress;
    const size = Math.min(this.stage, left);
    const layouts = sequences[size - 1];
    const groupIndex = Math.floor(progress / this.stage);
    const layout = layouts[groupIndex % layouts.length];
    // Leave a clear lead-in and fit every group on one continuous arc.
    const spacing = size <= 3 ? 0.28 : 0.63 / (size - 1);
    return layout.map((_, i) => ({
      number: i + 1,
      angle: first + this.direction * layout.indexOf(i + 1) * spacing,
    }));
  }

  position(now: number) {
    if (this.phase !== 'running') return this.origin;
    return this.origin + this.direction * this.speed * ((now - this.started) / 1000);
  }

  pause() {
    // Replay the sweep so a player returning near the target has time to react.
    if (this.phase === 'running') this.phase = 'paused';
  }

  reset(mode = this.mode) {
    Object.assign(this, new LockRun(mode));
  }

  expire(now: number) {
    if (this.phase !== 'running' || (this.position(now) - this.target) * this.direction <= halfWidth)
      return false;
    this.origin = this.target + this.direction * halfWidth;
    this.phase = 'late';
    return true;
  }

  press(now: number) {
    if (this.phase !== 'running') {
      if (this.phase !== 'paused') this.reset();
      this.started = now;
      this.phase = 'running';
      return 'start';
    }
    if (this.expire(now)) return 'miss';
    const hand = this.position(now);
    this.origin = hand;
    if (Math.abs(hand - this.target) > halfWidth) {
      this.phase = 'early';
      return 'miss';
    }
    this.started = now;
    this.remaining--;
    if (!this.remaining) {
      this.phase = 'won';
    } else if (this.markers.length > 1) {
      this.markers = this.markers.slice(1);
      this.direction = Math.sign(this.target - hand);
    } else {
      this.direction *= -1;
      const distance = this.mode === 'Sequences' ? 0.25 + Math.random() * 0.08 : 0.31 + Math.random() * 0.4;
      this.markers = this.group(hand + this.direction * distance);
    }
    return 'hit';
  }
}
