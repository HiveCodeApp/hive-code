// Grid coordinates mark rail endpoints. Two-digit cell addresses count across, then down.
export const charts = [
  {
    name: 'First light',
    start: 0,
    goal: 59,
    stars: [3, 27, 54],
    bumpers: [
      [80, 80],
      [320, 240],
      [560, 400],
    ],
    pits: [12, 6, 34, 48, 50],
    rails: [
      [0, 2, 3, 2],
      [5, 0, 5, 3],
      [7, 1, 10, 1],
      [7, 2, 7, 4],
      [2, 4, 5, 4],
      [6, 5, 6, 6],
      [8, 4, 10, 4],
    ],
  },
  {
    name: 'Moonwalk',
    start: 50,
    goal: 9,
    stars: [1, 45, 28],
    bumpers: [
      [80, 160],
      [320, 80],
      [600, 240],
    ],
    pits: [11, 32, 53, 24, 6, 47, 19],
    rails: [
      [2, 1, 2, 5],
      [0, 3, 1, 3],
      [3, 2, 5, 2],
      [4, 3, 4, 6],
      [6, 0, 6, 4],
      [7, 5, 10, 5],
      [8, 1, 8, 4],
      [9, 2, 10, 2],
    ],
  },
  {
    name: 'Solar flare',
    start: 4,
    goal: 54,
    stars: [0, 29, 51],
    bumpers: [
      [160, 160],
      [320, 160],
      [520, 320],
      [320, 320],
    ],
    pits: [17, 20, 33, 48, 56],
    rails: [
      [1, 1, 9, 1],
      [0, 3, 2, 3],
      [3, 1, 3, 4],
      [4, 3, 6, 3],
      [7, 2, 7, 5],
      [8, 3, 10, 3],
      [1, 5, 6, 5],
      [9, 4, 9, 6],
    ],
  },
  {
    name: 'Slingshot',
    start: 59,
    goal: 0,
    stars: [9, 32, 55],
    bumpers: [
      [160, 240],
      [400, 240],
      [560, 320],
      [720, 240],
    ],
    pits: [3, 11, 16, 28, 34, 47, 51, 53],
    rails: [
      [1, 1, 1, 3],
      [2, 0, 2, 2],
      [3, 2, 5, 2],
      [4, 2, 4, 4],
      [6, 1, 6, 5],
      [7, 1, 9, 1],
      [8, 2, 8, 5],
      [9, 4, 10, 4],
      [0, 4, 3, 4],
      [5, 5, 5, 6],
    ],
  },
  {
    name: 'Eclipse',
    start: 20,
    goal: 29,
    stars: [5, 44, 58],
    bumpers: [
      [160, 240],
      [320, 80],
      [480, 240],
      [720, 400],
    ],
    pits: [1, 18, 26, 35, 53, 56],
    rails: [
      [0, 2, 2, 2],
      [2, 1, 2, 2],
      [3, 0, 3, 3],
      [4, 2, 7, 2],
      [5, 2, 5, 4],
      [7, 1, 7, 5],
      [8, 3, 10, 3],
      [8, 4, 8, 6],
      [2, 4, 4, 4],
      [2, 4, 2, 6],
      [4, 5, 6, 5],
    ],
  },
  {
    name: 'Event horizon',
    start: 0,
    goal: 25,
    stars: [8, 39, 42],
    bumpers: [
      [240, 240],
      [240, 320],
      [400, 240],
      [640, 400],
      [560, 240],
    ],
    pits: [16, 21, 27, 36, 48, 55],
    rails: [
      [1, 1, 9, 1],
      [1, 1, 1, 5],
      [2, 5, 7, 5],
      [9, 2, 9, 4],
      [3, 2, 8, 2],
      [2, 2, 2, 4],
      [4, 3, 4, 5],
      [5, 4, 8, 4],
      [8, 2, 8, 4],
      [6, 2, 6, 3],
    ],
  },
];
export const center = (i: number) => ({ x: (i % 10) * 80 + 40, y: Math.floor(i / 10) * 80 + 40 });
export const meterMax = 420;
export const step = 1 / 120;
export class Orbit {
  level = 0;
  get chart() {
    return charts[this.level];
  }
  ball = center(0);
  vx = 0;
  vy = 0;
  tx = 0;
  ty = 0;
  time = 0;
  balls = 3;
  bank = 0;
  collected = new Set<number>();
  phase: 'ready' | 'play' | 'paused' | 'lost' | 'won' = 'ready';
  warning = 0;
  get unlocked() {
    return this.collected.size === this.chart.stars.length;
  }
  get limit() {
    return 175 - this.level * 15;
  }
  get radius() {
    return 20 + this.level;
  }
  get speed() {
    return Math.hypot(this.vx, this.vy);
  }
  get prize() {
    return 500 + this.collected.size * 250 + Math.max(0, 600 - Math.floor(this.time * 15));
  }
  reset() {
    Object.assign(this, new Orbit());
  }
  advance() {
    if (this.phase === 'won') {
      if (this.level === charts.length - 1) {
        this.reset();
        return;
      }
      this.level++;
    } else if (this.phase === 'lost') {
      if (!this.balls) {
        this.reset();
        return;
      }
    } else {
      this.phase = 'play';
      return;
    }
    this.ball = center(this.chart.start);
    this.time = this.vx = this.vy = this.tx = this.ty = this.warning = 0;
    this.collected.clear();
    this.phase = 'ready';
  }
  tick(dx: number, dy: number) {
    if (this.phase !== 'play') return;
    this.time += step;
    this.warning = Math.max(0, this.warning - step);
    const scale = Math.max(1, Math.hypot(dx, dy));
    this.tx += (dx / scale - this.tx) * 0.095;
    this.ty += (dy / scale - this.ty) * 0.095;
    const b = this.ball;
    this.vx = (this.vx + this.tx * 900 * step) * 0.982;
    this.vy = (this.vy + this.ty * 900 * step) * 0.982;
    b.x += this.vx * step;
    b.y += this.vy * step;
    let event: 'bounce' | 'reject' | 'pickup' | undefined;
    const repel = (x: number, y: number, r: number, elasticity: number, kick = 0) => {
      const a = b.x - x,
        c = b.y - y,
        d = Math.hypot(a, c);
      if (d >= r || !d) return;
      b.x += (a * (r - d)) / d;
      b.y += (c * (r - d)) / d;
      const v = (a * this.vx + c * this.vy) / d;
      if (v < -110) event = 'bounce';
      if (v < 0) {
        const impulse = Math.max(kick, -elasticity * v) - v;
        this.vx += (impulse * a) / d;
        this.vy += (impulse * c) / d;
        if (kick) event = 'bounce';
      }
    };
    for (const [x, y, u, v] of this.chart.rails)
      repel(Math.max(x * 80, Math.min(u * 80, b.x)), Math.max(y * 80, Math.min(v * 80, b.y)), 21, 0.36);
    for (const [x, y] of this.chart.bumpers) repel(x, y, 34, 1.08, 270);
    b.x = Math.min(786, Math.max(14, b.x));
    b.y = Math.min(466, Math.max(14, b.y));
    if (b.x === 14 || b.x === 786) this.vx *= -0.32;
    if (b.y === 14 || b.y === 466) this.vy *= -0.32;
    for (const pit of this.chart.pits) {
      const { x, y } = center(pit),
        d = Math.hypot(b.x - x, b.y - y);
      if (d < this.radius) {
        this.phase = 'lost';
        this.balls--;
        this.ball = { x, y };
        return 'fall';
      }
      if (d < 52) {
        const pull = ((52 - d) * 30 * step) / d;
        this.vx += (x - b.x) * pull;
        this.vy += (y - b.y) * pull;
      }
    }
    for (const star of this.chart.stars) {
      const { x, y } = center(star);
      if (!this.collected.has(star) && Math.hypot(x - b.x, y - b.y) < 26) {
        this.collected.add(star);
        this.warning = 0;
        event = 'pickup';
      }
    }
    const { x, y } = center(this.chart.goal);
    if (Math.hypot(x - b.x, y - b.y) < 24) {
      if (!this.unlocked || this.speed > this.limit) {
        repel(x, y, 28, 0.85);
        this.warning = 1.2;
        return 'reject';
      }
      this.phase = 'won';
      this.bank += this.prize;
      this.ball = { x, y };
      return 'finish';
    }
    return event;
  }
}
