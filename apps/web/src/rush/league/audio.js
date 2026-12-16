// All effects are generated locally. The crowd and applause use independent
// stereo channels, leaving the center clear for footwork and the ball.
const pitch = [329.63, 493.88, 392, 293.66, 329.63, 587.33, 493.88, 440];
const melody = [0, 6, 10, 12, 18, 22, 26, 29];
const roots = [
  [82.41, 65.41, 98, 73.42],
  [73.42, 87.31, 65.41, 55],
];
const random = (lo, hi) => lo + (hi - lo) * Math.random();
const limit = (x) => Math.min(1, Math.max(-1, x));
const tau = Math.PI * 2;
function arenaBuffers(ctx) {
  const rate = 16000,
    length = rate * 5,
    bed = ctx.createBuffer(2, length, rate);
  const claps = ctx.createBuffer(2, Math.floor(rate * 1.82), rate);
  for (let ch = 0; ch < 2; ch++) {
    const a = bed.getChannelData(ch),
      b = claps.getChannelData(ch);
    // Broad, shifting groups of vowel formants. This is band-limited and
    // slowly modulated, avoiding high-frequency hiss during quiet stretches.
    for (const [frequency, width, level] of [
      [252, 35, 0.26],
      [405, 58, 0.23],
      [672, 64, 0.21],
      [1020, 79, 0.114],
      [1510, 110, 0.063],
    ]) {
      const w = (tau * frequency * random(0.95, 1.05)) / rate,
        r = Math.exp((-Math.PI * width) / rate);
      const pole = 2 * r * Math.cos(w),
        gain = level * Math.sqrt(1 - r) * Math.sin(w);
      let x = 0,
        y = 0,
        phase = random(0, tau),
        rate2 = (tau * Math.ceil(random(1, 4))) / length;
      for (let i = 0; i < length; i++) {
        const v = pole * x - r * r * y + (Math.random() * 2 - 1) * gain;
        a[i] += v * (0.85 + 0.15 * Math.sin(phase + i * rate2));
        y = x;
        x = v;
      }
    }
    // Keep the loop boundary smooth. Each handclap has a short reflected
    // onset and a slightly different tonal balance.
    for (let i = 0; i < 360; i++) a[i] = a[i] * (i / 360) + a[length - 1] * (1 - i / 360);
    for (let j = 0; j < 107; j++) {
      const t = Math.pow(Math.random(), 1.42) * 1.69,
        start = Math.floor(rate * t);
      const f = random(0.34, 0.79),
        vol = random(0.15, 0.42) * Math.min(1, 14 * t) * (1 - t / 1.74);
      let lp = 0,
        slow = 0,
        env = vol;
      for (let i = 0; i < 880; i++) {
        lp += (Math.random() * 2 - 1 - lp) * f;
        slow += (lp - slow) * 0.16;
        const s = (lp - slow) * env;
        b[start + i] += s;
        b[start + i + 251] += 0.32 * s;
        env *= 0.994;
      }
    }
  }
  return { bed, claps };
}
export class AudioBus {
  constructor(on) {
    this.on = on;
    this.beat = 0;
    this.next = 0;
    this.field = false;
    this.sources = new Set();
    this.lastCheer = -100;
    this.heard = new WeakSet();
  }
  wake() {
    if (!this.on) return;
    try {
      if (!this.ctx) {
        const a = (this.ctx = new AudioContext());
        this.gain = a.createGain();
        this.gain.gain.value = 0.65;
        const limiter = a.createDynamicsCompressor();
        limiter.threshold.value = -8;
        limiter.knee.value = 4;
        limiter.ratio.value = 16;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.14;
        limiter.connect(this.gain);
        this.gain.connect(a.destination);
        this.mix = a.createGain();
        this.mix.connect(limiter);
        this.limiter = limiter;
        this.buf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
        const data = this.buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        this.arena = arenaBuffers(a);
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch {
      this.on = false;
    }
  }
  set(v) {
    this.on = v;
    if (!v) {
      this.hush();
      return;
    }
    this.wake();
    this.fx('select');
  }
  hush() {
    this.playing = false;
    this.crowd = null;
    this.current = null;
    this.next = 0;
    if (!this.ctx || !this.mix) return;
    const a = this.ctx,
      now = a.currentTime,
      prev = this.mix;
    // Fade the entire old mix before cancelling future notes, even when
    // pause and resume occur in adjacent frames. Keep menu audio independent.
    prev.gain.setValueAtTime(1, now);
    prev.gain.linearRampToValueAtTime(0, now + 0.038);
    for (const src of this.sources) src.stop(now + 0.042);
    this.sources.clear();
    this.mix = a.createGain();
    this.mix.connect(this.limiter);
    setTimeout(() => prev.disconnect(), 120);
  }
  track(src) {
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      src.disconnect();
    };
  }
  sample(buf, vol, loop = false, delay = 0) {
    const a = this.ctx,
      src = a.createBufferSource(),
      g = a.createGain();
    src.buffer = buf;
    src.loop = loop;
    g.gain.value = vol;
    src.connect(g);
    g.connect(this.mix);
    this.track(src);
    src.start(a.currentTime + delay);
    return g.gain;
  }
  tone(hz, to, dur, vol, type = 'sine', delay = 0, pan = 0) {
    if (!this.ctx || !this.on || this.sources.size > 85) return;
    const a = this.ctx,
      t = a.currentTime + delay,
      g = a.createGain(),
      noise = type === 'noise';
    const src = noise ? a.createBufferSource() : a.createOscillator();
    if (noise) {
      src.buffer = this.buf;
      const f = a.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = hz;
      f.Q.value = 0.84;
      if (to > 10) {
        f.frequency.setValueAtTime(hz, t);
        f.frequency.exponentialRampToValueAtTime(to, t + dur);
      }
      src.connect(f);
      f.connect(g);
    } else {
      src.type = type;
      src.frequency.setValueAtTime(hz, t);
      src.frequency.exponentialRampToValueAtTime(to, t + dur);
      src.connect(g);
    }
    const attack = Math.min(0.007, dur * 0.065);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (pan && a.createStereoPanner) {
      const p = a.createStereoPanner();
      p.pan.value = limit(pan);
      g.connect(p);
      p.connect(this.mix);
    } else g.connect(this.mix);
    this.track(src);
    if (noise) src.start(t, Math.random() * 0.83);
    else src.start(t);
    src.stop(t + dur + 0.008);
  }
  cheer() {
    const a = this.ctx,
      g = this.crowd,
      t = a.currentTime;
    if (!g) return;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.35, t + 0.17);
    g.exponentialRampToValueAtTime(0.18, t + 0.79);
    g.exponentialRampToValueAtTime(this.room, t + 2.37);
    this.sample(this.arena.claps, 0.46, false, 0.09);
    for (const pan of [-0.72, 0.67, -0.3]) {
      const f = random(290, 435),
        delay = random(0.04, 0.26);
      this.tone(f, f * 1.46, 0.72, 0.026, 'triangle', delay, pan);
      this.tone(f * 2, f * 2.8, 0.53, 0.012, 'sine', delay, pan);
    }
  }
  dribble(pan) {
    const now = this.ctx.currentTime;
    if (now - this.bounced < 0.113) return;
    this.bounced = now;
    const f = random(134, 151);
    this.tone(f, 79, 0.182, 0.139, 'sine', 0, pan);
    this.tone(f * 3.3, f * 2.95, 0.116, 0.035, 'sine', 0.004, pan);
    this.tone(1640, 635, 0.088, 0.09, 'noise', 0, pan);
    this.tone(351, 190, 0.119, 0.051, 'noise', 0.039, -pan);
  }
  whistle() {
    this.tone(1970, 2180, 0.29, 0.044, 'sine', 0.053, -0.25);
    this.tone(2004, 2213, 0.28, 0.024, 'sine', 0.053, -0.23);
    this.tone(3120, 2780, 0.21, 0.048, 'noise', 0.055, -0.25);
  }
  net(rim) {
    if (rim) {
      this.tone(242, 82, 0.214, 0.17);
      this.tone(767, 741, 0.31, 0.064, 'triangle', 0.012);
      this.tone(1095, 1051, 0.262, 0.035, 'sine', 0.016);
    }
    this.tone(4180, 1680, 0.31, 0.19, 'noise', 0.052, 0.14);
    this.tone(1720, 2670, 0.28, 0.103, 'noise', 0.123, -0.18);
    this.tone(5422, 1777, 0.21, 0.119, 'noise', 0.148, 0.19);
  }
  thud(large = false, pan = 0) {
    this.tone(
      large ? 137 : 98,
      large ? 38 : 59,
      large ? 0.235 : 0.103,
      large ? 0.236 : 0.065,
      'sine',
      0,
      pan,
    );
    this.tone(large ? 476 : 916, 204, large ? 0.26 : 0.113, large ? 0.23 : 0.076, 'noise', 0.003, pan);
    if (large) this.tone(2000, 398, 0.135, 0.129, 'noise', 0.031, pan);
  }
  fx(name, v) {
    if (!this.ctx || !this.on) return;
    const t = (...args) => this.tone(...args),
      a = this.ctx.currentTime,
      field = this.field;
    switch (name) {
      case 'star': {
        const n = [659, 830, 988][v.i];
        t(n, n, 0.24, 0.116, 'triangle');
        t(n * 1.5, n * 2, 0.18, 0.053, 'sine', 0.037);
        break;
      }
      case 'near':
        t(1650, 381, 0.24, 0.112, 'noise');
        t(523, 1046, 0.17, 0.072, 'triangle');
        break;
      case 'throw':
        t(field ? 382 : 761, 2910, 0.27, 0.16, 'noise', 0, 0.31);
        t(field ? 166 : 376, field ? 480 : 884, 0.22, 0.071, 'triangle', 0.026, 0.24);
        break;
      case 'trick':
        t(110, 659, 0.32, 0.096, 'triangle');
        t(730, 3100, 0.41, 0.11, 'noise');
        break;
      case 'choice':
      case 'combo':
      case 'approach':
        t(523, 523, 0.19, 0.061);
        t(784, 784, 0.23, 0.076, 'triangle', 0.09);
        break;
      case 'sweep':
      case 'assist':
      case 'goal':
        if (this.playing) {
          if (field) {
            this.whistle();
            this.thud(true);
          } else this.net(name === 'goal');
        }
        for (const n of [392, 494, 587]) {
          t(n, n, 0.39, 0.051, 'triangle', 0.052);
          t(n * 1.5, n * 1.5, 0.57, 0.062, 'triangle', 0.25);
        }
        break;
      case 'bounty':
      case 'chapter':
        t(494, 494, 0.21, 0.064, 'triangle');
        t(659, 659, 0.31, 0.077, 'triangle', 0.078);
        t(988, 988, 0.36, 0.066, 'triangle', 0.15);
        break;
      case 'whistle':
        this.whistle();
        break;
      case 'miss':
        if (!field) t(731, 682, 0.25, 0.047, 'triangle');
        t(330, 185, 0.23, 0.077, 'triangle', 0.063);
        break;
      case 'select':
        t(390, 660, 0.11, 0.123, 'triangle');
        break;
      case 'jump':
        t(v === 2 ? 450 : 240, v === 2 ? 1100 : 620, 0.23, 0.116, 'triangle');
        t(1500, 3410, 0.19, 0.076, 'noise');
        break;
      case 'step':
        if (!this.grounded) {
          t(812, 1700, 0.14, 0.048, 'noise');
          break;
        }
        if (field) {
          this.thud(false);
          t(2210, 690, 0.2, 0.113, 'noise');
          break;
        }
        t(800, 1560, 0.15, 0.073, 'noise');
        if (a - this.squeak > 0.52) {
          this.squeak = a;
          const f = random(1260, 1610);
          t(f, f * 1.53, 0.111, 0.046, 'sine', 0, 0.19);
          t(f * 1.34, f * 0.86, 0.095, 0.033, 'sine', 0.069, 0.21);
        }
        break;
      case 'slide':
        t(1900, field ? 324 : 840, 0.42, 0.136, 'noise');
        t(230, 72, 0.19, 0.082);
        break;
      case 'coin': {
        // Magnet trails may deliver several coins in one frame.
        if (a - this.coin < 0.039) return;
        this.coin = a;
        const f = [659, 784, 880, 988, 1175, 1318, 1568, 1760][v % 8];
        t(f, f, 0.128, 0.065);
        t(f * 1.5, f * 1.5, 0.108, 0.032, 'sine', 0.033);
        break;
      }
      case 'crash':
        this.thud(true);
        t(198, 30, 0.58, 0.176, 'triangle');
        t(143, 48, 0.47, 0.12, 'triangle', 0.134);
        break;
      case 'shatter':
      case 'smash':
      case 'block':
        if (a - this.contact < 0.047) return;
        this.contact = a;
        this.thud(true);
        if (!field) t(659, 201, 0.155, 0.072, 'triangle', 0.012);
        break;
      case 'start':
      case 'power':
      case 'ready':
      case 'spring':
        [330, 494, 660, 988].forEach((n, i) => t(n, n, 0.28, 0.106, 'triangle', i * 0.06));
        t(920, 2200, 0.58, 0.102, 'noise');
        break;
    }
  }
  music(r) {
    if (!this.ctx || !this.on) return;
    const now = this.ctx.currentTime;
    this.field = !!r.mode;
    const cycle = this.field ? r.t * 1.83 + r.distance * 0.024 : r.t * 1.96 + r.distance * 0.015;
    const grounded =
      r.y - (r.ground || 0) < 0.055 && (r.slidePose || 0) < 0.23 && !r.launch && !r.powers.flight;
    if (this.current !== r) {
      if (this.playing) this.hush();
      this.playing = true;
      this.current = r;
      this.beat = 0;
      this.next = now;
      this.coin = this.squeak = this.bounced = this.contact = -10;
      this.previous = cycle;
      this.grounded = grounded;
      this.plant = -1;
      this.lastCheer = this.heard.has(r) || r.cheerAt < r.t - 0.11 ? r.cheerAt : -100;
      this.heard.add(r);
      this.room = this.field ? 0.068 : 0.057;
      this.crowd = this.sample(this.arena.bed, 0, true);
      this.crowd.linearRampToValueAtTime(this.room, now + 0.42);
    }
    if (r.cheerAt >= 0 && r.cheerAt !== this.lastCheer) {
      this.lastCheer = r.cheerAt;
      this.cheer();
    }
    if (grounded) {
      const foot = Math.floor(cycle * 2);
      if (!this.grounded) this.thud(false);
      if (this.field && foot !== Math.floor(this.previous * 2)) {
        const pan = foot % 2 ? 0.095 : -0.095;
        this.thud(false, pan);
        this.tone(random(1340, 2110), 692, 0.106, 0.051, 'noise', 0, pan);
      }
      // The grip reaches the floor once per whole cycle. Hand changes
      // introduce a separate contact halfway through the 290 ms cut.
      if (!this.field && !r.shot && this.grounded) {
        const swap = r.fromHand !== r.dribble && r.plantAt >= 0 && r.t - r.plantAt < 0.29;
        if (swap && r.plantAt !== this.plant && r.t - r.plantAt >= 0.145) {
          this.plant = r.plantAt;
          this.dribble(0);
        } else if (!swap && Math.floor(cycle) !== Math.floor(this.previous))
          this.dribble((r.dribble || 1) * 0.18);
      }
    }
    this.previous = cycle;
    this.grounded = grounded;
    if (now < this.next) return;
    const i = this.beat++ % 32,
      interval = r.powers.rush || r.blitz ? 0.096 : 0.122;
    this.next = Math.max(this.next + interval, now + 0.04);
    const j = melody.indexOf(i);
    if (r.chain > 2 && j >= 0) {
      const n = pitch[j] * (this.field ? 0.75 : 1);
      this.tone(n, n, 0.19, 0.058, 'triangle');
      this.tone(n * 2, n * 2, 0.31, 0.019, 'sine', 0.09);
    }
    if (i % 4 === 0) this.tone(134, 36, 0.23, 0.186);
    if (i % 8 === 4) this.tone(1370, 0, 0.19, 0.084, 'noise');
    if (i % 2 === 0) this.tone(7200, 0, 0.074, 0.043, 'noise');
    const root = roots[Number(this.field)][i >> 3];
    if ([0, 3, 6].includes(i % 8)) this.tone(root, root, 0.29, 0.122, 'triangle');
    if (i % 8 === 2 || i % 8 === 7) this.tone(root * 4, root * 4, 0.16, 0.038, 'triangle');
  }
}
