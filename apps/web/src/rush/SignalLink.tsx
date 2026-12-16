import { useState, type CSSProperties } from 'react';
import { Bot, Cpu, RotateCcw } from 'lucide-react';
import { pilots, type Flight } from './activity';
import { circuit, ports, powered, rotate } from './circuit';
import type { ArcadeSound } from './sound';
import { Volume } from './Volume';

export default function Circuit({
  session,
  flight,
  held,
  sound,
}: {
  session: ReturnType<typeof circuit>;
  flight: Flight;
  held: boolean;
  sound: ArcadeSound;
}) {
  const [board, show] = useState(session);
  const { tiles, moves, size, level } = board;
  const live = powered(tiles);
  const won = live.size === tiles.length;
  function save(next: typeof board) {
    Object.assign(session, next);
    show(next);
  }
  return (
    <div style={{ '--signal': pilots[flight.pilot] } as CSSProperties}>
      <div className="rush-stage circuit-stage" data-eco={flight.economical}>
        <div className="circuit-grid" style={{ gridTemplateColumns: 'repeat(' + size + ',1fr)' }}>
          {tiles.map((mask, i) => {
            const connected = live.has(i);
            const sides = ports.flatMap((bit, j) =>
              mask & bit ? ['north east south west'.split(' ')[j]] : [],
            );
            return (
              <button
                key={i}
                disabled={held || won}
                aria-label={`Rotate tile ${i + 1}, ${i === 0 ? 'source, ' : ''}${connected ? 'connected' : 'offline'}, ${sides.join(', ')}`}
                data-live={connected}
                onClick={() => {
                  const next = tiles.slice();
                  next[i] = rotate(mask);
                  const count = powered(next).size;
                  sound.cue(
                    count === tiles.length
                      ? 'win'
                      : count > live.size
                        ? 'link'
                        : count < live.size
                          ? 'unlink'
                          : 'turn',
                  );
                  save({ ...board, tiles: next, moves: moves + 1 });
                }}
              >
                <svg viewBox="0 0 100 100" aria-hidden>
                  {ports.map((bit, d) =>
                    mask & bit ? (
                      <path
                        key={bit}
                        transform={`rotate(${90 * d} 50 50)`}
                        d="M50 50V0"
                        stroke="currentColor"
                        strokeWidth="9"
                      />
                    ) : null,
                  )}
                  <circle
                    cx="50"
                    cy="50"
                    r={i === 0 ? 26 : 12}
                    fill="#161c38"
                    stroke="currentColor"
                    strokeWidth="6"
                  />
                  {i === 0 && <Bot x={32} y={32} width={36} height={36} />}
                </svg>
              </button>
            );
          })}
        </div>
        {won && !held && (
          <div className="rush-curtain" data-won>
            <Cpu />
            <h3>Network online</h3>
            <p>
              {tiles.length} nodes · {moves} {moves === 1 ? 'move' : 'moves'}
            </p>
            <button
              className="gold"
              onClick={() => {
                sound.stop();
                sound.cue('start');
                save(circuit(level + 1));
              }}
            >
              Next network
            </button>
          </div>
        )}
      </div>
      <div className="rush-keys circuit-keys">
        <span>Rotate tiles to connect every node to the bot</span>
        <span>
          #{level + 1} · {live.size}/{tiles.length} online · {moves} {moves === 1 ? 'move' : 'moves'}
        </span>
        <Volume sound={sound} />
        <button
          disabled={held}
          data-tip="Reset network"
          aria-label="Reset network"
          onClick={() => {
            sound.stop();
            sound.cue('reset');
            save(circuit(level));
          }}
        >
          <RotateCcw size={16} />
        </button>
      </div>
    </div>
  );
}
