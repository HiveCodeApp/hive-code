import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  reducePairs,
  startPairs,
  type PairAction,
  type PairConfig,
  type PairState,
} from '../packages/extensions/src/pairs.ts';

const config: PairConfig = { template: 'pairs', pairs: 6, seed: 71, palette: 'mint' };
const flip = (state: PairState, index: number) => reducePairs(state, { type: 'flip', index });
const replay = (state: PairState) => reducePairs(state, { type: 'replay' });
const settle = ({ round, moves }: PairState) => ({ type: 'settle', round, moves }) as const;

test('Pulse Pairs validates the deal size and only carries public configuration', () => {
  const extra = { ...config, extra: 'ignored' };
  const initial = startPairs(extra);
  extra.seed++;
  assert.deepEqual(initial.config, config);
  assert.deepEqual(JSON.parse(JSON.stringify(initial)), initial);
  for (const pairs of [2, 9, 3.5, Infinity, NaN])
    assert.throws(() => startPairs({ ...config, pairs }), RangeError);
  for (const seed of [0, -1, 2147483648, 2.5, NaN])
    assert.throws(() => startPairs({ ...config, seed }), RangeError);
  assert.throws(() => startPairs({ ...config, palette: 'other' } as unknown as PairConfig), RangeError);
});

test('every supported deck has a repeatable shuffle, a perfect solution and a fresh replay', () => {
  for (let pairs = 3; pairs <= 8; pairs++) {
    for (const seed of [1, 71, 2147483647]) {
      const initial = startPairs({ ...config, seed, pairs });
      let state = initial;
      assert.deepEqual(state, startPairs(initial.config));
      assert.equal(state.deck.length, pairs * 2);
      for (let shape = 0; shape < pairs; shape++) {
        const positions = state.deck.flatMap((id, i) => (id === shape ? [i] : []));
        assert.equal(positions.length, 2);
        const [a, b] = positions;
        const first = flip(state, a);
        assert.equal(first.moves, shape);
        assert.deepEqual(first.open, [a]);
        assert.equal(flip(first, a), first);
        state = flip(first, b);
        assert.equal(state.moves, shape + 1);
        assert.deepEqual(state.open, []);
        assert.deepEqual(state.matched.slice(-2), positions);
        assert.equal(flip(state, b), state);
      }
      assert.equal(new Set(state.matched).size, pairs * 2);
      assert.equal(flip(state, 0), state);
      assert.deepEqual(initial, startPairs(initial.config));
      const next = replay(state);
      assert.equal(next.round, 2);
      assert.notDeepEqual(next.deck, initial.deck);
      assert.deepEqual(next, replay(initial));
      assert.deepEqual(next, { ...initial, deck: next.deck, round: 2 });
    }
  }
});

test('a mismatch locks further flips and only its own timer can settle it', () => {
  function miss(state: PairState) {
    const other = state.deck.findIndex((shape) => shape !== state.deck[0]);
    return flip(flip(state, 0), other);
  }
  const first = miss(startPairs(config));
  const timer = settle(first);
  assert.equal(first.open.length, 2);
  assert.equal(first.moves, 1);
  assert.deepEqual(first.matched, []);
  assert.equal(flip(first, first.deck.length - 1), first);
  const hidden = reducePairs(first, timer);
  assert.deepEqual(hidden, { ...first, open: [] });
  assert.equal(reducePairs(hidden, timer), hidden);
  const second = miss(hidden);
  assert.equal(second.moves, 2);
  assert.equal(reducePairs(second, timer), second);
  const next = miss(replay(first));
  assert.equal(next.moves, 1);
  assert.equal(reducePairs(next, timer), next);
  assert.deepEqual(reducePairs(next, settle(next)).open, []);
});

test('malformed actions and out-of-range positions leave the current turn intact', () => {
  const state = flip(startPairs(config), 0);
  for (const index of [-1, 0.5, state.deck.length, Infinity, NaN]) assert.equal(flip(state, index), state);
  for (const action of [null, undefined, {}, { type: 'skip' }, { type: 'flip', index: '1' }, settle(state)])
    assert.equal(reducePairs(state, action as PairAction), state);
});
