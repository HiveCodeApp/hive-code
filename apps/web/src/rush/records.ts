import type { Run } from './course';

export type CourseBest = { seconds: number; coins: number | null; recordedAt?: number };
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const key = (level: number) => 'arcade.roll.v3.best.' + level;

export function readBest(level: number, storage?: Store): CourseBest | undefined {
  try {
    const store = storage ?? localStorage;
    const entry = JSON.parse(store.getItem(key(level)) ?? 'null');
    if (
      Number.isFinite(entry?.seconds) &&
      entry.seconds > 0 &&
      Number.isInteger(entry.coins) &&
      entry.coins >= 0
    ) {
      return {
        seconds: entry.seconds,
        coins: entry.coins,
        recordedAt: Number.isFinite(entry.recordedAt) ? entry.recordedAt : undefined,
      };
    }
    // Earlier versions stored only the elapsed time. Never pair that time
    // with a pickup count from a different attempt.
    const legacy = Number(store.getItem('arcade.roll.v2.best.' + level));
    if (Number.isFinite(legacy) && legacy > 0) return { seconds: legacy, coins: null };
  } catch {
    // A missing, corrupt or inaccessible entry shouldn't block play.
  }
}

export function finishBest(run: Run, storage?: Store) {
  const best = readBest(run.level, storage);
  if (run.phase !== 'finished') return best;
  const seconds = run.elapsed,
    coins = run.taken.size;
  if (best && (best.seconds < seconds || (best.seconds === seconds && (best.coins ?? -1) >= coins)))
    return best;
  const next = { seconds, coins, recordedAt: Date.now() };
  try {
    (storage ?? localStorage).setItem(key(run.level), JSON.stringify(next));
  } catch {
    // The results screen can still show this run.
  }
  return next;
}

export function lapTime(seconds: number) {
  const ms = Math.round(seconds * 1000);
  return (
    Math.floor(ms / 60000) +
    ':' +
    String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}
