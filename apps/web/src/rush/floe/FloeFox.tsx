import { memo, useEffectEvent, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CircleHelp,
  CirclePause,
  Grid2X2,
  Lightbulb,
  LockKeyhole,
  Play,
  RotateCcw,
  Undo2,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import { RuntimeText } from '../../RuntimeCheck';
import { Volume } from '../Volume';
import type { Flight } from '../activity';
import type { ArcadeSound } from '../sound';
import { Atlas, Stamp } from './Art';
import { Board, type Frame } from './Board';
import { Coast } from './Coast';
import { Logo } from './Logo';
import { useInput } from './input';
import { seas, stagesPerSea, type Mode, type Stage } from './levels';
import { directions, FloeRun, neighbor, points, route, type Direction, type Position } from './run';
import './floe.css';

export type FloeSession = { mode?: Mode; classic?: FloeRun; slide?: FloeRun };
type Props = { session: FloeSession; held: boolean; flight: Flight; sound: ArcadeSound };
const number = (value: number) => value.toLocaleString('en-US');
const starCount = (n: number) => n + (n === 1 ? ' star' : ' stars');
const stageNumber = (i: number) => String(i + 1).padStart(2, '0');
const arrows = [ChevronUp, ChevronRight, ChevronDown, ChevronLeft];
const modeNames = { classic: 'Classic', slide: 'Slide' };
const modeKey = 'arcade.floe.mode';

function savedMode(): Mode {
  try {
    return localStorage.getItem(modeKey) === 'slide' ? 'slide' : 'classic';
  } catch {
    return 'classic';
  }
}

function instruction({ board, level, pos: { sun, ice } }: FloeRun) {
  if (level === 0 && board.mode === 'slide') return 'Snowflake blocks stop you. Avoid water!';
  if (level === 0) return 'Reach the lighthouse. The ice melts behind you.';
  if (level === 1) return 'Collect the star and melt every tile for a perfect trail.';
  if (level === 6) return 'Blue ice has two layers. Cross it twice.';
  if (level >= 12 && level < 18 && !sun) return 'Catch the sun to raise the gold bridge.';
  if (level === 12 && ice[board.cells.indexOf('=')]) return 'The gold bridge is ready to cross.';
  if ((level === 18 || level === 19) && board.portals.every((p) => ice[p]))
    return board.mode === 'slide'
      ? 'Keep sliding in the same direction through portals.'
      : 'Purple portals link the islands. They work once.';
  if (level >= 21 && !sun) return 'Raise the bridge with the sun. Use the portals once.';
  return 'Melt every layer for a perfect trail.';
}

function crossing(board: Stage, from: Position, to: Position, reverse = false) {
  const through = board.portals.find((p) => p !== from.at && from.ice[p] && !to.ice[p]);
  if (through === undefined) return;
  // A slide can span both islands. Reappear at its start on undo.
  return {
    from: from.at,
    through: reverse && board.mode === 'slide' ? from.at : through,
    to: to.at,
    reverse,
  };
}

// Freeze the contents of an outgoing sheet until its fade has finished.
const Contents = memo(
  ({ children }: { children: ReactNode; show: boolean }) => <div className="ff-card">{children}</div>,
  (_, next) => !next.show,
);

function Sheet({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <section className="ff-sheet" data-show={show} aria-hidden={!show} inert={!show}>
      <Contents show={show}>{children}</Contents>
    </section>
  );
}

function Guide({ mode }: { mode: Mode }) {
  return (
    <div className="ff-guide">
      <p>
        <Stamp type={mode === 'slide' ? 'hard' : 'tower'} />
        {mode === 'slide'
          ? 'Slide to the lighthouse. Snowflake blocks stop you. Open water means a fall.'
          : 'Hop one tile at a time to the lighthouse. Ice melts behind you.'}
      </p>
      <p>
        <Stamp type="star" />
        Get the star and melt every layer for a perfect trail. Undo a{' '}
        {mode === 'slide' ? 'whole slide' : 'step'} anytime.
      </p>
      <p>
        <Stamp type="double" />
        Blue ice takes two passes to melt.
      </p>
      <p>
        <Stamp type="sun" />
        Grab the sun to raise the gold bridge.
      </p>
      <p>
        <Stamp type="portal" />
        {mode === 'slide'
          ? 'Slide through a portal and keep going. Each pair works once.'
          : 'Step into a purple portal to leap to its twin. Each pair works once.'}
      </p>
    </div>
  );
}

export default function FloeFox({ session, flight, held, sound }: Props) {
  const [run, setRun] = useState(() => {
    const mode = (session.mode ??= savedMode());
    return (session[mode] ??= new FloeRun(mode));
  });
  const [, update] = useReducer((n: number) => n + 1, 0);
  const [overlay, open] = useState<'levels' | 'guide'>();
  const [hint, suggest] = useState<Direction | 'undo'>();
  const [jump, warp] = useState<Frame['jump']>();
  const [bump, hit] = useState<Frame['bump']>();
  const [outgoing, fade] = useState<Frame>();
  const [attempt, restart] = useReducer((n: number) => n + 1, 0);
  const root = useRef<HTMLDivElement>(null);
  const turn = useRef<Direction | undefined>(undefined);
  const { phase, board, pos, level, records, stages, mode, sliding } = run;
  const modeName = modeNames[mode];
  const screen = overlay ?? phase;
  const title = phase === 'title';
  const active = screen === 'play' && !held;
  const final = level === stages.length - 1;
  const perfect = pos.melted === board.total;
  const allClear = records.length === stages.length;
  const playLabel = allClear ? 'Play again' : records.length ? 'Continue' : 'Play';
  const stars = records.filter((r) => r.star).length;
  const trails = records.filter((r, i) => r.melted === stages[i].total).length;
  const tip =
    hint === 'undo'
      ? 'Undo a ' + (mode === 'slide' ? 'slide' : 'step') + ' to get back on a perfect route.'
      : hint
        ? (mode === 'slide' ? 'Slide ' : 'Move ') + hint + ' for a perfect trail.'
        : instruction(run);

  function chooseMode(next: Mode) {
    if (held || screen !== 'title' || mode === next) return;
    session.mode = next;
    setRun((session[next] ??= new FloeRun(next)));
    try {
      localStorage.setItem(modeKey, next);
    } catch {
      // The in-memory session still remembers the choice.
    }
  }

  function pause() {
    if (run.phase !== 'play') return;
    turn.current = undefined;
    run.phase = 'paused';
    sound.stop();
    update();
  }
  function resume() {
    if (held) return;
    sound.enable();
    if (run.phase === 'paused') run.phase = 'play';
    open(undefined);
    update();
  }
  function contact(direction: Direction) {
    const at = neighbor(board.width, run.pos.at, direction);
    if (board.cells[at] !== '#') return;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) hit({ at, direction });
    sound.floeBump();
  }
  function moved(before: Position) {
    const after = run.pos;
    const portal = crossing(board, before, after);
    if (before !== after) {
      warp(portal);
      if (after.fallen) sound.floeSplash();
      else if (portal) sound.floeWarp();
      else if (after.star !== before.star) sound.pickup(4);
      else if (after.sun !== before.sun) sound.cue('start');
      else sound.floeStep(after.melted, before.ice[before.at] === 2);
    }
    if (run.phase === 'trapped') sound.cue('timeout', 0.14);
    if (run.phase === 'clear') {
      if (after.melted === board.total) sound.finish();
      else sound.cue('win', 0.1);
    }
    update();
    return mode === 'classic' && !portal && run.phase === 'play';
  }
  function step(dir: Direction) {
    if (held || run.phase !== 'play') return false;
    if (run.sliding) {
      // Remember one early turn, but never change course mid-slide.
      turn.current = dir;
      return false;
    }
    const before = run.pos;
    const animate = mode === 'slide' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const movedFox = run.step(dir, animate);
    if (mode === 'slide' && !run.sliding && !run.pos.fallen && run.pos.at !== board.exit) contact(dir);
    if (!movedFox) return false;
    suggest(undefined);
    return moved(before);
  }
  const advance = useEffectEvent(() => {
    if (!active || !run.sliding) return;
    const before = run.pos;
    const direction = run.advance();
    if (direction) contact(direction);
    moved(before);
    if (!run.sliding && turn.current) {
      const dir = turn.current;
      turn.current = undefined;
      step(dir);
    }
  });
  useLayoutEffect(() => {
    if (!active || !sliding) return;
    const timer = window.setTimeout(() => advance(), pos.fallen ? 480 : jump ? 320 : 125);
    return () => clearTimeout(timer);
  }, [active, sliding, pos, jump]);

  const input = useInput(active, held, step, action, pause);
  function start(at: number) {
    if (held) return;
    input.stop();
    turn.current = undefined;
    if (!title) fade({ board, pos });
    restart();
    run.start(at);
    hit(undefined);
    open(undefined);
    suggest(undefined);
    warp(undefined);
    sound.stop();
    sound.enable();
    sound.cue(at === level && !title ? 'reset' : 'start');
    update();
  }
  function action(name: 'pause' | 'undo' | 'retry' | 'hint') {
    if (held || overlay || title) return;
    input.stop();
    if (name === 'pause') return phase === 'paused' ? resume() : pause();
    if (phase === 'paused') return;
    if (name === 'retry') return start(level);
    if (name === 'hint' && active && !sliding) {
      suggest(route(board, pos, true) ?? 'undo');
      sound.cue('preview');
    }
    if (name === 'undo' && run.history.length) {
      turn.current = undefined;
      const before = run.pos;
      run.undo();
      hit(undefined);
      warp(crossing(board, run.pos, before, true));
      suggest(undefined);
      sound.stop();
      sound.cue('unlink');
      update();
    }
    root.current?.focus({ preventScroll: true });
  }
  function home() {
    run.home();
    hit(undefined);
    suggest(undefined);
    warp(undefined);
    sound.stop();
    open(undefined);
    update();
  }

  useLayoutEffect(() => {
    if (held) return pause();
    const target = root.current?.querySelector<HTMLElement>(
      '[data-show="true"]:not([inert]) [data-primary="true"]',
    );
    (target ?? root.current)?.focus({ preventScroll: true });
  }, [screen, held]);

  useLayoutEffect(() => {
    if (!outgoing) return;
    const timer = window.setTimeout(() => fade(undefined), 240);
    return () => clearTimeout(timer);
  }, [outgoing]);

  useLayoutEffect(
    () => () => {
      if (run.phase === 'play') run.phase = 'paused';
      sound.stop();
    },
    [run, sound],
  );

  return (
    <>
      <div
        ref={root}
        className="rush-stage floe-fox"
        tabIndex={-1}
        data-screen={screen}
        data-mode={mode}
        data-sliding={sliding}
        data-level={level + 1}
        data-running={active}
        data-eco={flight.economical || held}
      >
        <Atlas />
        <div className="ff-play" data-show={!title} inert={!active}>
          <Coast sea={board.sea} />
          <div className="ff-hud">
            <div>
              <small>
                {modeName} <RuntimeText text={stageNumber(level)} />
              </small>
              <RuntimeText text={board.name} />
            </div>
            <div>
              <div
                className="ff-star-count"
                data-got={pos.star}
                aria-label={pos.star ? 'Star collected' : 'Star to collect'}
              >
                <Stamp type="star" />
              </div>
              <div className="ff-count" aria-label={pos.melted + ' of ' + board.total + ' layers melted'}>
                <Stamp type="ice" />
                <RuntimeText text={pos.melted + ' / ' + board.total} />
              </div>
            </div>
          </div>
          <div
            className="ff-field"
            onAnimationEnd={(event) => {
              if (event.animationName === 'ff-impact') hit(undefined);
            }}
          >
            {outgoing && <Board {...outgoing} leave />}
            <Board
              key={attempt}
              animate={!held && !overlay && !title && phase !== 'paused'}
              eco={!active || flight.economical}
              board={board}
              pos={pos}
              jump={jump}
              bump={bump}
              hint={hint === 'undo' ? undefined : hint}
              move={input.move}
            />
          </div>
          <div className="ff-tip" data-hint={!!hint} aria-live="polite">
            <RuntimeText text={tip} />
          </div>
          <div className="ff-pad" role="group" aria-label="Move fox">
            {directions.map((dir, i) => {
              const Arrow = arrows[i];
              return (
                <button key={dir} aria-label={'Move ' + dir} onClick={() => input.move(dir)}>
                  <Arrow />
                </button>
              );
            })}
          </div>
        </div>
        <section
          className="ff-home"
          data-show={title}
          aria-hidden={screen !== 'title'}
          inert={screen !== 'title'}
        >
          <div
            className="ff-intro"
            onKeyDown={(event) => {
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              chooseMode(event.key === 'ArrowLeft' ? 'classic' : 'slide');
              event.currentTarget.querySelector<HTMLButtonElement>('.ff-go')?.focus({ preventScroll: true });
            }}
          >
            <Logo />
            <div className="ff-modes" role="group" aria-label="Game mode">
              {(['classic', 'slide'] as const).map((choice) => (
                <button key={choice} aria-pressed={mode === choice} onClick={() => chooseMode(choice)}>
                  <svg viewBox="0 0 16 12" fill="currentColor" shapeRendering="crispEdges" aria-hidden>
                    <path d="M5 1h3v2h2v2h2v2h-2v2H8v2H5V9h2V7h2V5H7V3H5z" />
                    {choice === 'slide' && <path d="M0 1h3v2h2v2h2v2H5v2H3v2H0V9h2V7h2V5H2V3H0z" />}
                  </svg>
                  {modeNames[choice]}
                </button>
              ))}
              <div className="ff-rule" aria-live="polite">
                <RuntimeText text={mode === 'slide' ? 'Bump blocks to stop' : 'One tile at a time'} />
              </div>
            </div>
            <button data-primary="true" className="ff-go" onClick={() => start(allClear ? 0 : run.unlocked)}>
              {['Play', 'Continue', 'Play again'].map((label) => (
                <span key={label} data-show={label === playLabel} aria-hidden={label !== playLabel}>
                  <Play fill="currentColor" />
                  {label}
                </span>
              ))}
            </button>
            <button className="ff-alt" onClick={() => open('levels')}>
              <Grid2X2 />
              Stage select
            </button>
            <div className="ff-record">
              <RuntimeText
                text={
                  records.length
                    ? number(run.total) + ' pts  ·  ' + stars + ' / 24 stars'
                    : '24 stages  ·  4 seas'
                }
              />
            </div>
          </div>
          <Stamp type="glint" />
          <Stamp type="glint" />
          <Stamp type="glint" />
        </section>
        <Sheet show={screen === 'guide' || screen === 'paused'}>
          <small>
            {modeName} · {title ? 'Floe Fox' : 'Stage ' + stageNumber(level) + ' · ' + board.name}
          </small>
          <h2>{title ? 'How to play' : 'Paused'}</h2>
          <Guide mode={mode} />
          <div className="ff-buttons">
            <button className="ff-go" data-primary="true" onClick={resume}>
              {title ? 'Got it' : 'Resume'}
            </button>
            {!title && (
              <>
                <button className="ff-alt" onClick={() => open('levels')}>
                  Stage select
                </button>
                <button className="ff-alt" onClick={home}>
                  Main menu
                </button>
              </>
            )}
          </div>
        </Sheet>
        <Sheet show={screen === 'levels'}>
          <h2>Stage select</h2>
          <div className="ff-levels">
            {seas.map((sea, row) => (
              <div key={sea}>
                <b>{sea}</b>
                {stages.slice(row * stagesPerSea, (row + 1) * stagesPerSea).map((stage, col) => {
                  const i = row * stagesPerSea + col,
                    best = records[i],
                    locked = i > run.unlocked;
                  const done = best?.melted === stage.total;
                  return (
                    <button
                      key={i}
                      onClick={() => start(i)}
                      disabled={locked}
                      data-done={done}
                      data-primary={i === run.unlocked}
                      aria-label={`Stage ${i + 1} · ${stage.name}`}
                      title={stage.name + (best ? ' · ' + number(points(stage, best)) + ' pts' : '')}
                    >
                      {locked ? <LockKeyhole /> : stageNumber(i)}
                      {best?.star && <Stamp type="star" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <small>
            {modeName} · {trails} perfect · {starCount(stars)} · {number(run.total)} pts
          </small>
          <button className="ff-alt" onClick={() => open(undefined)}>
            <ArrowLeft />
            Back
          </button>
        </Sheet>
        <Sheet show={screen === 'trapped' || screen === 'fallen'}>
          <small>
            {modeName} {stageNumber(level)} · {board.name}
          </small>
          <h2>{screen === 'fallen' ? 'Splash!' : 'Stranded!'}</h2>
          <p>
            {screen === 'fallen'
              ? 'You slid into the water. Aim for a snowflake block to stop.'
              : 'The path to the lighthouse is gone.'}
          </p>
          <div className="ff-buttons">
            <button data-primary="true" className="ff-go" onClick={() => action('undo')}>
              <Undo2 />
              Undo
            </button>
            <button className="ff-alt" onClick={() => start(level)}>
              <RotateCcw />
              Retry
            </button>
          </div>
        </Sheet>
        <Sheet show={screen === 'clear'}>
          <small>
            {modeName} {stageNumber(level)} · {board.name}
          </small>
          <h2>{final ? 'All 24 lights lit!' : perfect ? 'Perfect trail!' : 'Stage clear!'}</h2>
          <div className="ff-tally">
            <span>
              <b>
                {pos.melted}/{board.total}
              </b>
              Melted
            </span>
            <span>
              <b>{pos.star ? '+500' : '—'}</b>Star
            </span>
            <span>
              <b>{number(points(board, pos))}</b>Score
            </span>
          </div>
          <p>
            {final
              ? `${number(run.total)} points · ${starCount(stars)} · ${trails} perfect`
              : perfect
                ? '+1,000 for melting every layer!'
                : 'Melt every layer for a 1,000 point bonus.'}
          </p>
          <div className="ff-buttons">
            <button data-primary="true" className="ff-go" onClick={final ? home : () => start(level + 1)}>
              {final ? 'Main menu' : 'Next stage'}
              <ArrowRight />
            </button>
            <button className="ff-alt" onClick={() => start(level)}>
              <RotateCcw />
              Replay
            </button>
            {!perfect && (
              <button className="ff-alt" onClick={() => action('undo')}>
                Undo
              </button>
            )}
          </div>
        </Sheet>
      </div>
      <div className="rush-keys ff-keys" inert={held}>
        <div className="ff-tools">
          <span data-show={title} aria-hidden={!title}>
            Arrow keys, WASD or swipe to move
          </span>
          <div data-show={!title} aria-hidden={!active} inert={!active}>
            <button onClick={() => action('undo')} disabled={!run.history.length} aria-label="Undo">
              <Undo2 />
              Undo <kbd>Z</kbd>
            </button>
            <button onClick={() => action('retry')} aria-label="Retry">
              <RotateCcw />
              Retry <kbd>R</kbd>
            </button>
            <button onClick={() => action('hint')} disabled={sliding} aria-label="Hint">
              <Lightbulb />
              Hint <kbd>H</kbd>
            </button>
          </div>
        </div>
        <Volume sound={sound} quiet={active} />
        <button
          className="ff-pause"
          aria-label={phase === 'paused' ? 'Resume Floe Fox' : undefined}
          disabled={(!title && !active && screen !== 'paused') || !!overlay}
          onClick={() => (title ? open('guide') : action('pause'))}
        >
          <span data-show={title} aria-hidden={!title}>
            <CircleHelp />
            How to play
          </span>
          <span data-show={!title && phase !== 'paused'} aria-hidden={title || phase === 'paused'}>
            <CirclePause />
            Pause <kbd aria-hidden>P</kbd>
          </span>
          <span data-show={phase === 'paused'} aria-hidden={phase !== 'paused'}>
            <Play />
            Resume
          </span>
        </button>
      </div>
    </>
  );
}
