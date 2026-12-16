import { useEffectEvent, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, CirclePause, Play, RotateCcw, Trophy, Video, VideoOff } from 'lucide-react';
import type { Flight } from '../activity';
import type { ArcadeSound } from '../sound';
import { Volume } from '../Volume';
import { RuntimeText } from '../../RuntimeCheck';
import { Logo } from './Art';
import { Dj } from './Dj';
import { Film, directFilm } from './Film';
import { Sky } from './Sky';
import { SetList } from './SetList';
import type { DraftVideo } from './task';
import { useVideoSource } from './videos';
import { Player } from './player';
import { RhythmRun } from './run';
import { beat, clock, directions, duration, type Lane, type Song } from './songs';
import { draw } from './draw';
import './rhythm.css';

type Props = {
  session: { run?: RhythmRun };
  flight: Flight;
  sound: ArcadeSound;
  held: boolean;
  draftVideo?: DraftVideo;
};
const format = (n: number) => n.toLocaleString('en-US');
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const countIn = (run: RhythmRun) => Math.max(0, Math.ceil((run.readyAt - run.time) / beat(run.song)));
const rating = (run: RhythmRun) =>
  run.feedback && run.time - run.feedback.time < 0.62 ? run.feedback.rating : '';
function timing(offset: number) {
  const ms = Math.round(Math.abs(offset) * 1000);
  return ms ? ms + ' ms ' + (offset < 0 ? 'early' : 'late') : 'Right on time';
}

export default function RooftopRhythm({ session, flight, held, sound, draftVideo }: Props) {
  const [run] = useState(() => (session.run ??= new RhythmRun()));
  const [player] = useState(() => new Player());
  const [, update] = useReducer((n: number) => n + 1, 0);
  const [showFilm, setFilm] = useState(() => !reducedMotion());
  const [preview, listening] = useState<Song>();
  const [error, fail] = useState('');
  const stage = useRef<HTMLDivElement>(null);
  const visuals = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const board = useRef<HTMLCanvasElement>(null);
  const inputs = useRef(new Map<string, Lane>());
  const progress = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const { phase, song, level } = run;
  const menu = phase === 'menu';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const results = phase === 'results';
  const local = song.id === 'video';
  const pulse = beat(song);
  const seconds = duration(song);
  const count = countIn(run);
  const verdict = rating(run);
  useVideoSource(video, local ? song.file : undefined);

  function listen(track?: Song) {
    player.stop();
    listening(track);
    if (track) player.play(sound, track, 16 * beat(track));
  }
  function pause() {
    run.pause();
    inputs.current.clear();
    listen();
    update();
  }
  function videoError() {
    if (run.phase !== 'playing' || run.song.id !== 'video') return;
    pause();
    fail('Couldn’t play this video. Resume or choose another track.');
  }
  function begin(resuming = false) {
    if (held) return;
    listen();
    fail('');
    inputs.current.clear();
    if (resuming) run.resume();
    else run.start();
    if (song.id === 'video') player.video(sound, song, run.time, video.current!, videoError);
    else player.play(sound, song, run.time);
    update();
  }
  function choose() {
    run.select(song, level);
    fail('');
    update();
  }
  function press(lane: Lane, source: string) {
    if (held || run.phase !== 'playing') return;
    const t = player.time();
    if (t === undefined) return;
    const down = inputs.current;
    const active = [...down.values()].includes(lane);
    down.set(source, lane);
    if (active) return;
    run.hit(lane, t);
    update();
  }
  function release(source: string) {
    const down = inputs.current;
    const lane = down.get(source);
    if (lane === undefined) return;
    down.delete(source);
    if (run.phase !== 'playing' || [...down.values()].includes(lane)) return;
    run.release(lane, player.time() ?? run.time);
    update();
  }

  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (
      held ||
      event.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      stage.current?.closest('[inert]') ||
      event.target instanceof HTMLInputElement
    )
      return;
    const lane = directions.findIndex((name) => event.key === 'Arrow' + name);
    if (playing && lane >= 0) {
      event.preventDefault();
      if (!event.repeat) press(lane as Lane, event.key);
    } else if (
      (playing || paused) &&
      (event.code === 'KeyP' || (event.code === 'Space' && event.target === stage.current))
    ) {
      event.preventDefault();
      if (!event.repeat) {
        if (playing) pause();
        else begin(true);
      }
    }
  });
  const keyup = useEffectEvent((event: KeyboardEvent) => release(event.key));

  useLayoutEffect(() => {
    const quiet = () => pause();
    const hidden = () => {
      if (document.hidden) quiet();
    };
    const keys = (event: KeyboardEvent) => keydown(event);
    const lift = (event: KeyboardEvent) => keyup(event);
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => setFilm(!preference.matches);
    preference.addEventListener('change', motion);
    document.addEventListener('keydown', keys);
    document.addEventListener('keyup', lift);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('blur', quiet);
    return () => {
      document.removeEventListener('keydown', keys);
      document.removeEventListener('keyup', lift);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('blur', quiet);
      preference.removeEventListener('change', motion);
      run.pause();
      player.stop();
    };
  }, [run, player]);

  useLayoutEffect(() => {
    if (held) return pause();
    if (results) player.stop();
    (menu ? start : paused ? resume : results ? again : stage).current?.focus({ preventScroll: true });
  }, [phase, held, player]);

  const paint = useEffectEvent(() => {
    const motion = !flight.economical && !reducedMotion();
    if (motion && showFilm && !local) directFilm(visuals.current!, song, run.time);
    progress.current!.style.transform = 'scaleX(' + Math.max(0, run.time / seconds) + ')';
    draw(board.current!, run, motion);
  });
  // A docked game remounts with a fresh canvas and a paused clock. Show its
  // frozen notes straight away and keep them aligned through a window resize.
  useLayoutEffect(() => {
    if (menu) return;
    paint();
    if (playing) return;
    const resize = new ResizeObserver(() => paint());
    resize.observe(board.current!);
    return () => resize.disconnect();
  }, [menu, playing, showFilm, flight.economical]);

  const tick = useEffectEvent(() => {
    const t = player.time();
    if (t === undefined) return;
    if (preview) {
      if (t >= 32 * pulse) listen();
      return;
    }
    if (run.phase !== 'playing') return;
    const before = run.feedback;
    const oldSecond = Math.floor(run.time);
    run.advance(t);
    if (
      before !== run.feedback ||
      rating(run) !== verdict ||
      countIn(run) !== count ||
      Math.floor(run.time) !== oldSecond ||
      run.time >= seconds
    )
      update();
    paint();
  });
  useLayoutEffect(() => {
    if (held || (!playing && !preview)) return;
    let frame = 0;
    let last = -Infinity;
    const loop = (now: number) => {
      if (now - last >= (preview ? 100 : flight.economical ? 32 : 0)) {
        last = now;
        tick();
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [playing, held, preview, flight.economical]);

  const filmLabel = showFilm ? 'Hide background video' : 'Show background video';
  const message = count ? String(count) : verdict || (run.time < 0.3 ? 'Go!' : '');
  return (
    <>
      <div
        ref={stage}
        tabIndex={-1}
        className="rush-stage rr"
        data-phase={phase}
        data-track={song.id}
        data-motion={showFilm && !flight.economical}
        style={{ '--rr-beat': pulse + 's' } as CSSProperties}
      >
        <div className="rr-visuals" ref={visuals} aria-hidden>
          <Sky />
          <Film id={local ? 'peach' : song.id} />
          <Dj />
        </div>
        <video
          ref={video}
          className="rr-video"
          data-visible={local && !menu && showFilm}
          playsInline
          disablePictureInPicture
          preload="metadata"
          aria-hidden
          onError={videoError}
        />
        <div className="rr-menu" data-open={menu} inert={!menu}>
          <Logo />
          <SetList
            run={run}
            active={menu && !held}
            volume={sound.volume}
            start={start}
            update={update}
            play={() => begin()}
            preview={preview}
            listen={listen}
            draftVideo={draftVideo}
          />
        </div>
        <div className="rr-play" data-open={!menu} inert={!playing}>
          <div className="rr-board" aria-label="Arrow lanes" role="group">
            <canvas ref={board} aria-hidden />
            {directions.map((name, i) => (
              <button
                key={name}
                aria-label={name + ' arrow'}
                onPointerDown={(e) => {
                  if (e.button === 0) {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    press(i as Lane, 'pointer' + e.pointerId);
                  }
                }}
                onPointerUp={(e) => release('pointer' + e.pointerId)}
                onPointerCancel={(e) => release('pointer' + e.pointerId)}
                onLostPointerCapture={(e) => release('pointer' + e.pointerId)}
                onKeyDown={(e) => {
                  if (e.key !== ' ' && e.key !== 'Enter') return;
                  e.preventDefault();
                  if (!e.repeat) press(i as Lane, e.key);
                }}
                onClick={(e) => {
                  if (e.detail !== 0) return;
                  press(i as Lane, 'tap');
                  release('tap');
                }}
              />
            ))}
          </div>
          <div className="rr-now">
            <b title={song.title}>{song.title}</b>
            <small>
              {level} · {song.bpm} BPM
            </small>
            <div className="rr-progress">
              <div ref={progress} />
            </div>
            <time>
              <RuntimeText text={clock(Math.floor(run.time))} /> / {clock(seconds)}
            </time>
          </div>
          <div className="rr-score">
            <small>Score</small>
            <strong>
              <RuntimeText text={format(run.score)} />
            </strong>
          </div>
          <div className="rr-combo">
            <small>Combo</small>
            <strong>
              <RuntimeText text={String(run.combo)} />
            </strong>
          </div>
          <div className="rr-feedback" data-rating={verdict} data-count={count > 0}>
            <RuntimeText text={message} />
            <small>
              <RuntimeText
                text={
                  count
                    ? 'Get ready'
                    : verdict && run.feedback?.offset !== undefined && verdict !== 'Miss'
                      ? timing(run.feedback.offset)
                      : verdict === 'Dropped'
                        ? 'Hold to the end'
                        : ''
                }
              />
            </small>
          </div>
        </div>
        <div className="rr-shade" data-open={paused || results} inert={!paused && !results}>
          <div className="rr-card rr-break" data-open={paused} inert={!paused}>
            <small>
              {song.title} · {level}
            </small>
            <h2>Paused</h2>
            <p>
              <RuntimeText
                text={
                  error ||
                  (run.holds.size
                    ? 'Press ' +
                      [...run.holds.keys()].map((lane) => directions[lane]).join(' + ') +
                      ' again during the count-in and hold to the end of the ribbon.'
                    : 'Match each arrow to its outline. Hold through a ribbon while you tap other lanes.')
                }
              />
            </p>
            <button ref={resume} className="rr-primary" onClick={() => begin(true)}>
              <Play size={17} fill="currentColor" />
              Resume
            </button>
            <div className="rr-actions">
              <button className="rr-minor" onClick={choose}>
                <ArrowLeft size={16} />
                Songs
              </button>
              <button className="rr-minor" onClick={() => begin()}>
                <RotateCcw size={16} />
                Restart
              </button>
            </div>
          </div>
          <div className="rr-card rr-results" data-open={results} inert={!results}>
            <small>
              {song.title} · {level}
            </small>
            <div className="rr-grade">
              <b>{run.grade}</b>
              <div>
                <strong>{format(run.score)}</strong>
                <span>
                  <Trophy size={15} />
                  {run.record ? 'New best!' : 'Best ' + format(run.best)}
                </span>
              </div>
            </div>
            <div className="rr-totals">
              <span>
                <strong>{run.accuracy}%</strong>Accuracy
              </span>
              <span>
                <strong>{run.longest}</strong>Best combo
              </span>
              <span>
                <strong>{run.offbeat}</strong>Offbeat
              </span>
            </div>
            <div className="rr-counts">
              {Object.entries(run.counts).map(([key, value]) => (
                <span key={key}>
                  {key}
                  <b>{value}</b>
                </span>
              ))}
            </div>
            <div className="rr-actions">
              <button className="rr-minor" onClick={choose}>
                <ArrowLeft size={16} />
                Songs
              </button>
              <button ref={again} className="rr-primary" onClick={() => begin()}>
                <RotateCcw size={16} />
                Play again
              </button>
            </div>
          </div>
        </div>
      </div>
      <div className="rush-keys rr-controls">
        <Volume sound={sound} quiet onChange={update} />
        <span className="rr-instructions">
          Press <b>← ↓ ↑ →</b> or tap a lane. Hold through each ribbon.
        </span>
        <span className="rr-hint">Tap arrows. Hold ribbons.</span>
        <button
          aria-label={filmLabel}
          data-tip={filmLabel}
          aria-pressed={showFilm}
          onClick={() => setFilm(!showFilm)}
        >
          <Video size={17} />
          <VideoOff size={17} />
        </button>
        <button aria-label="Pause" data-tip="Pause (P)" inert={!playing} data-open={playing} onClick={pause}>
          <CirclePause size={16} />
          Pause
        </button>
      </div>
    </>
  );
}
