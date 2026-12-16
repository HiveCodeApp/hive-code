import { useLayoutEffect, useReducer, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  CirclePause,
  Crosshair,
  Flame,
  Play,
  RotateCcw,
  Trophy,
  Zap,
} from 'lucide-react';
import type { Flight } from '../activity';
import type { ArcadeSound } from '../sound';
import { allowPointerLock } from '../pointer';
import { Volume } from '../Volume';
import { MouseSetup } from './MouseSetup';
import { Match, play } from './play';
import type { Mode } from './run';
import './aim.css';

export type AimSession = { match?: Match };
type Props = { session: AimSession; sound: ArcadeSound; flight: Flight; held: boolean };
const drills = [
  ['relay', 'Relay', 'Click five red helmets, then keep your crosshair on the moving gold helmet.'],
  ['click', 'Head clicks', 'Click the red helmets. Chain clean hits for a streak bonus.'],
  ['track', 'Tracking', 'Follow each gold helmet to fill the meter. No clicks needed.'],
] as const;
const number = (value: number) => value.toLocaleString('en-US');
const percent = (value: number) => Math.round(value * 100) + '%';

export default function AimRelay({ session, sound, flight, held }: Props) {
  const [match] = useState(() => (session.match ??= new Match()));
  const [, update] = useReducer((n: number) => n + 1, 0);
  const [failed, fail] = useState(false);
  const controller = useRef<ReturnType<typeof play>>(undefined);
  const canvas = useRef<HTMLCanvasElement>(null);
  const crosshair = useRef<HTMLDivElement>(null);
  const arrow = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const eco = useRef(flight.economical);
  eco.current = flight.economical;
  const { run, phase, mode } = match;
  const { gold } = run.target;
  const paused = phase === 'paused';
  const results = phase === 'results';
  const menu = phase === 'menu';
  const active = match.active;
  const drill = drills.find((d) => d[0] === mode)!;
  const accuracy = run.shots ? percent(run.hits / run.shots) : '—';

  useLayoutEffect(() => {
    const el = canvas.current!;
    try {
      controller.current = play(
        el,
        crosshair.current!,
        arrow.current!,
        match,
        sound,
        update,
        () => eco.current,
      );
    } catch {
      fail(true);
      return;
    }
    const lost = () => {
      controller.current?.dispose();
      controller.current = undefined;
      fail(true);
    };
    el.addEventListener('webglcontextlost', lost);
    return () => {
      el.removeEventListener('webglcontextlost', lost);
      controller.current?.dispose();
      controller.current = undefined;
    };
  }, [match, sound]);
  useLayoutEffect(() => {
    if (held) controller.current?.pause();
    else (menu ? start : results ? again : paused ? resume : canvas).current?.focus({ preventScroll: true });
  }, [held, phase]);
  if (failed)
    return <p role="alert">Aim Relay needs WebGL 2. Check hardware acceleration and reopen the game.</p>;
  function choose(value: Mode) {
    match.mode = value;
    update();
  }
  function begin(resuming: boolean, event: React.MouseEvent) {
    const touch = 'pointerType' in event.nativeEvent && event.nativeEvent.pointerType === 'touch';
    if (!held) controller.current?.begin(resuming, touch);
  }
  return (
    <>
      <div className="rush-stage aim" data-phase={phase} data-gold={gold}>
        <canvas
          ref={canvas}
          tabIndex={-1}
          aria-label="Aim Relay range"
          onContextMenu={(e) => e.preventDefault()}
        />
        <section className="aim-menu" data-visible={menu} inert={!menu}>
          <div className="aim-brief">
            <div className="aim-kicker">
              <i /> Rooftop range <b>/</b> 45 sec
            </div>
            <h2>
              Aim <em>Relay</em>
            </h2>
            <div className="aim-modes" role="group" aria-label="Drill">
              {drills.map(([id, label]) => (
                <button key={id} aria-pressed={mode === id} onClick={() => choose(id)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="aim-copy">
              {drills.map(([id, , text]) => (
                <p key={id} data-visible={mode === id} aria-hidden={mode !== id}>
                  {text}
                </p>
              ))}
            </div>
            <div className="aim-actions">
              <button className="aim-go" ref={start} onClick={(e) => begin(false, e)}>
                Start drill <ArrowRight size={18} />
              </button>
              <span>
                <Trophy size={15} /> Best {number(match.best[mode])}
              </span>
            </div>
          </div>
        </section>
        <div className="aim-hud" data-visible={active} aria-hidden={!active}>
          <div className="aim-top">
            <span>
              <Zap />
              {number(run.score)}
            </span>
            <strong data-urgent={run.remaining <= 5}>
              0:{String(Math.ceil(run.remaining)).padStart(2, '0')}
            </strong>
            <span>
              <Flame />
              {run.streak}
            </span>
          </div>
          <div className="aim-reticle" ref={crosshair}>
            <i />
          </div>
          <div className="aim-arrow" ref={arrow}>
            <ChevronRight size={24} strokeWidth={4} />
          </div>
          <div className="aim-count">
            {[2, 1].map((n) => (
              <b key={n} data-visible={phase === 'ready' && Math.ceil(match.countdown) === n}>
                {n}
              </b>
            ))}
          </div>
          <div className="aim-task">
            <span data-visible={!gold}>
              <Crosshair size={15} /> Click red helmets
            </span>
            <span data-visible={gold}>
              <Crosshair size={15} /> Track gold · no click
            </span>
            <footer data-visible={mode === 'relay' && !gold} aria-hidden>
              {[1, 2, 3, 4, 5].map((n) => (
                <b key={n} data-lit={n <= run.relayHits} />
              ))}
            </footer>
            <div data-visible={gold}>
              <i style={{ transform: 'scaleX(' + run.charge + ')' }} />
            </div>
          </div>
        </div>
        <section className="aim-sheet" data-visible={paused || results} inert={!paused && !results}>
          <div className="aim-kicker">
            <i />
            {drill[1]} <b>/</b> {results ? (match.record ? 'New best' : 'Drill complete') : 'Paused'}
          </div>
          <h2>
            {number(run.score)} <em>pts</em>
          </h2>
          <div className="aim-stats">
            <span>
              {run.hits}/{run.shots}
              <small>Hits</small>
            </span>
            <span>
              {accuracy}
              <small>Accuracy</small>
            </span>
            {mode !== 'track' && (
              <span>
                {run.meanMs ? run.meanMs + ' ms' : '—'}
                <small>Avg. click</small>
              </span>
            )}
            {mode !== 'click' && (
              <span>
                {percent(run.tracking)}
                <small>On target</small>
              </span>
            )}
            <span>
              {run.bestStreak}
              <small>Top streak</small>
            </span>
          </div>
          <div className="aim-actions">
            <button onClick={() => controller.current?.menu()}>Change drill</button>
            <button className="aim-go" ref={results ? again : resume} onClick={(e) => begin(paused, e)}>
              {results ? (
                <>
                  <RotateCcw size={16} />
                  Play again
                </>
              ) : (
                <>
                  <Play size={16} />
                  Resume
                </>
              )}
            </button>
          </div>
        </section>
      </div>
      <div className="rush-keys aim-keys">
        <span>
          <kbd>A</kbd>
          <kbd>D</kbd> Strafe <kbd>P</kbd> Pause
        </span>
        {allowPointerLock ? (
          <MouseSetup match={match} held={held} update={update} />
        ) : (
          <span>Direct aim</span>
        )}
        <Volume sound={sound} />
        <button aria-label="Pause" disabled={!active} onClick={() => controller.current?.pause()}>
          <CirclePause size={17} />
        </button>
      </div>
    </>
  );
}
