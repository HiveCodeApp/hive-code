import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import {
  Clapperboard,
  Disc3,
  FileVideo,
  ListMusic,
  Play,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trophy,
} from 'lucide-react';
import { RuntimeText } from '../../RuntimeCheck';
import { Sleeve } from './Art';
import { AgentTask } from './AgentTask';
import type { DraftVideo } from './task';
import { VideoEditor } from './VideoEditor';
import {
  chart,
  clock,
  duration,
  levels,
  songs,
  trackKey,
  type Song,
  type Track,
  type VideoSong,
} from './songs';
import { maxVideoBytes, savedVideos } from './videos';
import { readMap } from './map';
import type { RhythmRun } from './run';

type Props = {
  run: RhythmRun;
  active: boolean;
  volume: number;
  start: Ref<HTMLButtonElement>;
  update: () => void;
  play: () => void;
  preview?: Song;
  listen: (song?: Song) => void;
  draftVideo?: DraftVideo;
};
type Page = 'list' | 'agent' | 'editor';

export function SetList({ run, active, volume, start, update, play, preview, listen, draftVideo }: Props) {
  const [local, switchTab] = useState(run.song.id === 'video');
  const [videos, setVideos] = useState<VideoSong[]>([]);
  const [revision, refresh] = useState(0);
  const [page, open] = useState<Page>('list');
  const [editor, setEditor] = useState<{ song: VideoSong; id: string }>();
  const editing = editor?.song;
  const [error, fail] = useState('');
  const files = useRef<HTMLInputElement>(null);
  const originals = useRef<Song>(run.song.id === 'video' ? songs[0] : run.song);
  const panel = useRef<HTMLDivElement>(null);
  const { song, level } = run;
  const selected = local === (song.id === 'video');
  const count = useMemo(() => (selected ? chart(song, level).length : 0), [level, song, selected]);
  const temporary = 'hiveArcade' in window;

  useEffect(() => {
    const imported = () => refresh((value) => value + 1);
    window.addEventListener('hive-rhythm-import', imported);
    return () => window.removeEventListener('hive-rhythm-import', imported);
  }, []);

  useEffect(() => {
    if (!local || !active || page !== 'list') return;
    let ignore = false;
    savedVideos().then(
      (list) => {
        if (ignore || run.phase !== 'menu') return;
        // Append incoming songs without moving the tracks being browsed.
        setVideos((previous) => {
          const byKey = new Map(list.map((track) => [track.key, track]));
          const ordered: VideoSong[] = [];
          for (const { key } of previous) {
            const item = byKey.get(key);
            if (item) ordered.push(item);
            byKey.delete(key);
          }
          return ordered.concat([...byKey.values()]);
        });
        const current = list.find((item) => item.key === trackKey(run.song)) ?? list[0];
        if (current || run.song.id === 'video') {
          run.select(current ?? originals.current, run.level);
          update();
        }
      },
      () => {
        if (!ignore) fail('Allow browser storage to keep videos here.');
      },
    );
    return () => {
      ignore = true;
    };
  }, [local, active, page, run, update, revision]);

  useLayoutEffect(() => {
    if (page !== 'list') {
      const el = panel.current?.querySelector<HTMLElement>(
        '.rr-layer[data-open="true"] input[type="url"], .rr-layer[data-open="true"] .rr-editor-top button',
      );
      el?.focus({ preventScroll: true });
      return;
    }
    // Hold the preview until its panel has faded. Closing it releases the blob URL.
    if (editing) {
      const timeout = setTimeout(() => setEditor(undefined), 225);
      return () => clearTimeout(timeout);
    }
  }, [page, editing]);

  function choose(item: Track) {
    if (preview && preview !== item) listen();
    if (item.id !== 'video') originals.current = item;
    run.select(item, level);
    update();
  }

  function edit(item: VideoSong) {
    // Reopening during the outgoing fade starts a fresh edit, including
    // clearing the previous copy's removal confirmation.
    setEditor({ song: item, id: crypto.randomUUID() });
    open('editor');
  }

  function tab(next: boolean) {
    if (next === local) return;
    listen();
    switchTab(next);
    fail('');
    if (!next) choose(originals.current);
    else if (videos.length) choose(videos[0]);
  }

  async function add(list: File[]) {
    fail('');
    const video = list.find((f) => /\.(webm|mp4)$/i.test(f.name));
    const json = list.find((f) => /\.json$/i.test(f.name));
    if (!video || list.length !== (json ? 2 : 1) || !video.size || video.size > maxVideoBytes)
      return fail('Choose one MP4 or WebM up to 250 MiB and an optional JSON map.');
    try {
      const map = json && (await readMap(json));
      const title = map?.title || video.name.replace(/\.[^.]+$/, '').slice(0, 100) || 'My video';
      edit({
        id: 'video',
        key: crypto.randomUUID(),
        title,
        file: video,
        bpm: map?.bpm ?? 120,
        first: 0,
        seconds: 0,
        map,
      });
    } catch (error) {
      fail((error as Error).message);
    }
  }

  function closeEditor(track?: VideoSong | null) {
    if (track !== undefined) {
      const next = videos.filter((v) => v.key !== editing?.key);
      if (track) next.unshift(track);
      setVideos(next);
      choose(next[0] ?? originals.current);
    }
    open('list');
  }

  function row(item: Track) {
    const video = item.id === 'video';
    const picked = trackKey(item) === trackKey(song);
    const playing = item === preview;
    return (
      <div className="rr-row" key={trackKey(item)} data-picked={picked}>
        <button
          className="rr-track"
          aria-label={item.title}
          aria-pressed={picked}
          onClick={() => choose(item)}
        >
          {video ? (
            <span className="rr-film">
              <FileVideo size={22} />
            </span>
          ) : (
            <Sleeve song={item} />
          )}
          <span>
            <strong>{item.title}</strong>
            <small>
              {video ? (item.map ? 'Timed map' : 'Beat grid') : item.genre} · {item.bpm} BPM
            </small>
          </span>
          <time>{clock(duration(item))}</time>
        </button>
        {video ? (
          <button aria-label={'Edit ' + item.title} onClick={() => edit(item)}>
            <SlidersHorizontal size={16} />
          </button>
        ) : (
          <button
            aria-label={(playing ? 'Stop preview of ' : 'Preview ') + item.title}
            aria-pressed={playing}
            onClick={() => {
              choose(item);
              listen(playing ? undefined : item);
            }}
          >
            <Play size={14} fill="currentColor" />
            <Square size={13} fill="currentColor" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="rr-card rr-set" ref={panel}>
      <div className="rr-layer rr-list" data-open={page === 'list'} inert={page !== 'list'}>
        <div className="rr-tabs" role="group" aria-label="Song library">
          <button aria-pressed={!local} onClick={() => tab(false)}>
            <Disc3 size={17} />
            Originals
          </button>
          <button aria-pressed={local} onClick={() => tab(true)}>
            <Clapperboard size={17} />
            My videos
          </button>
        </div>
        <div className="rr-shelf">
          <div className="rr-originals" data-open={!local} inert={local}>
            {songs.map(row)}
          </div>
          <div className="rr-local" data-open={local} inert={!local}>
            <div className="rr-actions">
              <input
                type="file"
                hidden
                multiple
                ref={files}
                accept=".mp4,.webm,.json"
                aria-label="Video and optional rhythm map"
                onChange={(e) => {
                  void add(Array.from(e.currentTarget.files ?? []));
                  e.currentTarget.value = '';
                }}
              />
              <button className="rr-minor" onClick={() => files.current?.click()}>
                <Plus size={16} />
                Add files
              </button>
              <button className="rr-minor" onClick={() => open('agent')}>
                <Sparkles size={16} />
                Ask an agent
              </button>
            </div>
            <div className="rr-collection">
              <div className="rr-empty" data-open={!videos.length || !!error} aria-live="polite">
                <RuntimeText
                  text={
                    error ||
                    (temporary
                      ? 'Videos saved here last until you close this window.'
                      : 'Add a video you can use, with its optional JSON map. Files stay on this device.')
                  }
                />
                <small>MP4 or WebM · 250 MiB · 5 seconds to 10 minutes</small>
              </div>
              {videos.map(row)}
            </div>
          </div>
        </div>
        <div className="rr-difficulty">
          <b>Difficulty</b>
          <span>
            <Trophy size={14} />
            <RuntimeText text={'Best ' + (selected && run.best ? run.best.toLocaleString('en-US') : '—')} />
          </span>
        </div>
        <div className="rr-levels" role="group" aria-label="Difficulty">
          {levels.map((name) => (
            <button
              key={name}
              aria-pressed={level === name}
              onClick={() => {
                run.select(song, name);
                update();
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className="rr-primary rr-start"
          ref={start}
          disabled={!selected}
          onClick={play}
          aria-label="Start song"
        >
          <Play size={17} fill="currentColor" />
          Start song
          <span>
            <ListMusic size={15} />
            <RuntimeText text={count + ' notes'} />
          </span>
        </button>
      </div>
      <div className="rr-layer" data-open={page === 'agent'} inert={page !== 'agent'}>
        <AgentTask draft={draftVideo} close={() => open('list')} />
      </div>
      <div className="rr-layer" data-open={page === 'editor'} inert={page !== 'editor'}>
        {editor && (
          <VideoEditor
            key={editor.id}
            song={editor.song}
            existing={!!editor.song.seconds}
            volume={volume}
            active={active && page === 'editor'}
            close={closeEditor}
          />
        )}
      </div>
    </div>
  );
}
