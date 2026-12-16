export type PairConfig = {
  template: 'pairs';
  pairs: number;
  seed: number;
  palette: 'amber' | 'mint' | 'violet';
};

export type PairState = {
  config: PairConfig;
  deck: number[];
  // Card positions. Two open cards are a mismatch awaiting a settle event.
  open: number[];
  matched: number[];
  moves: number;
  round: number;
};

export type PairAction =
  { type: 'flip'; index: number } | { type: 'settle'; round: number; moves: number } | { type: 'replay' };

function deal(config: PairConfig, round: number, previous?: number[]): PairState {
  const deck = Array.from({ length: config.pairs * 2 }, (_, index) => index % config.pairs);
  let seed = config.seed + Math.imul(round - 1, 0x9e3779b9);
  for (let i = deck.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((seed / 2 ** 32) * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  // Small decks can draw the same permutation twice in a row.
  if (previous?.every((shape, i) => shape === deck[i])) deck.push(deck.shift()!);
  return { config, deck, open: [], matched: [], moves: 0, round };
}

export function startPairs(config: PairConfig): PairState {
  if (
    config?.template !== 'pairs' ||
    !Number.isInteger(config.pairs) ||
    config.pairs < 3 ||
    config.pairs > 8 ||
    !Number.isInteger(config.seed) ||
    config.seed < 1 ||
    config.seed > 2147483647 ||
    !['amber', 'mint', 'violet'].includes(config.palette)
  )
    throw new RangeError('Invalid Pulse Pairs configuration');
  const { template, pairs, seed, palette } = config;
  return deal({ template, pairs, seed, palette }, 1);
}

export function reducePairs(state: PairState, action: PairAction): PairState {
  const { deck, open, matched, moves, round } = state;
  if (action?.type === 'replay') return deal(state.config, round + 1, deck);
  if (action?.type === 'settle') {
    // A delayed callback must never hide cards from a later attempt or deal.
    if (open.length !== 2 || action.round !== round || action.moves !== moves) return state;
    return { ...state, open: [] };
  }
  if (action?.type !== 'flip' || open.length === 2) return state;
  const { index } = action;
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= deck.length ||
    matched.includes(index) ||
    open.includes(index)
  )
    return state;
  if (!open.length) return { ...state, open: [index] };
  const [first] = open;
  if (deck[first] === deck[index])
    return { ...state, matched: [...matched, first, index], open: [], moves: moves + 1 };
  return { ...state, open: [first, index], moves: moves + 1 };
}
