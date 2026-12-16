import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gameEvent, type Flight, type GameSlot } from '../packages/extensions/src/api.ts';
import { bundledExtensions } from '../packages/extensions/src/bundled.ts';
import { startPairs, type PairConfig } from '../packages/extensions/src/pairs.ts';
import { parseArcadeFrame, type ArcadeFrame } from '../packages/extensions/src/popout.ts';
import { interpreter, output } from '../packages/extensions/src/runtime.ts';

const flight: Flight = { pilot: 'mint', mode: 'Planning', count: 3, economical: false };
const config: PairConfig = { template: 'pairs', pairs: 4, seed: 19, palette: 'violet' };
const custom: GameSlot = {
  id: 'lab.shapes',
  name: 'Shapes',
  version: '1.0.0',
  activity: false,
  bundled: false,
  game: config,
};
const bundled: GameSlot[] = bundledExtensions
  .filter((item) => item.kind === 'game')
  .map(({ id, name, version, game }) => ({ id, name, version, game, bundled: true, activity: true }));
const frame: ArcadeFrame = { api: 1, games: [...bundled, custom], flight, hold: 'none', notice: null };

test('activity grants disclose only the frozen flight projection and never suppress a hold', () => {
  const owner = { ...flight, thread: 'private', approval: { question: 'private' }, decide: () => {} };
  const idle = { pilot: 'gold', mode: 'Free play', count: 0, economical: true };
  for (const granted of [true, false]) {
    for (const held of [true, false]) {
      const event = gameEvent(granted, owner, held);
      assert.deepEqual(event, { api: 1, type: 'activity', held, flight: granted ? flight : idle });
      assert.ok(Object.isFrozen(event) && Object.isFrozen(event.flight));
      assert.notEqual(event.flight, owner);
    }
  }
  assert.equal(gameEvent(true, { ...flight, count: 1025 }, false).flight.count, 1024);
  assert.equal(gameEvent(true, { ...flight, count: -1 }, false).flight.count, 0);
  const invalid = { pilot: 'private', mode: 'private', count: 2.5, economical: 'private' };
  assert.deepEqual(gameEvent(true, invalid as unknown as Flight, undefined as unknown as boolean), {
    api: 1,
    type: 'activity',
    held: true,
    flight: idle,
  });
});

test('pop-out frames accept installed native and optional games, and reject private fields and duplicates', () => {
  assert.ok(bundled.some((slot) => slot.game.template === 'pairs'));
  for (const notice of [null, { kind: 'reply', revision: 1 }, { kind: 'finished', revision: 2 }]) {
    const payload = { ...frame, notice };
    assert.deepEqual(parseArcadeFrame(payload), payload);
    assert.deepEqual(parseArcadeFrame({ ...payload, hold: 'offline' }), { ...frame, hold: 'offline' });
  }
  for (const invalid of [
    { api: 2 },
    { hold: 'approval' },
    { notice: { kind: 'reply', revision: 1, thread: 'private' } },
    { notice: { kind: 'reply', revision: 'private' } },
    { notice: { kind: 'finished', revision: 0 } },
    { notice: { kind: 'other', revision: 4 } },
    { hold: 'allow' },
    { decision: 'deny' },
    { flight: { ...flight, thread: 'private' } },
    { flight: { ...flight, count: 1025 } },
    { games: [custom, { ...custom, name: 'Other' }] },
    { games: [{ ...custom, permissions: ['approval'] }] },
    { games: [{ ...custom, game: { ...config, path: 'private' } }] },
  ])
    assert.equal(parseArcadeFrame({ ...frame, ...invalid }), null);
});

test('pop-out slots cannot impersonate bundled games or claim native implementations', () => {
  const native = bundled.find((slot) => slot.game.template === 'bundled');
  const optional = bundled.find((slot) => slot.game.template === 'pairs');
  assert.ok(native && optional);
  for (const slot of [
    { ...custom, game: native.game },
    { ...custom, bundled: true },
    { ...custom, id: optional.id },
    { ...native, id: 'hive.unknown' },
    { ...native, id: 'hive.parallel' },
    { ...native, name: 'Another name' },
    { ...native, version: '99.0.0' },
    { ...native, game: config },
    { ...optional, game: config },
  ])
    assert.equal(parseArcadeFrame({ ...frame, games: [slot] }), null);
});

const packet = (number: number, request: unknown) => ({ api: 1, number, request });
const start = { op: 'start', config };
const flip = (index: number) => ({ op: 'play', action: { type: 'flip', index } });
const plan = {
  op: 'plan',
  config: { template: 'parallel', cores: 1, memoryMiB: 1024, diskMiB: 512, limit: 8 },
  sample: {
    cores: 8,
    cpuPercent: 40,
    memoryMiB: 16384,
    availableMiB: 8192,
    diskMiB: 8192,
    active: 1,
    blocked: false,
  },
};
const board = startPairs(config);
const mate = board.deck.lastIndexOf(board.deck[0]);
const other = board.deck.findIndex((shape) => shape !== board.deck[0]);

test('an ordered game can resume a pending mismatch and continue in a fresh interpreter', () => {
  const run = interpreter();
  assert.deepEqual(run(packet(1, start)), { api: 1, number: 1, result: board });
  assert.deepEqual(run(packet(2, flip(0))).result, { ...board, open: [0] });
  const third = output.parse(run(packet(3, flip(other))));
  assert.deepEqual(third, { api: 1, number: 3, result: { ...board, moves: 1, open: [0, other] } });

  const resume = interpreter();
  assert.deepEqual(resume(packet(1, { ...start, resume: third.result })).result, third.result);
  const settle = { op: 'play', action: { type: 'settle', round: 1, moves: 1 } };
  assert.deepEqual(resume(packet(2, settle)).result, { ...board, moves: 1 });
  resume(packet(3, flip(0)));
  const matched = output.parse(resume(packet(4, flip(mate))));
  assert.deepEqual(matched.result, { ...board, moves: 2, matched: [0, mate] });
  assert.deepEqual(interpreter()(packet(1, { ...start, resume: matched.result })).result, matched.result);
  assert.throws(() =>
    interpreter()(packet(1, { ...start, config: { ...config, seed: 20 }, resume: matched.result })),
  );
});

test('resume requests and worker results reject the same malformed boards', () => {
  for (const patch of [
    { deck: board.deck.slice(1) },
    { deck: [0, 0, 0, 1, 2, 2, 3, 3] },
    { deck: [0, 0, 1, 1, 2, 2, 4, 4] },
    { matched: [0] },
    { matched: [0, other] },
    { matched: [0, mate, 0, mate] },
    { matched: [0, mate], open: [mate] },
    { matched: [0, mate], moves: 0 },
    { open: [0, mate] },
    { open: [0, other], moves: 0 },
    { open: [0, other, mate] },
    { open: [board.deck.length] },
    { round: 0 },
    { moves: -1 },
    { decision: 'approve' },
  ]) {
    const resume = { ...board, moves: 3, ...patch };
    assert.throws(() => interpreter()(packet(1, { ...start, resume })));
    assert.equal(output.safeParse({ api: 1, number: 1, result: resume }).success, false);
  }
});

test('operations require the current API, consecutive numbers and one kind of session', () => {
  for (const invalid of [
    { ...packet(1, start), api: 2 },
    { ...packet(1, start), approval: 'private' },
    packet(2, start),
    packet(1, flip(0)),
    packet(1, { op: 'decision', allow: true }),
    packet(1, { ...start, config: { ...config, seed: 0 } }),
    packet(1, { ...plan, sample: { ...plan.sample, path: 'private' } }),
    packet(1, { ...plan, sample: { ...plan.sample, cpuPercent: 101 } }),
  ])
    assert.throws(() => interpreter()(invalid));

  for (const invalid of [
    packet(1, flip(0)),
    packet(3, flip(0)),
    packet(2, start),
    packet(2, plan),
    packet(2, flip(16)),
    packet(2, { op: 'play', action: { type: 'flip', index: 0, decision: 'deny' } }),
    packet(2, { op: 'play', action: { type: 'approve' } }),
    packet(2, { op: 'play', action: { type: 'settle' } }),
  ]) {
    const run = interpreter();
    run(packet(1, start));
    assert.throws(() => run(invalid));
  }
});

test('planning returns bounded estimates on each sample and cannot start a game', () => {
  const run = interpreter();
  const response = output.parse(run(packet(1, plan)));
  const result = {
    slots: 4,
    cpuSlots: 4,
    memorySlots: 6,
    diskSlots: 8,
    reason: 'CPU capacity limits new jobs.',
  };
  assert.deepEqual(response, { api: 1, number: 1, result });
  const blocked = output.parse(run(packet(2, { ...plan, sample: { ...plan.sample, blocked: true } })));
  assert.ok('slots' in blocked.result && blocked.result.slots === 0);
  assert.throws(() => run(packet(3, start)));
  for (const invalid of [
    { api: 2 },
    { number: 0 },
    { decision: 'approve' },
    { result: { ...result, decision: 'deny' } },
    { result: { ...result, cpuSlots: 3 } },
    { result: { ...result, memorySlots: 3 } },
    { result: { ...result, diskSlots: 3 } },
    { result: { ...result, diskSlots: 33 } },
    { result: { ...result, slots: 1.5 } },
    { result: { ...result, reason: 'x'.repeat(97) } },
  ])
    assert.equal(output.safeParse({ ...response, ...invalid }).success, false);
});
