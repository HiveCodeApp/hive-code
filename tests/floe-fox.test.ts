import assert from 'node:assert/strict';
import test from 'node:test';
import { seas, slideStages, stages, stagesPerSea, type Mode } from '../apps/web/src/rush/floe/levels.ts';
import {
  FloeRun,
  hop,
  neighbor,
  points,
  route,
  trail,
  type Direction,
} from '../apps/web/src/rush/floe/run.ts';

const keys: Record<string, Direction> = { U: 'up', D: 'down', L: 'left', R: 'right' };
function walk(game: FloeRun, path: string) {
  for (const letter of path) assert.ok(game.step(keys[letter]), game.board.name + ' · ' + letter);
}

test('the two modes have distinct campaigns', () => {
  const boards = [...stages, ...slideStages];
  assert.equal(new Set(boards.map((s) => s.cells)).size, 48);
  assert.equal(new Set(boards.map((s) => s.name)).size, 48);
});

for (const mode of ['classic', 'slide'] as const) {
  test(mode + ' has perfect, reversible trails and hints from every turn', () => {
    const game = new FloeRun(mode);
    const { stages } = game;
    assert.equal(stages.length, 24);
    assert.equal(seas.length * stagesPerSea, stages.length);
    for (const [i] of seas.entries()) assert.equal(stages.filter((s) => s.sea === i).length, stagesPerSea);
    for (const [i, board] of stages.entries()) {
      const { cells, width, height, name } = board;
      assert.equal(board.mode, mode);
      assert.equal(cells.length, width * height, name);
      assert.match(cells, /^[.#oSE2*+=@]+$/);
      assert.equal(cells.includes('#'), mode === 'slide');
      if (mode === 'slide') {
        for (const [at, tile] of Array.from(cells).entries()) {
          if (tile === '#') assert.equal(board.ice[at], 0);
          if (at < width || at >= cells.length - width || at % width === 0 || at % width === width - 1)
            assert.ok(tile === '.' || tile === '#', name + ' keeps falls inside the frame');
        }
      }
      for (const tile of 'SE*') assert.equal(cells.split(tile).length, 2, name);
      assert.equal(cells.split('@').length, i >= 18 ? 3 : 1, name);
      assert.equal(cells.includes('+'), cells.includes('='), name);
      assert.equal(game.unlocked, i);
      game.start(i);
      const initial = structuredClone(game.pos);
      while (game.phase === 'play') {
        const before = structuredClone(game.pos);
        const dir = route(board, game.pos, true);
        assert.ok(dir, name);
        assert.deepEqual(game.pos, before, 'hints leave the board intact');
        assert.ok(game.step(dir));
        if (mode === 'slide') {
          assert.equal(game.pos.fallen, false);
          assert.equal(hop(board, game.pos, dir), undefined, 'every slide goes as far as possible');
          if (game.pos.at !== board.exit)
            assert.equal(cells[neighbor(width, game.pos.at, dir)], '#', 'only solid blocks stop a slide');
        }
        assert.equal(game.pos.melted + game.pos.ice.reduce((sum, n) => sum + n, 0), board.total, name);
        assert.ok(game.pos.ice.every((n) => n >= 0));
        assert.ok(game.history.length <= board.total);
      }
      assert.equal(game.phase, 'clear', name);
      assert.equal(game.pos.at, board.exit);
      assert.equal(game.pos.star, true);
      assert.equal(game.pos.melted, board.total);
      const hops = board.total - Number(cells.includes('@'));
      if (mode === 'classic') assert.equal(game.history.length, hops);
      else assert.ok(game.history.length < hops);
      assert.equal(game.step('up'), false);
      while (game.history.length) game.undo();
      assert.deepEqual(game.pos, initial, name);
      assert.deepEqual(board.ice, initial.ice);
    }
    assert.equal(game.records.length, stages.length);
    assert.equal(
      game.total,
      stages.reduce((sum, board) => sum + 1750 + 10 * board.total, 0),
    );
  });
}

test('edges never wrap and water is impassable even immediately after the first hop', () => {
  const game = new FloeRun();
  game.start(1);
  assert.equal(game.phase, 'title');
  game.start(0);
  assert.equal(neighbor(5, 5, 'left'), -1);
  assert.equal(neighbor(5, 4, 'right'), -1);
  for (const dir of ['left', 'down', 'up'] as const) assert.equal(game.step(dir), false);
  walk(game, 'R');
  const first = game.pos;
  assert.equal(first.ice[game.board.start], 0);
  assert.equal(game.step('left'), false);
  assert.equal(first, game.pos);
  game.phase = 'paused';
  game.undo();
  assert.equal(game.step('right'), false);
  assert.equal(first, game.pos);
  game.phase = 'play';
  game.undo();
  assert.equal(game.pos.ice[game.board.start], 1);
});

test('hinting distinguishes a missed perfect from a cut-off exit, and undo recovers both', () => {
  const game = new FloeRun();
  game.start(0);
  walk(game, 'RRUUR');
  assert.equal(route(game.board, game.pos, true), undefined);
  assert.ok(route(game.board, game.pos, false));
  walk(game, 'UL');
  assert.equal(game.phase, 'trapped');
  assert.equal(game.step('right'), false);
  assert.equal(game.total, 0);
  game.undo();
  assert.equal(game.phase, 'play');
  game.undo();
  game.undo();
  assert.equal(route(game.board, game.pos, true), 'up');
});

function stage(index: number, mode: Mode = 'classic') {
  const game = new FloeRun(mode);
  game.records = game.stages.slice(0, index).map(({ total }) => ({ star: true, melted: total }));
  game.start(index);
  return game;
}

test('a double floe holds a return crossing, a sleeping bridge requires its sun, and both undo', () => {
  const game = stage(6);
  walk(game, 'RRR');
  const center = game.pos.at;
  assert.equal(game.pos.ice[center], 2);
  walk(game, 'UU');
  assert.equal(game.pos.ice[center], 1);
  assert.equal(game.pos.star, true);
  walk(game, 'DDR');
  assert.equal(game.pos.ice[center], 0);
  assert.equal(game.step('left'), false);
  game.undo();
  assert.equal(game.pos.ice[center], 1);

  const bridge = stage(12);
  walk(bridge, 'RR');
  assert.equal(bridge.step('right'), false);
  walk(bridge, 'UUR');
  assert.equal(bridge.pos.sun, true);
  bridge.undo();
  assert.equal(bridge.pos.sun, false);
  walk(bridge, 'RRDDRR');
  assert.equal(bridge.pos.melted, 10);
  bridge.start(12);
  assert.equal(bridge.pos.sun, false);
  assert.equal(bridge.history.length, 0);
});

test('a star tunnel melts its entrance immediately, and undo restores both ends in one step', () => {
  const game = stage(18);
  walk(game, 'RURRDLD');
  const before = game.pos;
  const [near, far] = game.board.portals;
  walk(game, 'R');
  assert.equal(game.pos.at, far);
  assert.equal(game.pos.ice[near], 0);
  assert.equal(game.pos.ice[far], 1);
  assert.equal(game.pos.melted, before.melted + 2);
  walk(game, 'U');
  assert.equal(game.pos.ice[far], 0);
  game.undo();
  game.undo();
  assert.deepEqual(game.pos, before);
});

test('partial clears unlock stages, replays improve a single best and stale sessions preserve progress', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saved = new Map([['arcade.floe.records', '[{"star":true,"melted":99}]']]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => saved.get(key),
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const game = new FloeRun();
  const stale = new FloeRun();
  assert.equal(game.unlocked, 0);
  game.start(0);
  walk(game, 'RRUURRRDDRR');
  assert.equal(game.phase, 'clear');
  assert.equal(game.total, 360);
  assert.equal(new FloeRun().unlocked, 1);
  const slide = new FloeRun('slide');
  assert.equal(slide.unlocked, 0);
  slide.start(0);
  walk(slide, 'RULDR');
  assert.equal(new FloeRun('slide').total, 1900);
  assert.equal(new FloeRun().total, 360);
  game.start(0);
  walk(game, 'RRUUURDRURDDDRR');
  const best = points(stages[0], game.pos);
  assert.equal(best, 1900);
  game.start(0);
  walk(game, 'RRUURRRDDRR');
  assert.equal(game.total, best);
  stale.start(0);
  walk(stale, 'RRUURRRDDRR');
  assert.equal(new FloeRun().total, best);
  saved.set('arcade.floe.records', 'not-json');
  assert.equal(new FloeRun().total, 0);
  assert.equal(new FloeRun('slide').unlocked, 1);
});

test('slide past junctions to a solid block, collect a star, then undo the entire move', () => {
  const game = stage(0, 'slide');
  const initial = game.pos;
  assert.equal(game.step('left'), false, 'bumping a neighboring block leaves the ice intact');
  assert.equal(game.history.length, 0);
  assert.ok(game.step('right', true));
  const impacts = [];
  while (game.sliding) impacts.push(game.advance());
  assert.deepEqual(impacts, [undefined, undefined, undefined, 'right']);
  assert.equal(game.pos.at, game.board.start + 4);
  assert.equal(game.pos.melted, 4);
  assert.equal(game.step('right'), false);
  assert.equal(game.history.length, 1);
  const bend = game.pos;
  walk(game, 'U');
  assert.equal(game.pos.star, true);
  assert.equal(game.pos.melted, 6);
  assert.deepEqual(
    trail(game.board, game.pos, 'left').map((p) => p.at),
    [13, 12, 11, 10, 9],
  );
  game.undo();
  assert.deepEqual(game.pos, bend);
  assert.equal(game.pos.star, false);
  game.undo();
  assert.deepEqual(game.pos, initial);
});

test('an exposed edge or melted ice costs a slide, never a save or an extra undo', () => {
  const game = stage(0, 'slide');
  const start = game.pos;
  const path = trail(game.board, start, 'up');
  assert.deepEqual(
    path.map((p) => [p.at, p.fallen]),
    [
      [18, false],
      [10, false],
      [2, true],
    ],
  );
  assert.equal(route(game.board, start, true), 'right');
  assert.ok(game.step('up', true));
  for (const step of path) {
    assert.deepEqual(game.pos, step);
    assert.equal(game.phase, 'play');
    assert.equal(game.advance(), undefined, 'no bumper at an open edge');
  }
  assert.equal(game.phase, 'fallen');
  assert.equal(game.pos.melted, 3);
  assert.equal(game.pos.ice[10], 0);
  assert.equal(game.pos.ice[2], 0);
  assert.equal(game.step('right'), false);
  assert.equal(route(game.board, game.pos, false), undefined);
  assert.equal(game.total, 0);
  assert.equal(game.unlocked, 0);
  game.undo();
  assert.deepEqual(game.pos, start);
  assert.equal(game.history.length, 0);
  walk(game, 'R');
  const ledge = game.pos;
  walk(game, 'L');
  assert.equal(game.phase, 'fallen');
  assert.equal(game.pos.at, ledge.at - 1);
  game.undo();
  assert.deepEqual(game.pos, ledge);
  walk(game, 'D');
  assert.equal(game.phase, 'fallen');
  game.start(0);
  assert.deepEqual(game.pos, start);
  assert.equal(game.history.length, 0);
});

test('an animated slide can pause, undo or restart but never steer or score halfway', () => {
  const game = stage(0, 'slide');
  const from = game.pos;
  assert.ok(game.step('right', true));
  assert.equal(game.sliding, true);
  assert.equal(game.step('up'), false);
  assert.equal(game.history.length, 1);
  game.advance();
  assert.equal(game.pos.melted, 2);
  game.phase = 'paused';
  game.advance();
  assert.equal(game.pos.melted, 2);
  game.phase = 'play';
  game.advance();
  assert.equal(game.pos.melted, 3);
  game.undo();
  game.advance();
  assert.equal(game.sliding, false);
  assert.deepEqual(game.pos, from);
  assert.ok(game.step('up', true));
  game.start(0);
  game.advance();
  assert.deepEqual(game.pos, from);
  walk(game, 'RULD');
  assert.ok(game.step('right', true));
  game.advance();
  game.advance();
  assert.equal(game.phase, 'play');
  assert.equal(game.records.length, 0);
  game.advance();
  assert.equal(game.sliding, false);
  assert.equal(game.records.length, 1);
  assert.equal(game.phase, 'clear');
});

test('slide hints distinguish a missed perfect from a safe stop with no route left', () => {
  const game = stage(2, 'slide');
  walk(game, 'DLUR');
  const bend = game.pos;
  assert.equal(route(game.board, bend, true), undefined);
  assert.equal(route(game.board, bend, false), 'up');
  walk(game, 'D');
  assert.equal(game.phase, 'trapped');
  assert.equal(game.pos.fallen, false);
  assert.equal(game.pos.melted, 12);
  game.undo();
  assert.equal(game.phase, 'play');
  assert.deepEqual(game.pos, bend);
  walk(game, 'UL');
  assert.equal(game.phase, 'clear');
  assert.equal(game.pos.melted, 15);
  assert.equal(game.unlocked, 3);
});

test('double ice is crossable, and sliding onto a missing bridge ends in the water', () => {
  const ice = stage(6, 'slide');
  walk(ice, 'R');
  assert.equal(ice.pos.ice[18], 1);
  assert.equal(ice.pos.ice[19], 2);
  walk(ice, 'DU');
  assert.equal(ice.pos.ice[19], 0);
  assert.equal(ice.pos.star, true);
  walk(ice, 'LD');
  assert.equal(ice.pos.melted, ice.board.total);
  const bridge = stage(12, 'slide');
  const before = bridge.pos;
  walk(bridge, 'D');
  assert.equal(bridge.phase, 'fallen');
  assert.equal(bridge.board.cells[bridge.pos.at], '=');
  bridge.undo();
  assert.deepEqual(bridge.pos, before);
  walk(bridge, 'R');
  assert.equal(bridge.pos.sun, true);
  bridge.undo();
  assert.deepEqual(bridge.pos, before);
  walk(bridge, 'RDLDR');
  assert.equal(bridge.phase, 'clear');
  const mid = stage(15, 'slide');
  walk(mid, 'R');
  assert.equal(mid.pos.sun, true);
  assert.equal(mid.pos.melted, 5);
});

test('a slide emerges from a portal with momentum and undo restores both islands', () => {
  const game = stage(18, 'slide');
  walk(game, 'DRUL');
  const before = game.pos;
  const [far, near] = game.board.portals;
  assert.deepEqual(
    trail(game.board, before, 'down').map((p) => p.at),
    [24, far, 30, 41, 52],
  );
  walk(game, 'D');
  assert.equal(game.pos.at, far + 3 * game.board.width);
  assert.equal(game.pos.melted, before.melted + 6);
  assert.equal(game.pos.ice[near], 0);
  assert.equal(game.pos.ice[far], 0);
  game.undo();
  assert.deepEqual(game.pos, before);
});
