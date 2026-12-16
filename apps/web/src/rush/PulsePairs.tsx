import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import type { PairAction, PairState } from '../../../../packages/extensions/src/pairs.ts';
import { pilots, type Flight } from './activity';
import './pulse-pairs.css';

const shapes = [
  {
    name: 'comet',
    color: '#ff927e',
    art: (
      <>
        <path d="M8 23 35 4 24 20l21-10-20 29a12 12 0 1 1-17-16Z" />
        <path d="m23 24 13-13M7 16l12-9m13 34 10-12" fill="none" stroke="currentColor" strokeWidth="2" />
        <circle cx="15" cy="31" r="7.5" fill="#922c4d" />
        <circle cx="15" cy="31" r="5.2" fill="#fff7bb" />
      </>
    ),
  },
  {
    name: 'planet',
    color: '#86ccff',
    art: (
      <g transform="rotate(-27 24 24)">
        <circle cx="24" cy="24" r="15.5" />
        <path d="M12 20q11-6 24 0M15 34q8 2 19-1" stroke="white" opacity=".5" fill="none" strokeWidth="3" />
        <path d="M5 25q19 7 38 0" stroke="#234a86" fill="none" strokeWidth="4" />
        <path d="M6 20C-11 31 59 31 42 20" stroke="#d5f6ff" fill="none" strokeWidth="3" />
      </g>
    ),
  },
  {
    name: 'sun',
    color: '#ffca65',
    art: (
      <>
        <circle cx="24" cy="24" r="12" />
        <path d="M17 23q1-5 6-6" stroke="#fff6ce" fill="none" strokeWidth="3" />
        <path
          d="M24 3v4m0 34v4M3 24h4m34 0h4M9 9l3 3m24 24 3 3M9 39l3-3m24-24 3-3"
          stroke="currentColor"
          strokeWidth="4"
        />
      </>
    ),
  },
  {
    name: 'crescent',
    color: '#c4a2ff',
    art: (
      <>
        <path d="M26 4a20 20 0 1 0 18 27A18 18 0 0 1 26 4Z" />
        <path d="M35 6q1 10 9 11-8 1-9 10-2-9-9-10 7-1 9-11Z" fill="#fff2cf" />
        <circle cx="14" cy="27" r="3" fill="#8463cf" />
        <circle cx="20" cy="34" r="2" fill="#8463cf" />
      </>
    ),
  },
  {
    name: 'rocket',
    color: '#ff92c8',
    art: (
      <g transform="rotate(38 24 24)">
        <path d="M17 20q-8 4-7 16l8-4h12l8 4q1-12-7-16Z" />
        <path d="M24 2q-12 9-7 29h14Q36 11 24 2Z" fill="#fff2f5" />
        <path d="M24 2q-4 3-6 9h12q-2-6-6-9Z" />
        <circle cx="24" cy="20" r="4.5" fill="#7f346b" />
        <path d="M19 34q0 6 5 12 5-6 5-12Z" fill="#ffae58" />
        <path d="M22 34l2 7 2-7Z" fill="#fff7bb" />
      </g>
    ),
  },
  {
    name: 'crystal',
    color: '#56f4d2',
    art: (
      <>
        <path d="m4 18 9-12h22l9 12-20 25Z" />
        <path d="M4 18h40L24 43Z" fill="#128e92" />
        <path d="m24 43-9-25 9-12 9 12Z" />
        <path d="m13 6 2 12H4Zm11 0 9 12H15Z" fill="#d3fff2" />
      </>
    ),
  },
  {
    name: 'satellite',
    color: '#b9e877',
    art: (
      <g transform="rotate(-30 24 24)">
        <path d="M2 16h11v16H2Zm33 0h11v16H35Z" />
        <path d="M7.5 16v16m33-16v16M2 24h44" stroke="#396a58" strokeWidth="2" />
        <rect x="17" y="14" width="14" height="21" rx="3" fill="#e4ffcd" />
        <path d="M16 6a8 6 0 0 0 16 0ZM24 35v8" stroke="currentColor" strokeWidth="3" />
        <circle cx="24" cy="43" r="2.5" />
      </g>
    ),
  },
  {
    name: 'star',
    color: '#ffb05c',
    art: (
      <>
        <path d="m24 2 6 14 16 2-12 11 3 15-13-8-13 8 3-15L2 18l16-2Z" />
        <path d="m24 2 0 23 22-7-16-2Zm0 23-13 19 3-15L2 18Z" fill="#fff2a8" />
        <path d="m24 25 13 19-13-8Z" fill="#d16c43" />
      </>
    ),
  },
];

function CardFace({ shape }: { shape?: number }) {
  // Keep the outgoing symbol during a flip, including a replay with a new deck.
  const [last, remember] = useState(shape);
  if (shape !== undefined && shape !== last) remember(shape);
  const symbol = last === undefined ? undefined : shapes[last];
  return (
    <span aria-hidden className="pulse-front" style={{ color: symbol?.color }}>
      <svg viewBox="0 0 48 48" fill="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {symbol?.art}
      </svg>
      <svg className="pulse-check" viewBox="0 0 16 16">
        <circle cx="8" cy="8" r="8" fill="currentColor" />
        <path d="m4 8 3 3 5-6" fill="none" stroke="#102438" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

const cardBack = (
  <span aria-hidden className="pulse-back">
    <svg viewBox="0 0 72 72" fill="none" stroke="currentColor" strokeLinejoin="round">
      <circle cx="36" cy="36" r="29" opacity=".35" strokeDasharray="1 4.7" strokeWidth="2" />
      <path d="M14 29a23 23 0 0 1 44 0m0 14a23 23 0 0 1-44 0" opacity=".55" strokeWidth="1.5" />
      <path d="M5 36h19l6-10 8 21 6-11h23" strokeLinecap="round" strokeWidth="3.4" />
    </svg>
  </span>
);

function Counter({ value }: { value: number }) {
  const [pair, update] = useState({ before: '', current: value });
  if (pair.current !== value) update({ before: String(pair.current), current: value });
  return (
    <b className="pulse-count" key={value} data-before={pair.before}>
      <span>{value}</span>
    </b>
  );
}

// Center shorter first and last rows on five- and seven-pair boards.
function layout(pairs: number, portrait: boolean) {
  const columns = portrait ? Math.ceil(pairs / 2) : Math.min(4, pairs);
  const rows = Math.ceil((2 * pairs) / columns);
  const cells = Array.from({ length: rows }, (_, y) => {
    const inset = columns * rows > pairs * 2 && (y === 0 || y === rows - 1);
    return Array.from({ length: columns - Number(inset) }, (_, x) => ({ x: inset ? x + 0.5 : x, y }));
  }).flat();
  return { columns, rows, cells };
}

function navigate(event: KeyboardEvent<HTMLButtonElement>) {
  const { currentTarget: card, key, altKey, ctrlKey, metaKey, shiftKey } = event;
  if (altKey || ctrlKey || metaKey || shiftKey || !key.startsWith('Arrow')) return;
  event.preventDefault();
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const direction = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const x = card.offsetLeft;
  const y = card.offsetTop;
  const distance = (other: HTMLButtonElement) =>
    Math.abs(other.offsetLeft - x) + 2 * Math.abs(other.offsetTop - y);
  const candidates = Array.from(card.parentElement!.querySelectorAll('button')).filter((other) =>
    horizontal
      ? other.offsetTop === y && (other.offsetLeft - x) * direction > 0
      : (other.offsetTop - y) * direction > 0,
  );
  candidates.sort((a, b) => distance(a) - distance(b))[0]?.focus({ preventScroll: true });
}

function useMismatch(state: PairState, held: boolean, act: (action: PairAction) => void) {
  const { round, moves } = state;
  const mismatch = state.open.length === 2;
  const clock = useRef({ round: 0, moves: 0, left: 0 });
  const send = useEffectEvent((action: PairAction) => {
    if (!held) act(action);
  });
  useLayoutEffect(() => {
    if (!mismatch || held) return;
    if (clock.current.round !== round || clock.current.moves !== moves)
      clock.current = { round, moves, left: 1050 };
    const started = performance.now();
    const timer = window.setTimeout(() => send({ type: 'settle', round, moves }), clock.current.left);
    return () => {
      clearTimeout(timer);
      clock.current.left = Math.max(0, clock.current.left - (performance.now() - started));
    };
  }, [mismatch, held, round, moves]);
}

export default function PulsePairs({
  state,
  act,
  held,
  flight,
}: {
  state: PairState;
  act: (action: PairAction) => void;
  held: boolean;
  flight: Flight;
}) {
  const { deck, open, matched, config, moves, round } = state;
  const { pairs } = config;
  const won = matched.length === deck.length;
  const [winningMoves, record] = useState(moves);
  // Keep the score visible while the win screen fades out over the next deal.
  if (won && winningMoves !== moves) record(moves);
  const mismatch = open.length === 2;
  const wide = layout(pairs, false);
  const tall = layout(pairs, true);
  const grid = useRef<HTMLDivElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  useMismatch(state, held, act);
  useLayoutEffect(() => {
    if (held) return;
    const target = won ? again.current : grid.current?.querySelector('button[data-face="down"]');
    if (target instanceof HTMLButtonElement) target.focus({ preventScroll: true });
  }, [won, held, round]);

  function replay() {
    if (!held) act({ type: 'replay' });
  }

  const progress =
    matched.length / 2 + ' of ' + pairs + ' pairs in ' + moves + (moves === 1 ? ' move' : ' moves');
  const revealed = open.map((i) => 'Card ' + (i + 1) + ', ' + shapes[deck[i]].name).join('. ');
  return (
    <>
      <div
        className="rush-stage pulse-stage"
        data-eco={flight.economical}
        data-palette={config.palette}
        data-round={round}
      >
        <svg className="pulse-sky" aria-hidden viewBox="0 0 960 540" preserveAspectRatio="xMidYMid slice">
          <g fill="none" stroke="currentColor" transform="rotate(-18 480 270)">
            <ellipse cx="480" cy="270" rx="460" ry="215" />
            <ellipse cx="480" cy="270" rx="520" ry="245" strokeDasharray="3 7" />
            <circle cx="20" cy="270" r="6" />
            <circle cx="940" cy="270" r="6" />
          </g>
          <g className="pulse-signals" fill={pilots[flight.pilot]}>
            {[
              [86, 170],
              [872, 320],
              [103, 334],
              [900, 225],
              [52, 238],
              [839, 93],
              [64, 291],
              [892, 125],
            ].map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={i < 2 ? 5 : 3} data-active={i < flight.count} />
            ))}
          </g>
          <path
            d="M72 86q11 0 11-14 0 14 11 14-11 0-11 14 0-14-11-14Zm781 342q14 0 14-17 0 17 14 17-14 0-14 17 0-17-14-17Z"
            fill="currentColor"
          />
        </svg>
        <div
          className="pulse-table"
          style={
            {
              '--wide-columns': wide.columns,
              '--wide-rows': wide.rows,
              '--tall-columns': tall.columns,
              '--tall-rows': tall.rows,
            } as CSSProperties
          }
        >
          <div className="pulse-score" aria-hidden>
            <span>
              Pairs{' '}
              <strong>
                <Counter value={matched.length / 2} /> / {pairs}
              </strong>
            </span>
            <div className="pulse-meter">
              {Array.from({ length: pairs }, (_, i) => (
                <i key={i} data-lit={matched.length > i * 2} />
              ))}
            </div>
            <span>
              Moves <Counter value={moves} />
            </span>
          </div>
          <div
            ref={grid}
            className="pulse-grid"
            role="group"
            aria-label="Pulse Pairs cards"
            aria-describedby="pulse-help"
            inert={held || won}
            data-mismatch={mismatch}
          >
            {deck.map((shape, i) => {
              const face = matched.includes(i) ? 'matched' : open.includes(i) ? 'open' : 'down';
              const label =
                face === 'down' ? 'face down' : shapes[shape].name + (face === 'matched' ? ', matched' : '');
              const blocked = held || mismatch || face !== 'down';
              return (
                <button
                  type="button"
                  key={i}
                  className="pulse-card"
                  data-face={face}
                  aria-label={'Card ' + (i + 1) + ', ' + label}
                  aria-disabled={blocked}
                  tabIndex={face === 'matched' ? -1 : 0}
                  style={
                    {
                      '--wide-x': wide.cells[i].x,
                      '--wide-y': wide.cells[i].y,
                      '--tall-x': tall.cells[i].x,
                      '--tall-y': tall.cells[i].y,
                    } as CSSProperties
                  }
                  onKeyDown={navigate}
                  onClick={() => {
                    if (!blocked) act({ type: 'flip', index: i });
                  }}
                >
                  {cardBack}
                  <CardFace shape={face === 'down' ? undefined : shape} />
                </button>
              );
            })}
          </div>
        </div>
        <div className="pulse-report" role="status" aria-atomic="true">
          {revealed ? revealed + (mismatch ? '. No match.' : '. Pick another card.') : progress}
        </div>
        <div className="pulse-win" data-visible={won} inert={!won || held}>
          <svg aria-hidden viewBox="0 0 100 56" fill="currentColor">
            <path d="m50 2 8 16 18 3-13 13 3 18-16-9-16 9 3-18-13-13 18-3Z" />
            <path d="M1 28q10 0 10-12 0 12 10 12-10 0-10 12 0-12-10-12Zm78 0q10 0 10-12 0 12 10 12-10 0-10 12 0-12-10-12Z" />
            <path
              d="m42 27 6 6 11-12"
              stroke="#13203e"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </svg>
          <h3>All pairs found!</h3>
          <p>
            {pairs} pairs in {winningMoves} moves
          </p>
          <button type="button" ref={again} onClick={replay}>
            Play again
          </button>
        </div>
      </div>
      <div className="rush-keys pulse-keys">
        <span id="pulse-help">Flip two cards to find a pair</span>
        <span>
          <kbd>↑ ↓ ← →</kbd> Move <kbd>Enter</kbd> Flip
        </span>
        <button type="button" aria-label="Shuffle and restart" disabled={held || won} onClick={replay}>
          <svg
            aria-hidden
            width="16"
            height="16"
            viewBox="0 0 20 20"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          >
            <path d="M2 5c8 0 7 10 15 10m-3-3 3 3-3 3M2 15q3 0 5-3m5-5q2-2 5-2m-3-3 3 3-3 3" />
          </svg>
          Shuffle
        </button>
      </div>
    </>
  );
}
