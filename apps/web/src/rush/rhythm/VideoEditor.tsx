import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Hand, ListMusic, Trash2 } from 'lucide-react';
import { RuntimeText } from '../../RuntimeCheck';
import { levels, type VideoSong } from './songs.ts';
import {
  analyze,
  removeVideo,
  resetScores,
  saveVideo,
  useVideoSource,
  validDuration,
  validTempo,
} from './videos';
import { tapTempo } from './tempo';
import { parseMap, readMap } from './map';

export function VideoEditor({
  song,
  existing,
  active,
  volume,
  close,
}: {
  song: VideoSong;
  existing: boolean;
  active: boolean;
  volume: number;
  close: (value?: VideoSong | null) => void;
}) {
  const preview = useRef<HTMLVideoElement>(null);
  const mapFile = useRef<HTMLInputElement>(null);
  const [map, setMap] = useState(song.map);
  const taps = useRef<number[]>([]);
  const [seconds, setSeconds] = useState(song.seconds);
  const [bpm, setBpm] = useState(String(song.bpm));
  const [first, setFirst] = useState(String(song.first));
  const [tip, setTip] = useState(
    existing ? 'Play the video and tap along to adjust the beat.' : 'Reading video…',
  );
  const [busy, setBusy] = useState(!existing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const current = useRef(true);
  const valid = bpm !== '' && first !== '' && validDuration(seconds) && validTempo(+bpm, +first, seconds);
  const adjusted = existing && (song.first !== +first || song.bpm !== +bpm || map !== song.map);
  useVideoSource(preview, song.file);

  useLayoutEffect(() => {
    const media = preview.current!;
    media.volume = volume / 100;
    media.muted = !volume;
    const quiet = () => media.pause();
    const hidden = () => {
      if (document.hidden) quiet();
    };
    window.addEventListener('blur', quiet);
    document.addEventListener('visibilitychange', hidden);
    current.current = true;
    return () => {
      current.current = false;
      window.removeEventListener('blur', quiet);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [volume]);
  useLayoutEffect(() => {
    if (!active) preview.current?.pause();
  }, [active]);

  async function read(measured = false) {
    const media = preview.current!;
    if (!measured && media.duration === Infinity) {
      // Some local WebM files omit duration metadata. Seeking to the end
      // lets the decoder measure the final timestamp.
      media.addEventListener(
        'seeked',
        () => {
          if (!current.current) return;
          media.currentTime = 0;
          void read(true);
        },
        { once: true },
      );
      media.currentTime = 1e6;
      return;
    }
    if (!media.videoWidth || !validDuration(media.duration)) {
      setError('Use a playable video between 5 seconds and 10 minutes.');
      return;
    }
    setSeconds(media.duration);
    if (song.map) {
      try {
        const map = parseMap(song.map, media.duration);
        setTip('Timed map · ' + map.notes.length + ' steps across three levels');
        setBusy(false);
      } catch (error) {
        setError((error as Error).message);
      }
      return;
    }
    if (existing) return;
    setTip('Finding the beat on this device…');
    const estimate = await analyze(song.file).catch(() => undefined);
    if (!current.current) return;
    if (estimate) {
      setBpm(String(estimate.bpm));
      setFirst(String(estimate.first));
    }
    setBusy(false);
    setTip(
      estimate
        ? 'Estimated beat. Play and tap along to fine-tune it.'
        : 'Set the tempo or play and tap at least 3 beats.',
    );
  }

  function tap() {
    const media = preview.current!;
    if (media.paused) {
      setTip('Play the video first, then tap along with the beat.');
      return;
    }
    const t = media.currentTime;
    const gap = t - taps.current.at(-1)!;
    if (gap > 1.1 || gap < 0) taps.current = [];
    taps.current = [...taps.current.slice(-11), t];
    const tempo = tapTempo(taps.current);
    if (tempo) {
      setBpm(String(tempo.bpm));
      setFirst(String(tempo.first));
    }
    setTip(
      tempo ? 'Beat set from ' + taps.current.length + ' taps.' : 'Keep tapping in time with the music.',
    );
  }

  async function loadMap(file: File) {
    setBusy(true);
    setError('');
    try {
      const next = await readMap(file, seconds);
      if (!current.current) return;
      setMap(JSON.stringify(next) === JSON.stringify(song.map) ? song.map : next);
      setBpm(String(next.bpm));
      setFirst('0');
    } catch (error) {
      if (current.current) setError((error as Error).message);
    } finally {
      if (current.current) setBusy(false);
    }
  }

  async function save() {
    if (saving) return;
    preview.current?.pause();
    setSaving(true);
    setError('');
    try {
      if (confirm) {
        await removeVideo(song);
        close(null);
      } else {
        const track = { ...song, bpm: +bpm, first: +first, seconds, map };
        await saveVideo(track);
        if (adjusted) resetScores(song);
        close(track);
      }
    } catch {
      setSaving(false);
      setError(
        confirm
          ? 'Couldn’t remove this copy.'
          : 'Couldn’t save. Check browser storage or try a smaller video.',
      );
    }
  }

  return (
    <div className="rr-editor">
      <div className="rr-editor-top">
        <button aria-label="Back to videos" disabled={saving} onClick={() => close()}>
          <ArrowLeft size={18} />
        </button>
        <strong title={song.title}>{song.title}</strong>
        {existing && (
          <>
            <input
              type="file"
              hidden
              ref={mapFile}
              accept=".json"
              aria-label="Rhythm map file"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file) void loadMap(file);
                e.currentTarget.value = '';
              }}
            />
            <button
              className="rr-load-map"
              disabled={busy || saving || confirm}
              aria-label={map ? 'Replace rhythm map' : 'Add rhythm map'}
              onClick={() => mapFile.current?.click()}
            >
              <ListMusic size={16} />
              Load map
            </button>
          </>
        )}
        {existing && (
          <button
            aria-label="Remove video"
            disabled={saving}
            aria-pressed={confirm}
            onClick={() => {
              setError('');
              setConfirm(!confirm);
            }}
          >
            <Trash2 size={17} />
          </button>
        )}
      </div>
      <video
        ref={preview}
        playsInline
        preload="metadata"
        controls
        controlsList="nodownload"
        disablePictureInPicture
        aria-label="Video preview"
        onLoadedMetadata={() => void read()}
        onSeeked={() => {
          taps.current = [];
        }}
        onError={() => setError('Can’t play this file. Try a different MP4 or WebM.')}
      />
      <div className="rr-calibration">
        <div className="rr-map-summary" data-open={!!map} inert={!map}>
          {map && (
            <>
              <strong>
                <RuntimeText text={map.bpm + ' BPM'} />
              </strong>
              {levels.map((name, index) => (
                <RuntimeText
                  key={name}
                  text={name + ' ' + map.notes.filter((n) => n[2] <= index + 1).length}
                />
              ))}
            </>
          )}
        </div>
        <div className="rr-timing" data-open={!map} inert={!!map}>
          <label>
            Tempo (BPM)
            <input
              type="number"
              min="60"
              max="200"
              step=".01"
              value={bpm}
              disabled={busy || saving || confirm}
              onChange={(e) => setBpm(e.target.value)}
            />
          </label>
          <label>
            First beat (s)
            <input
              type="number"
              min="0"
              max={Math.max(0, seconds - 1)}
              step=".001"
              value={first}
              disabled={busy || saving || confirm}
              onChange={(e) => setFirst(e.target.value)}
            />
          </label>
          <button onClick={tap} disabled={busy || saving || confirm}>
            <Hand size={15} />
            Tap
          </button>
        </div>
      </div>
      <div className="rr-caption" aria-live="polite" data-error={!!error}>
        <RuntimeText
          text={
            error ||
            (confirm
              ? 'Remove this copy and its scores? Your original file stays on disk.'
              : !busy && !valid
                ? 'Use 60–200 BPM and a first beat at least 1 second before the end.'
                : adjusted
                  ? 'Saving new timing resets this video’s scores.'
                  : tip)
          }
        />
      </div>
      <button
        className="rr-primary"
        disabled={saving || (!confirm && (busy || !valid || !!preview.current?.error))}
        onClick={() => void save()}
      >
        <Check size={18} strokeWidth={3} />
        <RuntimeText
          text={confirm ? 'Confirm removal' : saving ? 'Saving…' : existing ? 'Save changes' : 'Save video'}
        />
      </button>
    </div>
  );
}
