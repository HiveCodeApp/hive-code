import { gpuBackend } from '../packages/worker/src/runtime-evidence.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCompute, type ComputeHost } from '../packages/worker/src/compute-fit.ts';
import type { ComputeIntent } from '../packages/worker/src/task-compute.ts';
import { poolHosts, type CardLoad } from '../packages/contracts/src/compute.ts';
import { placeTask } from '../packages/contracts/src/task-placement.ts';
import type { PoolMachine } from '../packages/contracts/src/index.ts';

const GIB = 1024 ** 3;
const NOW = 1_800_000_000_000;
const ME = 'M'.repeat(43);
const A = 'A'.repeat(43);
const B = 'B'.repeat(43);
const IDLE = 0.08;
const LOADED = 0.85;

const NVIDIA = { name: 'NVIDIA GeForce RTX 4090', vramBytes: 24 * GIB };
const SMALL = { name: 'NVIDIA GeForce RTX 3060', vramBytes: 12 * GIB };
const RADEON = { name: 'AMD Radeon RX 7900 XT', vramBytes: 20 * GIB };
type Card = typeof NVIDIA;

const CPU_PROMPT = 'Refactor the auth middleware and commit the result';
const CUDA_PROMPT = 'Train the model with CUDA, it needs 16GB of VRAM';

const host = (id: string, over: Partial<ComputeHost> = {}): ComputeHost => ({
  id,
  local: false,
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

const intent = (over: Partial<ComputeIntent> = {}): ComputeIntent => ({
  demand: 'require-gpu',
  backend: 'any',
  minVramBytes: 0,
  workload: 'ml',
  reason: 'test',
  ...over,
});

/** A card as availableCards() hands it on: its size plus the measured load. */
const card = (base: Card, utilization: number) => ({ ...base, utilization });
/** The load report for one card; free memory defaults to the whole card. */
const load = (base: Card, utilization: number, freeBytes = base.vramBytes): CardLoad => ({
  freeBytes,
  utilization,
});

const code = (id: string) => id.charAt(0).toLowerCase().repeat(12);

function machine(id: string, cards: Card[] = [], gpuLoad?: (CardLoad | null)[]): PoolMachine {
  return {
    id,
    name: `machine-${id[0]}`,
    lastReportAt: NOW - 1_000,
    capabilities: {
      os: 'linux',
      arch: 'x64',
      logicalCores: 16,
      memoryBytes: 32 * GIB,
      gpus: cards,
      encoders: [],
    },
    activity: {
      agents: 0,
      cpuPercent: 5,
      memoryAvailable: 24 * GIB,
      diskTotal: 500 * GIB,
      diskAvailable: 200 * GIB,
      taskGrant: { forDevice: ME, provider: 'claude', code: code(id), expiresAt: NOW + 60_000 },
      runtime: {
        checkedAt: NOW - 1000,
        cards: cards.map((c) => ({ backend: gpuBackend(c.name)!, driver: true })),
      },
      ...(gpuLoad && { gpuLoad }),
    },
  };
}

const place = (over: Partial<Parameters<typeof placeTask>[0]> = {}) =>
  placeTask({
    local: host(ME, { local: true }),
    machines: [],
    deviceId: ME,
    provider: 'claude',
    prompt: CUDA_PROMPT,
    compute: 'auto',
    now: NOW,
    ...over,
  });

// ---------------------------------------------------------------- fitCompute

test('among equal GPU hosts the one with the less loaded card wins', () => {
  const need = intent({ backend: 'cuda' });
  // The loaded host sorts first by id, so only the measured load can pick the other.
  const fit = fitCompute(need, [
    host('a', { gpus: [card(NVIDIA, LOADED)] }),
    host('b', { gpus: [card(NVIDIA, IDLE)] }),
  ]);
  assert.equal(fit.hostId, 'b');
  assert.equal(fit.use, 'gpu');
  const swapped = fitCompute(need, [
    host('a', { gpus: [card(NVIDIA, IDLE)] }),
    host('b', { gpus: [card(NVIDIA, LOADED)] }),
  ]);
  assert.equal(swapped.hostId, 'a');
});

test('load on a card from another vendor does not count for or against a host', () => {
  const hosts = [
    host('a', { gpus: [card(RADEON, IDLE), card(NVIDIA, LOADED)] }),
    host('b', { gpus: [card(RADEON, LOADED), card(NVIDIA, IDLE)] }),
  ];
  // CUDA only sees the NVIDIA cards: an idle Radeon does not hide a loaded one.
  assert.equal(fitCompute(intent({ backend: 'cuda' }), hosts).hostId, 'b');
  // ROCm only sees the Radeons, so the same two hosts rank the other way round.
  const mirrored = [
    host('a', { gpus: [card(RADEON, LOADED), card(NVIDIA, IDLE)] }),
    host('b', { gpus: [card(RADEON, IDLE), card(NVIDIA, LOADED)] }),
  ];
  assert.equal(fitCompute(intent({ backend: 'rocm' }), mirrored).hostId, 'b');
});

test('load on a card too small for the task does not count for or against a host', () => {
  const need = intent({ backend: 'cuda', minVramBytes: 16 * GIB });
  const fit = fitCompute(need, [
    host('a', { gpus: [card(SMALL, IDLE), card(NVIDIA, LOADED)] }),
    host('b', { gpus: [card(SMALL, LOADED), card(NVIDIA, IDLE)] }),
  ]);
  assert.equal(fit.hostId, 'b');
});

test('a host is judged by its best fitting card, not its busiest', () => {
  const fit = fitCompute(intent({ backend: 'cuda' }), [
    host('a', { gpus: [card(NVIDIA, 0.5)] }),
    host('b', { gpus: [card(NVIDIA, LOADED), card(NVIDIA, IDLE)] }),
  ]);
  assert.equal(fit.hostId, 'b');
});

test('GPU load does not change where CPU work goes', () => {
  const cpu = intent({ demand: 'cpu', workload: 'general' });
  const hosts = (a: number, b: number) => [
    host('a', { gpus: [card(NVIDIA, a)] }),
    host('b', { gpus: [card(NVIDIA, b)] }),
  ];
  const bare = fitCompute(cpu, [host('a', { gpus: [NVIDIA] }), host('b', { gpus: [NVIDIA] })]);
  for (const fit of [fitCompute(cpu, hosts(LOADED, IDLE)), fitCompute(cpu, hosts(IDLE, LOADED))]) {
    assert.equal(fit.hostId, bare.hostId);
    assert.equal(fit.use, 'cpu');
  }
  // A local machine with a loaded GPU still keeps its CPU work.
  const local = fitCompute(cpu, [
    host('remote', { gpus: [card(NVIDIA, IDLE)] }),
    host('local', { local: true, gpus: [card(NVIDIA, LOADED)] }),
  ]);
  assert.equal(local.hostId, 'local');
});

// ----------------------------------------------------------------- poolHosts

test('poolHosts carries each card’s measured load through to the host', () => {
  const [pooled] = poolHosts([machine(A, [RADEON, NVIDIA], [load(RADEON, LOADED), load(NVIDIA, IDLE)])], NOW);
  assert.deepEqual(
    pooled!.gpus.map((gpu) => [gpu.name, gpu.utilization]),
    [
      [RADEON.name, LOADED],
      [NVIDIA.name, IDLE],
    ],
  );
});

test('poolHosts still drops a saturated card and caps memory at what is free', () => {
  const [pooled] = poolHosts(
    [
      machine(
        A,
        [NVIDIA, RADEON, SMALL],
        [load(NVIDIA, 0.9), load(RADEON, IDLE, 6 * GIB), load(SMALL, IDLE, 128 * 1024 ** 2)],
      ),
    ],
    NOW,
  );
  assert.deepEqual(
    pooled!.gpus.map((gpu) => [gpu.name, gpu.vramBytes]),
    [[RADEON.name, 6 * GIB]],
  );
});

// ----------------------------------------------------------------- placeTask

test('two equal idle peers: the one with the lower GPU load takes the task', () => {
  const costs = {
    [A]: { samples: 5, overheadMs: 2_000, successRate: 1 },
    [B]: { samples: 5, overheadMs: 2_000, successRate: 1 },
  };
  const machines = [machine(A, [NVIDIA], [load(NVIDIA, LOADED)]), machine(B, [NVIDIA], [load(NVIDIA, IDLE)])];
  for (const over of [{ machines }, { machines, costs }, { machines: [...machines].reverse(), costs }]) {
    const placed = place(over);
    assert.deepEqual([placed.peer, placed.code], [B, code(B)]);
    assert.match(placed.reason, /GPU/);
  }
  const swapped = [machine(A, [NVIDIA], [load(NVIDIA, IDLE)]), machine(B, [NVIDIA], [load(NVIDIA, LOADED)])];
  assert.equal(place({ machines: swapped, costs }).peer, A);
});

test('placement only weighs the card that fits the request', () => {
  // Each peer has one card that fits CUDA with 16 GB; the other card's load is noise.
  const otherVendor = [
    machine(A, [RADEON, NVIDIA], [load(RADEON, IDLE), load(NVIDIA, LOADED)]),
    machine(B, [RADEON, NVIDIA], [load(RADEON, LOADED), load(NVIDIA, IDLE)]),
  ];
  assert.equal(place({ machines: otherVendor }).peer, B);
  const tooSmall = [
    machine(A, [SMALL, NVIDIA], [load(SMALL, IDLE), load(NVIDIA, LOADED)]),
    machine(B, [SMALL, NVIDIA], [load(SMALL, LOADED), load(NVIDIA, IDLE)]),
  ];
  assert.equal(place({ machines: tooSmall }).peer, B);
});

test('a lightly used card without enough free memory does not take the task', () => {
  const machines = [
    machine(A, [NVIDIA], [load(NVIDIA, IDLE, 4 * GIB)]),
    machine(B, [NVIDIA], [load(NVIDIA, LOADED, 20 * GIB)]),
  ];
  assert.equal(place({ machines }).peer, B);
  assert.equal(place({ machines: [machines[0]!] }).peer, null);
});

test('a card at 90% or more is not offered, whatever else is free', () => {
  const saturated = machine(A, [NVIDIA], [load(NVIDIA, 0.9)]);
  assert.equal(place({ machines: [saturated, machine(B, [NVIDIA], [load(NVIDIA, LOADED)])] }).peer, B);
  assert.equal(place({ machines: [saturated] }).peer, null);
});

test('GPU load does not change where a CPU task goes', () => {
  const busy = host(ME, { local: true, cpuPercent: 95 });
  const peers = (a?: number, b?: number) => [
    machine(A, [NVIDIA], a === undefined ? undefined : [load(NVIDIA, a)]),
    machine(B, [NVIDIA], b === undefined ? undefined : [load(NVIDIA, b)]),
  ];
  // CPU work never moves automatically, even from a busy machine to idle GPU peers.
  const bare = place({ local: busy, prompt: CPU_PROMPT, machines: peers() });
  assert.equal(bare.peer, null);
  for (const machines of [peers(LOADED, IDLE), peers(IDLE, LOADED)]) {
    const placed = place({ local: busy, prompt: CPU_PROMPT, machines });
    assert.equal(placed.peer, bare.peer);
    assert.equal(placed.reason, bare.reason);
  }
});

test('a usable local machine keeps the task even when a peer’s GPU is less loaded', () => {
  const machines = [machine(B, [NVIDIA], [load(NVIDIA, IDLE)])];
  const placed = place({ local: host(ME, { local: true, gpus: [card(NVIDIA, LOADED)] }), machines });
  assert.equal(placed.peer, null);
  assert.equal(placed.code, undefined);
  assert.match(placed.reason, /stays here/);
  // The same holds for CPU work on a machine whose GPU is busy.
  const cpu = place({
    local: host(ME, { local: true, gpus: [card(NVIDIA, LOADED)] }),
    prompt: CPU_PROMPT,
    machines,
  });
  assert.equal(cpu.peer, null);
});
