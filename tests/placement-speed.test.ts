import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PoolMachine } from '../packages/contracts/src/index.ts';
import { placeTask, type TaskDuration } from '../packages/contracts/src/task-placement.ts';

type Input = Parameters<typeof placeTask>[0];
type Activity = NonNullable<PoolMachine['activity']>;
const now = 1_800_000_000_000;
const deviceId = 'M'.repeat(43);
const peer = 'A'.repeat(43);
const other = 'B'.repeat(42) + 'A';
const GiB = 1024 ** 3;
const card = { name: 'NVIDIA Test GPU', vramBytes: 24 * GiB };
const proof = { backend: 'cuda', driver: true } as const;
const grant = {
  forDevice: deviceId,
  measuredRouting: true,
  provider: 'demo',
  code: 'abcdef123456',
  expiresAt: now + 60_000,
} as const;
const link = { samples: 3, overheadMs: 500, successRate: 1 };
const resources = {
  agents: 0,
  cpuPercent: 10,
  memoryAvailable: 12 * GiB,
  diskAvailable: 80 * GiB,
  diskTotal: 120 * GiB,
  onBattery: false,
  gpuBusy: false,
};
const local = { ...resources, local: true, id: deviceId, ageMs: 0, memoryTotal: 16 * GiB, gpus: [] };

function worker(activity: Partial<Activity> = {}, gpus = [card]): PoolMachine {
  return {
    id: peer,
    name: 'private-worker',
    lastReportAt: now - 1000,
    capabilities: { os: 'linux', arch: 'x64', logicalCores: 8, memoryBytes: 16 * GiB, gpus, encoders: [] },
    activity: {
      ...resources,
      taskGrant: grant,
      runtime: { checkedAt: now - 2000, cards: [proof] },
      ...activity,
    },
  };
}

const build = 'demo:build:cpu:any:plain';
const tests = 'demo:test:cpu:any:plain';
const cpu = 'demo:graphics:cpu:any:plain';
const gpu = 'demo:graphics:gpu:any:plain';
const range = (lowMs: number, highMs: number): TaskDuration => ({
  samples: 3,
  lowMs,
  medianMs: Math.round((lowMs + highMs) / 2),
  highMs,
});
const slow = range(40_000, 60_000);
const fast = range(5_000, 10_000);
const history = (localKey: string, peerKey = localKey) => ({
  local: { [localKey]: slow },
  [peer]: { [peerKey]: fast },
});
const base: Input = {
  local,
  machines: [worker()],
  deviceId,
  provider: 'demo',
  prompt: 'Build the app',
  compute: 'auto',
  now,
  costs: { [peer]: link },
  durations: history(build),
};
const place = (over: Partial<Input> = {}) => placeTask({ ...base, preferFaster: true, ...over });
function stays(over: Partial<Input>, label: string) {
  const result = place(over);
  assert.deepEqual([result.peer, result.code], [null, undefined], label);
}

test('a usable machine never gives up a CPU build or test, however much faster a worker measured', () => {
  assert.equal(placeTask(base).peer, null);
  stays({ preferFaster: false }, 'disabled');
  stays({ compute: 'cpu' }, 'explicit CPU');
  stays({ prompt: 'Summarize the changelog', durations: history('demo:general:cpu:any:plain') }, 'prose');
  for (const [prompt, key] of [
    ['Build the app', build],
    ['Run the unit tests', tests],
  ]) {
    const result = place({ prompt, durations: history(key), scopes: { [peer]: 'build-test' } });
    assert.deepEqual([result.peer, result.code], [null, undefined], prompt);
    assert.match(result.reason, /Only GPU work/);
  }
});

const render: Partial<Input> = {
  prompt: 'Render the preview frames',
  scopes: { [peer]: 'gpu' },
  durations: history(cpu, gpu),
};
// With its own GPU free, this machine gives up GPU work only for a measured win.
const gpuLocal = { ...local, gpus: [card] };

test('the slower end of worker times and current setup must each clear the fastest local time', () => {
  // Worker durations already include setup. A new setup estimate can raise the floor once.
  for (const [highMs, overheadMs, threshold] of [
    [2_000, 500, 3_000],
    [10_000, 9_000, 12_000],
    [2_000, 10_000, 12_000],
    [2_000, 30_000, 36_000],
  ]) {
    const costs = { [peer]: { samples: 4, successRate: 0.75, overheadMs } };
    const decide = (lowMs: number) =>
      place({
        ...render,
        local: gpuLocal,
        costs,
        durations: { local: { [gpu]: range(lowMs, 60_000) }, [peer]: { [gpu]: range(1000, highMs) } },
      }).peer;
    const label = JSON.stringify({ highMs, overheadMs });
    assert.equal(decide(threshold), null, label);
    assert.equal(decide(threshold + 1), peer, label);
  }
});

test('missing, noisy or unrelated measurements keep a usable machine local', () => {
  const mine = { [build]: slow };
  const theirs = { [build]: fast };
  const cases: [string, Input['durations']][] = [
    ['no history', undefined],
    ['local missing', { [peer]: theirs, [deviceId]: mine }],
    ['another worker', { local: mine, [other]: theirs }],
    ['different provider', history('codex:build:cpu:any:plain', build)],
    ['different workload', history(build, tests)],
    ['two local samples', { local: { [build]: { ...slow, samples: 2 } }, [peer]: theirs }],
    ['two worker samples', { local: mine, [peer]: { [build]: { ...fast, samples: 2 } } }],
    ['invalid range', { local: mine, [peer]: { [build]: { ...fast, medianMs: 0 } } }],
    ['overlap', { local: mine, [peer]: { [build]: { ...fast, highMs: 41_000 } } }],
  ];
  for (const [label, durations] of cases) stays({ durations }, label);
  stays({ costs: undefined }, 'no link measurements');
  stays({ costs: { [other]: link } }, 'another connection');
  for (const change of [
    { samples: 2 },
    { successRate: 0.74 },
    { overheadMs: 30_001 },
    { overheadMs: Number.NaN },
    { successRate: 1.1 },
    { overheadMs: -1 },
  ])
    stays({ costs: { [peer]: { ...link, ...change } } }, String(Object.entries(change)));
});

test('prior wins never replace project permission, a current grant or an idle worker', () => {
  // The caller removes workers outside this project’s allowlist before placement.
  stays({ machines: [] }, 'no allowed workers');
  stays({ scopes: { [peer]: 'gpu' } }, 'GPU tasks only');
  stays({ machines: [{ ...worker(), lastReportAt: now - 31_000 }] }, 'stale report');
  for (const activity of [
    { taskGrant: undefined },
    { taskGrant: { ...grant, expiresAt: now } },
    { taskGrant: { ...grant, forDevice: other } },
    { taskGrant: { ...grant, provider: 'codex' } },
    { agents: 1 },
    { onBattery: true },
    { cpuPercent: 95 },
  ] satisfies Partial<Activity>[])
    stays({ machines: [worker(activity)] }, JSON.stringify(activity));
  for (const prompt of ['uv run pytest', 'Run the unit tests with CUDA_VISIBLE_DEVICES=1'])
    stays({ prompt, durations: history(tests) }, prompt);
});

test('each worker must qualify under its own project rule and timing history', () => {
  const code = 'bbbbbbbbbbbb';
  const candidates: Partial<Input> = {
    ...render,
    local: gpuLocal,
    durations: history(gpu),
    machines: [worker(), { ...worker({ taskGrant: { ...grant, code } }), id: other }],
    costs: { [peer]: link, [other]: link },
    scopes: { [peer]: 'required', [other]: 'gpu' },
  };
  stays(candidates, 'only the excluded worker has measurements');
  const durations = { ...history(gpu), [other]: { [gpu]: range(20_000, 25_000) } };
  const result = place({ ...candidates, durations });
  assert.deepEqual([result.peer, result.code], [other, code]);
});

test('GPU work that would use this machine’s CPU goes to a checked GPU worker without timings', () => {
  for (const over of [{}, { preferFaster: false }, { durations: undefined }, { costs: undefined }]) {
    const result = place({ ...render, ...over });
    assert.deepEqual(
      [result.peer, result.code, result.faster],
      [peer, grant.code, 'gpu'],
      JSON.stringify(over),
    );
    assert.match(result.reason, /would run the task on its CPU/);
  }
  stays({ ...render, scopes: { [peer]: 'required' } }, 'GPU is optional');
  stays({ ...render, machines: [worker({}, [])] }, 'CPU-only worker');
  stays(
    { ...render, machines: [worker({ taskGrant: { ...grant, measuredRouting: undefined } })] },
    'older worker',
  );
  stays({ ...render, costs: { [peer]: { ...link, successRate: 0.5 } } }, 'unreliable link');
  assert.match(place({ ...render, machines: [] }).reason, /stays here and uses the CPU/);
  const both = { ...render, local: gpuLocal };
  stays(both, 'a free local GPU keeps the task without timings');
  stays({ ...both, durations: history(cpu, gpu) }, 'local CPU history cannot stand in for local GPU history');
  assert.equal(place({ ...both, durations: history(gpu) }).peer, peer);
});

test('even generic GPU speed moves need current runtime proof on the card that fits', () => {
  const checkedAt = now - 2000;
  for (const runtime of [
    undefined,
    { checkedAt: now - 30 * 60_000, cards: [proof] },
    { checkedAt, cards: [{ backend: 'rocm', driver: true }] },
    { checkedAt, cards: [{ backend: 'cuda', driver: false }] },
  ] satisfies Activity['runtime'][])
    stays({ ...render, machines: [worker({ runtime })] }, JSON.stringify(runtime) ?? 'unverified');

  const sized = { ...render, prompt: 'Render the preview frames with 16 GB VRAM if available' };
  const cards = [{ ...card, vramBytes: 8 * GiB }, card];
  const offered = (proofs: (typeof proof | null)[]) => [
    worker({ runtime: { checkedAt, cards: proofs } }, cards),
  ];
  stays({ ...sized, machines: offered([proof, null]) }, 'only the smaller card passed');
  assert.equal(place({ ...sized, machines: offered([null, proof]) }).peer, peer);

  const taskGrant = { ...grant, gpuLimits: { maxGpuPercent: 50, minGpuFreeMiB: 256 } };
  const gpuLoad = [{ freeBytes: 20 * GiB, utilization: 0.6 }];
  stays({ ...render, machines: [worker({ taskGrant, gpuLoad })] }, 'worker GPU limit');
});

test('a worker with a separate project interpreter cannot rely on host PyTorch proof', () => {
  const prompt = 'Train the PyTorch model';
  const durations = history('demo:ml:cpu:any:torch', 'demo:ml:gpu:any:torch');
  const runtime = { checkedAt: now - 2000, cards: [{ ...proof, torch: true }] };
  assert.equal(place({ prompt, durations, machines: [worker({ runtime })] }).peer, peer);
  const machines = [worker({ runtime, taskGrant: { ...grant, separatePython: true } })];
  stays({ prompt, durations, machines }, 'no project runtime evidence');
});

test('a task that cannot run locally still uses the ordinary automatic route', () => {
  const unmeasured = { durations: undefined, costs: undefined };
  assert.equal(place({ ...render, ...unmeasured, local: { ...local, cpuPercent: 95 } }).peer, peer);
  // CPU work stays even when this machine is busy.
  stays({ ...unmeasured, local: { ...local, cpuPercent: 95 } }, 'busy CPU build');
  const machines = [worker({ runtime: undefined })];
  assert.equal(place({ ...render, ...unmeasured, compute: 'gpu', machines }).peer, peer);
});

test('a worker must support the measured route and still save time as connection setup progresses', () => {
  const timed = { ...render, local: gpuLocal };
  stays(
    {
      ...timed,
      durations: history(gpu),
      machines: [worker({ taskGrant: { ...grant, measuredRouting: undefined } })],
    },
    'older worker',
  );
  const durations: Input['durations'] = { local: { [gpu]: range(14000, 15000) }, [peer]: { [gpu]: fast } };
  assert.equal(place({ ...timed, durations, connectingMs: 900 }).peer, peer);
  for (const elapsed of [2500, 31000, NaN, -100])
    stays({ ...timed, durations, connectingMs: elapsed }, 'setup overrun or unreliable clock');
});

test('explicit local, CPU, system Python and device instructions survive both routing paths', () => {
  for (const prompt of [
    'Render the preview frames on CPU only',
    'Render the preview frames locally',
    'Render the preview frames on this computer',
    'Render the preview frames. Do not offload it.',
    'Render the preview frames using system Python',
    'GPU_DEVICE_ORDINAL=1 python train.py --device cuda',
  ]) {
    stays({ ...render, prompt }, prompt);
    stays({ ...render, prompt, local: { ...local, cpuPercent: 98 } }, prompt);
  }
  assert.equal(
    place({ ...render, prompt: 'Render the preview frames with the local dependencies' }).peer,
    peer,
  );
});
