import { z } from 'zod';
import { extensionApi, pairsSchema, parallelSchema } from './manifest.ts';
import { reducePairs, startPairs } from './pairs.ts';
import { planParallel } from './parallel.ts';

const count = z.number().int().nonnegative();
const positions = z.array(count.max(15)).max(16);
const board = z
  .strictObject({
    config: pairsSchema,
    deck: positions,
    matched: positions,
    open: positions.max(2),
    moves: count,
    round: count.positive(),
  })
  .refine(({ config, deck, matched, open, moves }) => {
    const seen = [...matched, ...open];
    return (
      moves >= matched.length / 2 + Number(open.length === 2) &&
      deck.length === config.pairs * 2 &&
      deck.every((n) => n < config.pairs && deck.filter((m) => n === m).length === 2) &&
      seen.every((i) => i < deck.length) &&
      new Set(seen).size === seen.length &&
      matched.length % 2 === 0 &&
      matched.every((i, j) => deck[i] === deck[matched[j ^ 1]]) &&
      (open.length < 2 || deck[open[0]] !== deck[open[1]])
    );
  });
const action = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('flip'), index: count.max(15) }),
  z.strictObject({ type: z.literal('settle'), round: count.positive(), moves: count }),
  z.strictObject({ type: z.literal('replay') }),
]);
const hardware = z.strictObject({
  cores: count.positive(),
  cpuPercent: z.number().min(0).max(100),
  memoryMiB: count.positive(),
  availableMiB: count,
  diskMiB: count,
  active: count.max(1024),
  blocked: z.boolean(),
});

const request = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('start'), config: pairsSchema, resume: board.optional() }),
  z.strictObject({ op: z.literal('play'), action }),
  z.strictObject({ op: z.literal('plan'), config: parallelSchema, sample: hardware }),
]);
const slots = count.max(32);
const result = z
  .strictObject({
    slots,
    cpuSlots: slots,
    memorySlots: slots,
    diskSlots: slots,
    reason: z.string().max(96),
  })
  .refine((r) => r.slots <= Math.min(r.cpuSlots, r.memorySlots, r.diskSlots));
const envelope = { api: z.literal(extensionApi), number: count.positive() };
const input = z.strictObject({ ...envelope, request });
export const output = z.strictObject({ ...envelope, result: z.union([board, result]) });
export type Operation = z.infer<typeof request>;
export type Result = z.infer<typeof output>['result'];

// The interpreter has no module loader, paths, URL, callbacks, account or
// thread handle. A single selected game owns one tiny in-memory state machine.
export function interpreter() {
  let state: z.infer<typeof board> | undefined;
  let next = 1;
  return (packet: unknown) => {
    const { api, number, request } = input.parse(packet);
    if (number !== next++) throw Error('Unexpected extension operation.');
    if (request.op === 'plan') {
      if (state) throw Error('Game already active.');
      return { api, number, result: planParallel(request.config, request.sample) };
    }
    if (request.op === 'start') {
      if (
        number !== 1 ||
        (request.resume && JSON.stringify(request.config) !== JSON.stringify(request.resume.config))
      )
        throw Error('Unexpected game configuration.');
      state = request.resume ?? startPairs(request.config);
    } else {
      if (!state) throw Error('No game active.');
      state = reducePairs(state, request.action);
    }
    return { api, number, result: state };
  };
}
