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

const place = (over: Partial<Parameters<typeof placeTask>[0]> = {}) =>
  placeTask({
    local: busy(),
    machines: [machine(A)],
    deviceId: ME,
    provider: 'claude',
    // Only GPU work moves automatically, so routing cases use it by default.
    prompt: GPU_PROMPT,
    compute: 'auto',
    now: NOW,
    ...over,
  });

test('a usable local machine keeps the task', () => {
  const placed = place({ local: local() });
  assert.equal(placed.peer, null);
  assert.equal(placed.code, undefined);
  assert.match(placed.reason, /stays here/);
});

test('a GPU-preferring task stays on a usable local machine without a GPU', () => {
  const placed = place({ local: local(), prompt: GPU_PROMPT, machines: [machine(A, { gpus: [CARD] })] });
  assert.equal(placed.peer, null);
});

test('explicit CPU always stays local', () => {
  const placed = place({ compute: 'cpu' });
  assert.equal(placed.peer, null);
  assert.match(placed.reason, /selected CPU/);
});

test('a busy local machine hands GPU work to a granted idle GPU peer', () => {
  const placed = place();
  assert.deepEqual([placed.peer, placed.code], [A, code(A)]);
  assert.match(placed.reason, /free matching GPU offered/);
});

test('CPU work stays here even when this machine is busy', () => {
  for (const machines of [[machine(A)], [machine(A, { gpus: [] })]]) {
    for (const prompt of [CPU_PROMPT, 'Run the unit tests', 'Build the app']) {
      const placed = place({ prompt, machines });
      assert.equal(placed.peer, null, prompt);
      assert.equal(placed.code, undefined, prompt);
      assert.match(placed.reason, /Only GPU work/, prompt);
    }
  }
});

test('GPU work does not move to a CPU-only peer', () => {
  const placed = place({ machines: [machine(A, { gpus: [] })] });
  assert.equal(placed.peer, null);
  assert.match(placed.reason, /free matching GPU/);
});

test('a required GPU that is missing locally moves to a peer that has one', () => {
  const placed = place({
    local: local(),
    compute: 'gpu',
    machines: [machine(A, { gpus: [] }), machine(B, { gpus: [CARD] })],
  });
  assert.deepEqual([placed.peer, placed.code], [B, code(B)]);
  assert.match(placed.reason, /GPU/);
  assert.equal(place({ local: local(), compute: 'gpu', machines: [machine(A, { gpus: [] })] }).peer, null);
});

test('a fitting GPU outranks a cheaper CPU-only link', () => {
  const placed = place({
    prompt: GPU_PROMPT,
    machines: [machine(A, { gpus: [] }), machine(B, { gpus: [CARD] })],
    costs: {
      [A]: { samples: 10, overheadMs: 200, successRate: 1 },
      [B]: { samples: 10, overheadMs: 20_000, successRate: 0.8 },
    },
  });
  assert.equal(placed.peer, B);
});

test('peers without a usable grant are refused', () => {
  const refused: PoolMachine[] = [
    machine(A, { grant: null }),
    machine(A, { grant: { forDevice: B } }),
    machine(A, { grant: { provider: 'codex' } }),
    machine(A, { grant: { provider: undefined } }),
    machine(A, { grant: { code: 'not-a-code' } }),
    machine(A, { grant: { expiresAt: NOW } }),
    machine(A, { grant: { expiresAt: NOW + 11 * 60_000 } }),
    machine(A, { grant: { expiresAt: Number.NaN } }),
    machine(A, { activity: { onBattery: true } }),
    machine(A, { activity: { agents: 1 } }),
    machine(A, { activity: { cpuPercent: 95 } }),
    machine(ME),
    machine('short-id'),
    { ...machine(A), activity: null },
  ];
  for (const [i, candidate] of refused.entries()) {
    const placed = place({ machines: [candidate] });
    assert.equal(placed.peer, null, `case ${i}`);
    assert.equal(placed.code, undefined, `case ${i}`);
    assert.match(placed.reason, /no idle paired machine/, `case ${i}`);
  }
  assert.equal(place({ machines: [] }).peer, null);
  assert.equal(place({ machines: [...refused, machine(B)] }).peer, B);
});

test('only a fresh report counts', () => {
  assert.equal(place({ machines: [machine(A, { lastReportAt: NOW - 30_000 })] }).peer, A);
  for (const lastReportAt of [NOW - 31_000, NOW + 5_000, null]) {
    assert.equal(place({ machines: [machine(A, { lastReportAt })] }).peer, null, String(lastReportAt));
  }
  // A grant that outlives its report by more than ten minutes was never valid.
  const old = machine(A, { lastReportAt: NOW - 20_000, grant: { expiresAt: NOW + 10 * 60_000 } });
  assert.equal(place({ machines: [old] }).peer, null);
});

test('a reliable link with lower measured overhead wins among equal hardware', () => {
  const machines = [machine(A), machine(B), machine(C)];
  assert.equal(place({ machines }).peer, A);
  const costs = {
    [A]: { samples: 5, overheadMs: 9_000, successRate: 1 },
    [B]: { samples: 5, overheadMs: 2_000, successRate: 0.9 },
  };
  assert.equal(place({ machines, costs }).peer, B);
  // Too few samples to judge: the link counts as unmeasured.
  assert.equal(place({ machines, costs: { [B]: { samples: 2, overheadMs: 1, successRate: 0 } } }).peer, A);
  // Near-equal overheads tie, and load decides.
  const tied = {
    [A]: { samples: 5, overheadMs: 2_500, successRate: 1 },
    [B]: { samples: 5, overheadMs: 2_000, successRate: 1 },
  };
  assert.equal(place({ machines, costs: tied }).peer, A);
  const loaded = [machine(A, { activity: { cpuPercent: 70 } }), machine(B)];
  assert.equal(place({ machines: loaded, costs: tied }).peer, B);
});

test('known bad links are excluded', () => {
  const machines = [machine(A), machine(B)];
  const flaky = { [A]: { samples: 3, overheadMs: 500, successRate: 0.74 } };
  const slow = { [A]: { samples: 3, overheadMs: 30_001, successRate: 1 } };
  assert.equal(place({ machines, costs: flaky }).peer, B);
  assert.equal(place({ machines, costs: slow }).peer, B);
  const edge = { [A]: { samples: 3, overheadMs: 30_000, successRate: 0.75 } };
  assert.equal(place({ machines: [machine(A)], costs: edge }).peer, A);
  const placed = place({ machines: [machine(A)], costs: flaky });
  assert.equal(placed.peer, null);
  assert.match(placed.reason, /slow or unreliable/);
});

test('the explanation never carries names, ids, codes or the prompt', () => {
  const prompt = 'Refactor /home/someone/private/thing.ts';
  const machines = [machine(A, { gpus: [] }), machine(B, { gpus: [CARD] })];
  const reasons = [
    place({ prompt, machines }),
    place({ prompt, machines, local: local() }),
    place({ prompt, machines, compute: 'cpu' }),
    place({ prompt, machines, compute: 'gpu' }),
    place({ prompt, machines: [] }),
  ].map((placed) => placed.reason);
  for (const reason of reasons) {
    assert.ok(reason.length > 0 && reason.length < 200);
    assert.doesNotMatch(reason, /secret-name|private|\/|AAAA|BBBB|aaaa|bbbb|RTX/);
  }
});

test('automatic routing matches task requirements before measuring the cost of the link', () => {
  const machines = [machine(A, { gpus: [CARD] }), machine(B, { gpus: [CARD] })];
  const costs = { [A]: { samples: 6, overheadMs: 100, successRate: 1 } };
  const scopes = { [A]: 'build-test', [B]: 'required' } as const;
  const choose = (prompt: string, compute: 'gpu' | 'auto' | 'cpu' = 'auto') =>
    place({ prompt, compute, costs, scopes, machines });
  // Builds and tests on the CPU never move, whatever the project rule says.
  assert.equal(choose('Run the unit tests').peer, null);
  assert.equal(choose('Build the app').peer, null);
  assert.equal(choose(CPU_PROMPT).peer, null);
  assert.match(choose(CPU_PROMPT).reason, /Only GPU work/);
  assert.equal(choose(GPU_PROMPT).peer, null);
  assert.match(choose(GPU_PROMPT).reason, /routing rules/);
  assert.equal(choose(GPU_PROMPT, 'gpu').peer, B);
  assert.equal(choose(GPU_PROMPT, 'cpu').peer, null);
  assert.equal(place({ machines, scopes: { [A]: 'gpu', [B]: 'all' }, costs, prompt: GPU_PROMPT }).peer, A);
  assert.equal(place({ machines, scopes: { [A]: 'gpu' }, costs, prompt: CPU_PROMPT }).peer, null);
  assert.equal(place({ scopes: { [A]: 'invalid' as never } }).peer, null);
});
