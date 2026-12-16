import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CirclePause, Clock3, Play, Star, Target, Trophy } from 'lucide-react';
import type { Flight } from '../activity';
import type { ArcadeSound } from '../sound';
import { Volume } from '../Volume';
import { paint } from './draw';
import { isPower } from './powers';
import { stageSize, stops, roundSeconds, type Point, type Tour } from './tour';
import cover from './cover.webp';
import pier from './pier.webp';
import canyon from './canyon.webp';
import moon from './moon.webp';
import toys from './toys.webp';
import props from './props.webp';
import scenery from './scenery.webp';
import './midway.css';

const scenes = [pier, canyon, moon];
const format = (n: number) => n.toLocaleString('en-US');
const arrows = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

async function loadArt() {
  const [sprites, extras, terrain] = await Promise.all(
    [toys, props, scenery, cover, ...scenes].map(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image;
    }),
  );
  return { sprites, extras, terrain };
}
const artwork = loadArt();

type Props = { tour: Tour; held: boolean; flight: Flight; sound: ArcadeSound };
function view(tour: Tour) {
  return {
    phase: tour.phase,
    round: tour.round,
    paused: tour.paused,
    time: Math.ceil(tour.remaining),
    total: tour.total,
    stamps: [...tour.stamps],
    streak: tour.streak,
    multiplier: tour.multiplier,
    rush: tour.rush,
    preview: tour.preview,
    power: tour.power,
  };
}

export default function Midway({ tour, held, flight, sound }: Props) {
  const [sprites, loaded] = useState<Awaited<typeof artwork> | null>();
  const [state, show] = useState(() => view(tour));
  const canvas = useRef<HTMLCanvasElement>(null);
  const aimRatio = useRef<Point>(undefined);
  const start = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const economical = useRef(flight.economical);
  economical.current = flight.economical;
  const { round, phase, time, paused, total } = state;
  const active = phase === 'play' || phase === 'ready';
  const running = active && !paused && !held;
  const stop = stops[round];

  useEffect(() => {
    void artwork.then(loaded, () => loaded(null));
  }, []);
  function begin() {
    sound.enable();
    sound.cue('start');
    aimRatio.current = undefined;
    tour.start();
    show(view(tour));
  }
  function pause() {
    if (!tour.active || tour.paused) return;
    tour.paused = true;
    sound.stop();
    show(view(tour));
  }
  function unpause() {
    if (held) return;
    sound.enable();
    tour.paused = false;
    show(view(tour));
  }

  useLayoutEffect(() => {
    if (held) {
      pause();
      return;
    }
    const control = paused ? resume : phase === 'title' ? start : phase === 'results' ? again : canvas;
    control.current?.focus({ preventScroll: true });
  }, [held, phase, paused, sprites]);

  useLayoutEffect(() => {
    if (held) return;
    const keyboard = (e: KeyboardEvent) => {
      if (e.code !== 'KeyP' || e.repeat || !tour.active || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (tour.paused) unpause();
      else pause();
    };
    const hide = () => {
      if (document.hidden) pause();
    };
    window.addEventListener('keydown', keyboard);
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('keydown', keyboard);
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [held, tour, sound]);

  useLayoutEffect(
    () => () => {
      if (tour.active) tour.paused = true;
      sound.stop();
    },
    [tour, sound],
  );

  useLayoutEffect(() => {
    const el = canvas.current;
    const c = el?.getContext('2d');
    if (!sprites || !el || !c || !active || held) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let stage = stageSize(el.clientWidth, el.clientHeight);
    let aim: Point | undefined;
    let pressing: number | undefined;
    let touch = false;
    let firing = false;
    const keys = new Set<string>();
    let last = performance.now(),
      frame = 0;
    let repeatAt = 0;

    function resize() {
      if (!el || !c || !el.clientWidth || !el.clientHeight) return;
      stage = stageSize(el.clientWidth, el.clientHeight);
      const density = Math.min(devicePixelRatio, 2, 2048 / el.clientWidth, 2048 / el.clientHeight);
      el.width = Math.round(el.clientWidth * density);
      el.height = Math.round(el.clientHeight * density);
      c.setTransform(el.width / stage.width, 0, 0, el.height / stage.height, 0, 0);

      if (aimRatio.current)
        aim = { x: aimRatio.current.x * stage.width, y: aimRatio.current.y * stage.height };
      if (tour.phase === 'play' || tour.preview)
        paint(c, sprites!, tour, stage, tour.targets(stage, reduced.matches), aim, reduced.matches);
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    if (!running) return () => observer.disconnect();

    function toss(repeat = false) {
      if (!aim) return;
      const shot = tour.toss(aim, stage, reduced.matches, repeat);
      if (!shot) return;
      repeatAt = tour.elapsed + tour.repeatDelay;
      sound.spring();
    }

    function tick(now: number) {
      if (!tour.active || tour.paused) return;
      const delta = (now - last) / 1000;
      frame = requestAnimationFrame(tick);
      if (delta < 0.95 / (economical.current ? 20 : 60)) return;
      last = now;
      const before = tour.phase;
      const power = tour.power;
      const seconds = Math.ceil(tour.remaining);
      const impacts = tour.advance(delta);
      for (const shot of impacts) {
        sound.midwayImpact(tour.round, shot.points ? tour.streak : 0, !!shot.bonus);
        if (shot.hits.some((t) => isPower(t.prop))) sound.pickup(tour.round + 1);
        if (touch && shot.bonus && !reduced.matches) navigator.vibrate?.(18);
      }
      const changed = tour.phase !== before || seconds !== Math.ceil(tour.remaining);
      if (changed) {
        if (tour.phase === 'results') sound.finish();
        else if (tour.phase !== before) sound.cue(tour.phase === 'ready' ? 'reset' : 'start');
        else if (tour.remaining > 0 && (tour.rush || tour.phase === 'ready')) sound.cue('count');
      }
      if (changed || impacts.length || power !== tour.power) show(view(tour));
      if (tour.phase !== 'play') {
        pressing = undefined;
        firing = false;
        repeatAt = 0;
        // Leave the previous canvas intact for its fade, then bring the
        // incoming wave into view behind the last two countdown beats.
        if (tour.preview)
          paint(c!, sprites!, tour, stage, tour.targets(stage, reduced.matches), aim, reduced.matches);
        return;
      }
      if (keys.size) {
        aim ??= { x: stage.width / 2, y: stage.height / 2 };
        const move = (positive: string, negative: string) =>
          (Number(keys.has(positive)) - Number(keys.has(negative))) *
          Math.min(delta, 0.08) *
          stage.height *
          0.84;
        aim.x = Math.min(stage.width, Math.max(0, aim.x + move('ArrowRight', 'ArrowLeft')));
        aim.y = Math.min(stage.height, Math.max(0, aim.y + move('ArrowDown', 'ArrowUp')));
      }
      if (aim) aimRatio.current = { x: aim.x / stage.width, y: aim.y / stage.height };
      if ((pressing !== undefined || firing) && tour.elapsed >= repeatAt) toss(true);
      paint(c!, sprites!, tour, stage, tour.targets(stage, reduced.matches), aim, reduced.matches);
    }
    const point = (e: PointerEvent) => {
      if (pressing !== undefined && pressing !== e.pointerId) return;
      const rect = el.getBoundingClientRect();
      aim = {
        x: ((e.clientX - rect.left) * stage.width) / rect.width,
        y: ((e.clientY - rect.top) * stage.height) / rect.height,
      };
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || tour.phase !== 'play') return;
      el.focus({ preventScroll: true });
      el.setPointerCapture(e.pointerId);
      pressing = e.pointerId;
      touch = e.pointerType === 'touch';
      point(e);
      toss();
    };
    const release = (e: PointerEvent) => {
      if (pressing === e.pointerId) pressing = undefined;
    };
    const keydown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat && tour.phase === 'play') {
          aim ??= { x: stage.width / 2, y: stage.height / 2 };
          touch = false;
          firing = true;
          toss();
        }
      } else if (arrows.includes(e.code)) {
        e.preventDefault();
        keys.add(e.code);
      }
    };
    const keyup = (e: KeyboardEvent) => {
      keys.delete(e.code);
      if (e.code === 'Space') firing = false;
    };
    const clear = () => {
      keys.clear();
      pressing = undefined;
      firing = false;
    };
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    el.addEventListener('pointermove', point, options);
    el.addEventListener('pointerdown', down, options);
    el.addEventListener('lostpointercapture', release, options);
    el.addEventListener('pointerup', release, options);
    el.addEventListener('pointercancel', release, options);
    el.addEventListener('keydown', keydown, options);
    el.addEventListener('keyup', keyup, options);
    el.addEventListener('blur', clear, options);
    frame = requestAnimationFrame(tick);
    return () => {
      listeners.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [running, active, held, sprites, sound, tour]);

  if (sprites === null) return <p role="alert">Couldn’t load Midway Magic. Reload Hive to try again.</p>;
  return (
    <>
      <div
        className="rush-stage midway"
        data-phase={phase}
        data-round={round + 1}
        data-running={running}
        data-rush={state.rush}
        data-power={state.power}
      >
        {scenes.map((src, i) => (
          <img key={src} className="mw-scene" data-pan={i === 0} src={src} alt="" data-show={round === i} />
        ))}
        <canvas
          ref={canvas}
          aria-label="Midway playfield"
          tabIndex={running ? 0 : -1}
          data-show={phase === 'play' || state.preview}
        />
        <div className="mw-glow" data-show={state.rush} />
        <div className="mw-hud" data-show={active} aria-hidden={!active}>
          <b>
            <Star fill="currentColor" />
            {format(total)}
          </b>
          <strong data-show={!state.rush}>
            <small>
              ROUND {round + 1} / {stops.length}
            </small>
            {stop.name}
          </strong>
          <div className="mw-countdown" data-show={state.rush} aria-hidden="true">
            <span>
              FINAL
              <br />
              RUSH
            </span>
            <div>
              {[5, 4, 3, 2, 1].map((second) => (
                <span key={second} data-show={state.rush && time === second}>
                  {second}
                </span>
              ))}
            </div>
            <span>
              2×
              <br />
              PTS
            </span>
          </div>
          <b data-low={phase === 'play' && time <= 5}>
            <span className="mw-clock" data-show={!state.rush}>
              <Clock3 />
              {phase === 'ready' ? roundSeconds : time}s
            </span>
            <span className="mw-lamps" data-show={state.rush} aria-hidden="true">
              {[1, 2, 3, 4, 5].map((i) => (
                <i key={i} data-lit={i <= time} />
              ))}
            </span>
          </b>
        </div>
        <div className="mw-set" data-show={phase === 'play'} aria-label="Bonus progress">
          {stops.map((s, j) => (
            <div className="mw-goal" key={s.name} data-show={round === j}>
              {Array.from({ length: s.goal }, (_, i) => (
                <span key={i} data-lit={state.stamps.includes(i)}>
                  {j === 0 ? <Star fill="currentColor" /> : j === 1 ? <Target /> : <i />}
                </span>
              ))}
            </div>
          ))}
          <div className="mw-chain" data-multiplier={state.multiplier}>
            <em>{state.multiplier}×</em>
            <span>{state.streak} streak</span>
          </div>
        </div>
        <div
          className="mw-overlay mw-title"
          data-show={phase === 'title'}
          inert={phase !== 'title'}
          aria-hidden={phase !== 'title'}
        >
          <img src={cover} alt="Midway Magic" />
          <div>
            <button className="mw-action" ref={start} onClick={begin} disabled={!sprites}>
              <Play fill="currentColor" /> Start tour
            </button>
            <small>
              {stops.length} games · {roundSeconds} seconds each
            </small>
          </div>
        </div>
        <div
          className="mw-overlay mw-ready"
          data-show={phase === 'ready' && !paused}
          aria-hidden={phase !== 'ready' || paused}
        >
          <div className="mw-sign">
            <small>
              {round ? stops[round - 1].name + '  +' + format(tour.scores[round - 1]) : 'First stop'}
            </small>
            <strong>{stop.name}</strong>
            <span>{stop.rule}</span>
            <span className="mw-tip">{stop.tip}</span>
            <b>{phase === 'ready' ? time : 1}</b>
          </div>
        </div>
        <div className="mw-overlay" data-show={paused} inert={!paused} aria-hidden={!paused}>
          <div className="mw-sign">
            <small>Tour paused</small>
            <strong>{stop.name}</strong>
            <span>{stop.rule}</span>
            <span className="mw-tip">{stop.tip}</span>
            <span className="mw-tip">Hit a hanging badge for 5s of triple shots or rapid fire.</span>
            <button ref={resume} className="mw-action" onClick={unpause}>
              <Play fill="currentColor" />
              Resume
            </button>
          </div>
        </div>
        <div
          className="mw-overlay"
          data-show={phase === 'results'}
          inert={phase !== 'results'}
          aria-hidden={phase !== 'results'}
        >
          <div className="mw-sign mw-final">
            <small>
              <Trophy />
              Final score
            </small>
            <strong aria-live="polite">{format(total)}</strong>
            {stops.map((s, i) => (
              <div key={s.name}>
                {s.name}
                <b>{format(tour.scores[i])}</b>
              </div>
            ))}
            <span>
              {tour.hits} / {tour.attempts} hits · {tour.longest} best streak ·{' '}
              {tour.record ? 'New personal best!' : 'Best ' + format(tour.best)}
            </span>
            <button ref={again} className="mw-action" onClick={begin}>
              Play again
            </button>
          </div>
        </div>
      </div>
      <div className="rush-keys mw-keys">
        <span>{active ? stop.rule : 'Tap or hold · Hit hanging badges for power-ups'}</span>
        <span>{active ? 'Hold and sweep · Arrows + Space' : 'Arrows to aim · Space to throw'}</span>
        <button aria-label="Pause tour" disabled={!running} onClick={pause}>
          <CirclePause size={17} /> Pause
        </button>
        <Volume sound={sound} />
      </div>
    </>
  );
}
