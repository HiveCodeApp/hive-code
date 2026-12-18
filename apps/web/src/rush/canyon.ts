type Gate = {
  x: number;
  base: number;
  y: number;
  half: number;
  index: number;
  passed?: boolean;
};

export const birdX = 180;
export class Canyon {
  phase: 'ready' | 'flying' | 'paused' | 'lost' = 'ready';
  score = 0;
  best = 0;
  y = 250;
  velocity = 0;
  distance = 0;
  time = 0;
  gates: Gate[] = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.phase = 'ready';
    this.score = this.velocity = this.distance = this.time = 0;
    this.y = 250;
    this.gates = [];
    this.add();
    this.add();
  }

  private add() {
    const last = this.gates.at(-1);
    const index = (last?.index ?? 0) + 1;
    const base = last ? Math.max(115, Math.min(385, last.base + (Math.random() - 0.5) * 244)) : 226;
    this.gates.push({
      x: last ? last.x + 283 : 495,
      base,
      y: base,
      index,
      half: Math.max(51, 76 - index),
    });
  }

  flap() {
    if (this.phase === 'lost') this.reset();
    this.phase = 'flying';
    this.velocity = -337;
  }

  advance(seconds: number, sound: (cue: 'pass' | 'crash') => void) {
    // Subdivide long frames so crystal edges cannot be skipped.
    while (seconds > 0 && this.phase === 'flying') {
      const dt = Math.min(seconds, 1 / 120);
      seconds -= dt;
      this.time += dt;
      // Keep gaining speed after every gate, approaching 443 without changing flap physics.
      const dx = dt * (263 + (180 * this.score) / (this.score + 16));
      this.distance += dx;
      this.velocity += 1450 * dt;
      this.y += this.velocity * dt;
      if (this.y < 12 || this.y > 488) {
        this.phase = 'lost';
        return sound('crash');
      }
      for (const gate of this.gates) {
        gate.x -= dx;
        if (gate.index >= 5)
          gate.y = gate.base + Math.sin(this.time * 2.3 + gate.index) * Math.min(32, gate.index * 2);
        const x = gate.x - birdX;
        const dy = Math.abs(this.y - gate.y);
        if (Math.abs(x) < 39 && dy > gate.half - 11) {
          this.phase = 'lost';
          return sound('crash');
        }
        if (x < -39 && !gate.passed) {
          gate.passed = true;
          this.best = Math.max(this.best, ++this.score);
          sound('pass');
        }
      }
      if (this.gates[0].x < -50) this.gates.shift();
      if (this.gates.at(-1)!.x < 960) this.add();
    }
  }
}
