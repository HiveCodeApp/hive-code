import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskIntent, type ComputeChoice } from '../packages/contracts/src/compute.ts';
import { placeTask } from '../packages/contracts/src/task-placement.ts';
import type { PoolMachine } from '../packages/contracts/src/index.ts';
import { fitCompute, type ComputeHost } from '../packages/worker/src/compute-fit.ts';

const GIB = 1024 ** 3;
const MIN = 60_000;
const NOW = 1_800_000_000_000;
const ME = 'M'.repeat(43);
const A = 'A'.repeat(43);
const B = 'B'.repeat(43);

const TORCH = 'Train the PyTorch model on CUDA';
const TORCHRUN = 'torchrun train.py --device cuda';
const TORCH_LOCAL = 'Train the PyTorch model locally';
const PLAIN = 'Run inference using CUDA';
const GENERIC = 'Refactor the auth middleware and commit the result';

type Proof = { backend: 'cuda' | 'rocm' | 'metal'; driver?: boolean; torch?: boolean };
type Card = { name: string; vramBytes: number | null; runtime?: Proof };
type Load = { freeBytes: number; utilization: number } | null;

const nvidia = (runtime?: Proof, vramBytes = 24 * GIB): Card => ({
  name: 'NVIDIA GeForce RTX 4090',
  vramBytes,
  ...(runtime && { runtime }),
});
const radeon = (runtime?: Proof): Card => ({
  name: 'AMD Radeon RX 7900 XT',
  vramBytes: 20 * GIB,
  ...(runtime && { runtime }),
});

const local = (gpus: Card[] = []): ComputeHost => ({
  id: ME,
  local: true,
  ageMs: 1_000,
  cpuPercent: 10,
  memoryAvailable: 24 * GIB,
  memoryTotal: 32 * GIB,
  diskAvailable: 200 * GIB,
  diskTotal: 500 * GIB,
  agents: 0,
  gpus,
  onBattery: null,
  gpuBusy: false,
});

const use = (prompt: string, gpus: Card[], choice: ComputeChoice = 'auto') =>
  fitCompute(taskIntent(prompt, choice), [local(gpus)]).use;

/** A granted idle peer whose runtime check covers its cards by position. */
function peer(
  id: string,
  over: { cards?: (Proof | null)[]; checkedAt?: number; gpus?: Card[]; gpuLoad?: Load[] } = {},
): PoolMachine {
  return {
    id,
    name: `peer-${id[0]}`,
    lastReportAt: NOW - 1_000,
    capabilities: {
      os: 'linux',
      arch: 'x64',
      logicalCores: 16,
      memoryBytes: 32 * GIB,
      gpus: over.gpus ?? [nvidia()],
      encoders: [],
    },
    activity: {
      agents: 0,
      cpuPercent: 5,
      memoryAvailable: 24 * GIB,
      diskTotal: 500 * GIB,
      diskAvailable: 200 * GIB,
      taskGrant: {
        forDevice: ME,
        provider: 'claude',
        code: id.charAt(0).toLowerCase().repeat(12),
        expiresAt: NOW + MIN,
      },
      ...(over.gpuLoad && { gpuLoad: over.gpuLoad }),
      ...(over.cards && { runtime: { checkedAt: over.checkedAt ?? NOW - MIN, cards: over.cards } }),
    },
  } as PoolMachine;
}

// This machine is usable but has no GPU, so a task that requires one can only move.
const placed = (prompt: string, machines: PoolMachine[], compute: ComputeChoice = 'auto') =>
  placeTask({ local: local(), machines, deviceId: ME, provider: 'claude', prompt, compute, now: NOW }).peer;

test('an explicit PyTorch GPU task waits until PyTorch itself passed on the card', () => {
  for (const prompt of [TORCH, TORCHRUN]) {
    assert.equal(use(prompt, [nvidia({ backend: 'cuda', torch: true })]), 'gpu', prompt);
    const waiting: (Proof | undefined)[] = [
      undefined,
      { backend: 'cuda' },
      { backend: 'cuda', driver: true },
      { backend: 'cuda', torch: false },
      { backend: 'cuda', driver: true, torch: false },
      { backend: 'rocm', torch: true },
    ];
    for (const runtime of waiting) {
      assert.equal(use(prompt, [nvidia(runtime)]), 'unavailable', `${prompt} ${JSON.stringify(runtime)}`);
    }
  }
});

test('choosing CPU overrides the PyTorch check', () => {
  for (const runtime of [undefined, { backend: 'cuda', torch: false } as Proof]) {
    assert.equal(use(TORCH, [nvidia(runtime)], 'cpu'), 'cpu');
  }
});

test('a PyTorch task that only prefers a GPU falls back to the CPU without proof', () => {
  assert.equal(use(TORCH_LOCAL, [nvidia()]), 'cpu');
  assert.equal(use(TORCH_LOCAL, [nvidia({ backend: 'cuda', driver: true })]), 'cpu');
  assert.equal(use(TORCH_LOCAL, [nvidia({ backend: 'cuda', torch: false })]), 'cpu');
  assert.equal(use(TORCH_LOCAL, [nvidia({ backend: 'cuda', torch: true })]), 'gpu');
});

test('an ordinary GPU task runs locally unverified with a warning, but not on a failed driver', () => {
  const fit = fitCompute(taskIntent(PLAIN, 'auto'), [local([nvidia()])]);
  assert.equal(fit.use, 'gpu');
  assert.match(fit.reason, /not verified/i);
  assert.equal(use(PLAIN, [nvidia({ backend: 'cuda', driver: true })]), 'gpu');
  assert.equal(use(PLAIN, [nvidia({ backend: 'cuda', driver: false })]), 'unavailable');
});

test('a named backend moves to a peer only on positive evidence for that backend', () => {
  assert.equal(placed(PLAIN, [peer(A, { cards: [{ backend: 'cuda', driver: true }] })]), A);
  assert.equal(placed(PLAIN, [peer(A, { cards: [{ backend: 'cuda', torch: true }] })]), A);
  const refused: ((Proof | null)[] | undefined)[] = [
    undefined,
    [null],
    [{ backend: 'cuda' }],
    [{ backend: 'cuda', driver: false }],
    // The vendor matches, but nothing was shown for the backend that was asked for.
    [{ backend: 'rocm', driver: true, torch: true }],
  ];
  for (const cards of refused) {
    assert.equal(placed(PLAIN, [peer(A, { cards })]), null, JSON.stringify(cards));
  }
  assert.equal(placed(PLAIN, [peer(A), peer(B, { cards: [{ backend: 'cuda', driver: true }] })]), B);
});

test('a PyTorch task moves only to a peer where PyTorch passed', () => {
  assert.equal(placed(TORCH, [peer(A, { cards: [{ backend: 'cuda', driver: true }] })]), null);
  assert.equal(placed(TORCH, [peer(A, { cards: [{ backend: 'cuda', torch: true }] })]), A);
});

test('a required GPU with no named backend still places by inventory', () => {
  assert.equal(placed(GENERIC, [peer(A)], 'gpu'), A);
  assert.equal(placed(GENERIC, [peer(A, { cards: [null] })], 'gpu'), A);
  assert.equal(use(GENERIC, [nvidia()], 'gpu'), 'gpu');
});

test('the proof must belong to the card that fits the vendor and the memory', () => {
  const proof: Proof = { backend: 'cuda', torch: true };
  const sized = `${TORCH} with 16GB VRAM`;
  assert.equal(use(sized, [nvidia(proof, 8 * GIB), nvidia()]), 'unavailable');
  assert.equal(use(sized, [nvidia(undefined, 8 * GIB), nvidia(proof)]), 'gpu');
  assert.equal(use(TORCH, [radeon(proof), nvidia()]), 'unavailable');
  assert.equal(use(TORCH, [radeon(), nvidia(proof)]), 'gpu');
});

test('a peer check stops counting 30 minutes after it ran, and never counts from the future', () => {
  const cards: Proof[] = [{ backend: 'cuda', driver: true, torch: true }];
  const at = (checkedAt: number) => placed(TORCH, [peer(A, { cards, checkedAt })]);
  assert.equal(at(NOW), A);
  assert.equal(at(NOW - 30 * MIN + 1), A);
  assert.equal(at(NOW - 30 * MIN), null);
  assert.equal(at(NOW - 31 * MIN), null);
  assert.equal(at(NOW + 1), null);
  assert.equal(at(Number.NaN), null);
});

test('proof on a busy card does not vouch for the free card beside it', () => {
  const gpus = [nvidia(), nvidia()];
  const gpuLoad: Load[] = [
    { freeBytes: 1 * GIB, utilization: 0.95 },
    { freeBytes: 20 * GIB, utilization: 0.1 },
  ];
  const proof: Proof = { backend: 'cuda', torch: true };
  assert.equal(placed(TORCH, [peer(A, { gpus, gpuLoad, cards: [proof, null] })]), null);
  assert.equal(placed(TORCH, [peer(A, { gpus, gpuLoad, cards: [null, proof] })]), A);
});

test('a single passing device cannot hide a failure on another equally eligible card', () => {
  const gpus = [nvidia(), nvidia()];
  const cards: Proof[] = [
    { backend: 'cuda', driver: true, torch: true },
    { backend: 'cuda', driver: false },
  ];
  assert.equal(placed(PLAIN, [peer(A, { cards, gpus })]), null);
  assert.equal(
    use(
      TORCH,
      cards.map((proof) => nvidia(proof)),
    ),
    'unavailable',
  );
});

test('device ordinals and visibility masks cannot silently move between machines', () => {
  const worker = peer(A, { cards: [{ backend: 'cuda', torch: true, driver: true }] });
  assert.equal(placed('python train.py --device cuda:0', [worker]), null);
  assert.equal(placed('CUDA_VISIBLE_DEVICES=1 python train.py --device cuda', [worker]), null);
  assert.equal(placed('python train.py --device cuda', [worker]), A);
});

test('host evidence cannot authorize a pinned Python runtime, including when the worker rechecks', () => {
  const gpu = nvidia({ backend: 'cuda', torch: true });
  const worker = peer(A, { cards: [{ backend: 'cuda', torch: true }] });
  for (const prompt of ['uv run python train.py --device cuda', 'poetry run python train.py --device cuda']) {
    assert.equal(placed(prompt, [worker], 'gpu'), null);
    assert.equal(fitCompute(taskIntent(prompt, 'gpu'), [local([gpu])], true).use, 'unavailable');
    assert.equal(use(prompt, [gpu], 'gpu'), 'gpu');
  }
});
