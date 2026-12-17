import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCompute, type ComputeHost } from '../packages/worker/src/compute-fit.ts';
import type { ComputeIntent } from '../packages/worker/src/task-compute.ts';
import { availableCards, type CardLoad } from '../packages/contracts/src/compute.ts';

const GIB = 1024 ** 3;
const IDLE = 0.08;
const LOADED = 0.85;

const NVIDIA = { name: 'NVIDIA GeForce RTX 4090', vramBytes: 24 * GIB };
const SMALL = { name: 'NVIDIA GeForce RTX 3060', vramBytes: 12 * GIB };
const RADEON = { name: 'AMD Radeon RX 7900 XT', vramBytes: 20 * GIB };
type Card = typeof NVIDIA;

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

// ------------------------------------------------------------ availableCards

test('availableCards carries each card’s measured load through', () => {
  const cards = availableCards([RADEON, NVIDIA], [load(RADEON, LOADED), load(NVIDIA, IDLE)]);
  assert.deepEqual(
    cards.map((gpu) => [gpu.name, gpu.utilization]),
    [
      [RADEON.name, LOADED],
      [NVIDIA.name, IDLE],
    ],
  );
});

test('availableCards drops a saturated card and caps memory at what is free', () => {
  const cards = availableCards(
    [NVIDIA, RADEON, SMALL],
    [load(NVIDIA, 0.9), load(RADEON, IDLE, 6 * GIB), load(SMALL, IDLE, 128 * 1024 ** 2)],
  );
  assert.deepEqual(
    cards.map((gpu) => [gpu.name, gpu.vramBytes]),
    [[RADEON.name, 6 * GIB]],
  );
});
