import { rng, TAU, clamp } from './simulation.js';
export class Synth {
  constructor() {
    this.buffers = [];
    this.ctx = null;
  }
  enable(volume) {
    this.volume = volume / 100;
    if (!volume) return;
    try {
      if (!this.ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.ctx = new Audio({ latencyHint: 'interactive' });
        const sampleRate = this.ctx.sampleRate,
          random = rng(777);
        const frequencies = [139, 740, 831, 988, 1109, 1245, 1480, 410, 1466, 610, 1210, 880, 620];
        frequencies.forEach((freq, i) => {
          const length = Math.round((i === 7 ? 0.0375 : i === 11 ? 0.5 : 0.152) * sampleRate);
          const b = this.ctx.createBuffer(1, length, sampleRate),
            data = b.getChannelData(0);
          for (let k = 0; k < length; k++) {
            const t = k / sampleRate,
              p = t * TAU * freq;
            let wave =
              (0.47 * Math.sin(p + 0.36 * Math.sin(p * 2)) +
                0.13 * Math.sin(2.005 * p) +
                0.19 * Math.sin(0.5 * p)) *
              Math.exp(-(i === 7 ? 108 : i === 11 ? 8 : 29) * t);
            wave +=
              (0.18 * Math.sin(TAU * t * 130) + 0.18 * ((random() % 65535) / 32768 - 1)) * Math.exp(-t * 114);
            if (i === 11) wave += 0.21 * Math.sin(p * 0.746) * Math.exp(-8 * t);
            data[k] = clamp(wave, -1, 1) * Math.min(1, t * 1800) * Math.min(1, (length - k) / 180);
          }
          this.buffers[i] = b;
        });
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.volume = 0;
    }
  }
  play(i) {
    if (!this.ctx || !this.volume || !this.buffers[i]) return;
    const src = this.ctx.createBufferSource(),
      gain = this.ctx.createGain();
    src.buffer = this.buffers[i];
    gain.gain.value = (i === 7 ? 0.115 : 0.55) * this.volume;
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }
  destroy() {
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.buffers = [];
  }
}
