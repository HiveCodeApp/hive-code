import { useLayoutEffect, useRef, useState } from 'react';
import { CirclePause, RotateCcw, Shield, Trophy } from 'lucide-react';
import '@fontsource/lilita-one/latin-400.css';
import type { GameProps } from '../games/player';
import { Volume } from '../Volume';
import { advance, createRun, HOP, move } from './simulation';
import type { Direction, Loss, Run } from './model';
import { draw } from './draw';
import './honey.css';

const directions: Record<string, Direction> = {
  ArrowUp: 'up',
  KeyW: 'up',
  Space: 'up',
  Enter: 'up',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowDown: 'down',
  KeyS: 'down',
};
const advice: Record<Loss, string> = {
  cart: 'Wait for a gap between fruit carts.',
  water: 'Land on a lily pad to cross the stream.',
  drift: 'Hop off before the pad drifts out of reach.',
  sprinkler: 'Cross after the sprinklers stop spraying.',
};
const actions = { ready: 'Start', playing: 'Hop in', paused: 'Resume', lost: 'Retry' };
type Phase = keyof typeof actions;
export type HoneySession = { run?: Run; best?: number };
const record = 'arcade.honey-hop.best';
function bestScore() {
  try {
    const value = Number(localStorage.getItem(record));
    if (Number.isSafeInteger(value) && value > 0) return value;
  } catch {
    // Private windows can block storage.
  }
  return 0;
}
function start() {
  return createRun(Math.floor(Math.random() * 2 ** 32));
}

function Counter({ value }: { value: number }) {
  const [numbers, setNumbers] = useState({ current: value, previous: value });
  if (numbers.current !== value) setNumbers({ current: value, previous: numbers.current });
  return (
    <span className="honey-count" key={value} data-previous={numbers.previous}>
      <span>{value}</span>
    </span>
  );
}

export default function HoneyHop({ session, held, sound, flight }: GameProps & { session: HoneySession }) {
  const surface = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
  const retryAt = useRef(0);
  const [run, setRun] = useState(() => session.run ?? start());
  const [phase, setPhase] = useState<Phase>(run.loss ? 'lost' : run.time || run.hop ? 'paused' : 'ready');
  const [score, setScore] = useState(run.score);
  const [best, setBest] = useState(() => session.best ?? bestScore());
  const [nectar, setNectar] = useState(run.nectar);
  const [result, setResult] = useState({ loss: run.loss, score: run.score });
  const camera = useRef(run.row);

  function pause() {
    gesture.current = null;
    setPhase((value) => (value === 'playing' ? 'paused' : value));
    sound.stop();
  }
  function reset() {
    sound.stop();
    gesture.current = null;
    camera.current = retryAt.current = 0;
    const next = start();
    setRun(next);
    setScore(0);
    setNectar(0);
    setPhase('ready');
    surface.current?.focus({ preventScroll: true });
    return next;
  }
  function hop(direction: Direction) {
    if (held || performance.now() < retryAt.current) return;
    const current = phase === 'lost' ? reset() : run;
    sound.enable();
    setPhase('playing');
    if (phase !== 'paused') move(current, direction);
  }

  useLayoutEffect(() => {
    session.run = run;
    session.best = best;
  }, [session, run, best]);

  useLayoutEffect(() => {
    if (held) {
      pause();
      return;
    }
    surface.current?.focus({ preventScroll: true });
    const hide = () => {
      if (document.hidden) pause();
    };
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', hide);
      sound.stop();
    };
  }, [held, sound]);

  useLayoutEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext('2d')!;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let last = performance.now();
    let width = 0,
      height = 0;
    function paint() {
      if (width && height) draw(ctx, width, height, run, camera.current, motion.matches);
    }
    function resize() {
      width = el.clientWidth;
      height = el.clientHeight;
      const ratio = Math.min(devicePixelRatio, flight.economical ? 1 : 2);
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      paint();
    }
    function tick(now: number) {
      if (flight.economical && now - last < 32) {
        frame = requestAnimationFrame(tick);
        return;
      }
      const dt = Math.min(0.06, Math.max(0, (now - last) / 1000));
      last = now;
      const previous = run.nectar;
      const before = run.score;
      const hopping = run.hop;
      advance(run, dt);
      if (run.nectar !== previous) {
        setNectar(run.nectar);
        if (run.nectar === 3) sound.cue('start');
        else if (run.nectar) sound.pickup(run.nectar);
        else sound.cue('unlink');
      } else if (hopping && hopping !== run.hop && !run.loss) sound.cue('turn');
      if (run.score !== before) {
        setScore(run.score);
        if (run.score > (session.best ?? 0)) {
          setBest(run.score);
          try {
            localStorage.setItem(record, String(run.score));
          } catch {
            // Keep the session record in memory.
          }
        }
      }
      const target = run.row + (run.hop ? ((run.hop.row - run.row) * run.hop.elapsed) / HOP : 0);
      camera.current += (target - camera.current) * (motion.matches ? 1 : 1 - Math.exp(-14 * dt));
      paint();
      if (run.loss) {
        sound.fall();
        retryAt.current = now + 350;
        setResult({ loss: run.loss, score: run.score });
        setPhase('lost');
      } else frame = requestAnimationFrame(tick);
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    motion.addEventListener('change', paint);
    if (phase === 'playing' && !held) frame = requestAnimationFrame(tick);
    return () => {
      observer.disconnect();
      motion.removeEventListener('change', paint);
      cancelAnimationFrame(frame);
    };
  }, [held, run, phase, flight.economical, sound, session]);

  return (
    <>
      <div className="rush-stage honey-stage">
        <button
          className="honey-board"
          ref={surface}
          disabled={held}
          aria-label={actions[phase] + ' Honey Hop'}
          aria-describedby={
            phase === 'lost' ? 'honey-over' : phase === 'paused' ? 'honey-paused' : 'honey-guide'
          }
          onKeyDown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey || !(directions[e.code] || e.code === 'KeyP')) return;
            e.preventDefault();
            if (e.repeat) return;
            if (e.code !== 'KeyP') hop(directions[e.code]);
            else if (phase === 'paused') hop('up');
            else if (phase === 'playing') pause();
          }}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
          }}
          onPointerCancel={() => (gesture.current = null)}
          onPointerUp={(e) => {
            const start = gesture.current;
            if (start?.id !== e.pointerId) return;
            gesture.current = null;
            const dx = e.clientX - start.x,
              dy = e.clientY - start.y;
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 14) hop('up');
            else if (Math.abs(dx) > Math.abs(dy)) hop(dx > 0 ? 'right' : 'left');
            else hop(dy > 0 ? 'down' : 'up');
          }}
          onClick={(e) => {
            if (!e.detail) hop('up');
          }}
        >
          <canvas ref={canvas} />
          <span className="honey-distance">
            <b>
              <Counter value={score} />
            </b>{' '}
            <Trophy aria-label="Best" /> <Counter value={best} />
          </span>
          <span
            className="honey-nectar"
            data-active={nectar === 3}
            aria-label={nectar === 3 ? 'Shield ready' : nectar + ' of 3 nectar'}
          >
            {[1, 2, 3].map((n) => (
              <i key={n} data-full={nectar >= n} />
            ))}
            <Shield />
          </span>
          <span id="honey-guide" className="honey-card honey-start" aria-hidden={phase !== 'ready'}>
            <strong>Honey Hop</strong>
            <span>Tap to hop · Swipe or use arrows to steer</span>
          </span>
          <span id="honey-paused" className="honey-card" aria-hidden={phase !== 'paused'}>
            <strong>Paused</strong>
            <span>Three nectar drops block one cart or spray.</span>
            <b>Tap or press Space to resume</b>
          </span>
          <span id="honey-over" className="honey-card" aria-hidden={phase !== 'lost'}>
            <strong>
              {result.score} {result.score === 1 ? 'row' : 'rows'}
            </strong>
            <span>{result.loss && advice[result.loss]}</span>
            <b>Tap or press Space to retry</b>
          </span>
        </button>
      </div>
      <div className="rush-keys">
        <span>
          <kbd>↑ ← ↓ →</kbd> or WASD to hop <kbd>P</kbd> Pause
        </span>
        <Volume sound={sound} quiet={phase === 'playing'} />
        <button
          aria-label="Pause Honey Hop"
          disabled={held || phase !== 'playing'}
          onClick={() => {
            pause();
            surface.current?.focus();
          }}
        >
          <CirclePause size={16} />
        </button>
        <button aria-label="Reset Honey Hop" disabled={held} onClick={reset}>
          <RotateCcw size={16} />
        </button>
      </div>
    </>
  );
}
