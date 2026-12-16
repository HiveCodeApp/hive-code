import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskIntent, type ComputeChoice } from '../packages/contracts/src/compute.ts';
import { fitCompute, type ComputeHost } from '../packages/worker/src/compute-fit.ts';

const GIB = 1024 ** 3;
const ME = 'M'.repeat(43);

const TORCH = 'Train the PyTorch model on CUDA';
const TORCHRUN = 'torchrun train.py --device cuda';
const TORCH_LOCAL = 'Train the PyTorch model locally';
const PLAIN = 'Run inference using CUDA';
const GENERIC = 'Refactor the auth middleware and commit the result';

type Proof = { backend: 'cuda' | 'rocm' | 'metal'; driver?: boolean; torch?: boolean };
type Card = { name: string; vramBytes: number | null; runtime?: Proof };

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

test('a required GPU with no named backend still places by inventory', () => {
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

test('a single passing device cannot hide a failure on another equally eligible card', () => {
  const cards: Proof[] = [
    { backend: 'cuda', driver: true, torch: true },
    { backend: 'cuda', driver: false },
  ];
  assert.equal(
    use(
      TORCH,
      cards.map((proof) => nvidia(proof)),
    ),
    'unavailable',
  );
});

test('host evidence cannot authorize a pinned Python runtime on a worker', () => {
  const gpu = nvidia({ backend: 'cuda', torch: true });
  for (const prompt of ['uv run python train.py --device cuda', 'poetry run python train.py --device cuda']) {
    assert.equal(fitCompute(taskIntent(prompt, 'gpu'), [local([gpu])], true).use, 'unavailable');
    assert.equal(use(prompt, [gpu], 'gpu'), 'gpu');
  }
});
