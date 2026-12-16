import { bars, beat, duration, type Song } from './songs.ts';

// Render one short arrangement locally. Reuse the same instrument samples
// across bars, then let Web Audio play a single continuous buffer. There is
// no JavaScript timer responsible for keeping the drums or melody in time.
export const sampleRate = 24000;
const tau = Math.PI * 2;
type Voice = 'kick' | 'clap' | 'hat' | 'open' | 'bass' | 'keys' | 'lead' | 'click';
const lengths = {
  kick: 0.44,
  clap: 0.23,
  hat: 0.062,
  open: 0.29,
  bass: 0.43,
  keys: 1.12,
  lead: 0.56,
  click: 0.13,
};

function sample(voice: Voice, pitch: number, style: Song['id']) {
  const data = new Float32Array(Math.round(sampleRate * lengths[voice]));
  const hz = 440 * 2 ** ((pitch - 69) / 12);
  let seed = 99431;
  let last = 0;
  const { sin, exp } = Math;
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    const a = tau * hz * t;
    const noise = (seed = (16807 * seed) % 2147483647) / 1073741824 - 1;
    const high = noise - last;
    last = noise;
    let value: number;
    switch (voice) {
      case 'click':
        value = (sin(a) + 0.45 * sin(1.48 * a)) * exp(-36 * t);
        break;
      case 'kick': {
        const phase = tau * (48 * t + 2.25 * (1 - exp(-74 * t)));
        value = (sin(phase) + 0.28 * sin(2 * phase)) * exp(-10 * t) + 0.14 * high * exp(-210 * t);
        break;
      }
      case 'clap':
        value =
          high * (0.44 + 0.5 * Math.max(0, sin(tau * 67 * t))) * exp(-17 * t) +
          0.55 * sin(tau * (158 * t + 0.34 * (1 - exp(-120 * t)))) * exp(-26 * t);
        break;
      case 'hat':
      case 'open':
        value = (0.76 * high + 0.16 * sin(tau * 6631 * t)) * exp((voice === 'hat' ? -75 : -15) * t);
        break;
      case 'bass':
        value = (sin(a) + 0.48 * sin(2 * a) + 0.22 * sin(3 * a) * exp(-13 * t)) * exp(-6 * t);
        break;
      case 'keys':
        value = (sin(a + 0.65 * sin(2 * a) * exp(-7 * t)) + 0.38 * sin(1.004 * a)) * exp(-4.2 * t);
        break;
      case 'lead':
        if (style === 'peach') value = sin(a + 1.3 * sin(a * 2) * exp(-14 * t)) + 0.22 * sin(2 * a);
        else if (style === 'night') value = 0.66 * (sin(a) + sin(a * 0.995)) + 0.29 * sin(2 * a);
        else value = sin(a) + 0.31 * sin(3 * a) + 0.18 * sin(5 * a) + 0.25 * sin(a / 2);
        value *= exp((style === 'star' ? -10 : -6.4) * t);
    }
    const attack = voice === 'keys' ? 0.012 : voice === 'lead' ? 0.006 : 0.001;
    data[i] = value * Math.min(1, t / attack, (data.length - i) / 240);
  }
  return data;
}

export function renderSong(song: Song) {
  const pulse = beat(song);
  const pcm = new Float32Array(Math.ceil((duration(song) + 4 * pulse) * sampleRate));
  const voices = new Map<string, Float32Array>();
  function add(voice: Voice, when: number, gain: number, pitch = 0) {
    const key = voice + pitch;
    if (!voices.has(key)) voices.set(key, sample(voice, pitch, song.id));
    const sound = voices.get(key)!;
    const start = Math.round((when + 4) * pulse * sampleRate);
    const length = Math.min(sound.length, pcm.length - start);
    for (let i = 0; i < length; i++) pcm[start + i] += gain * sound[i];
  }

  for (let i = -4; i < 0; i++) add('click', i, 0.26, i === -1 ? 81 : 76);
  for (const { chord, steps, lead, chorus, drop, last, bar } of bars(song)) {
    const house = song.id === 'night';
    const funk = song.id === 'peach';
    const kick = house ? [0, 2, 4, 6] : funk ? [0, 3, 5] : [0, 3, 6];
    const bass = house ? [1, 3, 5, 7] : funk ? [0, 3, 5, 7] : [0, 2, 3, 6];
    let next = 0;
    for (let i = 0; i < 8; i++) {
      const time = 4 * bar + i / 2;
      if (last && i > 4) break;
      if (drop ? i === 0 : kick.includes(i)) add('kick', time, 0.48);
      if (!last && (drop ? i === 4 : i === 2 || i === 6)) add('clap', time, house ? 0.22 : 0.28);
      if (!drop || i % 2 === 0) {
        const open = chorus && (i === 3 || i === 7);
        add(open ? 'open' : 'hat', time, i % 2 ? 0.125 : 0.06);
        if (chorus && (i === 5 || (bar % 4 === 3 && i === 6))) add('hat', time + 0.25, 0.082);
      }
      if (drop ? i === 0 : bass.includes(i)) add('bass', time, 0.29, chord[0] + (i === 7 && chorus ? 12 : 0));
      if (i === 0 || (!drop && (i === 4 || (i === 3 && funk)))) {
        for (const pitch of chord.slice(1)) add('keys', time, drop ? 0.11 : 0.073, pitch);
      }
      if (/[A-Z]/.test(steps[i])) {
        const pitch = lead[next++];
        add('lead', time, 0.181, pitch);
        add('lead', time + 0.75, 0.038, pitch);
        if (chorus) add('keys', time, 0.066, pitch - 12);
      }
      if (last && i === 4) {
        add('kick', time, 0.3);
        add('bass', time, 0.27, chord[0]);
      }
    }
  }
  // Leave headroom for full volume and soften the end of the last echo.
  for (let i = 0; i < pcm.length; i++)
    pcm[i] = Math.tanh(pcm[i]) * Math.min(1, (pcm.length - i) / (sampleRate * 0.25));
  return pcm;
}
