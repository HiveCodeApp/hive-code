import { campaigns, type Mode, type Stage } from './levels.ts';

export const directions = ['up', 'right', 'down', 'left'] as const;
export type Direction = (typeof directions)[number];
export type Position = {
  at: number;
  facing: number;
  ice: number[];
  melted: number;
  star: boolean;
  sun: boolean;
  fallen: boolean;
};
type Phase = 'title' | 'play' | 'paused' | 'trapped' | 'fallen' | 'clear';
type StageBest = { star: boolean; melted: number };

function launch(board: Stage): Position {
  return {
    at: board.start,
    facing: board.start % board.width < board.width / 2 ? 1 : -1,
    ice: board.ice.slice(),
    melted: 0,
    star: false,
    sun: false,
    fallen: false,
  };
}

export function neighbor(width: number, at: number, direction: Direction) {
  switch (direction) {
    case 'up':
      return at - width;
    case 'right':
      return at % width === width - 1 ? -1 : at + 1;
    case 'down':
      return at + width;
    case 'left':
      return at % width === 0 ? -1 : at - 1;
  }
}

function canEnter(board: Stage, ice: number[], sun: boolean, tile: number) {
  return tile === board.exit || (ice[tile] > 0 && (board.cells[tile] !== '=' || sun));
}

function landing(board: Stage, target: number) {
  if (board.cells[target] !== '@') return target;
  return board.portals[0] === target ? board.portals[1] : board.portals[0];
}

// A hop consumes the launch tile. Entering a portal also consumes its near end.
// The far end remains under the fox until the next hop.
export function hop(board: Stage, pos: Position, direction: Direction): Position | undefined {
  if (pos.at === board.exit || pos.fallen) return;
  const target = neighbor(board.width, pos.at, direction);
  if (board.cells[target] === '#') return;
  const fallen = !canEnter(board, pos.ice, pos.sun, target);
  if (fallen && board.mode === 'classic') return;
  // A gap (including melted ice and an unraised bridge) is a final step into
  // the sea. Never teleport through an already submerged portal.
  const at = fallen ? target : landing(board, target);
  const ice = pos.ice.slice();
  ice[pos.at]--;
  if (at !== target) ice[target]--;
  return {
    at: board.cells[at] ? at : pos.at,
    facing: direction === 'left' ? -1 : direction === 'right' ? 1 : pos.facing,
    ice,
    melted: pos.melted + (at === target ? 1 : 2),
    star: pos.star || board.cells[at] === '*',
    sun: pos.sun || board.cells[at] === '+',
    fallen,
  };
}

// Each input commits to a single trail. Apply each hop before looking ahead so
// switches, melting ice and the direction of travel through portals all count.
export function trail(board: Stage, pos: Position, direction: Direction) {
  const path: Position[] = [];
  do {
    const next = hop(board, pos, direction);
    if (!next) break;
    path.push(next);
    pos = next;
  } while (board.mode === 'slide');
  return path;
}

export function route(board: Stage, pos: Position, perfect: boolean): Direction | undefined {
  if (board.mode === 'slide') {
    // Branch only where the fox can stop, even when a slide crosses a junction.
    for (const dir of directions) {
      const end = trail(board, pos, dir).at(-1);
      if (!end || end.fallen) continue;
      if (end.at === board.exit ? !perfect || end.melted === board.total : route(board, end, perfect))
        return dir;
    }
    return;
  }
  // Classic has many more paths. Reuse one layer buffer and restore both
  // ends of a warp on backtracking instead of allocating a board per hop.
  const ice = pos.ice.slice();
  function visit(at: number, sun: boolean, left: number): Direction | undefined {
    ice[at]--;
    for (const dir of directions) {
      const target = neighbor(board.width, at, dir);
      if (!canEnter(board, ice, sun, target)) continue;
      if (target === board.exit) {
        if (!perfect || left === 1) return dir;
        continue;
      }
      const next = landing(board, target);
      const warp = next !== target;
      if (warp) ice[target]--;
      if (visit(next, sun || board.cells[next] === '+', left - (warp ? 2 : 1))) return dir;
      if (warp) ice[target]++;
    }
    ice[at]++;
  }
  if (pos.at !== board.exit) return visit(pos.at, pos.sun, board.total - pos.melted);
}

export function points(board: Stage, result: StageBest) {
  return 250 + result.melted * 10 + (result.star ? 500 : 0) + (result.melted === board.total ? 1000 : 0);
}

// Keep the original key and format for existing Classic saves.
const recordKeys = { classic: 'arcade.floe.records', slide: 'arcade.floe.slide.records' };
function readRecords(mode: Mode): StageBest[] {
  const records: StageBest[] = [];
  try {
    const saved = JSON.parse(localStorage.getItem(recordKeys[mode]) || '[]');
    if (Array.isArray(saved)) {
      for (const board of campaigns[mode]) {
        const result = saved[records.length];
        if (
          !result ||
          typeof result.star !== 'boolean' ||
          !Number.isInteger(result.melted) ||
          result.melted < 1 ||
          result.melted > board.total ||
          (!result.star && result.melted === board.total)
        )
          break;
        records.push({ star: result.star, melted: result.melted });
      }
    }
  } catch {
    // A private window may have no storage.
  }
  return records;
}

export class FloeRun {
  records: StageBest[];
  level: number;
  phase: Phase = 'title';
  pos: Position;
  history: Position[] = [];
  private glide?: { direction: Direction; path: Position[] };

  constructor(readonly mode: Mode = 'classic') {
    this.records = readRecords(mode);
    this.level = this.unlocked;
    this.pos = launch(this.board);
  }

  get stages() {
    return campaigns[this.mode];
  }
  get unlocked() {
    return Math.min(this.records.length, this.stages.length - 1);
  }
  get board() {
    return this.stages[this.level];
  }
  get total() {
    return this.records.reduce((sum, result, i) => sum + points(this.stages[i], result), 0);
  }
  get sliding() {
    return this.glide !== undefined;
  }

  home() {
    this.glide = undefined;
    this.phase = 'title';
  }

  start(level: number) {
    if (!Number.isInteger(level) || level < 0 || level > this.unlocked) return;
    this.level = level;
    this.pos = launch(this.board);
    this.history = [];
    this.glide = undefined;
    this.phase = 'play';
  }

  step(direction: Direction, animate = false) {
    if (this.phase !== 'play' || this.sliding) return false;
    const path = trail(this.board, this.pos, direction);
    if (!path.length) return false;
    this.history.push(this.pos);
    if (animate && this.mode === 'slide') {
      this.glide = { direction, path };
      this.advance();
    } else {
      this.pos = path.at(-1)!;
      this.settle();
    }
    return true;
  }

  // Keep the remaining frames with the run so pausing or docking can suspend
  // a slide. Signal contact with a block only after reaching the last tile.
  advance(): Direction | undefined {
    if (!this.glide || this.phase !== 'play') return;
    const { path, direction } = this.glide;
    const next = path.shift();
    if (next) {
      this.pos = next;
      return;
    }
    this.glide = undefined;
    this.settle();
    if (!this.pos.fallen && this.pos.at !== this.board.exit) return direction;
  }

  private settle() {
    const next = this.pos;
    if (next.fallen) {
      this.phase = 'fallen';
    } else if (next.at === this.board.exit) {
      this.phase = 'clear';
      const best = this.records[this.level];
      if (!best || points(this.board, next) > points(this.board, best)) {
        this.records[this.level] = { melted: next.melted, star: next.star };
        // A second window may have finished another stage since we started.
        readRecords(this.mode).forEach((saved, i) => {
          if (!this.records[i] || points(this.stages[i], saved) > points(this.stages[i], this.records[i]))
            this.records[i] = saved;
        });
        try {
          localStorage.setItem(recordKeys[this.mode], JSON.stringify(this.records));
        } catch {
          // Keep the score in the session.
        }
      }
    } else if (!route(this.board, next, false)) {
      this.phase = 'trapped';
    }
  }

  undo() {
    if (this.phase === 'paused' || this.phase === 'title') return;
    const previous = this.history.pop();
    if (previous) {
      this.glide = undefined;
      this.pos = previous;
      this.phase = 'play';
    }
  }
}
