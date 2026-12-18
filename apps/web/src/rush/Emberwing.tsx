import { useLayoutEffect, useRef, useState } from 'react';
import { CirclePause, RotateCcw } from 'lucide-react';
import { Volume } from './Volume';
import type { Canyon } from './canyon';
import { paint } from './emberArt';
import type { GameProps } from './games/player';
import './emberwing.css';

const titles = { ready: 'Emberwing', paused: 'Paused', lost: 'Flight ended', flying: '' };
const actions = { ready: 'Start', paused: 'Resume', lost: 'Retry', flying: 'Flap' };

export default function Emberwing({ run, held, sound }: GameProps & { run: Canyon }) {
  const surface = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState(run.phase);
  const [score, setScore] = useState(run.score);
  const [slow, setSlow] = useState(0);
  const retry = useRef(0);
  function pause() {
    if (run.phase !== 'flying') return;
    run.phase = 'paused';
    sound.stop();
    setPhase(run.phase);
  }
  function flap() {
    if (held || performance.now() < retry.current) return;
    sound.enable();
    if (run.phase === 'paused') run.phase = 'flying';
    else {
      run.flap();
      sound.emberwing('flap');
    }
    setPhase(run.phase);
    surface.current?.focus({ preventScroll: true });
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
      if (run.phase === 'flying') run.phase = 'paused';
      sound.stop();
    };
  }, [held, run, sound]);
  useLayoutEffect(() => {
    setPhase(run.phase);
    const ctx = canvas.current!.getContext('2d')!;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let last = performance.now();
    let frame = 0;
    function draw(now: number) {
      if (!held && run.phase === 'flying') {
        run.advance(Math.min(0.05, (now - last) / 1000), (cue) => sound.emberwing(cue));
        if ((run.phase as Canyon['phase']) === 'lost') {
          retry.current = now + 320;
          setPhase(run.phase);
        }
      }
      last = now;
      paint(ctx, run, motion.matches);
      setScore(run.score);
      setSlow(Math.ceil(run.slow));
      if (!held && run.phase === 'flying') frame = requestAnimationFrame(draw);
    }
    draw(last);
    return () => cancelAnimationFrame(frame);
  }, [run, held, phase, sound]);
  return (
    <>
      <div className="rush-stage ember-stage">
        <button
          ref={surface}
          className="ember-flight"
          aria-label={actions[phase] + ' Emberwing'}
          disabled={held}
          onPointerDown={(e) => {
            if (e.button === 0 && e.isPrimary) flap();
          }}
          onClick={(e) => {
            if (e.detail === 0) flap();
          }}
          onKeyDown={(e) => {
            if (!['Space', 'ArrowUp', 'Enter', 'KeyP'].includes(e.code)) return;
            e.preventDefault();
            if (e.repeat) return;
            if (e.code === 'KeyP' && run.phase !== 'paused') pause();
            else flap();
          }}
        >
          <canvas width="1800" height="1000" ref={canvas} />
          <span className="ember-score">
            GATES {score}　·　BEST {run.best}
          </span>
          <span className="ember-time" data-show={slow > 0}>
            Slow time {slow}s
          </span>
          {(['ready', 'paused', 'lost'] as const).map((key) => (
            <span key={key} className="ember-message" aria-hidden={phase !== key}>
              <strong>{titles[key]}</strong>
              <span>
                {key === 'lost' ? score + ' gates cleared' : 'Aqua shields block one hit · Gold slows time'}
              </span>
              <b>Tap or press Space to {actions[key].toLowerCase()}</b>
            </span>
          ))}
        </button>
      </div>
      <div className="rush-keys">
        <span>
          <kbd>Space</kbd> Flap <kbd>P</kbd> Pause
        </span>
        <Volume sound={sound} quiet={phase === 'flying'} />
        <button
          aria-label="Pause Emberwing"
          disabled={held || phase !== 'flying'}
          onClick={() => {
            pause();
            surface.current?.focus();
          }}
        >
          <CirclePause size={16} />
        </button>
        <button
          aria-label="Reset Emberwing"
          disabled={held}
          onClick={() => {
            sound.stop();
            run.reset();
            retry.current = 0;
            setPhase(run.phase);
            surface.current?.focus();
          }}
        >
          <RotateCcw size={16} />
        </button>
      </div>
    </>
  );
}
