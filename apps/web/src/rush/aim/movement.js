// Movement runs on a fixed 5 ms clock. Random draws happen at decisions, never
// on a render or mouse event. Each spawn owns its own random stream.
export class Motion {
  init(mode, pattern, seed, uid, wide, high, x, y, z) {
    this.active =
      pattern !== 0 &&
      (mode === 1 ||
        mode === 2 ||
        mode === 5 ||
        mode === 10 ||
        mode === 11 ||
        mode === 15 ||
        mode === 17 ||
        mode === 18 ||
        mode === 19 ||
        mode === 21 ||
        mode === 22);
    if (!this.active) return;
    this.mode = mode;
    this.hard = pattern === 2;
    this.width = wide;
    this.height = high;
    this.x = x;
    this.baseY = this.y = y;
    this.z = z;
    // Avalanche nearby seeds before the first xorshift step.
    this.state = seed ^ Math.imul(uid, 0x9e3779b9);
    this.state = Math.imul(this.state ^ (this.state >>> 16), 0x7feb352d);
    this.state = Math.imul(this.state ^ (this.state >>> 15), 0x846ca68b);
    this.state ^= this.state >>> 16;
    if (!this.state) this.state = 1;
    this.dir = this.roll() < 0.5 ? -1 : 1;
    this.up = this.roll() < 0.5 ? -1 : 1;
    this.phase = this.vx = this.vy = this.vz = 0;
    this.nextX = this.nextY = this.nextZ = this.profile = this.ground = 0;
    this.throttle = this.throttleGoal = 1;
    this.nextThrottle = 0;
    this.stopped = false;
    this.heading = this.between(0, 6.283185307179586);
    if (mode === 10) this.launch();
    this.tick();
  }

  roll() {
    this.state ^= this.state << 13;
    this.state ^= this.state >>> 17;
    this.state ^= this.state << 5;
    return (this.state >>> 0) / 4294967296.0;
  }
  between(lo, hi) {
    return lo + (hi - lo) * this.roll();
  }
  ticks(lo, hi) {
    return Math.floor(this.between(lo, hi) * 200 + 0.5);
  }
  approach(v, goal, delta) {
    if (v < goal - delta) return v + delta;
    if (v > goal + delta) return v - delta;
    return goal;
  }
  limit(v, bound) {
    return v < -bound ? -bound : v > bound ? bound : v;
  }

  // Cadence lasts for a few decisions. A committed run can be followed by a
  // cluster of tight checks, then a longer stride at a different base pace.
  changeProfile() {
    this.profile = this.ticks(2.1, 5.6);
    const style = this.roll();
    this.cadence = (style < 0.28 ? 1.34 : style < 0.68 ? 1.0 : 0.73) * (this.hard ? 0.76 : 1.0);
    this.pace = this.between(0.91, 1.1) * (this.hard ? 1.09 : 1.0);
  }

  strafe(edge) {
    const m = this.mode;
    const fast = m === 17 || m === 18;
    const sweep = m === 1 || m === 11 || m === 21;
    const bounce = m === 22;
    const soft = m === 2 || m === 15 || m === 5;
    const action = this.roll();
    const pauseChance = (fast ? 0.2 : sweep ? 0.12 : 0.1) * (this.hard ? 1.28 : 1.0);
    // A check bleeds speed before another decision. Never chain two stops.
    if (!edge && !bounce && !this.stopped && this.vx !== 0 && action < pauseChance) {
      this.nextX = this.ticks(0.092, 0.214);
      this.stopped = true;
      this.goalX = 0;
      this.accel = this.between(98, 162);
      return;
    }
    const flip = this.roll() < (this.stopped ? 0.54 : fast ? 0.76 : bounce ? 0.64 : 0.62);
    if (edge || flip) this.dir = -this.dir;
    if (this.x * this.dir > this.width * 0.76) this.dir = -this.dir;
    this.stopped = false;
    const carry = this.roll() < (fast ? 0.14 : 0.21);
    const stride = fast
      ? carry
        ? this.between(0.61, 1.09)
        : this.between(0.205, 0.465)
      : sweep
        ? carry
          ? this.between(1.28, 2.02)
          : this.between(0.59, 1.36)
        : bounce
          ? this.between(0.29, 0.94)
          : this.between(0.32, 1.16);
    const seconds = stride * this.cadence;
    this.nextX = Math.floor((seconds < 0.165 ? 0.165 : seconds) * 200 + 0.5);
    const nominal =
      m === 1
        ? 6.5
        : m === 2
          ? 1.88
          : m === 5
            ? 6.45
            : m === 10
              ? 3.6
              : m === 11
                ? 4.8
                : m === 15
                  ? 1.15
                  : m === 17
                    ? 8.75
                    : m === 18
                      ? 4.86
                      : m === 21
                        ? 4.05
                        : 6.25;
    const speed = nominal * this.pace * this.between(fast ? 0.68 : 0.76, 1.22);
    this.goalX = this.dir * speed;
    const ramp = bounce
      ? 0.012
      : soft
        ? this.between(0.09, 0.19)
        : this.hard
          ? this.between(0.019, 0.052)
          : this.between(0.031, 0.084);
    this.accel = speed / ramp;
    if (edge && this.accel < Math.abs(this.vx) / 0.064) this.accel = Math.abs(this.vx) / 0.064;
    this.padX = this.width * this.between(0.025, bounce ? 0.065 : 0.18);
  }

  horizontal() {
    // Reserve braking distance before the edge so a turn doesn't clip the
    // boundary and immediately flip back on an unrelated timer.
    const toward = this.vx * this.dir;
    const distance = this.nextX > 0 ? (toward * toward) / (2 * this.accel) + 0.01 * toward : 0;
    const brake = distance > 0.042 * toward ? distance : 0.042 * toward;
    const edge = toward > 0 && this.x * this.dir >= this.width - this.padX - brake;
    if (edge || (toward >= 0 && --this.nextX <= 0)) this.strafe(edge);
    // Smooth drills change pace mid-stride, even without a direction change.
    // Ease the throttle independently from the short braking and turning phase.
    if (this.mode === 2 || this.mode === 5 || this.mode === 11) {
      if (--this.nextThrottle <= 0) {
        this.nextThrottle = this.ticks(0.28, 0.72);
        this.throttleGoal = this.between(0.62, 1.32);
      }
      this.throttle += (this.throttleGoal - this.throttle) * 0.032;
    }
    this.vx = this.approach(this.vx, this.goalX * this.throttle, this.accel * 0.005);
  }

  vertical() {
    const m = this.mode;
    const bounce = m === 22;
    if (m === 5 || bounce) {
      const toward = this.vy * this.up;
      const brake = (toward * toward) / (2 * (bounce ? 360 : 24)) + 0.01 * toward;
      const edge = toward > 0 && this.y * this.up >= this.height - this.padY - brake;
      if (edge || (toward >= 0 && --this.nextY <= 0)) {
        if (edge || this.roll() < 0.69) this.up = -this.up;
        if (this.y * this.up > 0.73 * this.height) this.up = -this.up;
        this.nextY = Math.floor(this.ticks(0.235, 0.98) * this.cadence);
        this.goalY = this.up * this.between(1.95, 5.65) * this.pace;
        this.lift = bounce ? 360 : this.between(24, 53);
        this.padY = this.height * this.between(0.03, 0.15);
      }
      this.vy = this.approach(this.vy, this.goalY, this.lift * 0.005);
      if (m === 5) {
        if (--this.nextZ <= 0) {
          this.nextZ = this.ticks(0.54, 1.65);
          this.goalZ = this.between(7.7, 12.5);
        }
        this.vz += ((this.goalZ - this.z) * 11 - this.vz * 6) * 0.005;
        this.z += this.vz * 0.005;
      }
    } else if (m === 10) {
      if (this.ground > 0) {
        if (--this.ground === 0) this.launch();
      } else {
        this.vy -= 10.8 * 0.005;
        if (this.y + this.vy * 0.005 <= -this.height) {
          this.y = -this.height;
          this.vy = 0;
          this.ground = this.roll() < 0.36 ? this.ticks(0.065, 0.26) : 1;
        }
      }
    } else if (m === 2 || m === 11 || m === 15 || m === 18) {
      // Independent slight height adjustments keep a recognisable lane.
      if (--this.nextY <= 0) {
        this.nextY = Math.floor(this.ticks(0.37, 1.09) * this.cadence);
        const band = m === 18 ? 0.94 : m === 11 ? 0.68 : m === 2 ? 0.59 : 0.34;
        this.goalY = this.limit(this.baseY + this.between(-band, band), this.height * 0.97);
      }
      this.vy += ((this.goalY - this.y) * 47 - this.vy * 12) * 0.005;
    }
  }
  launch() {
    const rise = (this.height - this.y) * this.between(0.39, 0.98);
    this.vy = Math.sqrt(2 * 10.8 * rise);
  }

  // Short banks and varying curvature for Whirl's moving click targets.
  bank() {
    if (--this.nextX <= 0) {
      this.nextX = Math.floor(this.ticks(0.46, 1.07) * this.cadence);
      const rate = this.between(1.1, 3.55);
      this.yawRate = rate * (this.roll() < 0.5 ? 1 : -1);
      this.cruise = this.between(1.6, 3.27) * this.pace;
    }
    this.heading += this.yawRate * 0.005;
    if (this.x * Math.cos(this.heading) > 0 && Math.abs(this.x) > this.width - 0.24) {
      const inward = this.x > 0 ? -0.58 : 0.58;
      this.heading = Math.atan2(Math.sin(this.heading), inward);
      this.yawRate = -this.yawRate;
    }
    if (this.y * Math.sin(this.heading) > 0 && Math.abs(this.y) > this.height - 0.18) {
      const inward = this.y > 0 ? -0.58 : 0.58;
      this.heading = Math.atan2(inward, Math.cos(this.heading));
      this.yawRate = -this.yawRate;
    }
    this.vx = this.approach(this.vx, Math.cos(this.heading) * this.cruise, 0.17);
    this.vy = this.approach(this.vy, Math.sin(this.heading) * this.cruise * 0.77, 0.17);
  }

  tick() {
    this.oldX = this.x;
    this.oldY = this.y;
    this.oldZ = this.z;
    if (--this.profile <= 0) this.changeProfile();
    if (this.mode === 19) this.bank();
    else {
      this.horizontal();
      this.vertical();
    }
    this.x = this.limit(this.x + this.vx * 0.005, this.width);
    this.y = this.limit(this.y + this.vy * 0.005, this.height);
  }

  advance(dt, orb) {
    this.phase += dt * 200;
    while (this.phase >= 1) {
      this.phase -= 1;
      this.tick();
    }
    orb.x = this.oldX + (this.x - this.oldX) * this.phase;
    orb.y = this.oldY + (this.y - this.oldY) * this.phase;
    orb.z = this.oldZ + (this.z - this.oldZ) * this.phase;
  }
}
