import { useLayoutEffect, type RefObject } from 'react';
import { maxVideoBytes } from '../../../../../packages/contracts/src/rhythm.ts';
import { levels, type VideoSong } from './songs.ts';
import { recordKey } from './run.ts';
import { estimateTempo } from './tempo.ts';
import { parseMap } from './map.ts';

export { maxVideoBytes };
export const validDuration = (s: number) => s >= 5 && s <= 600;
export const validTempo = (bpm: number, first: number, seconds: number) =>
  bpm >= 60 && bpm <= 200 && first >= 0 && first <= seconds - 1;

// The library lives in this profile. Only an explicitly requested agent
// import reads files from the local service. The library is never uploaded.
function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('hive-rooftop-rhythm', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('videos', { keyPath: 'key' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('videos', mode);
        const request = run(tx.objectStore('videos'));
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve(request.result);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export async function savedVideos(): Promise<VideoSong[]> {
  const entries = await transaction('readonly', (store) => store.getAll());
  function validMap(video: VideoSong) {
    try {
      return !video.map || parseMap(video.map, video.seconds).bpm === video.bpm;
    } catch {
      return false;
    }
  }
  return entries.filter(
    (v) =>
      v?.id === 'video' &&
      typeof v.key === 'string' &&
      /^[a-f0-9-]{36}$/.test(v.key) &&
      typeof v.title === 'string' &&
      v.title.length <= 100 &&
      v.file instanceof Blob &&
      v.file.size > 0 &&
      v.file.size <= maxVideoBytes &&
      Number.isFinite(v.seconds) &&
      validDuration(v.seconds) &&
      Number.isFinite(v.bpm) &&
      Number.isFinite(v.first) &&
      validTempo(v.bpm, v.first, v.seconds) &&
      validMap(v),
  );
}

export const saveVideo = (video: VideoSong) => transaction('readwrite', (store) => store.put(video));
export const addVideo = (video: VideoSong) => transaction('readwrite', (store) => store.add(video));
export const hasVideo = (key: string) => transaction('readonly', (store) => store.getKey(key));
export async function removeVideo(video: VideoSong) {
  await transaction('readwrite', (store) => store.delete(video.key));
  resetScores(video);
}
export function resetScores(video: VideoSong) {
  try {
    for (const level of levels) localStorage.removeItem(recordKey(video, level));
  } catch {
    // A disabled localStorage must not prevent removing a stored file.
  }
}

export function useVideoSource(ref: RefObject<HTMLVideoElement | null>, file?: Blob) {
  useLayoutEffect(() => {
    const media = ref.current;
    if (!media || !file) return;
    const url = URL.createObjectURL(file);
    media.src = url;
    return () => {
      media.pause();
      media.removeAttribute('src');
      media.load();
      URL.revokeObjectURL(url);
    };
  }, [ref, file]);
}

export async function measureVideo(media: HTMLVideoElement) {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(), 15000);
  function waitFor(event: 'loadedmetadata' | 'seeked') {
    return new Promise<void>((resolve, reject) => {
      const fail = () => reject(Error('Couldn’t read this video. Try another MP4 or WebM.'));
      signal.addEventListener('abort', fail, { once: true });
      media.addEventListener('error', fail, { signal, once: true });
      media.addEventListener(event, () => resolve(), { once: true, signal });
    });
  }
  try {
    if (media.readyState < 1) await waitFor('loadedmetadata');
    if (media.duration === Infinity) {
      // Some WebM recordings omit the duration. Force a seek to the end
      // so the decoder measures the final timestamp.
      const seeked = waitFor('seeked');
      media.currentTime = 1e6;
      await seeked;
      media.currentTime = 0;
    }
    if (!media.videoWidth || !validDuration(media.duration))
      throw Error('Use a playable video between 5 seconds and 10 minutes.');
    return media.duration;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function analyze(file: Blob) {
  // Downsample before measuring transients. If this browser only supports
  // playing the container, a manual tempo is still usable.
  const context = new OfflineAudioContext(1, 1, 11025);
  const audio = await context.decodeAudioData(await file.arrayBuffer());
  return estimateTempo(audio.getChannelData(0), audio.sampleRate);
}
