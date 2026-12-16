import { apiPath } from '../../api';
import { parseMap, readMap } from './map';
import { addVideo, hasVideo, maxVideoBytes, measureVideo } from './videos';

// Loaded by the owner only after a submitted task has finished. Validate the
// small map first and store the pair together, under a stable per-request key.
export async function importSong(thread: string, key: string) {
  // A second owner window restored during the turn may see the same receipt.
  // Serialize the transfer across tabs when supported. IDB.add is still atomic.
  const read = () => readSong(thread, key);
  return await (navigator.locks?.request('hive-rhythm-' + key, read) ?? read());
}

async function readSong(thread: string, key: string) {
  if (await hasVideo(key)) return 'saved';
  const url = apiPath('/api/rhythm-import/' + thread + '/' + key + '/');
  const chart = await fetch(url + 'map', { signal: AbortSignal.timeout(15000) });
  // The agent may still need clarification or permission before writing files.
  if (chart.status === 404) return 'waiting';
  if (!chart.ok) throw Error('Check the map file in the import folder.');
  const map = await readMap(await chart.blob());
  const video = await fetch(url + 'video', { signal: AbortSignal.timeout(120000) });
  if (!video.ok) throw Error('Check the video file in the import folder.');
  const file = await video.blob();
  if (!file.size || file.size > maxVideoBytes) throw Error('Use a video up to 250 MiB.');
  const media = document.createElement('video');
  const src = URL.createObjectURL(file);
  let seconds: number;
  try {
    media.preload = 'metadata';
    media.src = src;
    seconds = await measureVideo(media);
    parseMap(map, seconds);
  } finally {
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(src);
  }
  const title = map.title ?? 'Rooftop mix';
  try {
    await addVideo({ id: 'video', key, title, bpm: map.bpm, first: 0, seconds, file, map });
  } catch (error) {
    // Another tab may have imported the same pair in the meantime.
    if (error instanceof DOMException && error.name === 'ConstraintError') return 'saved';
    throw Error('Check the space available for My videos.');
  }
  window.dispatchEvent(new Event('hive-rhythm-import'));
  return { title };
}
