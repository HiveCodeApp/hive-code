// Tokenwild. All instruments, field sounds and scores are generated locally.
let audio,
  muted = false,
  scene = 'home',
  music = 0.65,
  effects = 0.85;
const rand = (min, max) => min + Math.random() * (max - min);
const hz = (key) => 440 * 2 ** ((key - 69) / 12);
const hidden = () => muted || globalThis.document?.hidden;

// Partial strengths, from the fundamental up. Nylon and the pick get
// different decay times. Glass adds an inharmonic strike at the call site.
const partials = {
  nylon: [1, 0.32, 0.12, 0.17, 0.052, 0.024],
  pick: [0.05, 0.23, 0.56, 0.16, 0.27, 0.38, 0.05, 0.12, 0.1, 0.08],
  bass: [1, 0.55, 0.21, 0.12, 0.05, 0.05],
  flute: [1, 0.23, 0.09, 0.035, 0.02, 0.009, 0.01],
  reed: [1, 0.08, 0.47, 0.14, 0.18, 0.03, 0.055, 0.045, 0.03],
  horn: [0.83, 0.81, 0.59, 0.23, 0.14, 0.09, 0.05, 0.025],
  bow: [0.86, 0.52, 0.43, 0.19, 0.19, 0.12, 0.07, 0.06, 0.04, 0.02],
  toy: [1, 0.16, 0.22, 0.04, 0.09],
  block: [1, 0.03, 0.08, 0.39, 0.01, 0.01, 0.04],
};

function bus(context, parent, level) {
  const gain = context.createGain();
  gain.gain.value = level;
  gain.connect(parent);
  return gain;
}

function createAudio(context) {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -13;
  limiter.knee.value = 9;
  limiter.ratio.value = 5;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.18;
  limiter.connect(context.destination);
  const master = bus(context, limiter, hidden() ? 0 : 0.85);
  const dry = bus(context, master, 1);
  const fx = bus(context, dry, effects);
  const score = bus(context, dry, music);
  const waves = {};
  for (const [name, coeff] of Object.entries(partials)) {
    waves[name] = context.createPeriodicWave(
      new Float32Array(coeff.length + 1),
      new Float32Array([0, ...coeff]),
    );
  }
  const rate = context.sampleRate;
  const noise = context.createBuffer(1, Math.ceil(rate * 3), rate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = rand(-1, 1);

  // A short stereo space made from diffuse reflections. Soften the highs
  // more as the tail recedes. Leave the attack clear with a small pre-delay.
  const room = context.createConvolver();
  const impulse = context.createBuffer(2, Math.ceil(rate * 1.38), rate);
  for (let c = 0; c < 2; c++) {
    const data = impulse.getChannelData(c);
    let low = 0;
    for (let i = Math.ceil(rate * 0.024); i < data.length; i++) {
      const t = i / rate;
      low += (0.53 / (1 + t * 3)) * (rand(-1, 1) - low);
      data[i] = low * Math.exp(-5 * t) * 0.005 * Math.sqrt(48000 / rate);
    }
    for (const delay of [0.032, 0.047, 0.071, 0.102])
      data[Math.floor(rate * (delay + rand(-0.006, 0.006)))] += 0.074;
  }
  room.normalize = false;
  room.buffer = impulse;
  dry.connect(room);
  room.connect(master);
  return {
    context,
    master,
    fx,
    score,
    waves,
    noise,
    voices: new Map(),
    last: new Map(),
    cursor: { home: 0, battle: 0 },
  };
}

// A shared voice envelope for tuned, sliding and band-limited noise sources.
// The scene owns its voices so a transition can retire the outgoing music.
function voice(
  group,
  wave,
  t,
  pitch,
  length,
  level,
  pan = 0,
  attack = 0.005,
  sustain = 0,
  end = pitch,
  vibrato = 0,
) {
  const { context: ctx, waves, noise, voices } = audio;
  if (voices.size >= 80 || level <= 0) return;
  const noisy = wave === 'air';
  const src = noisy ? ctx.createBufferSource() : ctx.createOscillator();
  const amp = ctx.createGain();
  let out = src;
  if (noisy) {
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.84;
    src.connect(filter);
    out = filter;
  } else if (waves[wave]) src.setPeriodicWave(waves[wave]);
  const freq = out.frequency;
  freq.setValueAtTime(pitch, t);
  if (end !== pitch) freq.exponentialRampToValueAtTime(end, t + length * 0.84);
  if (vibrato) {
    src.detune.setValueAtTime(-14, t);
    src.detune.linearRampToValueAtTime(0, t + 0.065);
    for (let s = 0.18; s < length; s += 0.096) {
      src.detune.linearRampToValueAtTime(vibrato * Math.min(1, (s - 0.1) * 3), t + s);
      vibrato *= -1;
    }
  }
  const env = amp.gain,
    peak = t + Math.min(attack, length * 0.5),
    stop = t + length;
  env.setValueAtTime(0, t);
  env.linearRampToValueAtTime(level, peak);
  if (sustain > 0) env.linearRampToValueAtTime(level * 0.74, peak + (stop - peak) * sustain);
  env.exponentialRampToValueAtTime(level * (sustain ? 0.012 : 0.026), stop - 0.008);
  env.linearRampToValueAtTime(0, stop);
  out.connect(amp);
  let stereo;
  if (pan && ctx.createStereoPanner) {
    stereo = ctx.createStereoPanner();
    stereo.pan.value = pan;
    amp.connect(stereo);
  }
  const output = stereo || amp;
  output.connect(group.bus);
  voices.set(src, { group, stop });
  src.onended = () => {
    voices.delete(src);
    src.disconnect();
    if (noisy) out.disconnect();
    amp.disconnect();
    stereo?.disconnect();
  };
  if (noisy) src.start(t, rand(0, noise.duration - length));
  else src.start(t);
  src.stop(stop);
}

function pluck(g, t, key, len, level, pan, body = 'nylon') {
  const f = hz(key) * rand(0.997, 1.003);
  voice(g, body, t, f, len, level, pan);
  voice(g, 'pick', t, f * 1.003, Math.min(0.19, len * 0.45), level * 0.41, pan, 0.002);
  voice(g, 'air', t, 1410, 0.049, level * 0.24, pan, 0.002);
}
function wind(g, t, key, len, level, pan, color = 'flute') {
  const f = hz(key) * rand(0.997, 1.003);
  voice(g, color, t, f, len, level, pan, color === 'flute' ? 0.041 : 0.024, 0.68, f, rand(5, 12));
  voice(g, 'air', t, f * 4.1, Math.min(0.42, len), level * 0.115, pan, 0.022);
}
function drum(g, t, pitch, len, level, pan = 0) {
  voice(g, 'bass', t, pitch * 1.74, 0.071, level * 0.56, pan, 0.002, 0, pitch);
  voice(g, 'sine', t, pitch, len, level, pan, 0.006, 0, pitch * 0.76);
  voice(g, 'air', t, 1100, len * 0.39, level * 0.63, pan, 0.002, 0, 310);
}
function chime(g, t, key, len, level, pan) {
  const f = hz(key) * rand(0.998, 1.002);
  voice(g, 'sine', t, f, len, level, pan);
  voice(g, 'sine', t, f * 2.741, len * 0.35, level * 0.23, pan, 0.002);
  voice(g, 'block', t, f * 0.5, len * 0.27, level * 0.56, pan, 0.002);
}

// D major, middle d = D4. One character per eighth note. The dash sustains
// a note and the dot leaves space. Chords give bass, alternate bass and
// three upper voices, with inversions for the moving bass lines.
const scale = { A: 57, B: 59, C: 61, d: 62, e: 64, f: 66, g: 67, a: 69, b: 71, c: 73, D: 74, E: 76, F: 78 };
const chords = {
  D: [38, 45, 57, 62, 66],
  G: [43, 50, 59, 62, 67],
  A: [45, 40, 57, 61, 64],
  B: [35, 42, 54, 59, 62],
  E: [40, 47, 55, 59, 64],
  F: [42, 49, 57, 61, 66],
  X: [42, 45, 57, 62, 66],
  Y: [37, 40, 57, 61, 64],
  Z: [45, 52, 55, 62, 64],
};

// "Under the Solar Trees" • 6/8. A walking tune, a duet, a quiet
// interlude at the mill and a return with the pickup displaced.
const meadow = [
  'D.f-af- Gg-ed-- X..deff Ae---.A Bf-ab-a Gg--e-d EBe-gfe Ad-C-A-',
  'Dd--.ef Gb--ag- Xf--daf Ae---.a Bb-cD-a Gg--.fe Ae-CAB- Dd---..',
  'G..b-ab DD--a-f Eg-fe-d Af-e--. G..gafg Faf-ec- EBed-g- Ze---..',
  'Bb--a-f F..fa-c GD--b-a Xf---.. Ee-gb-g Df-aD-- Ac-a-e- Dd----.',
  'D...... Y.....A B.d-f-- G..e-d- E...... X....fe Gd--B-A Z......',
  'Df--afe Gb--ag- Xf.dA.d Ae---.a Bb-cD-a Gg--.fe Ae-CAB- Dd----.',
]
  .join(' ')
  .split(' ');

// "Copper on the Run" • 4/4. Relative minor, dotted calls against
// off-beat strings. The middle eight trade the downbeat for a chase.
const march = [
  'Bb-.f.baf GD-.b.a-g De.fa--.f Ae---..ac BD-.baf.b Gg-ed--.B Eg-b.g.ed Ff--.f-.a',
  'Bb-baf--. Ge.g.b-ag DD--a.f.d Ae---a-c- BDb-.fa-b Gg-b-ag-e Ed-.B.e-g Ff---....',
  'Dd.fe.afd A..e-.ac- GDb-a.g.b Faf-e.f-- E...e.gb- G..D-b-ag A...ea-ca Ff---.f-a',
  'Bb-.f.baf GDb-.a.g- Df.afd--. A.e-a.c-a BD--baf.d Ge-g.b-ag Ef-edB.e- Ff---....',
]
  .join(' ')
  .split(' ');

function forest(g, t) {
  const side = Math.random() < 0.5 ? -0.58 : 0.58;
  voice(g, 'air', t, 470, 2.62, 0.036, side, 0.89, 0.33, 780);
  voice(g, 'air', t + 0.36, 1850, 1.77, 0.008, -side, 0.54, 0.32, 970);
  if (Math.random() < 0.21) {
    const f = rand(1320, 1740);
    voice(g, 'sine', t + 0.28, f, 0.147, 0.012, side, 0.032, 0.21, f * 1.39);
    voice(g, 'sine', t + 0.47, f * 1.41, 0.17, 0.011, side, 0.026, 0.18, f * 1.07);
    if (Math.random() < 0.57) voice(g, 'sine', t + 0.71, f, 0.112, 0.009, side, 0.021, 0.2, f * 1.26);
  }
}

const picking = [
  [2, 3, 4, 3, 2, 3],
  [3, 4, 3, 2, 4, 3],
  [2, 4, 3, 4, 3, 2],
  [3, 2, 4, 3, 4, 2],
];
function village(g, t, bar, i, chord) {
  const interlude = bar >= 32 && bar < 40;
  if (i === 0) {
    forest(g, t);
    pluck(g, t, chord[0], 1.69, 0.19, -0.06, 'bass');
    if (bar % 16 >= 8 || interlude) {
      const f = hz(chord[2] - 12);
      voice(g, 'bow', t, f, 2.16, 0.064, 0.24, 0.34, 0.59, f, 7);
      voice(g, 'bow', t + 0.09, f * 1.004, 2.12, 0.038, -0.14, 0.41, 0.46, f * 1.004, 5);
    }
  }
  if (i === 3 && !interlude) pluck(g, t, chord[1], 0.98, 0.118, -0.09, 'bass');
  const p = picking[bar % 4][i];
  const sparse = interlude || bar % 8 === 7;
  if ((!sparse || i % 2 === 0) && (i !== 5 || bar % 2 === 0)) {
    pluck(g, t + 0.012, chord[p], rand(0.87, 1.3), rand(0.087, 0.114) * (i % 3 ? 0.81 : 1), -0.32);
  }
  if ((bar % 8 === 6 && i === 3) || (interlude && i === 2))
    chime(g, t + 0.02, chord[4] + 12, 1.38, 0.041, 0.41);
  if (bar >= 8 && bar < 32 && i === 3) {
    voice(g, 'air', t, 3700, 0.244, 0.029, 0.35, 0.047, 0, 2500);
    voice(g, 'block', t, 332, 0.099, 0.028, 0.32);
  }
}

function charge(g, t, bar, i, chord) {
  const rolling = bar % 8 === 7,
    middle = bar >= 16 && bar < 24;
  if (i === 0 || i === 4 || (i === 3 && !middle) || (i === 6 && middle)) {
    pluck(
      g,
      t,
      chord[i === 0 || i === 3 ? 0 : 1],
      i === 0 ? 0.59 : 0.35,
      i === 0 ? 0.209 : 0.16,
      -0.07,
      'bass',
    );
  }
  if (i % 2 || middle) {
    const pick = chord[[2, 3, 4, 2, 3, 4, 3, 2][i]];
    pluck(g, t + 0.008, pick, 0.257, i % 2 ? 0.114 : 0.07, -0.31);
    if (i === 1 || i === 5) pluck(g, t + 0.023, chord[2], 0.245, 0.087, 0.29, 'bow');
  }
  if (i === 0 || (!middle && (i === 3 || (i === 5 && bar % 2 === 0))))
    drum(g, t, i === 0 ? 101 : 138, 0.33, i === 0 ? 0.2 : 0.118);
  if (middle && i === 0) {
    const f = hz(chord[3] - 12);
    voice(g, 'bow', t, f, 1.94, 0.084, 0.17, 0.25, 0.63, f, 6);
  }
  if ((i === 2 && !middle) || i === 6 || (rolling && i >= 4)) {
    drum(g, t, 174 - (rolling ? i * 9 : 0), 0.217, 0.105, 0.12);
    voice(g, 'air', t, 1780, 0.191, 0.078, 0.13, 0.004, 0, 850);
    if (rolling) drum(g, t + g.step * 0.5, 132, 0.135, 0.076, -0.16);
  }
  voice(g, 'air', t + 0.009, 4300, i % 2 ? 0.094 : 0.142, i % 2 ? 0.031 : 0.047, 0.34, 0.015, 0, 3410);
  if (bar % 8 === 0 && i === 0) voice(g, 'air', t, 3200, 0.89, 0.08, -0.3, 0.018, 0, 1750);
}

function playStep(g, t) {
  const fight = g.scene === 'battle',
    width = fight ? 8 : 6;
  const score = fight ? march : meadow;
  const bar = Math.floor(g.position / width) % score.length,
    i = g.position % width;
  const line = score[bar],
    chord = chords[line[0]];
  const at = t + rand(0, 0.012);
  if (fight) charge(g, at, bar, i, chord);
  else village(g, at, bar, i, chord);
  const key = scale[line[1 + i]];
  if (!key) return;
  let beats = 1;
  while (line[1 + i + beats] === '-') beats++;
  // Lean into the first beat and breathe out at each cadence.
  const accent = i === 0 ? 1.09 : i === width / 2 ? 1 : 0.94;
  const len = g.step * (beats - 0.12) + 0.064,
    level = rand(0.106, 0.123) * accent * (bar % 8 === 7 ? 0.88 : 1);
  if (fight) {
    const call = bar % 4 < 2;
    wind(
      g,
      t,
      call ? key - 12 : key,
      len,
      level * (call ? 1.48 : 1),
      call ? 0.11 : -0.17,
      call ? 'horn' : 'reed',
    );
    if (beats > 1) pluck(g, at, key, 0.42, 0.079, 0.25);
  } else if (
    ((bar >= 16 && bar < 24) || (bar >= 32 && bar < 40)) !==
    !!(Math.floor(g.position / (width * score.length)) % 2)
  ) {
    pluck(g, t, key, len + 0.63, 0.146, 0.19);
    pluck(g, at + 0.011, key, len + 0.37, 0.072, 0.39);
    if (i === 0 && bar % 4 === 0) wind(g, at, chord[3] - 12, 1.64, 0.068, -0.17, 'reed');
  } else {
    wind(g, t, key, len, level, 0.16);
    if (bar >= 24 && bar < 32 && beats > 1) wind(g, at, key - 12, len, 0.06, -0.16, 'reed');
  }
}

const cooldown = {
  tap: 0.047,
  open: 0.1,
  close: 0.1,
  tab: 0.075,
  invalid: 0.17,
  move: 0.085,
  sell: 0.13,
  chip: 0.12,
  refill: 0.19,
  raid: 0.52,
  win: 0.92,
  lose: 0.92,
  medal: 0.23,
  star: 0.085,
  speed: 0.1,
  pause: 0.12,
  resume: 0.12,
  rally: 0.25,
  wave: 0.51,
  warning: 0.62,
  level: 0.52,
  select: 0.073,
  build: 0.081,
  upgrade: 0.22,
  collect: 0.083,
  train: 0.08,
  remove: 0.08,
  choose: 0.078,
  deploy: 0.095,
  hit: 0.117,
  shot: 0.132,
  down: 0.21,
  pulse: 0.31,
  break: 0.194,
  cast: 0.19,
  deposit: 0.093,
  heal: 0.31,
  arc: 0.235,
  hero: 0.32,
  ultimate: 0.49,
  undo: 0.108,
  coil: 0.247,
  frost: 0.38,
  prism: 0.28,
  relay: 0.49,
  spark: 0.203,
  snare: 0.36,
  cachetrap: 0.39,
  echo: 0.43,
  work: 0.15,
  finish: 0.29,
  volt: 0.203,
  glitch: 0.29,
  mortar: 0.342,
};
const buildings = {
  core: 62,
  solar: 76,
  mine: 71,
  battery: 69,
  vault: 54,
  factory: 50,
  lab: 73,
  turret: 57,
  pulse: 59,
  wall: 47,
  coil: 66,
  frost: 78,
  prism: 64,
  relay: 71,
  spark: 74,
  snare: 55,
  cachetrap: 52,
  echo: 59,
  orchard: 67,
  wind: 69,
  reactor: 54,
  silo: 50,
  capacitor: 71,
  archive: 64,
  beacon: 74,
  grove: 59,
  statue: 57,
  flag: 66,
  path: 45,
  pond: 76,
};
const bots = {
  runner: [557, 734, 924],
  ranger: [780, 563, 1175],
  tank: [150, 195, 170],
  breaker: [295, 189, 381],
  patch: [392, 587, 494],
  arc: [659, 988, 440],
  volt: [659, 988, 740],
  glitch: [494, 330, 659],
  mortar: [196, 110, 147],
  atlas: [110, 165, 220],
  iris: [440, 880, 659],
  nova: [247, 370, 587],
  sage: [330, 494, 440],
};
const heroEffects = { bastion: 'atlas', starfall: 'iris', supernova: 'nova', reboot: 'sage' };
const heroKeys = new Set(Object.values(heroEffects));
const powerNotes = {
  freeze: [81, 78],
  boost: [71, 78],
  rally: [71, 78],
  mend: [67, 74],
  surge: [66, 62],
  ultimate: [62, 69, 74],
};
const field = new Set([
  'coil',
  'frost',
  'prism',
  'relay',
  'spark',
  'snare',
  'cachetrap',
  'echo',
  'volt',
  'glitch',
  'mortar',
]);
const combat = new Set(['hit', 'shot', 'pulse', 'down', 'break', 'heal', 'arc', ...field]);

function cue(key, variant, now) {
  const g = { bus: audio.fx },
    t = now + 0.006;
  // In dense fights let the new field sounds recede behind player actions.
  const density = field.has(key) ? Math.max(0.6, 1 - Math.max(0, audio.voices.size - 23) * 0.018) : 1;
  const tune = rand(0.974, 1.026),
    volume = rand(0.91, 1.05) * density;
  const side = rand(-0.38, 0.38);
  const f = (wave, at, start, end, len, gain, pan = 0, attack = 0.004) =>
    voice(g, wave, t + at, start * tune, len, gain * volume, pan, attack, 0, end * tune);
  const puff = (at, pitch, len, gain, pan = side, attack = 0.004) =>
    f('air', at, pitch, pitch * 0.61, len, gain, pan, attack);
  const tick = (at, pitch, gain, pan = 0) => {
    f('block', at, pitch, pitch * 0.86, 0.076, gain, pan, 0.002);
    puff(at, pitch * 3.4, 0.041, gain * 0.75, pan, 0.002);
  };
  function bells(keys, spacing = 0.064, level = 0.129, len = 0.58, delay = 0) {
    keys.forEach((n, i) =>
      chime(g, t + delay + i * spacing, n, len, volume * level, Math.sin(i * 3.6) * 0.32),
    );
  }
  function call(unit, at, level, reverse = false) {
    const [a, b, c] = bots[unit] || bots.runner;
    f('toy', at, reverse ? c : a, b, 0.104, level, side * 0.45);
    const low = unit === 'tank' || unit === 'atlas' || unit === 'mortar';
    f(low ? 'bass' : 'toy', at + 0.078, b, reverse ? a * 0.74 : c, 0.178, level * 0.91, side * 0.45, 0.01);
    if (unit === 'breaker') tick(at + 0.052, 411, level * 0.68);
    if (unit === 'ranger') f('sine', at + 0.113, c, c * 1.25, 0.17, level * 0.35, -side);
    if (unit === 'tank') drum(g, t + at, 137, 0.214, level * 0.69);
    if (unit === 'patch') chime(g, t + at + 0.117, reverse ? 62 : 74, 0.347, level * 0.52, -side);
    if (unit === 'arc') f('pick', at + 0.067, b, c, 0.112, level * 0.59, -side);
    if (unit === 'volt') f('pick', at + 0.016, a * 0.5, c, 0.086, level * 0.74, -side);
    if (unit === 'glitch') {
      f('block', at + 0.054, a, a, 0.057, level * 0.68, -side);
      f('block', at + 0.145, b, b, 0.059, level * 0.62, side);
    }
    if (unit === 'mortar') tick(at + 0.117, c * 1.5, level * 0.83);
    if (unit === 'atlas') wind(g, t + at + 0.075, 45, 0.32, level * 0.79, -0.17, 'horn');
    if (unit === 'iris') wind(g, t + at + 0.089, 76, 0.278, level * 0.59, 0.18);
    if (unit === 'nova') wind(g, t + at + 0.061, 59, 0.254, level * 0.8, -0.13, 'reed');
    if (unit === 'sage') pluck(g, t + at + 0.082, 64, 0.39, level * 0.72, 0.16);
  }
  function fanfare(notes, spacing) {
    notes.forEach((n, i) => {
      const last = i === notes.length - 1;
      wind(g, t + i * spacing, n, last ? 0.83 : spacing * 1.1, last ? 0.159 : 0.147, -0.12, 'horn');
      if (last) {
        wind(g, t + i * spacing + 0.023, n + 7, 0.72, 0.093, 0.21, 'reed');
        chime(g, t + i * spacing, n + 12, 1.04, 0.092, 0.32);
      }
    });
  }
  const name = buildings[variant] ? variant : 'core',
    pitch = buildings[name];
  switch (key) {
    case 'tap':
      tick(0, 612, 0.14);
      break;
    case 'tab':
      tick(0, 484, 0.14);
      tick(0.042, 713, 0.105);
      break;
    case 'open':
    case 'close':
    case 'pause':
    case 'resume': {
      const up = key === 'open' || key === 'resume';
      puff(0, up ? 1730 : 1040, 0.174, 0.123, 0, 0.038);
      tick(0, up ? 341 : 581, 0.131);
      pluck(g, t + 0.045, up ? 69 : 57, 0.243, 0.146, 0.04);
      break;
    }
    case 'speed':
      tick(0, 498, 0.141);
      f('toy', 0.035, 356, 719, 0.148, 0.131, 0.09);
      break;
    case 'invalid':
      f('toy', 0, 255, 179, 0.146, 0.177);
      f('toy', 0.093, 204, 134, 0.148, 0.146);
      break;
    case 'select':
      tick(0, hz(pitch) * 0.79, 0.139);
      if (name === 'core') call('runner', 0.035, 0.091);
      else if (['mine', 'vault', 'silo', 'archive'].includes(name))
        bells([pitch + 5, pitch + 12], 0.051, 0.101, 0.36, 0.027);
      else if (['solar', 'battery', 'lab', 'reactor', 'capacitor', 'beacon'].includes(name)) {
        f('sine', 0.014, hz(pitch) * 0.5, hz(pitch), 0.173, 0.142);
        chime(g, t + 0.086, pitch, 0.34, 0.094, 0.14);
      } else if (['orchard', 'grove', 'wind', 'flag'].includes(name)) {
        puff(0, 2180, 0.29, 0.133, side, 0.047);
        pluck(g, t + 0.038, pitch, 0.426, 0.127, -side);
      } else if (name === 'pond') {
        f('sine', 0.017, 365, 660, 0.154, 0.137, -0.12);
        f('sine', 0.114, 612, 988, 0.11, 0.085, 0.12);
      } else if (field.has(name)) {
        f('block', 0.039, hz(pitch) * 0.75, hz(pitch), 0.146, 0.122, side);
        chime(g, t + 0.087, pitch, 0.269, 0.08, -side);
      } else {
        puff(0.019, 809, 0.122, 0.18);
        tick(0.058, hz(pitch) * 1.49, 0.129);
      }
      break;
    case 'move':
      puff(0, 1220, 0.185, 0.193, 0, 0.032);
      tick(0.047, 279, 0.157);
      break;
    case 'undo':
      puff(0, 1530, 0.173, 0.184, -0.07, 0.074);
      f('toy', 0, 586, 294, 0.148, 0.122, 0.08, 0.016);
      tick(0.118, 329, 0.139);
      break;
    case 'work':
      // Two hollow knocks followed by the quick teeth of a winding key.
      tick(0, 257, 0.165, -0.1);
      tick(0.089, 321, 0.123, 0.08);
      f('bass', 0, 168, 108, 0.192, 0.138);
      for (let i = 0; i < 4; i++) f('pick', 0.133 + i * 0.036, 209 + i * 42, 178, 0.061, 0.081, 0.13);
      break;
    case 'finish':
      tick(0, 364, 0.14);
      pluck(g, t + 0.013, pitch, 0.622, 0.127, -0.13);
      bells([66, 69, 74], 0.094, 0.118, 0.67, 0.048);
      wind(g, t + 0.236, 62, 0.533, 0.112, 0.17);
      break;
    case 'build':
      drum(g, t, 131, 0.26, 0.255);
      tick(0.043, 376, 0.171, -0.09);
      if (name !== 'wall' && name !== 'path') {
        tick(0.124, 582, 0.163, 0.18);
        bells([pitch, pitch + 7], 0.085, 0.118, 0.49, 0.159);
      }
      break;
    case 'sell':
      tick(0, 372, 0.18);
      puff(0.029, 840, 0.29, 0.271);
      bells([81, 78, 74], 0.057, 0.107, 0.33, 0.044);
      break;
    // The wallet animation supplies a separate deposit event at arrival.
    // Accelerating coin strikes and a smooth charge have different contours.
    case 'collect':
      if (variant === 'energy') {
        f('toy', 0, 247, 987, 0.39, 0.167, -0.12, 0.029);
        f('sine', 0.092, 370, 1479, 0.373, 0.099, 0.18, 0.086);
        puff(0.028, 2460, 0.354, 0.123, 0.21, 0.109);
        bells([71, 78, 83], 0.103, 0.114, 0.398, 0.047);
        f('sine', 0.313, 1479, 1484, 0.205, 0.053, -0.23, 0.016);
      } else {
        tick(0, 428, 0.152, -0.18);
        f('bass', 0, 236, 138, 0.136, 0.138, -0.05);
        const coins = [69, 74, 78, 81];
        coins.forEach((n, i) => {
          const at = [0.013, 0.117, 0.193, 0.247][i] + rand(-0.005, 0.005);
          chime(g, t + at, n, 0.318 + i * 0.026, 0.132 * volume, i * 0.17 - 0.25);
          f('pick', at + 0.012, hz(n), hz(n) * 0.962, 0.062, 0.051, -side, 0.002);
        });
        puff(0.043, 3380, 0.219, 0.091);
      }
      break;
    case 'deposit':
      if (variant === 'energy') {
        f('toy', 0, 492, 741, 0.178, 0.124, 0.24);
        chime(g, t + 0.032, 83, 0.51, 0.122, 0.27);
        f('sine', 0.078, 1476, 1484, 0.284, 0.057, 0.32, 0.019);
      } else {
        tick(0, 312, 0.146, 0.05);
        f('bass', 0, 180, 121, 0.149, 0.125, 0.09);
        chime(g, t + 0.026, 74, 0.41, 0.113, 0.08);
        chime(g, t + 0.064, 86, 0.54, 0.091, 0.14);
      }
      break;
    case 'upgrade':
    case 'level':
      drum(g, t, 124, 0.36, 0.227);
      bells([62, 66, 69, 74, 81], 0.077, 0.138, 0.57);
      if (key === 'level' || name === 'core') fanfare([50, 57, 62], 0.156);
      else pluck(g, t + 0.28, pitch, 0.65, 0.152, -0.19);
      break;
    case 'chip':
      tick(0, 398, 0.171);
      tick(0.049, 766, 0.129);
      bells([69, 76], 0.089, 0.129, 0.52, 0.069);
      break;
    case 'train':
    case 'remove':
    case 'choose':
    case 'deploy':
      if (key === 'deploy') {
        puff(0, 1771, 0.214, 0.236, side, 0.038);
        drum(g, t + 0.041, variant === 'tank' || variant === 'mortar' ? 98 : 188, 0.226, 0.201, side);
      } else tick(0, key === 'remove' ? 341 : 552, 0.151);
      if (Object.hasOwn(powerNotes, variant)) {
        bells(powerNotes[variant], 0.058, 0.109, 0.34);
      } else call(variant, 0.027, key === 'choose' ? 0.114 : 0.16, key === 'remove');
      break;
    case 'refill':
      tick(0, 258, 0.17, -0.12);
      call('tank', 0.011, 0.15);
      call('runner', 0.106, 0.129);
      call('ranger', 0.187, 0.099);
      break;
    case 'raid':
    case 'wave':
      drum(g, t, 99, 0.49, 0.294);
      drum(g, t + 0.188, 126, 0.287, 0.161);
      fanfare(key === 'raid' ? [47, 54, 59] : [54, 59], 0.146);
      break;
    case 'warning':
      pluck(g, t, 59, 0.34, 0.159, -0.18);
      pluck(g, t + 0.205, 59, 0.38, 0.15, 0.18);
      break;
    case 'hero':
      puff(0, 1357, 0.269, 0.19, 0, 0.039);
      drum(g, t + 0.05, variant === 'iris' || variant === 'sage' ? 156 : 96, 0.352, 0.216);
      call(variant, 0.062, 0.127);
      if (variant === 'iris') bells([69, 76, 83], 0.097, 0.103, 0.42, 0.093);
      else if (variant === 'nova') {
        wind(g, t + 0.184, 66, 0.298, 0.119, 0.18, 'horn');
        chime(g, t + 0.276, 74, 0.462, 0.104, 0.11);
      } else if (variant === 'sage') {
        wind(g, t + 0.154, 71, 0.191, 0.11, -0.11);
        wind(g, t + 0.295, 69, 0.422, 0.12, 0.15);
      } else wind(g, t + 0.202, 57, 0.426, 0.15, 0.13, 'horn');
      break;
    case 'ultimate':
      if (variant === 'iris') {
        // A sweep of bright shots following Iris's two-note call.
        wind(g, t, 69, 0.149, 0.131, -0.13);
        wind(g, t + 0.104, 76, 0.421, 0.105, 0.16);
        for (let i = 0; i < 4; i++) {
          const at = 0.074 + i * 0.076,
            pan = -0.45 + i * 0.3;
          f('toy', at, 1175 + i * 98, 330, 0.159, 0.107, pan);
          puff(at, 2740, 0.151, 0.16, pan);
        }
        bells([76, 81, 83], 0.061, 0.093, 0.54, 0.34);
      } else if (variant === 'nova') {
        // Supernova gathers into a narrow whistle, then blooms outwards.
        f('sine', 0, 328, 1318, 0.241, 0.102, 0, 0.159);
        puff(0, 1975, 0.229, 0.191, 0, 0.13);
        drum(g, t + 0.171, 102, 0.516, 0.238);
        puff(0.181, 1180, 0.521, 0.236, -0.21);
        wind(g, t + 0.18, 59, 0.421, 0.127, -0.23, 'horn');
        wind(g, t + 0.202, 66, 0.482, 0.108, 0.23, 'reed');
        chime(g, t + 0.28, 74, 0.702, 0.116, 0.07);
      } else if (variant === 'sage') {
        // Reboot reprises Sage's call with an accelerating string figure.
        puff(0, 1650, 0.523, 0.167, 0.08, 0.111);
        const notes = [64, 71, 69, 76];
        const times = [0, 0.151, 0.26, 0.339];
        notes.forEach((note, i) => pluck(g, t + times[i], note, 0.62, 0.127, i % 2 ? 0.22 : -0.22));
        wind(g, t + 0.337, 69, 0.638, 0.13, -0.08);
        chime(g, t + 0.421, 81, 0.676, 0.095, 0.11);
      } else {
        // Atlas closes the shield with low brass and a sustained fifth.
        drum(g, t, 95, 0.529, 0.244);
        f('bass', 0, 78, 147, 0.41, 0.156, 0, 0.056);
        puff(0, 1242, 0.593, 0.197, 0, 0.098);
        wind(g, t + 0.088, 50, 0.687, 0.15, -0.22, 'horn');
        wind(g, t + 0.148, 57, 0.68, 0.122, 0.22, 'horn');
        chime(g, t + 0.219, 74, 0.83, 0.124, 0.07);
      }
      break;
    case 'cast':
    case 'rally':
      if (variant === 'freeze') {
        puff(0, 3700, 0.79, 0.221, 0.17, 0.112);
        f('sine', 0, 1040, 419, 0.5, 0.117, -0.19, 0.069);
        bells([86, 81, 78, 83, 76, 74], 0.071, 0.114, 0.7);
      } else if (variant === 'mend') {
        f('sine', 0, 196, 392, 0.331, 0.113, -0.1, 0.034);
        puff(0.018, 1710, 0.364, 0.127, 0.08, 0.114);
        wind(g, t + 0.064, 67, 0.377, 0.111, 0.14);
        bells([74, 79], 0.107, 0.112, 0.54, 0.138);
      } else if (variant === 'surge') {
        f('pick', 0, 165, 494, 0.189, 0.129, -0.08, 0.044);
        drum(g, t + 0.087, 139, 0.365, 0.214);
        puff(0.101, 2310, 0.237, 0.211, 0.16);
        f('toy', 0.104, 740, 147, 0.291, 0.125, -0.18);
        chime(g, t + 0.165, 66, 0.361, 0.109, 0.12);
      } else if (key === 'rally' || variant === 'rally') {
        tick(0, 475, 0.146);
        wind(g, t, 62, 0.133, 0.147, -0.11, 'horn');
        wind(g, t + 0.128, 69, 0.36, 0.137, 0.09, 'horn');
      } else {
        f('toy', 0, 142, 782, 0.446, 0.225, -0.03, 0.05);
        puff(0, 1728, 0.507, 0.26, 0.09, 0.127);
        bells([66, 71, 78, 83], 0.074, 0.129, 0.48, 0.063);
      }
      break;
    case 'heal':
      f('sine', 0, 392, 587, 0.194, 0.087, side, 0.026);
      chime(g, t + 0.098, 71, 0.302, 0.064, -side);
      break;
    case 'arc':
      for (let i = 0; i < 3; i++) {
        const pan = i % 2 ? -side : side;
        f('pick', i * 0.047, 431 + i * 72, 158, 0.093, 0.083 - i * 0.013, pan);
        puff(i * 0.047, 2412 - i * 340, 0.072, 0.098 - i * 0.014, pan);
      }
      break;
    case 'volt':
      // Only the charged third hit emits this event.
      f('toy', 0.021, 330, 989, 0.117, 0.097, side);
      f('pick', 0.081, 494, 164, 0.138, 0.108, -side);
      puff(0.061, 2330, 0.144, 0.121);
      break;
    case 'glitch':
      // Break up the note into short, irregularly spaced repeats.
      f('block', 0, 494, 494, 0.058, 0.087, side);
      f('block', 0.044, 659, 659, 0.049, 0.069, -side);
      f('block', 0.127, 330, 247, 0.13, 0.084, side);
      puff(0.133, 1436, 0.117, 0.092);
      break;
    case 'mortar':
      // The shot and impact events share a simulation tick.
      f('bass', 0.133, 209, 85, 0.195, 0.139, side);
      f('sine', 0.141, 104, 68, 0.374, 0.141, side);
      puff(0.133, 813, 0.276, 0.231);
      f('block', 0.208, 287, 163, 0.097, 0.073, -side);
      break;
    case 'hit':
      if (variant === 'atlas') {
        drum(g, t, 102, 0.271, 0.158, side);
        f('block', 0.029, 412, 326, 0.157, 0.077, -side);
      } else if (variant === 'nova') {
        f('bass', 0, 266, 111, 0.182, 0.128, side);
        f('pick', 0.015, 391, 327, 0.101, 0.098, -side);
      } else if (variant === 'volt') {
        f('pick', 0, 295, 489, 0.075, 0.104, side);
        puff(0.007, 1690, 0.062, 0.102);
      } else if (variant === 'tank') drum(g, t, 114, 0.226, 0.144, side);
      else if (variant === 'breaker') {
        puff(0, 746, 0.14, 0.197);
        tick(0.021, 218, 0.149, side);
        tick(0.063, 415, 0.081, -side);
      } else tick(0, rand(273, 412), 0.104, side);
      break;
    case 'shot':
      if (variant === 'iris') {
        f('toy', 0, 1047, 392, 0.132, 0.081, side);
        f('sine', 0.041, 988, 494, 0.117, 0.058, -side);
      } else if (variant === 'sage') {
        f('flute', 0, 660, 494, 0.174, 0.086, side);
        f('sine', 0.061, 988, 880, 0.106, 0.052, -side);
      } else if (variant === 'mortar') {
        f('block', 0, 165, 113, 0.122, 0.114, side);
        f('sine', 0.012, 496, 220, 0.117, 0.073, side, 0.022);
      } else if (variant === 'ranger') {
        f('toy', 0, 749, 348, 0.096, 0.069, side);
        tick(0.063, 586, 0.071, side);
      } else f('toy', 0, 472, 124, 0.154, 0.102, side);
      puff(0, 1907, 0.074, 0.092);
      break;
    case 'pulse':
      f('bass', 0, 236, 61, 0.32, 0.179, side);
      puff(0.027, 831, 0.241, 0.25);
      break;
    case 'coil':
      // Short, rising skips across the stereo field, one per link.
      f('toy', 0, 294, 587, 0.085, 0.085, side);
      f('toy', 0.046, 440, 880, 0.074, 0.071, -side);
      f('toy', 0.088, 587, 1175, 0.069, 0.054, side);
      puff(0.012, 2100, 0.157, 0.092);
      break;
    case 'frost':
      puff(0, 3240, 0.362, 0.127, side, 0.034);
      f('sine', 0.013, 1175, 881, 0.287, 0.059, side, 0.014);
      f('sine', 0.051, 880, 588, 0.344, 0.061, -side, 0.017);
      break;
    case 'prism':
      f('reed', 0, 165, 494, 0.206, 0.106, side, 0.057);
      f('sine', 0.044, 331, 987, 0.182, 0.058, -side, 0.068);
      break;
    case 'relay':
      tick(0, 372, 0.076, side);
      f('nylon', 0.028, 294, 294, 0.226, 0.098, side);
      f('nylon', 0.118, 440, 440, 0.315, 0.091, -side);
      break;
    case 'spark':
      f('bass', 0, 327, 92, 0.176, 0.164, side);
      puff(0, 2418, 0.139, 0.183);
      f('pick', 0.035, 531, 243, 0.082, 0.085, -side);
      break;
    case 'snare':
      f('nylon', 0, 494, 131, 0.269, 0.126, side);
      puff(0, 1103, 0.174, 0.145, side, 0.044);
      tick(0.108, 237, 0.11, -side);
      break;
    case 'cachetrap':
      f('block', 0, 325, 246, 0.104, 0.127, side);
      f('block', 0.063, 246, 185, 0.116, 0.117, -side);
      f('bass', 0.124, 147, 111, 0.218, 0.111, side);
      break;
    case 'echo':
      for (let i = 0; i < 3; i++)
        f(
          'flute',
          i * 0.126,
          494 - i * 41,
          370 - i * 33,
          0.208,
          0.098 * 0.62 ** i,
          i % 2 ? -side : side,
          0.021,
        );
      break;
    case 'break':
      drum(g, t, rand(89, 122), 0.428, 0.216, side);
      puff(0, 570, 0.382, 0.361);
      for (let i = 0; i < 4; i++) tick(0.052 + i * 0.058, rand(167, 548), 0.122 - i * 0.022, side);
      break;
    case 'down':
      f('toy', 0, (bots[variant] || bots.runner)[0] * 0.83, 92, 0.239, 0.094, side);
      puff(0, 877, 0.19, 0.134);
      break;
    case 'star':
      chime(g, t, [74, 78, 81][Number(variant) - 1] || 74, 0.78, 0.155, side);
      break;
    case 'medal':
      bells([69, 74, 78, 81, 86], 0.086, 0.132, 0.74);
      break;
    case 'win':
      drum(g, t, 101, 0.487, 0.237);
      fanfare([50, 54, 57, 62], 0.14);
      bells([74, 78, 81, 86], 0.079, 0.109, 0.81, 0.424);
      break;
    case 'lose':
      [66, 64, 62, 59].forEach((n, i) => {
        wind(g, t + i * 0.211, n - 12, i === 3 ? 0.77 : 0.235, 0.175, -0.14, 'reed');
        pluck(g, t + i * 0.211, n, 0.65, 0.119, 0.17);
      });
      break;
  }
}

// Schedule on the audio clock, independently of both the frame rate and
// the battle speed. Never replay missed beats after an interrupted frame.
function queue() {
  const g = audio?.track;
  if (!g) return;
  const now = audio.context.currentTime;
  if (g.next < now) g.next = now + 0.012;
  while (g.next < now + 0.27) {
    playStep(g, g.next);
    g.next += g.step;
    g.position++;
  }
}

function stopTrack(now, fade) {
  const g = audio.track;
  if (!g) return;
  clearInterval(g.timer);
  audio.track = null;
  audio.cursor[g.scene] = Math.max(0, g.position - Math.ceil((g.next - now) / g.step) + 1);
  g.bus.gain.setTargetAtTime(0, now, fade);
  const end = now + fade * 5;
  for (const [src, v] of audio.voices) if (v.group === g && v.stop > end) src.stop(end);
}

function refresh() {
  if (!audio) return;
  const { context: ctx, master, score, fx, track, cursor, voices, last } = audio;
  const now = ctx.currentTime;
  const silent = hidden() || ctx.state !== 'running';
  const playing = !silent && music > 0 && (scene === 'home' || scene === 'battle');
  master.gain.setTargetAtTime(silent ? 0 : 0.85, now, 0.009);
  fx.gain.setTargetAtTime(effects, now, 0.016);
  score.gain.setTargetAtTime(music, now, 0.027);
  if (track && (!playing || scene !== track.scene)) {
    stopTrack(now, silent ? 0.006 : scene === 'paused' ? 0.038 : scene === 'result' ? 0.09 : 0.176);
  }
  if (silent) {
    for (const [src, v] of voices) if (v.stop > now + 0.034) src.stop(now + 0.034);
    last.clear();
  }
  if (!playing || audio.track) return;
  const battle = scene === 'battle';
  const g = (audio.track = {
    scene,
    bus: bus(ctx, score, 0),
    step: battle ? 30 / 123 : 20 / 63,
    position: cursor[scene],
    next: now + 0.037,
  });
  g.bus.gain.setTargetAtTime(1, now, battle ? 0.122 : 0.205);
  queue();
  g.timer = setInterval(queue, 84);
}

export async function unlockAudio() {
  if (globalThis.document?.hidden) return false;
  try {
    if (!audio) {
      const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Context) return false;
      const context = new Context();
      try {
        audio = createAudio(context);
      } catch (error) {
        await context.close();
        throw error;
      }
      context.onstatechange = refresh;
      globalThis.document?.addEventListener('visibilitychange', refresh);
      refresh();
    }
    const active = audio;
    if (active.context.state !== 'running') {
      await active.context.resume();
      if (audio === active) refresh();
    }
    return audio === active && active.context.state === 'running';
  } catch {
    return false;
  }
}

export function sound(key, variant) {
  if (!audio || !effects || hidden() || audio.context.state !== 'running') return;
  // Replays may describe these same events by their generic effect type.
  if (Object.hasOwn(heroEffects, key)) {
    variant = heroEffects[key];
    key = 'ultimate';
  } else if (key === 'surge' || key === 'mend') {
    variant = key;
    key = 'cast';
  }
  if (!Object.hasOwn(cooldown, key)) return;
  if (key === 'deploy' && heroKeys.has(variant)) key = 'hero';
  if (key === 'shot' || key === 'hit') {
    if (variant === 'patch') key = 'heal';
    if (variant === 'arc') key = 'arc';
    if (variant === 'glitch') key = 'glitch';
    if (variant === 'atlas' || variant === 'nova' || variant === 'volt') key = 'hit';
    if (variant === 'iris' || variant === 'sage' || variant === 'mortar') key = 'shot';
  }
  // A single harvest can transfer both resources in the same frame.
  const resource = key === 'collect' || key === 'deposit';
  if (resource) variant = ['energy', 'solar', 'battery'].includes(variant) ? 'energy' : 'tokens';
  const gate = resource ? key + variant : key;
  const { last, voices, context } = audio;
  const now = context.currentTime;
  if (now - (last.get(gate) ?? -Infinity) < cooldown[key]) return;
  if (combat.has(key) && (voices.size >= 46 || scene === 'paused' || scene === 'result')) return;
  last.set(gate, now);
  cue(key, variant, now);
}

export function setScene(value) {
  if (value === scene || !['home', 'battle', 'paused', 'result'].includes(value)) return;
  scene = value;
  refresh();
  if (audio && (value === 'result' || value === 'home')) audio.cursor.battle = 0;
}

export function setLevels(musicLevel, effectsLevel) {
  if (Number.isFinite(musicLevel)) music = Math.min(1, Math.max(0, musicLevel));
  if (Number.isFinite(effectsLevel)) effects = Math.min(1, Math.max(0, effectsLevel));
  refresh();
}

export function setMuted(value) {
  muted = Boolean(value);
  refresh();
}

export async function disposeAudio() {
  if (!audio) return;
  const { context, master, track } = audio;
  audio = null;
  globalThis.document?.removeEventListener('visibilitychange', refresh);
  context.onstatechange = null;
  if (track) clearInterval(track.timer);
  master.disconnect();
  if (context.state !== 'closed') await context.close();
}
