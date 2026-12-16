import { memo, useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { CirclePause, Heart, Zap, Bot, Crosshair, LockKeyhole, Check } from 'lucide-react';
import type { ArcadeSound } from './sound';
import type { Flight } from './activity';
import { Volume } from './Volume';
import {
  SwarmRun,
  classes,
  robots,
  upgrades,
  itemLimit,
  itemBoosts,
  itemKeys,
  waveDuration,
  type Upgrade,
  type Item,
} from './SwarmRun';
import { paint, portrait, itemIcon } from './SwarmArt';
import './Swarm.css';

const directions = ['w', 'a', 's', 'd', 'arrowleft', 'arrowup', 'arrowright', 'arrowdown'];
type Props = { run: SwarmRun; sound: ArcadeSound; held: boolean; flight: Flight };

const Portrait = memo(function Portrait({
  robot,
  role,
  items,
  ranks,
}: {
  robot: number;
  role?: number;
  items?: Item[];
  ranks?: SwarmRun['ranks'];
}) {
  return (
    <canvas
      width="264"
      height="240"
      aria-hidden
      ref={(canvas) => {
        if (canvas) portrait(canvas, robot, role, items, ranks);
      }}
    />
  );
});

const Emblem = memo(function Emblem({ id }: { id: Upgrade }) {
  return (
    <canvas
      className="swarm-emblem"
      width="112"
      height="112"
      aria-hidden
      ref={(canvas) => {
        if (canvas) itemIcon(canvas, id);
      }}
    />
  );
});

function accent(color: string) {
  return { '--accent': color } as CSSProperties;
}

// Freeze each panel's build through its exit, including the moment a reward is applied.
function build(run: SwarmRun) {
  return {
    robot: run.robot,
    role: run.classId,
    items: [...run.items],
    ranks: { ...run.ranks },
    options: [...run.options],
    reward: run.reward,
    level: run.level,
    wave: run.wave,
    cleared: run.waveTime === 0 && run.wave > 1,
  };
}

const Loadout = memo(function Loadout({ kit }: { kit: ReturnType<typeof build> }) {
  const { robot, role, items, ranks } = kit;
  return (
    <div className="swarm-build" style={accent(classes[role].color)}>
      <div className="swarm-pilot">
        <Portrait robot={robot} role={role} items={items} ranks={ranks} />
        <b>
          {robots[robot].name} · {classes[role].name}
        </b>
      </div>
      <div className="swarm-inventory" aria-label="Equipped">
        {items.map((key) => (
          <span className="swarm-item" key={key} title={upgrades[key][1]}>
            <Emblem id={key} />
            {upgrades[key][0]}
            {ranks[key] === 2 && ' II'}
          </span>
        ))}
        {(Object.keys(ranks) as Upgrade[])
          .filter((key) => !itemKeys.includes(key as Item))
          .map((key) => (
            <span key={key} title={upgrades[key][1]}>
              <Emblem id={key} />
              {upgrades[key][0]} ×{ranks[key]}
            </span>
          ))}
      </div>
    </div>
  );
});

const Reward = memo(function Reward({
  kit,
  choose,
}: {
  kit: ReturnType<typeof build>;
  choose: (i: number) => void;
}) {
  const { robot, role, ranks, items, options, reward, level, wave } = kit;
  const boost = reward === 'boost';
  const gear = reward === 'item';
  return (
    <>
      <div className="swarm-info">
        {boost
          ? 'Boss defeated'
          : gear
            ? 'Wave ' + (wave - 1) + ' cleared · Item ' + (items.length + 1) + ' of ' + itemLimit
            : kit.cleared
              ? 'Wave ' + (wave - 1) + ' cleared'
              : 'Level ' + level}
      </div>
      <strong>{boost ? 'Choose a reward' : gear ? 'Equip an item' : 'Choose an upgrade'}</strong>
      <div className="swarm-row">
        {options.map((key, i) => {
          const item = itemKeys.includes(key as Item);
          const rank = (ranks[key] ?? 0) + 1;
          return (
            <button
              className="swarm-choice"
              key={key}
              onClick={() => choose(i)}
              style={accent(item ? '#ffcf77' : '#75ffda')}
            >
              <kbd>{i + 1}</kbd>
              <span className="swarm-preview">
                <Portrait
                  robot={robot}
                  role={role}
                  items={gear ? [...items, key as Item] : items}
                  ranks={gear ? ranks : { ...ranks, [key]: rank }}
                />
                <Emblem id={key} />
              </span>
              <b>{upgrades[key][0]}</b>
              <small>{boost && item ? itemBoosts[key as Item] : upgrades[key][1]}</small>
              <span className="swarm-rank">{item ? 'Tier ' + rank : 'Rank ' + rank}</span>
            </button>
          );
        })}
      </div>
      <Loadout kit={kit} />
    </>
  );
});

export default function SwarmSurvival({ run, sound, held, flight }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, show] = useState(() => ({ ...run, target: run.target }));
  const [selected, select] = useState(run.robot);
  const [role, setRole] = useState(run.classId);
  const [kit, setKit] = useState(() => build(run));
  const { phase, best, wave, hp, max, kills, xp, defeated, target } = state;
  const running = phase === 'running';
  const ready = phase === 'ready' || phase === 'over';
  const stick = useRef<{ id: number; x: number; y: number; dx: number; dy: number } | null>(null);

  function update() {
    if (run.phase === 'upgrade' || run.phase === 'paused') setKit(build(run));
    show({ ...run, target: run.target });
  }

  const act = useCallback(
    (index?: number) => {
      if (held) return;
      sound.enable();
      if (run.phase === 'running') {
        stick.current = null;
        run.pause();
        sound.stop();
      } else {
        if (run.phase === 'upgrade') {
          if (index === undefined) return;
          run.choose(index);
        } else if (run.phase === 'paused') run.resume();
        else run.start(selected, role);
        sound.cue('start');
        canvas.current?.focus({ preventScroll: true });
      }
      update();
    },
    [run, sound, held, selected, role],
  );

  useLayoutEffect(() => {
    const surface = canvas.current!;
    const ctx = surface.getContext('2d')!;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const keys = new Set<string>();
    let frame = 0,
      last = performance.now(),
      lastUpdate = last;
    function pause() {
      keys.clear();
      stick.current = null;
      run.pause();
      sound.stop();
      update();
    }
    function down(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.target instanceof HTMLInputElement) return;
      const key = e.key.toLowerCase();
      if (directions.includes(key) && run.phase === 'running') keys.add(key);
      else if (key === 'p' && (run.phase === 'running' || run.phase === 'paused')) {
        if (!e.repeat) act();
      } else if (run.phase === 'upgrade' && ['1', '2', '3'].includes(key)) {
        if (!e.repeat) act(Number(key) - 1);
      } else if (key === ' ' && !(e.target instanceof HTMLButtonElement)) {
        if (!e.repeat && run.phase !== 'running') act();
      } else return;
      e.preventDefault();
    }
    const up = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    function render() {
      const scale = Math.min(flight.economical ? 1 : 2, devicePixelRatio);
      const width = Math.round(surface.clientWidth * scale);
      const height = Math.round(surface.clientHeight * scale);
      if (!width || !height) return;
      if (surface.width !== width || surface.height !== height) {
        surface.width = width;
        surface.height = height;
      }
      paint(ctx, run, motion.matches, stick.current, scale);
    }
    function draw(now: number) {
      const dt = now - last;
      if (dt >= (flight.economical ? 49 : 15)) {
        last = now;
        const pressed = (a: string, b: string) => Number(keys.has(a) || keys.has(b));
        const input = stick.current;
        const oldHp = run.hp,
          oldXp = run.xp,
          oldWave = run.wave;
        run.step(
          Math.min(0.1, dt / 1000),
          input ? input.dx / 32 : pressed('d', 'arrowright') - pressed('a', 'arrowleft'),
          input ? input.dy / 32 : pressed('s', 'arrowdown') - pressed('w', 'arrowup'),
        );
        if (run.phase !== 'running') {
          stick.current = null;
          keys.clear();
          sound.stop();
          sound.cue(run.phase === 'upgrade' ? 'win' : 'timeout');
        } else if (run.wave !== oldWave) sound.cue('start');
        else if (run.hp < oldHp) sound.cue('unlink');
        else if (run.xp !== oldXp) sound.cue('link');
        render();
        if (now - lastUpdate >= 100 || run.phase !== 'running' || oldHp !== run.hp || oldWave !== run.wave) {
          update();
          lastUpdate = now;
        }
      }
      if (run.phase === 'running') frame = requestAnimationFrame(draw);
    }
    if (held) {
      pause();
      return;
    }
    render();
    const observer = new ResizeObserver(render);
    observer.observe(surface);
    if (run.phase === 'running') frame = requestAnimationFrame(draw);
    const hidden = () => {
      if (document.hidden) pause();
    };
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [run, held, phase, selected, role, sound, flight.economical]);

  useLayoutEffect(
    () => () => {
      run.pause();
      sound.stop();
    },
    [run, sound],
  );

  return (
    <>
      <div className="rush-stage swarm-stage" data-phase={phase}>
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label="Swarm Survival arena"
          onPointerDown={(e) => {
            if (!running || held || stick.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            stick.current = {
              id: e.pointerId,
              x: e.nativeEvent.offsetX,
              y: e.nativeEvent.offsetY,
              dx: 0,
              dy: 0,
            };
          }}
          onPointerMove={(e) => {
            const s = stick.current;
            if (s && s.id === e.pointerId) {
              s.dx = e.nativeEvent.offsetX - s.x;
              s.dy = e.nativeEvent.offsetY - s.y;
            }
          }}
          onLostPointerCapture={(e) => {
            if (stick.current?.id === e.pointerId) stick.current = null;
          }}
        />
        <div className="swarm-hud" data-active={!ready}>
          <span>
            <Heart size={15} fill="#ff7585" color="#ff7585" />
            {hp}/{max}
          </span>
          <span>
            <Bot size={16} />
            {state.drones.length}
          </span>
          <b>
            Wave {wave} · {run.boss ? 'Boss' : Math.max(0, Math.ceil(waveDuration - state.waveTime)) + 's'}
          </b>
          <span>
            <Crosshair size={14} />
            {kills}
          </span>
          <span>
            <Zap size={14} fill="#73ffcf" color="#73ffcf" />
            {xp}/{target}
          </span>
        </div>
        <section className="swarm-panel" data-active={ready} inert={!ready}>
          <strong>{phase === 'over' ? 'Run complete' : 'Choose your class'}</strong>
          <div className="swarm-info">
            {phase === 'over'
              ? 'Wave ' + wave + ' · ' + kills + ' bots defeated'
              : 'Keep moving · Collect energy · Gear up after each wave'}
          </div>
          <div className="swarm-row" role="group" aria-label="Class">
            {classes.map(({ name, skill, color }, i) => (
              <button
                className="swarm-class"
                key={name}
                style={accent(color)}
                aria-pressed={role === i}
                onClick={() => setRole(i)}
              >
                <Check size={16} aria-hidden />
                <span className="swarm-model">
                  {robots.map((robot, id) => (
                    <span key={robot.name} data-selected={id === selected}>
                      <Portrait robot={id} role={i} />
                    </span>
                  ))}
                </span>
                <b>{name}</b>
                <small>{skill}</small>
              </button>
            ))}
          </div>
          <div className="swarm-row" role="group" aria-label="Robot">
            {robots.map(({ name, unlock, skill }, i) => (
              <button
                className="swarm-robot"
                key={name}
                disabled={defeated < unlock}
                aria-pressed={i === selected}
                onClick={() => select(i)}
              >
                <Portrait robot={i} />
                <b>{name}</b>
                <small>
                  {defeated < unlock ? (
                    <>
                      <LockKeyhole size={11} />
                      Defeat {unlock} bots
                    </>
                  ) : (
                    skill
                  )}
                </small>
              </button>
            ))}
          </div>
          <button className="swarm-start" onClick={() => act()}>
            Start run
          </button>
          <small>
            Best wave {best || '-'} · {defeated} bots defeated overall
          </small>
        </section>
        <section
          className="swarm-panel swarm-pause"
          data-active={phase === 'paused'}
          inert={phase !== 'paused'}
        >
          <strong>Paused</strong>
          <div className="swarm-info">
            Wave {kit.wave} · Level {kit.level}
          </div>
          <Loadout kit={kit} />
          <button className="swarm-start" onClick={() => act()}>
            Resume
          </button>
        </section>
        <section
          className="swarm-panel swarm-reward"
          data-active={phase === 'upgrade'}
          inert={phase !== 'upgrade'}
        >
          <Reward kit={kit} choose={act} />
        </section>
      </div>
      <div className="rush-keys swarm-keys">
        <span>WASD, arrows or drag to move · Drones fire automatically</span>
        <span>Drag to move · Auto-fire</span>
        <button aria-label="Pause" data-tip="Pause (P)" disabled={!running} onClick={() => act()}>
          <CirclePause size={17} />
        </button>
        <Volume sound={sound} />
      </div>
    </>
  );
}
