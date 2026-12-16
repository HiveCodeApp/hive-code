import { maxMapBytes } from '../../../../../packages/contracts/src/rhythm.ts';

export type MapNote = [ms: number, direction: 'L' | 'D' | 'U' | 'R', level: 1 | 2 | 3, holdMs?: number];
export type RhythmMap = { format: 'hive-rhythm-v1'; title?: string; bpm: number; notes: MapNote[] };

// An agent supplies data only. Check the actual file duration again after
// decoding, and revalidate stored maps before the player can use them.
export function parseMap(value: unknown, seconds = 600): RhythmMap {
  const map = value as Partial<RhythmMap> | null;
  if (
    !map ||
    map.format !== 'hive-rhythm-v1' ||
    Object.keys(map).length !== (map.title === undefined ? 3 : 4) ||
    typeof map.bpm !== 'number' ||
    !(map.bpm >= 60 && map.bpm <= 200) ||
    !Array.isArray(map.notes) ||
    !map.notes.length ||
    map.notes.length > 4096
  )
    throw Error('Use a hive-rhythm-v1 map with 60–200 BPM and up to 4,096 steps.');
  if (
    map.title !== undefined &&
    (typeof map.title !== 'string' ||
      !map.title.trim() ||
      map.title.length > 100 ||
      /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(map.title))
  )
    throw Error('Use a one-line song title up to 100 characters.');
  let last = -150;
  const ends = new Map<string, number>();
  let easy = 0;
  for (const [index, note] of map.notes.entries()) {
    if (
      !Array.isArray(note) ||
      (note.length !== 3 && note.length !== 4) ||
      !Number.isSafeInteger(note[0]) ||
      note[0] < 0 ||
      typeof note[1] !== 'string' ||
      !/^[LDUR]$/.test(note[1]) ||
      ![1, 2, 3].includes(note[2])
    )
      throw Error(
        'Check step ' + (index + 1) + '. Use [ms, direction, level] with an optional hold duration.',
      );
    if (note.length === 4 && (!Number.isSafeInteger(note[3]) || (note[3] ?? 0) < 300))
      throw Error('Check step ' + (index + 1) + '. Hold for at least 300 whole milliseconds.');
    if (note[0] !== last && note[0] - last < 150)
      throw Error('Check step ' + (index + 1) + '. Leave 150 ms between distinct start times.');
    if (note[0] - (ends.get(note[1]) ?? -150) < 150)
      throw Error('Check step ' + (index + 1) + '. Leave 150 ms before reusing an arrow.');
    const end = note[0] + (note[3] ?? 0);
    if (end > Math.round(seconds * 1000) - 250)
      throw Error('The map runs past the video. Leave 250 ms after the last step.');
    ends.set(note[1], end);
    if (note[2] === 1) easy++;
    last = note[0];
  }
  if (easy < 2) throw Error('Include at least two level 1 steps for Easy.');
  return {
    format: map.format,
    ...(map.title && { title: map.title.trim() }),
    bpm: map.bpm,
    notes: map.notes,
  };
}

export async function readMap(file: Blob, seconds?: number) {
  if (!file.size || file.size > maxMapBytes) throw Error('Choose a JSON map up to 256 KiB.');
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw Error('Couldn’t read that map. Choose a valid JSON file.');
  }
  return parseMap(data, seconds);
}
