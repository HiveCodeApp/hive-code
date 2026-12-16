export type MapNote = [number, 'L' | 'D' | 'U' | 'R', 1 | 2 | 3];
export type RhythmMap = { format: 'hive-rhythm-v1'; bpm: number; notes: MapNote[] };

// An agent supplies data only. Check the actual file duration again after
// decoding, and revalidate stored maps before the player can use them.
export function parseMap(value: unknown, seconds = 600): RhythmMap {
  const map = value as Partial<RhythmMap> | null;
  if (
    !map ||
    map.format !== 'hive-rhythm-v1' ||
    Object.keys(map).length !== 3 ||
    typeof map.bpm !== 'number' ||
    !(map.bpm >= 60 && map.bpm <= 200) ||
    !Array.isArray(map.notes) ||
    !map.notes.length ||
    map.notes.length > 4096
  )
    throw Error('Use a hive-rhythm-v1 map with 60–200 BPM and up to 4,096 steps.');
  let last = -150;
  let easy = 0;
  for (const [index, note] of map.notes.entries()) {
    if (
      !Array.isArray(note) ||
      note.length !== 3 ||
      !Number.isSafeInteger(note[0]) ||
      note[0] - last < 150 ||
      typeof note[1] !== 'string' ||
      !/^[LDUR]$/.test(note[1]) ||
      ![1, 2, 3].includes(note[2])
    )
      throw Error('Check step ' + (index + 1) + '. Use [ms, direction, level] at least 150 ms apart.');
    if (note[0] > Math.round(seconds * 1000) - 250)
      throw Error('The map runs past the video. Leave 250 ms after the last step.');
    if (note[2] === 1) easy++;
    last = note[0];
  }
  if (easy < 2) throw Error('Include at least two level 1 steps for Easy.');
  return { format: map.format, bpm: map.bpm, notes: map.notes };
}

export async function readMap(file: File, seconds?: number) {
  if (!file.size || file.size > 256 * 1024) throw Error('Choose a JSON map up to 256 KiB.');
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw Error('Couldn’t read that map. Choose a valid JSON file.');
  }
  return parseMap(data, seconds);
}
