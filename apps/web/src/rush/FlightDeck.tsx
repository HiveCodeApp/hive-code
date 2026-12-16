import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { LayoutGrid, CirclePause, Timer, Gem, RotateCcw, Trophy } from 'lucide-react';
import { WebGLRenderer } from 'three';
import { bend, formatTime, routes, Run, shift, type Deck } from './course';
import type { Flight } from './activity';
import type { ArcadeSound } from './sound';
import { Volume } from './Volume';
import { scene } from './scene';
import { CourseGallery, RecordLine } from './CourseGallery';
import { finishBest, lapTime, readBest } from './records';

export type Race = {
  run: Run;
  paused: boolean;
  eco: boolean;
  warm?: { engine: WebGLRenderer; stage: ReturnType<typeof scene>; ready: Promise<void>; cancel: () => void };
};

const createEngine = () => new WebGLRenderer({ antialias: true, powerPreference: 'low-power' });

export function warmUp(race: Race, activity: Flight) {
  if (race.warm || activity.economical || race.run.phase !== 'ready') return;
  // Submit one tiny frame to link programs and upload buffers. No animation,
  // gameplay, audio or input starts until the player actually chooses Roll.
  let engine: WebGLRenderer | undefined;
  let stage: ReturnType<typeof scene> | undefined;
  try {
    engine = createEngine();
    engine.setSize(128, 72, false);
    stage = scene(engine, race.run);
    const prepared = stage;
    const renderer = engine;
    // The driver can link shaders while the gallery remains interactive.
    // A quick selection hands the first draw directly to the game loop.
    const ready = prepared
      .compile()
      .then(() => {
        if (race.warm?.stage === prepared) prepared.draw(activity, 0, false, false, false);
      })
      .catch(() => {
        // A failed speculative draw can be retried on the normal launch path.
        if (race.warm?.stage === prepared) race.warm.cancel();
      });
    race.warm = {
      engine,
      stage,
      ready,
      cancel() {
        race.warm = undefined;
        // Three polls its materials until compilation resolves. Disposing
        // them while that poll is active invalidates its program handles.
        void ready.then(() => {
          prepared.dispose();
          renderer.dispose();
        });
      },
    };
  } catch {
    stage?.dispose();
    engine?.dispose();
  }
}

function outline(d: Deck) {
  const sections = d.bend || d.sweep ? 16 : 1;
  const points = Array.from({ length: sections + 1 }, (_, i) => d.start + ((d.end - d.start) * i) / sections);
  return [
    ...points.map((z) => [d.left + bend(d, z), -z]),
    ...points.reverse().map((z) => [d.right + bend(d, z), -z]),
  ].join(' ');
}
function stats(r: Run) {
  return {
    phase: r.phase,
    score: r.taken.size,
    speed: Math.round(Math.hypot(r.vx, r.vz) * 3.6),
    time: formatTime(r.remaining),
    x: r.x,
    y: r.y,
    z: r.z,
    elapsed: r.elapsed,
    falls: r.falls,
    surface: r.floor?.surface,
    nearDrop: r.floor?.lip && Math.hypot(r.x - r.floor.lip.x, r.z - r.floor.lip.z) < 4,
  };
}

export default function FlightDeck({
  race,
  flight,
  held,
  sound,
}: {
  race: Race;
  sound: ArcadeSound;
  flight: Flight;
  held: boolean;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [s, show] = useState(() => stats(race.run));
  const [paused, setPause] = useState(race.paused);
  const [count, showCount] = useState(0);
  const [eco, savePower] = useState(race.eco);
  const [failed, fail] = useState(false);
  const [best, setBest] = useState(() => readBest(race.run.level));
  const [browsing, browse] = useState<boolean>();
  const trigger = useRef<HTMLButtonElement>(null);
  const closeBrowser = useCallback(() => {
    browse(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }, []);
  const [badge, announce] = useState('');
  const activity = useRef(flight);
  const controls = useRef({ left: 0, forward: 0, brake: false });
  const renderer = useRef<WebGLRenderer | null>(null);
  const course = useRef<ReturnType<typeof scene> | null>(null);
  const stick = useRef<{ id: number; x: number; y: number } | null>(null);
  const frozen = held || paused || count > 0 || !!browsing;
  const won = s.phase === 'finished';
  const timeout = s.phase === 'timeout';
  const ended = won || timeout;
  const run = race.run;
  if (failed) throw Error('Game renderer stopped');
  function pause() {
    sound.stop();
    show(stats(race.run));
    race.paused = true;
    setPause(true);
    showCount(0);
  }
  function resume() {
    surface.current?.focus({ preventScroll: true });
    race.paused = false;
    setPause(false);
    if (race.run.phase === 'rolling' || race.run.phase === 'falling') showCount(3);
  }
  useLayoutEffect(() => {
    setBest(won ? finishBest(run) : readBest(run.level));
  }, [won, run]);
  const start = useCallback(
    (level: number) => {
      browse((current) => (current === undefined ? undefined : false));
      sound.stop();
      sound.cue('reset');
      race.run = new Run(level);
      announce('');
      show(stats(race.run));
      showCount(0);
      race.paused = false;
      setPause(false);
      requestAnimationFrame(() => surface.current?.focus({ preventScroll: true }));
    },
    [race, sound],
  );
  useLayoutEffect(() => {
    activity.current = flight;
  }, [flight]);
  useLayoutEffect(
    () => () => {
      sound.stop();
      if (race.run.phase === 'rolling' || race.run.phase === 'falling') race.paused = true;
    },
    [race, sound],
  );
  useLayoutEffect(() => {
    if (held) {
      browse(undefined);
      pause();
    }
  }, [held]);
  useLayoutEffect(() => {
    if (count === 0 || held) return;
    sound.cue('count');
    const timer = setTimeout(() => {
      if (count === 1) sound.cue('start');
      showCount(count - 1);
    }, 650);
    return () => clearTimeout(timer);
  }, [count, held, sound]);
  useLayoutEffect(() => {
    if (!badge) return;
    const timer = setTimeout(() => announce(''), 1400);
    return () => clearTimeout(timer);
  }, [badge]);
  useLayoutEffect(() => {
    const keys = new Set<string>();
    function clear() {
      keys.clear();
      stick.current = null;
      controls.current = { left: 0, forward: 0, brake: false };
    }
    function key(e: KeyboardEvent) {
      if (e.altKey || e.metaKey || e.ctrlKey || held || browsing) return;
      if (e.code === 'KeyP' && e.type === 'keydown' && !e.repeat && !ended && !count) {
        paused ? resume() : pause();
        return;
      }
      if (frozen || ended) return;
      const allowed = [
        'ArrowLeft',
        'ArrowRight',
        'ArrowDown',
        'ArrowUp',
        'KeyA',
        'KeyD',
        'KeyW',
        'KeyS',
        'Space',
      ];
      if (!allowed.includes(e.code)) return;
      if (e.target instanceof HTMLInputElement && e.code.startsWith('Arrow') && e.type === 'keydown') return;
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement && e.type === 'keydown') return;
      if (e.type === 'keydown') surface.current?.focus({ preventScroll: true });
      e.preventDefault();
      if (e.type === 'keydown' && (e.repeat || run.phase === 'falling')) return;
      if (e.type === 'keydown') keys.add(e.code);
      else keys.delete(e.code);
      const pressed = (a: string, b: string) => Number(keys.has(a) || keys.has(b));
      controls.current = {
        left: pressed('ArrowRight', 'KeyD') - pressed('ArrowLeft', 'KeyA'),
        forward: pressed('ArrowUp', 'KeyW') - pressed('ArrowDown', 'KeyS'),
        brake: keys.has('Space'),
      };
    }
    const lost = () => {
      clear();
      if (run.phase === 'rolling' || run.phase === 'falling') pause();
    };
    const hidden = () => {
      if (document.hidden) lost();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', lost);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      clear();
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      window.removeEventListener('blur', lost);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [held, paused, ended, count, run, browsing]);
  useLayoutEffect(() => {
    if (race.warm?.engine.getContext().isContextLost()) race.warm.cancel();
    const ready = race.warm?.ready;
    const engine = race.warm?.engine ?? createEngine();
    const el = engine.domElement;
    surface.current!.append(el);
    renderer.current = engine;
    const lost = () => fail(true);
    el.addEventListener('webglcontextlost', lost);
    return () => {
      el.removeEventListener('webglcontextlost', lost);
      el.remove();
      if (ready) void ready.then(() => engine.dispose());
      else engine.dispose();
      renderer.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const warm = race.warm;
    const stage = warm?.stage ?? scene(renderer.current!, run);
    race.warm = undefined;
    course.current = stage;
    return () => {
      if (warm) void warm.ready.then(() => stage.dispose());
      else stage.dispose();
      course.current = null;
    };
  }, [run]);
  useLayoutEffect(() => {
    const el = surface.current!;
    const engine = renderer.current!;
    const lowMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0,
      last = 0,
      unspent = 0,
      lastDisplay = 0;
    let idleFrame = '';
    function draw(now: number, braking = false) {
      try {
        course.current!.draw(
          activity.current,
          now / 1000,
          lowMotion,
          braking,
          activity.current.economical || race.eco,
        );
      } catch {
        // Forward animation and resize failures to the game boundary.
        fail(true);
      }
    }
    let needsResize = true;
    function resize() {
      needsResize = false;
      const rect = { width: el.clientWidth, height: el.clientHeight };
      const cap = activity.current.economical ? 880 : race.eco ? 1100 : 1500;
      const density = Math.min(window.devicePixelRatio || 1, 1.6, cap / Math.max(rect.width, rect.height));
      const width = Math.max(1, Math.round(rect.width * density));
      const height = Math.max(1, Math.round(rect.height * density));
      if (engine.domElement.width === width && engine.domElement.height === height) return;
      engine.setSize(width, height, false);
      idleFrame = '';
    }
    // Apply size changes with the next draw. The observer also fires once
    // on registration, even if the canvas already fits.
    const observer = new ResizeObserver(() => {
      needsResize = true;
      if (frozen || ended) {
        resize();
        draw(performance.now());
      }
    });
    observer.observe(el);
    let gamepadAllowed = true;
    function controller() {
      if (!gamepadAllowed) return;
      try {
        return navigator.getGamepads?.().find((p) => p?.mapping === 'standard');
      } catch {
        // A browser may restrict Gamepad access. Continue with keyboard and touch.
        gamepadAllowed = false;
      }
    }
    function animate(now: number) {
      const settled = run.phase === 'ready' && !course.current!.opening;
      const period = activity.current.economical ? 1000 / 20 : race.eco || settled ? 1000 / 30 : 1000 / 60;
      if (now - last < period - 0.6) {
        frame = requestAnimationFrame(animate);
        return;
      }
      if (needsResize) resize();
      if (last) unspent += Math.min(0.1, (now - last) / 1000);
      last = now;
      let { left, forward, brake } = controls.current;
      if (!left && !forward && !brake && !stick.current) {
        const pad = controller();
        if (pad) {
          const [x, z] = pad.axes;
          const length = Math.hypot(x, z);
          if (length > 0.18) {
            const scale = Math.min(1, (length - 0.18) / 0.82) / length;
            left = x * scale;
            forward = -z * scale;
          }
          brake = pad.buttons[0].pressed;
        }
      }
      const previous = run.phase;
      const before = run.taken.size,
        falls = run.falls;
      while (unspent >= 1 / 120) {
        run.step(1 / 120, left, forward, brake);
        unspent -= 1 / 120;
        if (run.phase === 'ready') {
          unspent = 0;
          break;
        }
      }
      if (run.phase === 'rolling') {
        if (previous === 'ready') sound.cue('start');
        sound.move(Math.hypot(run.vx, run.vz), brake, !!run.floor);
        if (run.taken.size > before) sound.pickup(run.taken.size);
      } else if (run.falls !== falls) {
        announce(run.hitTile ? 'Red tile · Try again' : 'Off the edge · Try again');
        release();
        sound.stop();
        sound.fall();
      } else if (previous === 'falling' && run.phase === 'ready') {
        sound.cue('reset');
      } else if (run.phase === 'finished' || run.phase === 'timeout') {
        sound.stop();
        if (run.phase === 'finished') sound.finish();
        else sound.cue('timeout');
      }
      const stop = run.phase === 'finished' || run.phase === 'timeout';
      // An idle reduced-effects scene is static. Keep polling for input without
      // submitting full WebGL frames while the host is trying to admit work.
      const idle =
        run.phase === 'ready' && (activity.current.economical || race.eco || lowMotion)
          ? activity.current.pilot + activity.current.count
          : '';
      if (idle && idle === idleFrame) {
        frame = requestAnimationFrame(animate);
        return;
      }
      idleFrame = idle;
      if ((run.phase !== 'ready' && now - lastDisplay >= 80) || stop || previous !== run.phase) {
        show(stats(run));
        lastDisplay = now;
      }
      draw(now, brake);
      if (!stop) frame = requestAnimationFrame(animate);
    }
    if (!frozen && !ended) frame = requestAnimationFrame(animate);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [frozen, ended, run, sound, eco, flight.economical]);
  function release() {
    controls.current = { left: 0, forward: 0, brake: false };
    stick.current = null;
  }
  const picker = (
    <button
      type="button"
      ref={trigger}
      className="rush-picker"
      aria-label="Choose course"
      aria-expanded={!!browsing}
      onClick={() => browse(true)}
    >
      <small>
        {String(run.level + 1).padStart(2, '0')} / {routes.length}
      </small>
      <span>
        {run.route.name} <LayoutGrid size={14} />
      </span>
    </button>
  );
  return (
    <>
      <div
        className="rush-stage"
        inert={browsing}
        data-falling={s.phase === 'falling'}
        data-eco={eco || flight.economical}
      >
        <div
          className="rush-surface"
          role="group"
          ref={surface}
          aria-label="Rolling course"
          tabIndex={0}
          onPointerDown={(e) => {
            if (frozen || ended || !e.isPrimary) return;
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            stick.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            controls.current = { left: 0, forward: 0, brake: true };
          }}
          onPointerMove={(e) => {
            const origin = stick.current;
            if (!origin || origin.id !== e.pointerId || frozen) return;
            const cap = (n: number) => Math.max(-1, Math.min(1, n));
            controls.current = {
              left: cap((e.clientX - origin.x) / 52),
              forward: cap((origin.y - e.clientY) / 52),
              brake: Math.hypot(e.clientY - origin.y, e.clientX - origin.x) < 6,
            };
          }}
          onLostPointerCapture={release}
          onPointerUp={release}
          onPointerCancel={release}
        />
        <svg
          className="rush-map"
          viewBox={
            run.route.precision
              ? `-22 -${run.route.goal.z + 6} 44 ${run.route.goal.z + 16}`
              : `-15 -${run.route.goal.z + 6} 30 ${run.route.goal.z + 13}`
          }
          aria-label="Course map"
        >
          {run.route.decks.map((d, i) =>
            d.ring ? (
              <circle
                key={i}
                cx={0}
                cy={-d.ring.z}
                r={(d.ring.outer + d.ring.inner) / 2}
                strokeWidth={d.ring.outer - d.ring.inner}
                stroke="#b6c4ec"
                fill="none"
                opacity={d.height > s.y + 1 ? 0.1 : 1}
              />
            ) : (
              <polygon
                key={i}
                points={outline(d)}
                opacity={run.route.precision && d.height > s.y + 1 ? 0.1 : 1}
                transform={`translate(${shift(d, s.elapsed)} 0)`}
                fill={
                  d.slide
                    ? '#ffb965'
                    : d.surface === 'ice'
                      ? '#58eaff'
                      : d.surface === 'boost'
                        ? '#ffdf32'
                        : run.route.precision && d.height < s.y - 2
                          ? '#6c84b8'
                          : '#b6c4ec'
                }
              />
            ),
          )}
          {run.route.decks.map(
            (d, i) =>
              d.danger && (
                <rect
                  key={i}
                  x={d.danger[0]}
                  y={-d.end}
                  width={d.danger[1] - d.danger[0]}
                  height={d.end - d.start}
                  fill="#ff3751"
                />
              ),
          )}
          {run.route.decks.map(
            (d, i) =>
              d.target &&
              d.height < s.y - 1 && (
                <circle key={i} cx={d.target.x} cy={-d.target.z} r={1.5} fill="#ffda4b" />
              ),
          )}
          <circle cx={run.route.goal.x} cy={-run.route.goal.z} r={2.3} fill="#3dffbf" stroke="#12625c" />
          <circle cx={s.x} cy={-s.z} r={1.9} fill="white" stroke="#3542cb" strokeWidth={1.1} />
        </svg>
        <div className="rush-speed">
          <div className="rush-surface">
            <span data-active={s.nearDrop && s.speed > 12}>Brake</span>
            <span data-active={s.nearDrop && s.speed <= 12}>Drop</span>
            <span data-active={s.surface === 'ice'}>❄ Ice</span>
            <span data-active={s.surface === 'boost'}>» Boost</span>
          </div>
          <strong>{s.speed}</strong> km/h
        </div>
        <div className="rush-hud">
          <div className="rush-stat" key={s.score} data-picked={s.score > 0}>
            <Gem size={16} fill="#ffae31" stroke="#fff3ad" />
            {s.score} <span>/ {run.route.tokens.length}</span>
          </div>
          <div className="rush-route">
            {s.phase === 'ready' && !held && !paused ? (
              picker
            ) : (
              <>
                <small>
                  {String(run.level + 1).padStart(2, '0')} / {String(routes.length).padStart(2, '0')}
                </small>
                {run.route.name}
              </>
            )}
          </div>
          <div className="rush-stat" data-urgent={run.remaining < 10}>
            <Timer size={15} />
            {s.time}
          </div>
          {best && <RecordLine best={best} total={run.route.tokens.length} />}
        </div>
        {!held && (ended || paused) && (
          <div className="rush-curtain" data-won={won}>
            {won ? <Trophy /> : timeout ? <Timer /> : <CirclePause />}
            <h3>
              {won
                ? run.level === routes.length - 1
                  ? 'Final course clear'
                  : 'Course complete'
                : timeout
                  ? 'Time’s up'
                  : 'Paused'}
            </h3>
            {picker}
            {won && (
              <p>
                {s.score} coins · {lapTime(run.elapsed)} · {s.falls} {s.falls === 1 ? 'fall' : 'falls'}
              </p>
            )}
            {best && <RecordLine best={best} total={run.route.tokens.length} />}
            <button
              className="gold"
              onClick={() =>
                won ? start((run.level + 1) % routes.length) : timeout ? start(run.level) : resume()
              }
            >
              {won
                ? run.level === routes.length - 1
                  ? 'Play again'
                  : 'Next course'
                : timeout
                  ? 'Retry course'
                  : 'Resume'}
            </button>
          </div>
        )}
        {!held && !ended && !paused && count > 0 && <div className="rush-curtain rush-count">{count}</div>}
        {!held && !paused && !ended && !count && (badge || s.phase === 'ready') && (
          <div className="rush-hint">
            {badge || (
              <>
                <span>↑</span> {run.route.hint}
              </>
            )}
          </div>
        )}
      </div>
      <div className="rush-keys" inert={browsing}>
        <span>
          <kbd>WASD</kbd> Tilt <kbd>Space</kbd> Brake
        </span>
        <span>
          {s.falls} {s.falls === 1 ? 'fall' : 'falls'}
        </span>
        <button
          data-tip="Restart course"
          aria-label="Restart course"
          disabled={held}
          onClick={() => start(run.level)}
        >
          <RotateCcw size={16} />
        </button>
        <Volume sound={sound} quiet={frozen} />
        <button
          data-tip="Limit frame rate"
          aria-label="Limit frame rate"
          aria-pressed={eco || flight.economical}
          disabled={flight.economical}
          onClick={() => {
            race.eco = !eco;
            savePower(!eco);
          }}
        >
          {flight.economical ? 20 : eco ? 30 : 60} fps
        </button>
        <button disabled={held || ended || !!count || paused} onClick={pause}>
          Pause
        </button>
      </div>
      {browsing !== undefined && renderer.current && (
        <CourseGallery
          open={browsing}
          level={run.level}
          renderer={renderer.current}
          choose={start}
          close={closeBrowser}
        />
      )}
    </>
  );
}
