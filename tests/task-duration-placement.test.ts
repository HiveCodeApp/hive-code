import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeTask } from '../packages/contracts/src/task-placement.ts';
import type { PoolMachine } from '../packages/contracts/src/index.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';

const GIB = 1024 ** 3;
const NOW = 1_800_000_000_000;
const ME = 'M'.repeat(43);
const A = 'A'.repeat(43);
const B = 'B'.repeat(43);
const C = 'C'.repeat(43);
const CARD = { name: 'NVIDIA GeForce RTX 4090', vramBytes: 24 * GIB };
const CPU_PROMPT = 'Refactor the auth middleware and commit the result';
const GPU_PROMPT = 'Train the classifier on the local dataset for 10 epochs';
const TORCH_PROMPT = 'Train the PyTorch model on CUDA';

// provider:workload:use:backend:torchFlag, as each prompt above resolves on a peer.
const CPU_KEY = 'claude:general:cpu:any:plain';
const GPU_KEY = 'claude:ml:gpu:any:plain';
const TORCH_KEY = 'claude:ml:gpu:cuda:torch';
// Only GPU work moves automatically, so the routing cases below use it.
const KEY = GPU_KEY;

type Stat = { samples: number; medianMs: number; lowMs: number; highMs: number };
type Durations = Record<string, Record<string, Stat>>;

const stat = (lowMs: number, highMs: number, samples = 5): Stat => ({
  samples,
  lowMs,
  highMs,
  medianMs: Math.round((lowMs + highMs) / 2),
});
const FAST = stat(8_000, 10_000);
const SLOW = stat(60_000, 70_000);
const under = (key: string, byPeer: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(byPeer).map(([id, value]) => [id, { [key]: value }])) as Durations;

const local = (over: Partial<ComputeHost> = {}): ComputeHost => ({
  id: ME,
  local: true,
  ageMs: 1_000,
  cpuPercent: 10,
  memoryAvailable: 24 * GIB,
  memoryTotal: 32 * GIB,
  diskAvailable: 200 * GIB,
  diskTotal: 500 * GIB,
  agents: 0,
  gpus: [],
  onBattery: null,
  gpuBusy: false,
  ...over,
});
const busy = () => local({ cpuPercent: 95 });

type Activity = NonNullable<PoolMachine['activity']>;
type Grant = NonNullable<Activity['taskGrant']>;
const code = (id: string) => id.charAt(0).toLowerCase().repeat(12);

function machine(
  id: string,
  over: {
    gpus?: (typeof CARD)[];
    lastReportAt?: number | null;
    activity?: Partial<Activity>;
    grant?: Partial<Grant> | null;
  } = {},
): PoolMachine {
  const grant =
    over.grant === null
      ? undefined
      : {
          forDevice: ME,
          provider: 'claude' as const,
          code: code(id),
          expiresAt: NOW + 60_000,
          ...over.grant,
        };
  return {
    id,
    name: `secret-name-${id[0]}`,
    lastReportAt: over.lastReportAt === undefined ? NOW - 1_000 : over.lastReportAt,
    capabilities: {
      os: 'linux',
      arch: 'x64',
      logicalCores: 16,
      memoryBytes: 32 * GIB,
      gpus: over.gpus ?? [CARD],
      encoders: [],
    },
    activity: {
      agents: 0,
      cpuPercent: 5,
      memoryAvailable: 24 * GIB,
      diskTotal: 500 * GIB,
      diskAvailable: 200 * GIB,
      ...(grant && { taskGrant: grant }),
      ...over.activity,
    },
  };
}

/** A GPU peer whose PyTorch check passed a minute ago. */
const torchPeer = (id: string) =>
  machine(id, {
    gpus: [CARD],
    activity: {
      runtime: { checkedAt: NOW - 60_000, cards: [{ backend: 'cuda', driver: true, torch: true }] },
    } as Partial<Activity>,
  });

type Input = Parameters<typeof placeTask>[0] & { durations?: Durations };
const place = (over: Partial<Input> = {}) =>
  placeTask({
    local: busy(),
    machines: [machine(A), machine(B)],
    deviceId: ME,
    provider: 'claude',
    prompt: GPU_PROMPT,
    compute: 'auto',
    now: NOW,
    ...over,
  } as Input);

const pair = [machine(A), machine(B)];
const trio = [machine(A), machine(B), machine(C)];

test('without durations the previous ranking holds', () => {
  assert.equal(place().peer, A);
  assert.equal(place({ durations: {} }).peer, A);
  assert.equal(place({ machines: trio, durations: {} }).peer, A);
});

test('the peer with a clearly faster comparable duration wins', () => {
  const placed = place({ durations: under(KEY, { [A]: SLOW, [B]: FAST }) });
  assert.deepEqual([placed.peer, placed.code], [B, code(B)]);
  // The same numbers the other way round agree with the previous ranking.
  const kept = place({ durations: under(KEY, { [A]: FAST, [B]: SLOW }) });
  assert.deepEqual([kept.peer, kept.code], [A, code(A)]);
});

test('the fastest peer must beat every rival in the tier', () => {
  const durations = under(KEY, { [A]: SLOW, [B]: stat(40_000, 50_000), [C]: FAST });
  const placed = place({ machines: trio, durations });
  assert.deepEqual([placed.peer, placed.code], [C, code(C)]);
  // One rival overlaps the fastest, so nothing is clear.
  const overlap = under(KEY, { [A]: SLOW, [B]: stat(9_000, 50_000), [C]: FAST });
  assert.equal(place({ machines: trio, durations: overlap }).peer, A);
});

test('the margin is the larger of one second and a fifth of the fastest high, exclusive', () => {
  const against = (fast: Stat, rivalLowMs: number) =>
    place({ durations: under(KEY, { [A]: stat(rivalLowMs, rivalLowMs + 5_000), [B]: fast }) }).peer;
  // 10 000 + 2 000
  assert.equal(against(stat(8_000, 10_000), 12_001), B);
  assert.equal(against(stat(8_000, 10_000), 12_000), A);
  // 2 000 + the one-second floor
  assert.equal(against(stat(1_500, 2_000), 3_001), B);
  assert.equal(against(stat(1_500, 2_000), 3_000), A);
  // 10 001 + ceil(2 000.2)
  assert.equal(against(stat(8_000, 10_001), 12_003), B);
  assert.equal(against(stat(8_000, 10_001), 12_002), A);
});

test('overlapping or near-equal durations keep the previous ranking', () => {
  for (const rival of [
    stat(9_000, 30_000),
    stat(10_500, 11_000),
    stat(8_000, 10_000),
    stat(11_999, 90_000),
  ]) {
    const placed = place({ durations: under(KEY, { [A]: rival, [B]: FAST }) });
    assert.deepEqual([placed.peer, placed.code], [A, code(A)], JSON.stringify(rival));
  }
});

test('every peer in the tier needs three to nine samples', () => {
  const sampled = (a: number, b: number) =>
    place({ durations: under(KEY, { [A]: { ...SLOW, samples: a }, [B]: { ...FAST, samples: b } }) }).peer;
  assert.equal(sampled(3, 3), B);
  assert.equal(sampled(9, 9), B);
  assert.equal(sampled(3, 9), B);
  for (const [a, b] of [
    [2, 5],
    [5, 2],
    [10, 5],
    [5, 10],
    [0, 5],
    [5, 0],
    [-3, 5],
    [5, 4.5],
    [Number.NaN, 5],
    [5, Number.POSITIVE_INFINITY],
  ]) {
    assert.equal(sampled(a, b), A, `${a}/${b}`);
  }
});

test('a peer in the tier with no duration keeps the previous ranking', () => {
  assert.equal(place({ durations: under(KEY, { [B]: FAST }) }).peer, A);
  assert.equal(place({ durations: under(KEY, { [A]: SLOW }) }).peer, A);
  assert.equal(place({ machines: trio, durations: under(KEY, { [A]: SLOW, [C]: FAST }) }).peer, A);
  assert.equal(place({ durations: { [A]: {}, [B]: { [KEY]: FAST } } }).peer, A);
});

test('malformed durations keep the previous ranking', () => {
  const broken: unknown[] = [
    null,
    undefined,
    'fast',
    7,
    [],
    {},
    { samples: 5, medianMs: 9_000, lowMs: 8_000 },
    { samples: 5, medianMs: 9_000, highMs: 10_000 },
    { samples: 5, lowMs: 8_000, highMs: 10_000 },
    { medianMs: 9_000, lowMs: 8_000, highMs: 10_000 },
    { ...FAST, samples: '5' },
    { ...FAST, lowMs: '8000' },
    { ...FAST, highMs: null },
    { ...FAST, medianMs: Number.NaN },
    { ...FAST, lowMs: Number.NaN },
    { ...FAST, highMs: Number.NaN },
    { ...FAST, highMs: Number.POSITIVE_INFINITY },
    { ...FAST, lowMs: Number.NEGATIVE_INFINITY },
    { ...FAST, lowMs: -1 },
    { ...FAST, medianMs: -9_000 },
    { samples: 5, lowMs: -3, medianMs: -2, highMs: -1 },
    // Out of order: low above median, median above high.
    { samples: 5, lowMs: 10_000, medianMs: 9_000, highMs: 8_000 },
    { samples: 5, lowMs: 9_500, medianMs: 9_000, highMs: 10_000 },
    { samples: 5, lowMs: 8_000, medianMs: 11_000, highMs: 10_000 },
  ];
  for (const [i, value] of broken.entries()) {
    // Broken on the peer that would win, then on its rival.
    const fastest = place({ durations: under(KEY, { [A]: SLOW, [B]: value }) });
    assert.deepEqual([fastest.peer, fastest.code], [A, code(A)], `fastest ${i}`);
    const rival = place({ durations: under(KEY, { [A]: value, [B]: FAST }) });
    assert.deepEqual([rival.peer, rival.code], [A, code(A)], `rival ${i}`);
  }
  for (const durations of [null, 'x', 3, [], { [A]: null, [B]: null }, { [A]: 'x', [B]: 4 }]) {
    assert.equal(place({ durations: durations as never }).peer, A, JSON.stringify(durations));
  }
});

test('durations under a different key are not comparable', () => {
  const mismatched = [
    'codex:ml:gpu:any:plain',
    'claude:general:gpu:any:plain',
    'claude:ml:cpu:any:plain',
    'claude:ml:gpu:cuda:plain',
    'claude:ml:gpu:any:torch',
    'claude:ml:gpu:any',
    'ml:gpu:any:plain',
    'CLAUDE:ML:GPU:ANY:PLAIN',
    ` ${KEY}`,
    '',
  ];
  for (const key of mismatched) {
    assert.equal(place({ durations: under(key, { [A]: SLOW, [B]: FAST }) }).peer, A, key);
    // One peer measured under the right key and the other under the wrong one.
    const mixed = { [A]: { [KEY]: SLOW }, [B]: { [key]: FAST } };
    assert.equal(place({ durations: mixed }).peer, A, `mixed ${key}`);
  }
  // Other keys beside the right one change nothing.
  const durations = {
    [A]: { [KEY]: SLOW, [CPU_KEY]: FAST },
    [B]: { [KEY]: FAST, [CPU_KEY]: SLOW },
  };
  assert.equal(place({ durations }).peer, B);
});

test('the key follows the provider of the task', () => {
  const codex = [machine(A, { grant: { provider: 'codex' } }), machine(B, { grant: { provider: 'codex' } })];
  const claudeTimes = under(KEY, { [A]: SLOW, [B]: FAST });
  assert.equal(place({ provider: 'codex', machines: codex, durations: claudeTimes }).peer, A);
  const codexTimes = under('codex:ml:gpu:any:plain', { [A]: SLOW, [B]: FAST });
  assert.equal(place({ provider: 'codex', machines: codex, durations: codexTimes }).peer, B);
});

test('the key follows the fitted use: GPU work reads GPU durations', () => {
  const machines = [machine(A, { gpus: [CARD] }), machine(B, { gpus: [CARD] })];
  const at = (key: string) =>
    place({ prompt: GPU_PROMPT, machines, durations: under(key, { [A]: SLOW, [B]: FAST }) }).peer;
  assert.equal(at(GPU_KEY), B);
  assert.equal(at('claude:ml:cpu:any:plain'), A);
  assert.equal(at(CPU_KEY), A);
  assert.equal(at(TORCH_KEY), A);
  // The same task on CPU-only peers would be CPU work, so it never moves.
  const cpuPeers = [machine(A, { gpus: [] }), machine(B, { gpus: [] })];
  const cpuOnly = (key: string) =>
    place({ prompt: GPU_PROMPT, machines: cpuPeers, durations: under(key, { [A]: SLOW, [B]: FAST }) });
  assert.equal(cpuOnly('claude:ml:cpu:any:plain').peer, null);
  assert.equal(cpuOnly(GPU_KEY).peer, null);
  assert.match(cpuOnly(GPU_KEY).reason, /free matching GPU/);
});

test('the key carries the backend and the PyTorch flag', () => {
  const machines = [torchPeer(A), torchPeer(B)];
  const at = (key: string) =>
    place({ prompt: TORCH_PROMPT, machines, durations: under(key, { [A]: SLOW, [B]: FAST }) });
  assert.equal(place({ prompt: TORCH_PROMPT, machines }).peer, A);
  assert.deepEqual([at(TORCH_KEY).peer, at(TORCH_KEY).code], [B, code(B)]);
  for (const key of [
    'claude:ml:gpu:cuda:plain',
    'claude:ml:gpu:any:torch',
    GPU_KEY,
    'claude:ml:gpu:rocm:torch',
  ]) {
    assert.equal(at(key).peer, A, key);
  }
});

test('a usable local machine keeps the task whatever the durations say', () => {
  const durations: Durations = {
    local: { [CPU_KEY]: SLOW, [GPU_KEY]: SLOW },
    [ME]: { [CPU_KEY]: SLOW, [GPU_KEY]: SLOW },
    [A]: { [CPU_KEY]: stat(100, 200), [GPU_KEY]: stat(100, 200) },
    [B]: { [CPU_KEY]: FAST, [GPU_KEY]: FAST },
  };
  for (const prompt of [CPU_PROMPT, GPU_PROMPT]) {
    const machines = [machine(A, { gpus: [CARD] }), machine(B, { gpus: [CARD] })];
    const placed = place({ local: local(), prompt, machines, durations });
    assert.equal(placed.peer, null, prompt);
    assert.equal(placed.code, undefined, prompt);
    assert.match(placed.reason, /stays here/, prompt);
  }
});

test('the local entry is not a rival once the task has to move', () => {
  const peers = under(KEY, { [A]: SLOW, [B]: FAST });
  for (const mine of [stat(100, 200), stat(9_000, 65_000), { samples: 1 }, null]) {
    const durations = { ...peers, local: { [KEY]: mine } } as Durations;
    assert.equal(place({ durations }).peer, B, JSON.stringify(mine));
  }
  // A fast local time moves nothing on its own either.
  assert.equal(place({ durations: { local: { [KEY]: FAST }, [A]: { [KEY]: SLOW } } }).peer, A);
});

test('CPU work stays here however busy this machine is and however fast a peer is', () => {
  const durations = under(CPU_KEY, { [A]: SLOW, [B]: stat(100, 200) });
  for (const machines of [pair, [machine(A, { gpus: [] }), machine(B, { gpus: [] })]]) {
    const placed = place({ prompt: CPU_PROMPT, machines, durations });
    assert.equal(placed.peer, null);
    assert.equal(placed.code, undefined);
    assert.match(placed.reason, /Only GPU work/);
  }
});

test('explicit CPU stays local however fast a peer is', () => {
  const durations = under(KEY, { [A]: SLOW, [B]: stat(100, 200) });
  const placed = place({ compute: 'cpu', durations });
  assert.equal(placed.peer, null);
  assert.equal(placed.code, undefined);
  assert.match(placed.reason, /selected CPU/);
  const gpuPeers = [machine(A, { gpus: [CARD] }), machine(B, { gpus: [CARD] })];
  const heavy = place({
    compute: 'cpu',
    prompt: GPU_PROMPT,
    machines: gpuPeers,
    durations: { ...under(GPU_KEY, { [A]: SLOW, [B]: FAST }), local: { [GPU_KEY]: SLOW } },
  });
  assert.equal(heavy.peer, null);
  assert.match(heavy.reason, /selected CPU/);
});

test('a fast duration never stands in for a grant', () => {
  const durations = under(KEY, { [A]: SLOW, [B]: stat(100, 200), [C]: SLOW });
  const ungranted: PoolMachine[] = [
    machine(B, { grant: null }),
    machine(B, { grant: { forDevice: C } }),
    machine(B, { grant: { provider: 'codex' } }),
    machine(B, { grant: { provider: undefined } }),
    machine(B, { grant: { code: 'not-a-code' } }),
    machine(B, { grant: { expiresAt: NOW } }),
    machine(B, { grant: { expiresAt: NOW + 11 * 60_000 } }),
    machine(B, { grant: { expiresAt: Number.NaN } }),
  ];
  for (const [i, refused] of ungranted.entries()) {
    const placed = place({ machines: [machine(A), refused], durations });
    assert.deepEqual([placed.peer, placed.code], [A, code(A)], `case ${i}`);
    const alone = place({ machines: [refused], durations });
    assert.equal(alone.peer, null, `alone ${i}`);
    assert.equal(alone.code, undefined, `alone ${i}`);
    assert.match(alone.reason, /no idle paired machine/, `alone ${i}`);
  }
});

test('a fast duration never routes to an unhealthy peer', () => {
  const durations = under(KEY, { [A]: SLOW, [B]: stat(100, 200), [C]: SLOW });
  const unhealthy: PoolMachine[] = [
    machine(B, { activity: { cpuPercent: 95 } }),
    machine(B, { activity: { agents: 1 } }),
    machine(B, { activity: { onBattery: true } }),
    machine(B, { activity: { memoryAvailable: 0 } }),
    machine(B, { activity: { diskAvailable: 0 } }),
    machine(B, { lastReportAt: NOW - 31_000 }),
    machine(B, { lastReportAt: NOW + 5_000 }),
    machine(B, { lastReportAt: null }),
    { ...machine(B), activity: null },
  ];
  for (const [i, sick] of unhealthy.entries()) {
    const placed = place({ machines: [machine(A), sick], durations });
    assert.deepEqual([placed.peer, placed.code], [A, code(A)], `case ${i}`);
    const others = place({ machines: [machine(A), sick, machine(C)], durations });
    assert.deepEqual([others.peer, others.code], [A, code(A)], `trio ${i}`);
    assert.equal(place({ machines: [sick], durations }).peer, null, `alone ${i}`);
  }
  // This machine and a malformed id are never peers.
  const mine = {
    ...durations,
    [ME]: { [KEY]: stat(100, 200) },
    'short-id': { [KEY]: stat(100, 200) },
  };
  const placed = place({ machines: [machine(A), machine(ME), machine('short-id')], durations: mine });
  assert.deepEqual([placed.peer, placed.code], [A, code(A)]);
});

test('a refused peer neither wins nor blocks the peers that remain', () => {
  // B is out, with no duration at all: C still clearly beats A.
  const durations = under(KEY, { [A]: SLOW, [C]: FAST });
  for (const out of [machine(B, { grant: null }), machine(B, { activity: { cpuPercent: 95 } })]) {
    const placed = place({ machines: [machine(A), out, machine(C)], durations });
    assert.deepEqual([placed.peer, placed.code], [C, code(C)]);
  }
});

test('the duration decides before the link setup tie-break', () => {
  const costs = {
    [A]: { samples: 5, overheadMs: 500, successRate: 1 },
    [B]: { samples: 5, overheadMs: 9_000, successRate: 0.9 },
  };
  assert.equal(place({ costs }).peer, A);
  const placed = place({ costs, durations: under(KEY, { [A]: SLOW, [B]: FAST }) });
  assert.deepEqual([placed.peer, placed.code], [B, code(B)]);
  // No clear winner: the link decides as before.
  const reversed = {
    [A]: { samples: 5, overheadMs: 9_000, successRate: 1 },
    [B]: { samples: 5, overheadMs: 500, successRate: 1 },
  };
  for (const durations of [
    under(KEY, { [A]: stat(9_000, 12_000), [B]: stat(8_500, 11_000) }),
    under(KEY, { [A]: FAST }),
    under(KEY, { [A]: { ...FAST, samples: 2 }, [B]: SLOW }),
    under('claude:general:gpu:any:plain', { [A]: FAST, [B]: SLOW }),
  ]) {
    assert.equal(place({ costs: reversed, durations }).peer, B, JSON.stringify(durations));
  }
  assert.equal(place({ costs: reversed, durations: under(KEY, { [A]: FAST, [B]: SLOW }) }).peer, A);
});

test('the duration decides before load', () => {
  const machines = [machine(A, { activity: { cpuPercent: 70 } }), machine(B)];
  assert.equal(place({ machines }).peer, B);
  assert.equal(place({ machines, durations: under(KEY, { [A]: FAST, [B]: SLOW }) }).peer, A);
  assert.equal(place({ machines, durations: under(KEY, { [A]: FAST }) }).peer, B);
});

test('a slow or unreliable link stays excluded however fast the peer runs', () => {
  const durations = under(KEY, { [A]: SLOW, [B]: stat(100, 200), [C]: SLOW });
  const flaky = { [B]: { samples: 3, overheadMs: 500, successRate: 0.74 } };
  const slow = { [B]: { samples: 3, overheadMs: 30_001, successRate: 1 } };
  for (const costs of [flaky, slow]) {
    const placed = place({ costs, durations });
    assert.deepEqual([placed.peer, placed.code], [A, code(A)]);
    assert.equal(place({ machines: trio, costs, durations }).peer, A);
    const alone = place({ machines: [machine(B)], costs, durations });
    assert.equal(alone.peer, null);
    assert.match(alone.reason, /slow or unreliable/);
  }
  // The excluded peer is not a rival: C clearly beats A without it.
  const rest = under(KEY, { [A]: SLOW, [C]: FAST });
  assert.equal(place({ machines: trio, costs: flaky, durations: rest }).peer, C);
  // On the edge of the limits the link still counts, and so does its duration.
  const edge = { [B]: { samples: 3, overheadMs: 30_000, successRate: 0.75 } };
  assert.equal(place({ costs: edge, durations }).peer, B);
});

test('durations compare only inside the top hardware tier', () => {
  const durations: Durations = {
    [A]: { [GPU_KEY]: stat(100, 200), 'claude:ml:cpu:any:plain': stat(100, 200) },
    [B]: { [GPU_KEY]: SLOW },
    [C]: { [GPU_KEY]: FAST },
  };
  // A has no GPU: however fast, it is not in the tier and is not a rival.
  const machines = [machine(A, { gpus: [] }), machine(B, { gpus: [CARD] }), machine(C, { gpus: [CARD] })];
  const placed = place({ prompt: GPU_PROMPT, machines, durations });
  assert.deepEqual([placed.peer, placed.code], [C, code(C)]);
  assert.match(placed.reason, /GPU/);
  // A single peer in the tier is the answer with or without a duration.
  const single = [machine(A, { gpus: [] }), machine(B, { gpus: [CARD] })];
  for (const given of [durations, under(GPU_KEY, { [A]: stat(100, 200) }), {}]) {
    const one = place({ prompt: GPU_PROMPT, machines: single, durations: given });
    assert.deepEqual([one.peer, one.code], [B, code(B)]);
  }
  // A required GPU never falls to the fast CPU-only peer.
  const required = place({ local: local(), compute: 'gpu', machines, durations });
  assert.notEqual(required.peer, A);
  assert.ok(required.peer === B || required.peer === C);
});

test('a peer missing from the pool cannot be chosen from its duration alone', () => {
  const durations = under(KEY, { [A]: SLOW, [B]: SLOW, [C]: stat(100, 200) });
  const placed = place({ durations });
  assert.deepEqual([placed.peer, placed.code], [A, code(A)]);
  assert.equal(place({ machines: [], durations }).peer, null);
  // A lone peer needs no duration and is not refused for lacking one.
  assert.equal(place({ machines: [machine(A)], durations: under(KEY, { [B]: FAST }) }).peer, A);
});

test('the chosen peer always carries its own grant code', () => {
  const durations = under(KEY, { [A]: SLOW, [B]: SLOW, [C]: FAST });
  const machines = [machine(A), machine(B), machine(C, { grant: { code: 'c0ffee123456' } })];
  const placed = place({ machines, durations });
  assert.deepEqual([placed.peer, placed.code], [C, 'c0ffee123456']);
});

test('the explanation still never carries names, ids, codes, times or the prompt', () => {
  const prompt = 'Refactor /home/someone/private/thing.ts';
  const durations = under(KEY, { [A]: SLOW, [B]: stat(8_123, 10_456) });
  const reasons = [
    place({ prompt, durations }),
    place({ prompt, durations, local: local() }),
    place({ prompt, durations, compute: 'cpu' }),
    place({ prompt, durations, machines: [] }),
    place({ prompt, machines: trio, durations: under(KEY, { [A]: SLOW, [B]: SLOW, [C]: FAST }) }),
  ].map((placed) => placed.reason);
  for (const reason of reasons) {
    assert.ok(reason.length > 0 && reason.length < 200);
    assert.doesNotMatch(reason, /secret-name|private|\/|AAAA|BBBB|CCCC|aaaa|bbbb|cccc|8123|10456|claude:/);
  }
});
