import { memo, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import {
  Bitcoin,
  Bomb,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  CirclePause,
  Crosshair,
  Heart,
  Play,
  RotateCcw,
  Trophy,
  Users,
} from 'lucide-react';
import type { Flight } from '../activity';
import type { ArcadeSound } from '../sound';
import { Volume } from '../Volume';
import { RuntimeText } from '../../RuntimeCheck';
import { chapters, vaults } from './vaults';
import { VaultRun } from './run';
import { play } from './play';
import { Logo } from './Logo';
import './vault.css';

type Props = { session: { run?: VaultRun }; held: boolean; flight: Flight; sound: ArcadeSound };
const number = (value: number) => value.toLocaleString('en-US');
const mission = (index: number) => String(index + 1).padStart(2, '0');
const count = (n: number, item: string) => n + ' ' + item + (n === 1 ? '' : 's');

function Dashboard({ run }: { run: VaultRun }) {
  const pilot = run.tanks.find((t) => t.seat === 0);
  const stock = 5 - run.shots.filter((s) => s.owner === pilot).length;
  const mines = 2 - run.mines.filter((m) => m.owner === pilot).length;
  return (
    <div className="vt-hud">
      <div>
        <b aria-label={run.lives === 1 ? '1 life' : run.lives + ' lives'}>
          <Heart className="vt-heart" fill="currentColor" />
          <RuntimeText text={String(run.lives)} />
        </b>
        <div className="vt-coins" aria-label={run.coins + ' of 3 coins toward a life'}>
          {[1, 2, 3].map((i) => (
            <Bitcoin key={i} data-full={run.coins >= i} />
          ))}
        </div>
        <div className="vt-kit">
          <div className="vt-stock" data-show={!run.duo} aria-hidden={run.duo}>
            <div aria-label={count(stock, 'shot') + ' ready'}>
              {[1, 2, 3, 4, 5].map((i) => (
                <i key={i} data-full={stock >= i} />
              ))}
            </div>
            <b aria-label={count(mines, 'mine') + ' ready'}>
              <Bomb />
              <RuntimeText text={String(mines)} />
            </b>
          </div>
          <div className="vt-versus" data-show={run.duo} aria-hidden={!run.duo}>
            {run.knockouts.map((total, i) => (
              <b
                key={i}
                data-out={!run.tanks.find((t) => t.seat === i)?.alive}
                aria-label={'Player ' + (i + 1) + ' · ' + count(total, 'knockout')}
              >
                P{i + 1} <RuntimeText text={String(total)} />
              </b>
            ))}
          </div>
        </div>
      </div>
      <strong>
        <RuntimeText text={'Mission ' + mission(run.level) + ' / ' + vaults.length} />
        <RuntimeText text={vaults[run.level].name} />
      </strong>
      <div>
        <b aria-label={count(run.enemies, 'rival') + ' left'}>
          <Crosshair className="vt-target" />
          <RuntimeText text={String(run.enemies)} />
        </b>
        <b className="vt-total">
          <Trophy />
          <RuntimeText text={number(run.score)} />
        </b>
      </div>
    </div>
  );
}

// The enclosing section fades out with its previous labels, score and buttons intact.
const Panel = memo(
  ({ children, result }: { visible: boolean; children: ReactNode; result?: boolean }) => (
    <div className={result ? 'vt-panel vt-result' : 'vt-panel'}>{children}</div>
  ),
  (_, next) => !next.visible,
);

function Instructions({ duo }: { duo: boolean }) {
  return (
    <div className="vt-manual">
      <p>
        Clear every rival. One hit knocks you out, even from your own ricochet. You can shoot down incoming
        shots.
      </p>
      <div className="vt-pilots">
        <div>
          <b>Blue tank</b>
          <span>WASD to drive. Aim and click to fire. Press Space or right-click to drop a mine.</span>
        </div>
        <div>
          <b>{duo ? 'Purple tank (P2)' : 'Keyboard only'}</b>
          <span>Arrow keys to drive. Aim with J and L, fire with K and drop a mine with I.</span>
        </div>
      </div>
      <p className="vt-touch-hint">
        Drag the stick to drive. Tap or hold on the board to fire. Tap Mine to drop one.
      </p>
      <p className="vt-controller-hint">
        Gamepad · Left stick to drive, right to aim, RT to fire, LT for mines.
      </p>
      <p>Bank shots score double. Mines break cork blocks and score triple. Three coins earn a life.</p>
    </div>
  );
}

export default function VaultTanks({ session, held, flight, sound }: Props) {
  const [run] = useState(() => (session.run ??= new VaultRun()));
  const [, update] = useReducer((v: number) => v + 1, 0);
  const [help, showHelp] = useState(false);
  const [selected, select] = useState(run.unlocked);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stick = useRef<HTMLDivElement>(null);
  const drop = useRef<HTMLButtonElement>(null);
  const solo = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const eco = useRef(flight.economical);
  eco.current = flight.economical;
  const { phase, paused, active, level, duo } = run;
  const menu = phase === 'title';
  const result = phase === 'over' || phase === 'won';
  const running = active && !paused && !held;
  const board = vaults[level];
  function start(pair: boolean, at: number) {
    if (held) return;
    sound.enable();
    sound.cue('start');
    run.start(pair, at);
    showHelp(false);
    update();
  }
  function title() {
    sound.stop();
    select(run.unlocked);
    run.phase = 'title';
    run.paused = false;
    showHelp(false);
    update();
  }
  function pause() {
    if (!run.active || run.paused) return;
    sound.stop();
    run.paused = true;
    update();
  }
  function unpause() {
    if (held) return;
    sound.enable();
    showHelp(false);
    run.paused = false;
    update();
  }
  useLayoutEffect(() => {
    if (held) return pause();
    const focus = help || paused ? resume : menu ? solo : result ? again : canvas;
    focus.current?.focus({ preventScroll: true });
  }, [held, paused, help, menu, result]);

  useLayoutEffect(() => {
    if (held || menu) return;
    return play(run, sound, canvas.current!, stick.current!, drop.current!, () => eco.current, update);
  }, [run, sound, held, menu, running]);

  useLayoutEffect(() => {
    if (held) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'KeyP' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !run.active) return;
      e.preventDefault();
      if (run.paused) unpause();
      else pause();
    };
    const hide = () => {
      if (document.hidden) pause();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [run, sound, held]);

  useLayoutEffect(
    () => () => {
      if (run.active) run.paused = true;
      sound.stop();
    },
    [run, sound],
  );

  const label = paused ? 'Resume Vault Tanks' : active ? 'Pause' : 'How to play';
  return (
    <>
      <div
        className="rush-stage vault-tanks"
        data-phase={phase}
        data-mission={level + 1}
        data-running={running}
        data-duo={duo}
      >
        <div className="vt-game" data-show={!menu} inert={!running}>
          <Dashboard run={run} />
          <div className="vt-table">
            <canvas
              ref={canvas}
              aria-label="Vault Tanks playfield"
              tabIndex={-1}
              onContextMenu={(e) => e.preventDefault()}
            />
          </div>
          <div className="vt-pad">
            <div ref={stick} aria-label="Drive" role="group">
              <i />
            </div>
            <span>Tap to fire</span>
            <button ref={drop} aria-label="Drop mine">
              <Bomb size={21} />
              Mine
            </button>
          </div>
        </div>
        <div className="vt-notices" aria-live="polite">
          <div data-show={phase === 'ready'} aria-hidden={phase !== 'ready'}>
            <small>
              Mission {mission(level)} · {chapters[Math.floor(level / 5)]}
            </small>
            <strong>{board.name}</strong>
            <span>{board.tip}</span>
          </div>
          <div data-show={phase === 'clear'} aria-hidden={phase !== 'clear'}>
            <strong>{(level + 1) % 5 === 0 ? 'Vault cleared!' : 'Mission clear!'}</strong>
          </div>
          <div data-show={phase === 'lost'} aria-hidden={phase !== 'lost'}>
            <strong>Tank down!</strong>
            <span>{run.lives === 1 ? 'Last life' : run.lives + ' lives left'}</span>
          </div>
        </div>
        <section className="vt-menu" data-show={menu} inert={!menu || help}>
          <div className="vt-intro">
            <Logo />
            <div className="vt-select">
              <span data-show={!run.unlocked} aria-hidden={!!run.unlocked}>
                20 missions · 4 vaults
              </span>
              <div data-show={!!run.unlocked} inert={!run.unlocked}>
                <button
                  aria-label="Previous mission"
                  onClick={() => select(selected ? selected - 1 : run.unlocked)}
                >
                  <ChevronLeft />
                </button>
                <RuntimeText text={mission(selected) + ' · ' + vaults[selected].name} />
                <button aria-label="Next mission" onClick={() => select((selected + 1) % (run.unlocked + 1))}>
                  <ChevronRight />
                </button>
              </div>
            </div>
            <button className="vt-primary" ref={solo} onClick={() => start(false, selected)}>
              <Play fill="currentColor" />
              Play solo
            </button>
            <button className="vt-secondary" onClick={() => start(true, selected)}>
              <Users />
              Two players
            </button>
          </div>
        </section>
        <section className="vt-overlay" data-show={paused || help} inert={!paused && !help}>
          <Panel visible={paused || help}>
            <small>{paused ? 'Mission ' + mission(level) + ' · ' + board.name : 'Vault Tanks'}</small>
            <h2>{paused ? 'Paused' : 'How to play'}</h2>
            <Instructions duo={duo || help} />
            <div className="vt-actions">
              <button className="vt-primary" ref={resume} onClick={unpause}>
                <Play fill="currentColor" />
                {paused ? 'Resume' : 'Got it'}
              </button>
              <button className="vt-secondary" data-show={paused} inert={!paused} onClick={title}>
                End run
              </button>
            </div>
          </Panel>
        </section>
        <section className="vt-overlay" data-show={result} inert={!result}>
          <Panel visible={result} result>
            <Trophy size={40} />
            <small>
              Mission {mission(level)} / {vaults.length} · {board.name}
            </small>
            <h2>{phase === 'won' ? 'Vaults complete!' : 'Game over'}</h2>
            <div className="vt-stats">
              <span>
                <b>{number(run.score)}</b>Score
              </span>
              <span>
                <b>{run.banked}</b>Bank shots
              </span>
              <span>
                <b>{number(run.best[Number(duo)])}</b>Best
              </span>
            </div>
            <p>
              {duo
                ? 'Knockouts · Blue ' + run.knockouts[0] + ' · Purple ' + run.knockouts[1]
                : count(run.knockouts[0], 'knockout')}
            </p>
            <div className="vt-actions">
              <button ref={again} className="vt-primary" onClick={() => start(duo, run.startLevel)}>
                <RotateCcw />
                Play again
              </button>
              <button className="vt-secondary" onClick={title}>
                Main menu
              </button>
            </div>
          </Panel>
        </section>
      </div>
      <div className="rush-keys vt-keys" inert={held}>
        <span>
          <kbd>WASD</kbd> Drive <kbd>Click</kbd> Fire <kbd>Space</kbd> Mine
          <span data-duo={!menu && duo}>P2 · Arrows / J L / K / I</span>
        </span>
        <Volume sound={sound} quiet={running} />
        <button
          className="vt-guide"
          disabled={help || result}
          aria-label={label}
          onClick={() => (paused ? unpause() : active ? pause() : showHelp(true))}
        >
          <span data-show={!active}>
            <CircleHelp size={16} />
            How to play
          </span>
          <span data-show={active && !paused}>
            <CirclePause size={16} />
            Pause <kbd>P</kbd>
          </span>
          <span data-show={paused}>
            <Play size={16} />
            Resume
          </span>
        </button>
      </div>
    </>
  );
}
