type Gate = {
  x: number;
  base: number;
  y: number;
  half: number;
  index: number;
  power?: 'shield' | 'slow';
  taken?: number;
  broken?: number;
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
  slow = 0;
  shield = false;
  shieldGlow = 0;
  gates: Gate[] = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.phase = 'ready';
    this.score = this.velocity = this.distance = this.time = this.slow = 0;
    this.shield = false;
    this.shieldGlow = 0;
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
      power: index % 8 === 2 ? 'shield' : index % 8 === 6 ? 'slow' : undefined,
    });
  }

  flap() {
    if (this.phase === 'lost') this.reset();
    this.phase = 'flying';
    this.velocity = -337;
  }

  advance(seconds: number, sound: (cue: 'pass' | 'slow' | 'shield' | 'crash' | 'break') => void) {
    // Subdivide long frames so neither pickups nor crystal edges can be skipped.
    while (seconds > 0 && this.phase === 'flying') {
      const step = Math.min(seconds, 1 / 120);
      seconds -= step;
      const dt = step * (this.slow > 0 ? 0.67 : 1);
      this.slow = Math.max(0, this.slow - step);
      this.time += dt;
      this.shieldGlow = Math.max(0, Math.min(1, this.shieldGlow + (this.shield ? 7 : -7) * dt));
      const dx = dt * Math.min(398, 263 + this.score * 6);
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
        if (gate.power && !gate.taken && Math.hypot(x, dy) < 29) {
          gate.taken = this.time;
          if (gate.power === 'shield') this.shield = true;
          else this.slow = 5;
          sound(gate.power);
        }
        if (!gate.broken && Math.abs(x) < 39 && dy > gate.half - 11) {
          if (!this.shield) {
            this.phase = 'lost';
            return sound('crash');
          }
          this.shield = false;
          gate.broken = this.time;
          sound('break');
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
