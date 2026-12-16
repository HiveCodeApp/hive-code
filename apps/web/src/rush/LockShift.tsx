import { useLayoutEffect, useRef, useState } from 'react';
import { CirclePause, RotateCcw } from 'lucide-react';
import { lockCount, locksPerStage, modes, type LockRun } from './lock';
import type { ArcadeSound } from './sound';
import { Volume } from './Volume';
import './lock.css';

const actions = {
  ready: 'Start',
  running: 'Tap',
  early: 'Try again',
  late: 'Try again',
  paused: 'Resume',
  won: 'Play again',
};

function instruction(run: LockRun) {
  if (run.phase === 'won') return 'All locks open!';
  if (run.phase === 'paused') return 'Paused';
  if (run.phase === 'early') return 'Too early!';
  if (run.phase === 'late') return 'Too late!';
  if (run.mode === 'Sequences')
    return run.stage === 1
      ? `Tap on yellow. A new dot appears every ${locksPerStage} hits.`
      : 'Follow the numbers. Tap only on yellow.';
  return 'Tap when the red line meets the yellow dot';
}

function Dot({
  marker,
  active,
  fading = false,
}: {
  marker: LockRun['markers'][number];
  active: boolean;
  fading?: boolean;
}) {
  const a = marker.angle * Math.PI * 2;
  return (
    <g transform={`translate(${200 + 113 * Math.sin(a)} ${200 - 113 * Math.cos(a)})`}>
      <g className={fading ? 'lock-cleared' : 'lock-marker'}>
        <circle
          className={fading ? undefined : 'lock-dot'}
          r="19"
          stroke={active ? '#fff9' : '#ffda43'}
          strokeWidth="2"
          fill={active ? '#ffdf18' : '#403055'}
        />
        {marker.number && (
          <text
            fill={active ? '#34203a' : '#ffe272'}
            textAnchor="middle"
            fontSize="23"
            fontWeight="850"
            y="8"
          >
            {marker.number}
          </text>
        )}
      </g>
    </g>
  );
}

export default function LockShift({ run, sound, held }: { run: LockRun; sound: ArcadeSound; held: boolean }) {
  const stage = useRef<HTMLButtonElement>(null);
  const line = useRef<SVGRectElement>(null);
  const retryAt = useRef(0);
  const [state, show] = useState(() => ({ ...run }));
  const [cleared, setCleared] = useState<LockRun['markers'][number]>();
  const { phase, remaining, mode, markers } = state;
  const running = phase === 'running';

  function reset(next = mode) {
    sound.stop();
    run.reset(next);
    setCleared(undefined);
    retryAt.current = 0;
    show({ ...run });
    stage.current?.focus({ preventScroll: true });
  }

  function pause() {
    if (run.phase !== 'running') return;
    sound.stop();
    run.pause();
    show({ ...run });
  }
  useLayoutEffect(() => {
    if (held) {
      show({ ...run });
      return;
    }
    stage.current?.focus({ preventScroll: true });
    const hidden = () => {
      if (document.hidden) pause();
    };
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', hidden);
      run.pause();
      sound.stop();
    };
  }, [held, run, sound]);

  function miss(now: number) {
    // A tap just after passing a target should not start another round.
    retryAt.current = now + 350;
    sound.stop();
    sound.cue('timeout');
  }
  useLayoutEffect(() => {
    if (held) return;
    let frame = 0;
    function draw() {
      const now = performance.now();
      if (run.expire(now)) {
        miss(now);
        show({ ...run });
      }
      line.current!.setAttribute('transform', `rotate(${run.position(now) * 360} 200 200)`);
      if (run.phase === 'running') {
        sound.lockAmbience();
        frame = requestAnimationFrame(draw);
      }
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [held, run, sound, state]);

  function press() {
    const now = performance.now();
    if (held || now < retryAt.current) return;
    stage.current?.focus({ preventScroll: true });
    sound.enable();
    const target = run.markers[0];
    const result = run.press(now);
    if (result === 'start') {
      setCleared(undefined);
      sound.stop();
      sound.cue('start');
    } else if (result === 'miss') {
      miss(now);
    } else {
      setCleared(target);
      if (run.phase === 'won') sound.stop();
      sound.unlock(lockCount - run.remaining);
      if (run.phase === 'won') sound.cue('win');
    }
    show({ ...run });
  }

  return (
    <>
      <div className="rush-stage lock-stage" data-stage={run.stage}>
        <div className="lock-modes" role="group" aria-label="Lock Shift mode">
          {modes.map((name) => (
            <button
              key={name}
              aria-pressed={mode === name}
              disabled={held || running}
              onClick={() => {
                if (mode !== name) reset(name);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          ref={stage}
          className="lock-surface"
          data-phase={phase}
          aria-label={actions[phase] + ' Lock Shift'}
          aria-describedby="lock-hint"
          disabled={held}
          onPointerDown={(e) => {
            if (e.isPrimary && e.button === 0) press();
          }}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              if (!e.repeat) press();
            } else if (e.code === 'KeyP') pause();
          }}
          onClick={(e) => {
            if (e.detail === 0) press();
          }}
        >
          <svg className="lock-dial" viewBox="0 0 400 400" aria-hidden>
            <defs>
              <linearGradient id="lock-metal" x2="0" y2="1">
                <stop stopColor="#fff" />
                <stop offset=".24" stopColor="#947fa9" />
                <stop offset=".55" stopColor="#322448" />
                <stop offset=".84" stopColor="#f2e8ff" />
                <stop offset="1" stopColor="#8a7393" />
              </linearGradient>
              <radialGradient id="lock-hub" cx=".38" cy=".22" r=".85">
                <stop stopColor="var(--neon)" />
                <stop offset="1" stopColor="var(--deep)" />
              </radialGradient>
              <linearGradient id="lock-glass" x2=".35" y2="1">
                <stop stopColor="#45326e" />
                <stop offset=".44" stopColor="#171334" />
                <stop offset="1" stopColor="#2c1750" />
              </linearGradient>
            </defs>
            <circle cx="200" cy="200" r="197" fill="#170e2b" stroke="var(--neon)" strokeWidth="3" />
            <circle cx="200" cy="200" r="192" fill="none" stroke="var(--deep)" strokeWidth="6" />
            <g className="lock-lights">
              {Array.from({ length: 48 }, (_, i) => (
                <rect
                  key={i}
                  x={i % 4 ? 195 : 191}
                  y={i % 4 ? 18 : 12}
                  width={i % 4 ? 10 : 18}
                  height={i % 4 ? 24 : 35}
                  rx="6"
                  fill={i % 4 ? 'var(--neon)' : 'var(--accent)'}
                  stroke="#ffffff55"
                  transform={`rotate(${i * 7.5} 200 200)`}
                />
              ))}
            </g>
            <circle cx="200" cy="200" r="143" fill="url(#lock-glass)" stroke="var(--neon)" strokeWidth="10" />
            <circle cx="200" cy="200" r="138" fill="none" stroke="#ffffff66" strokeWidth="2" />
            <circle cx="200" cy="200" r="85" fill="#170e2b" stroke="url(#lock-metal)" strokeWidth="6" />
            <circle cx="200" cy="200" r="79" fill="url(#lock-hub)" stroke="var(--neon)" strokeWidth="2" />
            <g textAnchor="middle" fill="white" fontWeight="800">
              <text x="200" y="158" fontSize="13" letterSpacing="2">
                STAGE {run.stage}
              </text>
              {cleared && (
                <text
                  className="lock-previous"
                  key={'old' + remaining}
                  x="200"
                  y="225"
                  fontSize={remaining === 99 ? 67 : 78}
                  letterSpacing="-3"
                >
                  {remaining + 1}
                </text>
              )}
              <text
                className="lock-count"
                key={remaining}
                x="200"
                y="225"
                fontSize={remaining === 100 ? 67 : 78}
                letterSpacing="-3"
              >
                {remaining}
              </text>
              <text x="200" y="252" fontSize="16" letterSpacing="1.6">
                {phase === 'won' ? 'OPEN!' : 'TO GO!'}
              </text>
            </g>
            {cleared && <Dot key={'cleared' + remaining} marker={cleared} active fading />}
            {remaining > 0 &&
              markers.map((marker, i) => <Dot key={marker.angle} marker={marker} active={i === 0} />)}
            <rect
              className="lock-line"
              ref={line}
              x="194"
              y="64"
              width="12"
              height="46"
              rx="5"
              fill="#ff263c"
              stroke="#ff9b91"
              strokeWidth="1.5"
            />
          </svg>
          <span className="lock-action">{actions[phase]}</span>
          <span id="lock-hint" className="lock-instruction" aria-live="polite">
            {instruction(run)}
          </span>
        </button>
      </div>
      <div className="rush-keys lock-keys">
        <span>
          <kbd>Space</kbd> Tap <kbd>P</kbd> Pause
        </span>
        <span aria-live="polite">
          {lockCount - remaining}/{lockCount} open
        </span>
        <Volume sound={sound} quiet={running} />
        <button
          aria-label="Pause Lock Shift"
          data-tip="Pause"
          disabled={!running || held}
          onClick={() => {
            pause();
            stage.current?.focus({ preventScroll: true });
          }}
        >
          <CirclePause size={16} />
        </button>
        <button aria-label="Reset Lock Shift" data-tip="Reset" disabled={held} onClick={() => reset()}>
          <RotateCcw size={16} />
        </button>
      </div>
    </>
  );
}
