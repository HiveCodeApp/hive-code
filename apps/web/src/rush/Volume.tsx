import { useState, useRef } from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import type { ArcadeSound } from './sound';

export function Volume({
  sound,
  quiet = false,
  onChange,
}: {
  sound: ArcadeSound;
  quiet?: boolean;
  onChange?: () => void;
}) {
  const [volume, show] = useState(sound.volume);
  const lastPreview = useRef(-Infinity);
  const label = volume ? 'Mute game sound' : 'Unmute game sound';
  const Icon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;
  function adjust(value: number) {
    sound.setVolume(value);
    show(value);
    onChange?.();
    const now = performance.now();
    if (value && !quiet && now - lastPreview.current > 180) {
      sound.cue('preview');
      lastPreview.current = now;
    }
  }
  return (
    <div className="rush-volume">
      <button data-tip={label} aria-label={label} onClick={() => adjust(volume ? 0 : sound.previous)}>
        <Icon size={16} />
      </button>
      <input
        aria-label="Game volume"
        type="range"
        min="0"
        max="100"
        step="1"
        value={volume}
        aria-valuetext={volume + '%'}
        onChange={(event) => adjust(event.currentTarget.valueAsNumber)}
      />
      <span aria-hidden>{volume}%</span>
    </div>
  );
}
