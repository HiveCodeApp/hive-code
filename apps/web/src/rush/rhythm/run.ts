import { beat, chart, duration, songs, trackKey, type Lane, type Level, type Track } from './songs.ts';

export const windowSeconds = 0.17;
export type Rating = 'Perfect' | 'Great' | 'Good' | 'Miss';
type Note = { time: number; lane: Lane; rating?: Rating; judgedAt?: number };
type Feedback = { rating: Rating | 'Offbeat'; lane: Lane; time: number; offset?: number };

export const recordKey = (song: Track, level: Level) => 'arcade.rhythm.v1.' + trackKey(song) + '.' + level;
export function bestScore(song: Track, level: Level) {
  try {
    const value = Number(localStorage.getItem(recordKey(song, level)));
    if (Number.isSafeInteger(value) && value > 0 && value <= chart(song, level).length * 1000) return value;
  } catch {
    // Storage is optional in a private window.
  }
  return 0;
}

// Times are seconds from the first downbeat. A session survives docking, but
// its clock, animation frames and audio belong to the mounted player only.
export class RhythmRun {
  phase: 'menu' | 'playing' | 'paused' | 'results' = 'menu';
  song: Track = songs[0];
  level: Level = 'Normal';
  notes: Note[] = [];
  time = 0;
  readyAt = 0;
  first = 0;
  score = 0;
  combo = 0;
  longest = 0;
  offbeat = 0;
  counts = { Perfect: 0, Great: 0, Good: 0, Miss: 0 };
  feedback?: Feedback;
  record = false;
  best = bestScore(this.song, this.level);

  select(song: Track, level: Level) {
    this.phase = 'menu';
    this.song = song;
    this.level = level;
    this.best = bestScore(song, level);
  }

  start() {
    this.notes = chart(this.song, this.level);
    this.time = -4 * beat(this.song);
    this.phase = 'playing';
    this.readyAt = this.first = this.score = this.combo = this.longest = this.offbeat = 0;
    this.counts = { Perfect: 0, Great: 0, Good: 0, Miss: 0 };
    this.feedback = undefined;
    this.record = false;
  }

  pause() {
    if (this.phase === 'playing') this.phase = 'paused';
  }

  resume() {
    if (this.phase !== 'paused') return;
    const pulse = beat(this.song);
    // Rehear the preceding beats without bringing judged notes back. Repeated
    // pauses in the count-in must never take us farther back into the song.
    this.readyAt = Math.max(this.readyAt, Math.floor(this.time / pulse) * pulse);
    this.time = this.readyAt === 0 && this.time < 0 ? -4 * pulse : this.readyAt - 2 * pulse;
    this.feedback = undefined;
    this.phase = 'playing';
  }

  get accuracy() {
    return this.notes.length ? Math.round((100 * this.score) / (this.notes.length * 1000)) : 0;
  }

  get grade() {
    const value = this.accuracy;
    return value >= 95 ? 'S' : value >= 85 ? 'A' : value >= 70 ? 'B' : value >= 55 ? 'C' : 'D';
  }

  private judge(note: Note, rating: Rating) {
    this.counts[rating]++;
    note.rating = rating;
    note.judgedAt = this.time;
    this.feedback = { rating, lane: note.lane, time: this.time, offset: this.time - note.time };
    this.combo = rating === 'Miss' ? 0 : this.combo + 1;
    this.longest = Math.max(this.longest, this.combo);
    this.score += { Perfect: 1000, Great: 750, Good: 500, Miss: 0 }[rating];
    while (this.notes[this.first]?.rating) this.first++;
  }

  advance(seconds: number) {
    if (this.phase !== 'playing') return;
    this.time = Math.min(duration(this.song), Math.max(this.time, seconds));
    while (this.notes[this.first]?.time + windowSeconds < this.time)
      this.judge(this.notes[this.first], 'Miss');
    if (this.time < duration(this.song)) return;
    this.phase = 'results';
    if (this.score > this.best) {
      this.record = true;
      this.best = this.score;
      try {
        localStorage.setItem(recordKey(this.song, this.level), String(this.score));
      } catch {
        // A blocked write doesn't prevent seeing the result or playing again.
      }
    }
  }

  hit(lane: Lane, seconds: number) {
    this.advance(seconds);
    if (this.phase !== 'playing' || this.time < this.readyAt - windowSeconds) return;
    let candidate: Note | undefined;
    for (let i = this.first; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.time > this.time + windowSeconds) break;
      if (note.lane !== lane || note.rating) continue;
      if (!candidate || Math.abs(this.time - note.time) < Math.abs(this.time - candidate.time))
        candidate = note;
    }
    if (candidate) {
      const error = Math.abs(this.time - candidate.time);
      this.judge(candidate, error <= 0.06 ? 'Perfect' : error <= 0.11 ? 'Great' : 'Good');
      return;
    }
    if (this.time < this.readyAt || this.first === this.notes.length) return;
    // A slightly late attempt is already a miss. Don't charge it twice.
    const prior = this.notes[this.first - 1];
    if (prior?.rating === 'Miss' && prior.lane === lane && this.time - prior.time < 0.29) return;
    this.feedback = { rating: 'Offbeat', lane, time: this.time };
    this.combo = 0;
    this.offbeat++;
    this.score = Math.max(0, this.score - 250);
  }
}
