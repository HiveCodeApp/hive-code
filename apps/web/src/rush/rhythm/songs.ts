import type { RhythmMap } from './map.ts';

export const directions = ['Left', 'Down', 'Up', 'Right'] as const;
export const levels = ['Easy', 'Normal', 'Hard'] as const;
export type Level = (typeof levels)[number];
export type Lane = 0 | 1 | 2 | 3;
export type Step = { time: number; lane: Lane; end?: number };

export type VideoSong = {
  id: 'video';
  key: string;
  title: string;
  bpm: number;
  first: number;
  seconds: number;
  file: Blob;
  map?: RhythmMap;
};
export type Track = Song | VideoSong;

export type Song = {
  id: 'peach' | 'night' | 'star';
  title: string;
  genre: string;
  bpm: number;
  sections: string;
  chords: number[][];
  // Eight eighth-note slots per bar. Capitals are the lead, lowercase
  // adds percussion steps on Hard. Each pitch is a MIDI note on the lead.
  phrases: [string, number[]][];
};

export const songs: Song[] = [
  {
    id: 'peach',
    title: 'Peach Soda',
    genre: 'Funk',
    bpm: 96,
    sections: 'ABCB',
    chords: [
      [41, 57, 60, 64],
      [40, 55, 59, 62],
      [38, 53, 57, 60],
      [36, 52, 55, 59],
    ],
    phrases: [
      ['L.DuR.l.', [69, 72, 76]],
      ['D.uLR.d.', [74, 71, 67]],
      ['U.r.D.Ld', [65, 69, 72]],
      ['R.DlU.rL', [71, 67, 64, 67]],
      ['L.dUR.lD', [69, 72, 76, 79]],
      ['U.rDL.uR', [76, 74, 71, 67]],
      ['D.LuR.dU', [69, 72, 74, 77]],
      ['R.uLD.rL', [76, 72, 67, 64]],
    ],
  },
  {
    id: 'night',
    title: 'Night Bus',
    genre: 'House',
    bpm: 120,
    sections: 'AABCBF',
    chords: [
      [37, 56, 59, 64],
      [33, 52, 56, 61],
      [40, 56, 59, 64],
      [35, 54, 59, 63],
    ],
    phrases: [
      ['D.l.UdR.', [68, 71, 76]],
      ['U.RlD.r.', [73, 71, 68]],
      ['L.d.RuD.', [64, 68, 71]],
      ['R.UdL.uD', [66, 71, 75, 71]],
      ['LuRdL.Ur', [76, 71, 68, 71]],
      ['D.RuLrU.', [73, 76, 80, 76]],
      ['RdLuR.Dl', [76, 71, 68, 64]],
      ['U.lDRuLd', [66, 71, 75, 78]],
    ],
  },
  {
    id: 'star',
    title: 'Star Chaser',
    genre: 'Breakbeat',
    bpm: 148,
    sections: 'ABACBF',
    chords: [
      [38, 57, 60, 65],
      [34, 53, 57, 62],
      [41, 57, 60, 64],
      [36, 55, 60, 64],
    ],
    phrases: [
      ['U.RdL.uD', [74, 77, 81, 74]],
      ['L.dUR.Lu', [70, 74, 77, 81]],
      ['RdL.UrD.', [81, 79, 77, 72]],
      ['D.uRL.dU', [76, 74, 72, 67]],
      ['LrUdRuLd', [74, 81, 77, 74]],
      ['D.UlRdUL', [70, 74, 77, 81, 82]],
      ['RduLDlUr', [81, 77, 72, 69]],
      ['UlRdLUdR', [72, 76, 79, 84, 79]],
    ],
  },
];

export const beat = (song: Track) => 60 / song.bpm;
export const duration = (song: Track) =>
  song.id === 'video' ? song.seconds : song.sections.length * 16 * beat(song);
export const trackKey = (song: Track) => (song.id === 'video' ? song.key : song.id);

export function clock(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

export function bars(song: Song) {
  return Array.from({ length: song.sections.length * 4 }, (_, bar) => {
    const section = song.sections[Math.floor(bar / 4)];
    const chorus = section === 'B' || section === 'F';
    const last = bar === song.sections.length * 4 - 1;
    const [pattern, melody] = song.phrases[(chorus ? 4 : 0) + (bar % 4)];
    const chord = song.chords[last ? 0 : bar % 4];
    const drop = section === 'C';
    // Cut to half time on the bridge, then resolve to the tonic.
    const steps = last ? 'L.DuU...' : drop ? 'U.l.R.d.' : pattern;
    const lead = last ? [melody[0], chord[1] + 12, chord[0] + 36] : drop ? [melody[0], melody[2]] : melody;
    // Sustain the downbeat in the second half of each two-bar phrase.
    // Leave an eighth note free before a repeat of the same arrow.
    const repeat = steps.toUpperCase().indexOf(steps[0], 1);
    const sustain =
      last || (!drop && bar % 2 === 0) ? 0 : Math.min(drop ? 3 : 2.5, repeat < 0 ? 4 : (repeat - 1) / 2);
    return { chord, steps, lead, chorus, drop, last, bar, sustain };
  });
}

export function chart(song: Track, level: Level) {
  const notes: Step[] = [];
  if (song.id === 'video') {
    if (song.map) {
      const difficulty = levels.indexOf(level) + 1;
      for (const [ms, direction, minimum, hold] of song.map.notes) {
        if (minimum > difficulty) continue;
        const note: Step = { time: ms / 1000, lane: 'LDUR'.indexOf(direction) as Lane };
        if (hold) note.end = (ms + hold) / 1000;
        notes.push(note);
      }
      return notes;
    }
    // Follow the calibrated beat grid for the entire file. Rotate and mirror
    // phrases every four bars so a longer video doesn't repeat one sequence.
    const patterns = ['LdUrDlRu', 'DuRlUdLr', 'RlDuLrUd', 'UrLdRuDl'];
    const stride = level === 'Easy' ? 4 : level === 'Normal' ? 2 : 1;
    for (let i = 0; ; i += stride) {
      const time = song.first + (i / 2) * beat(song);
      if (time > song.seconds - 0.3) break;
      const bar = Math.floor(i / 8);
      const index = 'LDUR'.indexOf(patterns[bar % 4][i % 8].toUpperCase());
      const lane = (Math.floor(bar / 4) % 2 ? 3 - index : index) as Lane;
      const note: Step = { time, lane };
      const end = time + (level === 'Easy' ? 1 : 1.5) * beat(song);
      if (i % 16 === 8 && end <= song.seconds - 0.3) note.end = end;
      notes.push(note);
    }
    return notes;
  }
  for (const { steps, bar, sustain } of bars(song)) {
    for (const [i, step] of [...steps].entries()) {
      if (step === '.' || (level === 'Easy' && i % 4) || (level === 'Normal' && step !== step.toUpperCase()))
        continue;
      const lane = 'LDUR'.indexOf(step.toUpperCase()) as Lane;
      const note: Step = { time: (4 * bar + i / 2) * beat(song), lane };
      if (i === 0 && sustain) note.end = note.time + (level === 'Easy' ? 1 : sustain) * beat(song);
      notes.push(note);
    }
  }
  return notes;
}
