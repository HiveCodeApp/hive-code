import { renderSong } from './music.ts';
import { songs } from './songs.ts';

self.onmessage = ({ data }) => {
  const song = songs.find((track) => track.id === data);
  if (!song) return;
  const samples = renderSong(song);
  self.postMessage(samples, { transfer: [samples.buffer] });
};
