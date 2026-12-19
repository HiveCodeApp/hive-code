import { useLayoutEffect, useRef, useState } from 'react';
import { CirclePause, RotateCcw } from 'lucide-react';
import type { GameProps } from '../games/player';
import { Volume } from '../Volume';
import { charts, meterMax, step, type Orbit } from './orbit';
import { paint, backdrop } from './paint';
import './tilt.css';

const directions: Record<string, number[]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  KeyW: [0, -1],
  KeyS: [0, 1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
};
const record = 'arcade.star-tilt.pinball.best';
function bestScore() {
  try {
    return Number(localStorage.getItem(record)) || 0;
  } catch {
    return 0;
  }
}
export default function Tilt({ run, held, sound }: GameProps & { run: Orbit }) {
  const surface = useRef<HTMLButtonElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    meter = useRef<HTMLDivElement>(null);
  const keys = useRef(new Set<string>()),
    drag = useRef<number[] | undefined>(undefined);
  const [best, setBest] = useState(bestScore);
  const [phase, setPhase] = useState(run.phase);
  const [stars, setStars] = useState(run.collected.size);
  const [warn, setWarn] = useState(false);
  function clear() {
    keys.current.clear();
    drag.current = undefined;
  }
  function pause() {
    clear();
    if (run.phase === 'play') {
      run.phase = 'paused';
      setPhase(run.phase);
      sound.stop();
    }
  }
  function action() {
    if (held || run.phase === 'play') return;
    clear();
    sound.enable();
    run.advance();
    setPhase(run.phase);
    surface.current?.focus();
  }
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
      clear();
      if (run.phase === 'play') run.phase = 'paused';
      sound.stop();
    };
  }, [held, run, sound]);
  useLayoutEffect(() => {
    const el = canvas.current!,
      c = el.getContext('2d')!;
    c.setTransform(2, 0, 0, 2, 0, 0);
    const base = backdrop(run),
      motion = matchMedia('(prefers-reduced-motion: reduce)');
    const glow: number[] = run.chart.stars.map((i) => (run.collected.has(i) ? 0 : 1));
    let last = performance.now(),
      frame = 0,
      remain = 0,
      fade = phase === 'ready' ? 0 : 1;
    function draw(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!held && phase === 'play') {
        let [, , x, y] = drag.current ?? [0, 0, 0, 0];
        for (const code of keys.current) {
          x += directions[code][0];
          y += directions[code][1];
        }
        remain += dt;
        while (remain >= step) {
          remain -= step;
          const cue = run.tick(x, y);
          if (cue === 'bounce' || cue === 'reject') sound.floeBump();
          if (cue === 'pickup') sound.pickup(run.collected.size);
          if (cue === 'fall') sound.fall();
          if (cue === 'finish') {
            sound.finish();
            if (run.bank > best) {
              setBest(run.bank);
              try {
                localStorage.setItem(record, String(run.bank));
              } catch {
                /* session only */
              }
            }
          }
        }
        setPhase(run.phase);
      }
      const amount = motion.matches ? 1 : dt * 5;
      const ended = phase === 'won' || phase === 'lost';
      fade = ended ? Math.max(0, fade - amount) : Math.min(1, fade + amount);
      glow.forEach((v, i) => {
        if (run.collected.has(run.chart.stars[i])) glow[i] = Math.max(0, v - amount);
      });
      paint(c, base, run, fade, glow, drag.current);
      el.style.transform = motion.matches
        ? 'none'
        : 'perspective(1300px) rotateX(' + -run.ty * 4 + 'deg) rotateY(' + run.tx * 4 + 'deg)';
      meter.current!.style.transform = 'scaleX(' + Math.min(1, run.speed / meterMax) + ')';
      meter.current!.style.background = run.speed > run.limit ? '#ff776b' : '#56fbe1';
      setWarn(run.warning > 0);
      setStars(run.collected.size);
      if ((!held && phase === 'play') || (ended ? fade > 0 : fade < 1)) frame = requestAnimationFrame(draw);
    }
    draw(last);
    return () => cancelAnimationFrame(frame);
  }, [run, phase, held, sound, best, run.level]);
  const final = run.level === charts.length - 1;
  return (
    <>
      <div className="rush-stage tilt-stage">
        <section className="tilt-machine">
          <header>
            <strong>✦ STAR TILT</strong>
            <span>
              {run.level + 1} / {charts.length}　{run.chart.name}
            </span>
            <span>
              ● × {run.balls}　★ {stars}/3
            </span>
            <b>{run.bank} PTS</b>
          </header>
          <button
            ref={surface}
            className="tilt-board"
            aria-label="Star Tilt board"
            disabled={held}
            onKeyDown={(e) => {
              if (directions[e.code]) {
                e.preventDefault();
                if (phase === 'ready') action();
                if (run.phase === 'play') keys.current.add(e.code);
              }
              if (e.code === 'KeyP' && !e.repeat) {
                if (phase === 'paused') action();
                else pause();
              }
              if (e.code === 'Space' || e.code === 'Enter') {
                e.preventDefault();
                if (!e.repeat) action();
              }
            }}
            onKeyUp={(e) => keys.current.delete(e.code)}
            onBlur={clear}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              e.currentTarget.focus();
              e.currentTarget.setPointerCapture(e.pointerId);
              action();
              if (run.phase === 'play') {
                const rect = e.currentTarget.getBoundingClientRect();
                drag.current = [
                  ((e.clientX - rect.left) * 800) / rect.width,
                  ((e.clientY - rect.top) * 480) / rect.height,
                  0,
                  0,
                ];
              }
            }}
            onPointerMove={(e) => {
              if (!drag.current || !e.isPrimary) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const [a, b] = drag.current,
                x = ((e.clientX - rect.left) * 800) / rect.width - a,
                y = ((e.clientY - rect.top) * 480) / rect.height - b,
                r = Math.max(72, Math.hypot(x, y));
              drag.current = [a, b, x / r, y / r];
            }}
            onLostPointerCapture={(e) => {
              if (e.isPrimary) drag.current = undefined;
            }}
          >
            <canvas width="1600" height="960" ref={canvas} />
            <span className="tilt-banner" aria-hidden={phase !== 'ready'}>
              Get all 3 stars &middot; Avoid pink pits and lime bumpers
            </span>
            <span className="tilt-banner" aria-hidden={!warn || phase !== 'play'}>
              {run.unlocked ? 'Too fast! Brake before the cup' : 'Cup locked - Collect all 3 stars'}
            </span>
            <span className="tilt-card" aria-hidden={phase !== 'paused'}>
              <b>Paused</b>Press P or tap to resume
            </span>
            <span className="tilt-card" aria-hidden={phase !== 'lost'}>
              <b>{run.balls ? 'Ball lost' : 'Game over'}</b>
              {run.balls ? 'Keep moving near pink wells' : 'Score ' + run.bank + ' · Best ' + best}
              <em>{run.balls ? 'Retry board' : 'New run'} · Tap or Space</em>
            </span>
            <span className="tilt-card" aria-hidden={phase !== 'won'}>
              <b>
                {final ? 'All six cleared!' : 'Prize won!'} +{run.prize}
              </b>
              {stars} stars · {run.time.toFixed(1)} s · Best {best}
              <em>{final ? 'Play again' : 'Next board'} · Tap or Space</em>
            </span>
          </button>
          <footer>
            Speed{' '}
            <div style={{ '--limit': (run.limit / meterMax) * 100 + '%' } as React.CSSProperties}>
              <div ref={meter} />
            </div>{' '}
            <span className="tilt-objective">
              <span aria-hidden={run.unlocked}>Collect 3 stars to unlock</span>
              <span aria-hidden={!run.unlocked}>Cup open &middot; Land in teal</span>
            </span>
            <b>BEST {best}</b>
          </footer>
        </section>
      </div>
      <div className="rush-keys">
        <span>Drag, arrows or WASD · Release to slow</span>
        <Volume sound={sound} quiet={phase === 'play'} />
        <button
          aria-label="Pause Star Tilt"
          disabled={held || phase !== 'play'}
          onClick={() => {
            pause();
            surface.current?.focus();
          }}
        >
          <CirclePause size={16} />
        </button>
        <button
          aria-label="Reset Star Tilt"
          disabled={held}
          onClick={() => {
            clear();
            sound.stop();
            run.reset();
            setPhase('ready');
            surface.current?.focus();
          }}
        >
          <RotateCcw size={16} />
        </button>
      </div>
    </>
  );
}
