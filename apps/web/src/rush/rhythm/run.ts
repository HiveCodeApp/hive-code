import {
  beat,
  chart,
  duration,
  songs,
  trackKey,
  type Lane,
  type Level,
  type Step,
  type Track,
} from './songs.ts';

export const windowSeconds = 0.17;
// Keep inclusive millisecond boundaries stable after subtracting song times.
const epsilon = 1e-9;
export type Rating = 'Perfect' | 'Great' | 'Good' | 'Miss';
type Note = Step & { rating?: Rating; judgedAt?: number };
type Hold = { note: Note; end: number; rating: Rating; pressed: boolean; resuming?: boolean };
type Feedback = {
  rating: Rating | 'Offbeat' | 'Held' | 'Dropped';
  lane: Lane;
  time: number;
  offset?: number;
  tail?: number;
};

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
  holds = new Map<Lane, Hold>();
  flashes: Feedback[] = [];
  get feedback() {
    return this.flashes.at(-1);
  }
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
    this.holds.clear();
    this.flashes.length = 0;
    this.record = false;
  }

  pause() {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    for (const hold of this.holds.values()) {
      hold.pressed = false;
      hold.resuming = true;
    }
  }

  resume() {
    if (this.phase !== 'paused') return;
    const pulse = beat(this.song);
    // Rehear the preceding beats without bringing judged notes back. Repeated
    // pauses in the count-in must never take us farther back into the song.
    const checkpoint = this.holds.size ? this.time : Math.floor(this.time / pulse) * pulse;
    this.readyAt = Math.max(this.readyAt, checkpoint);
    this.time = this.readyAt === 0 && this.time < 0 ? -4 * pulse : this.readyAt - 2 * pulse;
    this.flashes.length = 0;
    this.phase = 'playing';
  }

  get accuracy() {
    return this.notes.length ? Math.round((100 * this.score) / (this.notes.length * 1000)) : 0;
  }

  get grade() {
    const value = this.accuracy;
    return value >= 95 ? 'S' : value >= 85 ? 'A' : value >= 70 ? 'B' : value >= 55 ? 'C' : 'D';
  }

  private scoreNote(note: Note, rating: Rating) {
    this.counts[rating]++;
    note.rating = rating;
    this.combo = rating === 'Miss' ? 0 : this.combo + 1;
    this.longest = Math.max(this.longest, this.combo);
    this.score += { Perfect: 1000, Great: 750, Good: 500, Miss: 0 }[rating];
  }

  private judge(note: Note, rating: Rating, time: number) {
    note.judgedAt = time;
    this.flashes.push({ rating, lane: note.lane, time, offset: time - note.time, tail: note.end });
    // The head fixes the timing grade. Only a completed ribbon earns it.
    if (note.end !== undefined && rating !== 'Miss')
      this.holds.set(note.lane, { note, end: note.end, rating, pressed: true });
    else this.scoreNote(note, rating);
    while (this.notes[this.first]?.judgedAt !== undefined) this.first++;
  }

  private finish(hold: Hold, success: boolean, time: number) {
    const { lane } = hold.note;
    this.holds.delete(lane);
    this.scoreNote(hold.note, success ? hold.rating : 'Miss');
    this.flashes.push({ lane, time, rating: success ? 'Held' : 'Dropped', tail: hold.end });
  }

  advance(seconds: number) {
    if (this.phase !== 'playing') return;
    this.time = Math.min(duration(this.song), Math.max(this.time, seconds));
    // Resolve tails and missed heads in song order, even if a frame covers
    // both. An accepted hold never blocks another lane's judgement window.
    for (;;) {
      const next = this.notes[this.first];
      let at = next ? next.time + windowSeconds : Infinity;
      let due: Hold | undefined;
      for (const hold of this.holds.values()) {
        const end = hold.pressed ? hold.end : this.readyAt;
        if (end <= at) {
          at = end;
          due = hold;
        }
      }
      if (due?.pressed ? at > this.time + epsilon : at >= this.time - epsilon) break;
      if (due) this.finish(due, due.pressed, at);
      else this.judge(next, 'Miss', at);
    }
    while (this.flashes.length && this.flashes[0].time < this.time - 0.62) this.flashes.shift();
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
    if (this.phase !== 'playing') return;
    const hold = this.holds.get(lane);
    if (hold) {
      hold.pressed = true;
      return;
    }
    if (this.time < this.readyAt - windowSeconds - epsilon) return;
    let candidate: Note | undefined;
    for (let i = this.first; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.time > this.time + windowSeconds + epsilon) break;
      if (note.lane !== lane || note.judgedAt !== undefined) continue;
      if (!candidate || Math.abs(this.time - note.time) < Math.abs(this.time - candidate.time))
        candidate = note;
    }
    if (candidate) {
      const error = Math.abs(this.time - candidate.time);
      this.judge(
        candidate,
        error <= 0.06 + epsilon ? 'Perfect' : error <= 0.11 + epsilon ? 'Great' : 'Good',
        this.time,
      );
      return;
    }
    if (this.time < this.readyAt || this.first === this.notes.length) return;
    // A slightly late attempt is already a miss. Don't charge it twice.
    if (this.flashes.some((f) => f.rating === 'Miss' && f.lane === lane && this.time - f.time < 0.12)) return;
    this.flashes.push({ rating: 'Offbeat', lane, time: this.time });
    this.combo = 0;
    this.offbeat++;
    this.score = Math.max(0, this.score - 250);
  }

  release(lane: Lane, seconds: number) {
    this.advance(seconds);
    const hold = this.holds.get(lane);
    if (!hold || this.phase !== 'playing') return;
    if (hold.resuming && this.time < this.readyAt) hold.pressed = false;
    else this.finish(hold, false, this.time);
  }
}
