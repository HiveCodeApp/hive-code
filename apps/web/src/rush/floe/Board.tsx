import { memo, useRef, type CSSProperties, type PointerEvent } from 'react';
import { Fox, Stamp } from './Art';
import { Rim } from './Rim';
import { Water } from './Water';
import type { Stage } from './levels';
import { neighbor, trail, type Direction, type Position } from './run';

type Jump = { from: number; through: number; to: number; reverse: boolean };
export type Frame = { board: Stage; pos: Position; jump?: Jump; bump?: { at: number; direction: Direction } };
type Props = Frame & {
  hint?: Direction;
  leave?: boolean;
  animate?: boolean;
  eco?: boolean;
  move?: (direction: Direction, count: number) => void;
};

function offset(at: number, width: number) {
  return `translate(${(at % width) * 100}%, ${Math.floor(at / width) * 100}%)`;
}

const Tile = memo(function Tile({
  tile,
  depth,
  lit,
  taken,
  variant,
  hint,
}: {
  tile: string;
  depth: number;
  lit: boolean;
  taken: boolean;
  variant: number;
  hint: boolean | 'path';
}) {
  const bridge = tile === '=';
  const open = !bridge || lit;
  const floating = (depth > 0 && open) || tile === 'E';
  return (
    <div
      className="ff-tile"
      data-piece={tile}
      data-depth={depth}
      data-float={floating}
      data-texture={variant}
      data-hint={hint}
    >
      {bridge && (
        <div className="ff-dotted" data-show={!open}>
          <Stamp type="sun" />
        </div>
      )}
      <div className="ff-block">
        <Stamp type="ice" />
        <i className="ff-frost" />
        {tile === '2' && <Stamp type="double" />}
        {tile === '@' && <Stamp type="portal" />}
      </div>
      {tile === 'E' ? (
        <div className="ff-beacon">
          <Stamp type="tower" />
          <i />
        </div>
      ) : (
        <>
          <Stamp type="crack" />
          <Stamp type="chips" />
          <Stamp type="steam" />
        </>
      )}
      {(tile === '*' || tile === '+') && (
        <div className="ff-prize" data-show={!taken}>
          <Stamp type={tile === '*' ? 'star' : 'sun'} />
          <Stamp type="glint" />
        </div>
      )}
      <i className="ff-target" />
    </div>
  );
});

export function Board({ board, pos, jump, bump, hint, move, leave, animate, eco }: Props) {
  const pointer = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const { width, height } = board;
  const { at, facing } = pos;
  // Classic highlights the next tile. Slide also marks the ice crossed on
  // the way to the landing, including the entrance to a portal.
  const path = new Set<number>();
  let target = hint && neighbor(width, at, hint);
  if (hint && board.mode === 'slide') {
    let from = at;
    for (const stop of trail(board, pos, hint)) {
      path.add(neighbor(width, from, hint));
      path.add(stop.at);
      target = from = stop.at;
    }
  }

  function touch(e: PointerEvent<HTMLDivElement>) {
    const p = pointer.current;
    if (!p || e.pointerId !== p.id || !move) return;
    pointer.current = undefined;
    const box = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > Math.min(25, box.width / width / 2)) {
      move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up', 1);
      return;
    }
    const x = Math.floor(((e.clientX - box.left) * width) / box.width);
    const y = Math.floor(((e.clientY - box.top) * height) / box.height);
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const col = x - (at % width),
      row = y - Math.floor(at / width);
    if (col && !row) move(col > 0 ? 'right' : 'left', Math.abs(col));
    if (row && !col) move(row > 0 ? 'down' : 'up', Math.abs(row));
  }

  return (
    <div className="ff-map" data-leave={!!leave} aria-hidden={leave}>
      <div
        className="ff-grid"
        data-bump={bump?.direction}
        role="img"
        aria-label={`${board.name}. Fox ${pos.fallen ? 'in the water ' : ''}at row ${Math.floor(at / width) + 1}, column ${(at % width) + 1}. Lighthouse at row ${Math.floor(board.exit / width) + 1}, column ${(board.exit % width) + 1}.`}
        style={{ '--cols': width, '--rows': height } as CSSProperties}
        onPointerDown={(e) => {
          if (!move || e.button !== 0 || !e.isPrimary) return;
          e.currentTarget.closest<HTMLElement>('.floe-fox')?.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onPointerUp={touch}
        onPointerCancel={() => {
          pointer.current = undefined;
        }}
      >
        <Rim cols={width} rows={height} />
        {Array.from(board.cells, (tile, i) =>
          tile === '#' ? (
            <div className="ff-bumper" key={i} data-hit={bump?.at === i}>
              <Stamp type="hard" />
              <Stamp type="glint" />
            </div>
          ) : tile === '.' ? (
            <div className="ff-rock" key={i} />
          ) : (
            <Tile
              key={i}
              tile={tile}
              depth={pos.ice[i]}
              lit={tile === '=' && pos.sun}
              taken={tile === '*' ? pos.star : tile === '+' && pos.sun}
              variant={(i * 7 + Math.floor(i / width) * 3) % 5}
              hint={target === i || (path.has(i) && 'path')}
            />
          ),
        )}
        <Water board={board} pos={pos} active={!!animate} eco={!!eco} />
        <div
          className="ff-fox"
          data-fallen={pos.fallen}
          data-warp={jump ? (jump.reverse ? 'undo' : 'go') : undefined}
          data-finish={at === board.exit}
          style={
            {
              transform: offset(at, width),
              '--from': jump && offset(jump.from, width),
              '--through': jump && offset(jump.through, width),
              '--to': jump && offset(jump.to, width),
              '--face': facing,
            } as CSSProperties
          }
        >
          <Stamp type="heat" />
          <div
            key={board.mode === 'classic' ? pos.melted : 0}
            data-step={board.mode === 'classic' && !!pos.melted}
          >
            <Fox />
          </div>
          {board.mode === 'slide' && <Stamp type="splash" />}
        </div>
      </div>
    </div>
  );
}
