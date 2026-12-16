import { lockCount } from './lock';
import type { VaultCue } from './vault/run';

const key = 'arcade.volume';
const initial = 30;

function savedVolume() {
  try {
    const value = localStorage.getItem(key);
    if (value !== null && /^\d+$/.test(value) && Number(value) <= 100) return Number(value);
  } catch {
    // Storage is optional in private windows.
  }
  return initial;
}

// A short, filtered noise loop gives the ball texture without retriggering a sample every frame.
function wheel(ctx: AudioContext, output: GainNode) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const angle = (i * 2 * Math.PI) / data.length;
    data[i] = (Math.random() * 2 - 1) * (0.72 + 0.2 * Math.sin(angle * 9) + 0.08 * Math.cos(angle * 23));
  }
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const level = ctx.createGain();
  source.buffer = buffer;
  source.loop = true;
  level.gain.value = 0;
  filter.type = 'bandpass';
  filter.Q.value = 0.85;
  source.connect(filter).connect(level).connect(output);

  // Split the same noise into a higher band for rushing air. One sweep on
  // crossing 36 km/h, with a lower reset speed to avoid flutter at the edge.
  const air = ctx.createBiquadFilter();
  const wind = ctx.createGain();
  air.type = 'bandpass';
  air.Q.value = 1.25;
  wind.gain.value = 0;
  source.connect(air).connect(wind).connect(output);
  let rushing = false;
  source.start();
  return {
    move(speed: number, brake: boolean, grounded: boolean) {
      const t = ctx.currentTime;
      const amount = Math.min(1, speed / 13);
      source.playbackRate.setTargetAtTime(0.52 + amount, t, 0.05);
      filter.frequency.setTargetAtTime((brake ? 1700 : 170) + amount * 430, t, 0.045);
      level.gain.setTargetAtTime(grounded ? amount * (brake ? 0.38 : 0.52) : 0, t, 0.03);

      if (!rushing && speed >= 10) {
        rushing = true;
        air.frequency.cancelScheduledValues(t);
        air.frequency.setValueAtTime(360, t);
        air.frequency.exponentialRampToValueAtTime(2150, t + 0.18);
        air.frequency.exponentialRampToValueAtTime(960, t + 0.54);
      } else if (speed < 8.5) rushing = false;
      const intensity = Math.min(1, Math.max(0, (speed - 8.5) / 7.5));
      wind.gain.setTargetAtTime(rushing ? 0.25 + 0.32 * intensity : 0, t, 0.07);
    },
    stop() {
      source.stop();
    },
  };
}

// A soft pulse under a sparse arcade arpeggio. Render one seamless phrase
// locally so the rhythm stays steady even if a frame arrives late.
function arcadeLoop(ctx: AudioContext) {
  const notes = [330, 494, 659, 494, 392, 587, 494, 392, 294, 440, 587, 440, 392, 494, 440, 294];
  const buffer = ctx.createBuffer(1, 8000 * notes.length, 16000);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const time = i / buffer.sampleRate;
    const beat = Math.floor(time * 2);
    const t = time - beat / 2;
    const pulse = 0.014 + 0.005 * Math.cos(4 * Math.PI * time);
    const bell = Math.sin(2 * Math.PI * notes[beat] * t);
    data[i] =
      pulse * Math.sin(2 * Math.PI * 110 * time) +
      0.018 * bell * Math.sin(2 * Math.PI * t) * Math.exp(-5 * t);
  }
  return buffer;
}

const cues = {
  preview: [659, 988],
  start: [330, 494, 659],
  count: [440],
  reset: [494, 659],
  timeout: [440, 370, 247],
  win: [523, 659, 784, 1047, 1319, 1568],
  link: [784, 1175],
  unlink: [523, 392],
  turn: [330],
};

// One output for the arcade. Only an explicit user gesture creates an audio context.
export class ArcadeSound {
  volume = savedVolume();
  previous = this.volume || initial;
  private ctx?: AudioContext;
  private output?: GainNode;
  private rolling?: ReturnType<typeof wheel>;
  private ambience?: AudioBuffer;
  private loop?: AudioBufferSourceNode;
  private notes = new Set<OscillatorNode>();

  enable(keepTime = false) {
    if (!this.volume && !keepTime) return;
    try {
      if (!this.ctx) {
        const ctx = new AudioContext();
        this.ctx = ctx;
        this.output = ctx.createGain();
        this.output.gain.value = this.volume / 100;
        this.output.connect(ctx.destination);
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    } catch {
      // All games still work without audio output.
      this.close();
    }
  }

  // A rhythm track keeps playing behind the master gain when muted, so
  // restoring the volume never starts the song over or moves a beat.
  musicBus() {
    this.enable(true);
    if (this.ctx && this.output) return { ctx: this.ctx, output: this.output };
  }

  setVolume(value: number) {
    this.volume = value;
    if (value) this.previous = value;
    this.enable();
    if (!value) this.stop();
    if (this.output && this.ctx) this.output.gain.setTargetAtTime(value / 100, this.ctx.currentTime, 0.012);
    try {
      localStorage.setItem(key, String(value));
    } catch {
      /* Remember in memory. */
    }
  }

  move(speed: number, braking: boolean, grounded: boolean) {
    if (!this.ctx || !this.output || !this.volume) return;
    if (speed > 0.1) this.rolling ??= wheel(this.ctx, this.output);
    this.rolling?.move(speed, braking, grounded);
  }

  private note(hz: number, delay: number, length: number, gain: number, end = hz) {
    const ctx = this.ctx;
    if (!ctx || !this.output || !this.volume || ctx.state === 'closed') return;
    const t = ctx.currentTime + delay;
    const voice = ctx.createOscillator();
    voice.type = end === hz ? 'sine' : 'triangle';
    voice.frequency.setValueAtTime(hz, t);
    voice.frequency.exponentialRampToValueAtTime(end, t + length);
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0, t);
    envelope.gain.linearRampToValueAtTime(gain, t + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + length);
    voice.connect(envelope).connect(this.output);
    this.notes.add(voice);
    voice.onended = () => this.notes.delete(voice);
    voice.start(t);
    voice.stop(t + length);
  }

  cue(name: keyof typeof cues, delay = 0) {
    const win = name === 'win';
    cues[name].forEach((hz, i) => {
      const t = delay + i * (win ? 0.107 : 0.068);
      this.note(hz, t, win ? 0.58 : 0.22, 0.13);
      this.note(hz * 2, t, 0.12, 0.035);
    });
  }

  finish() {
    // Gate impact, rising zip and a ringing fifth before the victory tune.
    this.note(196, 0, 0.12, 0.18, 78);
    this.note(392, 0, 0.14, 0.13, 1568);
    this.note(1047, 0.045, 0.6, 0.16);
    this.note(1568, 0.055, 0.45, 0.105);
    this.note(2637, 0.06, 0.23, 0.04);
    this.cue('win', 0.22);
  }

  pickup(score: number) {
    const scale = [659, 784, 880, 988, 1175, 1319];
    const hz = scale[(score - 1) % scale.length];
    this.note(hz, 0, 0.32, 0.16);
    this.note(1.5 * hz, 0.055, 0.26, 0.075);
    this.note(2 * hz, 0.095, 0.17, 0.036);
  }

  spring() {
    this.note(195, 0, 0.08, 0.15, 58);
    this.note(470, 0.015, 0.09, 0.06, 1130);
  }

  // The fox plays a pentatonic phrase at the player's pace. A glassy tap
  // on reinforced ice replaces the little descending splash.
  floeStep(layer: number, thick: boolean) {
    const pitch = [523, 659, 784, 880, 784, 659, 587, 392, 440, 523, 587, 784, 659, 587, 523, 392][
      (layer - 1) % 16
    ];
    this.note(pitch, 0, 0.23, 0.095, pitch * 0.99);
    this.note(pitch * 2, 0.008, 0.14, 0.04);
    if (thick) this.note(1568, 0.055, 0.25, 0.08);
    else this.note(410, 0.055, 0.12, 0.055, 105);
  }

  floeWarp() {
    this.note(660, 0, 0.12, 0.09, 110);
    this.note(160, 0.105, 0.2, 0.13, 1320);
    this.note(990, 0.22, 0.32, 0.06);
  }

  floeBump() {
    this.note(270, 0, 0.09, 0.115, 84);
    this.note(1360, 0.007, 0.13, 0.045, 1160);
  }

  floeSplash() {
    this.note(510, 0, 0.18, 0.09, 104);
    this.note(155, 0.11, 0.19, 0.14, 490);
    this.note(290, 0.19, 0.125, 0.08, 830);
    this.note(470, 0.29, 0.1, 0.055, 1080);
  }

  vault(cue: VaultCue) {
    switch (cue) {
      case 'fire':
      case 'rival':
        this.note(cue === 'fire' ? 490 : 300, 0, 0.13, 0.14, 61);
        this.note(102, 0, 0.11, 0.1, 52);
        break;
      case 'rush':
        this.note(920, 0, 0.21, 0.09, 135);
        this.note(405, 0.035, 0.22, 0.08, 65);
        break;
      case 'bounce':
        this.note(840, 0, 0.1, 0.085, 1870);
        this.note(1380, 0.035, 0.14, 0.055);
        break;
      case 'clash':
        this.note(1940, 0, 0.1, 0.09, 340);
        this.note(1318, 0.04, 0.18, 0.065);
        break;
      case 'blast':
        this.note(212, 0, 0.36, 0.23, 38);
        this.note(156, 0.05, 0.3, 0.14, 36);
        this.note(530, 0.09, 0.11, 0.07, 65);
        break;
      case 'drop':
        this.note(186, 0, 0.095, 0.19, 87);
        this.note(587, 0.07, 0.13, 0.1);
        break;
      case 'blink':
        this.note(912, 0, 0.08, 0.085);
        break;
      case 'coin':
        this.pickup(4);
        break;
      case 'life':
        this.cue('win');
        break;
      case 'clear':
        this.cue('start', 0.18);
        this.note(988, 0.4, 0.4, 0.13);
        break;
      case 'lost':
        this.cue('timeout', 0.18);
    }
  }

  vaultBeat(beat: number, chapter: number) {
    const bass = [110, 110, 146.83, 164.81][Math.floor(beat / 8) % 4];
    if (beat % 4 === 0) this.note(bass, 0, 0.25, 0.047, bass * 0.98);
    if (beat % 4 === 2) this.note(bass * 1.5, 0, 0.17, 0.025);
    if (beat % 8 === 3 || beat % 8 === 5 || (chapter && beat % 8 === 6))
      this.note(bass * [3, 4, 2.5, 3, 5, 4, 6, 3][beat % 8], 0, 0.16, 0.017);
  }

  midwayImpact(round: number, streak: number, bonus: boolean) {
    if (!streak) {
      this.note(235, 0, 0.11, 0.08, 104);
      return;
    }
    // A rubber pop, a wooden clack, or a bright pair of glassy ring tones.
    if (round === 0) this.note(1450, 0, 0.09, 0.16, 135);
    if (round === 1) {
      this.note(440, 0, 0.07, 0.18, 80);
      this.note(820, 0.035, 0.08, 0.11, 240);
    }
    if (round === 2) {
      this.note(1470, 0, 0.28, 0.095);
      this.note(1760, 0.035, 0.32, 0.075);
    }
    const pitch = [523, 659, 784, 1047, 1175, 1319, 1568, 2093][Math.min(streak, 8) - 1];
    this.note(pitch, 0.02, 0.23, 0.12);
    if (bonus) {
      this.note(pitch * 1.25, 0.075, 0.28, 0.11);
      this.note(pitch * 1.5, 0.135, 0.32, 0.1);
    }
  }

  lockAmbience() {
    if (this.loop || !this.ctx || !this.output || !this.volume) return;
    this.ambience ??= arcadeLoop(this.ctx);
    const source = this.ctx.createBufferSource();
    source.buffer = this.ambience;
    source.loop = true;
    source.connect(this.output);
    source.start();
    this.loop = source;
  }

  unlock(count: number) {
    // A short mechanical snap followed by a pitched, ringing pair of partials.
    const pitch = 440 * 2 ** ((1.4 * count) / lockCount);
    this.note(1920, 0, 0.038, 0.16, 180);
    this.note(pitch, 0.008, 0.29, 0.17);
    this.note(pitch * 2.03, 0.012, 0.13, 0.064);
  }

  fall() {
    this.note(585, 0, 0.62, 0.22, 82);
    this.note(294, 0.09, 0.55, 0.15, 65);
  }

  stop() {
    this.loop?.stop();
    this.loop = undefined;
    this.rolling?.stop();
    this.rolling = undefined;
    for (const voice of this.notes) voice.stop();
    this.notes.clear();
  }

  close() {
    this.stop();
    void this.ctx?.close().catch(() => {});
    this.ctx = undefined;
    this.output = undefined;
  }
}
