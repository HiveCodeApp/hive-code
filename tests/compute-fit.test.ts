import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCompute, type ComputeHost } from '../packages/worker/src/compute-fit.ts';
import type { ComputeIntent } from '../packages/worker/src/task-compute.ts';

const GIB = 1024 ** 3;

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
  demand: 'cpu',
  backend: 'any',
  minVramBytes: 0,
  workload: 'general',
  reason: 'test',
  ...over,
});

const nvidia = { name: 'NVIDIA GeForce RTX 4090', vramBytes: 24 * GIB };
const radeon = { name: 'AMD Radeon RX 7900 XT', vramBytes: 20 * GIB };

test('CPU work stays local while the local machine has headroom', () => {
  const hosts = [host('remote', { cpuPercent: 0 }), host('local', { local: true, cpuPercent: 60 })];
  const fit = fitCompute(intent(), hosts);
  assert.equal(fit.hostId, 'local');
  assert.equal(fit.use, 'cpu');
  assert.deepEqual(
    fit.candidates.map((c) => [c.id, c.use]),
    [
      ['remote', 'cpu'],
      ['local', 'cpu'],
    ],
  );
});

test('CPU work moves off a loaded or stale local machine', () => {
  const remote = host('remote');
  for (const over of [
    { cpuPercent: 95 },
    { memoryAvailable: GIB / 2 },
    { diskAvailable: GIB },
    { ageMs: 10 * 60_000 },
    { cpuPercent: Number.NaN },
  ]) {
    const fit = fitCompute(intent(), [host('local', { local: true, ...over }), remote]);
    assert.equal(fit.hostId, 'remote');
    assert.equal(fit.candidates[0]!.use, 'unavailable');
  }
});

test('GPU work goes to the host whose card matches the backend vendor', () => {
  const hosts = [host('local', { local: true, gpus: [radeon] }), host('cuda-box', { gpus: [nvidia] })];
  const fit = fitCompute(intent({ demand: 'require-gpu', backend: 'cuda' }), hosts);
  assert.equal(fit.hostId, 'cuda-box');
  assert.equal(fit.use, 'gpu');
  assert.match(fit.reason, /not verified/);
  assert.equal(fit.candidates[0]!.use, 'unavailable');
  assert.equal(fitCompute(intent({ demand: 'require-gpu', backend: 'rocm' }), hosts).hostId, 'local');
  assert.equal(fitCompute(intent({ demand: 'require-gpu', backend: 'metal' }), hosts).hostId, null);
});

test('requested VRAM is checked per card, and an unknown size does not count', () => {
  const need = intent({ demand: 'require-gpu', minVramBytes: 16 * GIB });
  const split = host('split', {
    gpus: [
      { name: 'NVIDIA GeForce RTX 3060', vramBytes: 12 * GIB },
      { name: 'NVIDIA GeForce RTX 3060', vramBytes: 12 * GIB },
    ],
  });
  const unknown = host('unknown', { gpus: [{ name: 'NVIDIA GeForce RTX 4090', vramBytes: null }] });
  const fit = fitCompute(need, [split, unknown]);
  assert.equal(fit.hostId, null);
  assert.equal(fit.use, 'unavailable');
  assert.match(fit.candidates[0]!.reason, /not enough GPU memory/);
  assert.match(fit.candidates[1]!.reason, /unknown/);
  // Without a VRAM request the unknown card is acceptable.
  assert.equal(fitCompute(intent({ demand: 'require-gpu' }), [unknown]).use, 'gpu');
  assert.equal(fitCompute(need, [split, host('big', { gpus: [nvidia] })]).hostId, 'big');
});

test('a busy GPU slot falls back to CPU only when the task allows it', () => {
  const hosts = [host('local', { local: true }), host('gpu-box', { gpus: [nvidia], gpuBusy: true })];
  const preferred = fitCompute(intent({ demand: 'prefer-gpu' }), hosts);
  assert.equal(preferred.hostId, 'local');
  assert.equal(preferred.use, 'cpu');
  assert.match(preferred.candidates[1]!.reason, /GPU is in use/);
  const required = fitCompute(intent({ demand: 'require-gpu' }), hosts);
  assert.equal(required.hostId, null);
  assert.match(required.reason, /cannot fall back to CPU/);
});

test('an optional GPU is left alone on battery, a required one is still used', () => {
  const laptop = host('laptop', { local: true, gpus: [nvidia], onBattery: true });
  const optional = fitCompute(intent({ demand: 'prefer-gpu' }), [laptop]);
  assert.equal(optional.use, 'cpu');
  assert.match(optional.reason, /on battery/);
  assert.equal(fitCompute(intent({ demand: 'require-gpu' }), [laptop]).use, 'gpu');
  // A mains-powered host wins a required GPU job over one on battery.
  const desk = host('desk', { gpus: [nvidia], onBattery: false });
  assert.equal(fitCompute(intent({ demand: 'require-gpu' }), [laptop, desk]).hostId, 'desk');
});

test('GPU hosts rank by load, and local wins a tie', () => {
  const need = intent({ demand: 'prefer-gpu' });
  const local = host('local', { local: true, gpus: [nvidia] });
  const remote = host('a-remote', { gpus: [nvidia] });
  assert.equal(fitCompute(need, [remote, local]).hostId, 'local');
  assert.equal(fitCompute(need, [remote, { ...local, cpuPercent: 80, agents: 3 }]).hostId, 'a-remote');
});

test('reasons never repeat host ids or hardware names', () => {
  const hosts = [
    host('example-laptop', { local: true, gpus: [radeon], onBattery: true }),
    host('office-tower', { gpus: [nvidia], gpuBusy: true }),
    host('old-box', { ageMs: 10 * 60_000 }),
  ];
  for (const demand of ['cpu', 'prefer-gpu', 'require-gpu'] as const) {
    const fit = fitCompute(intent({ demand, backend: 'cuda', reason: 'secret project' }), hosts);
    const text = [fit.reason, ...fit.candidates.map((c) => c.reason)].join(' ');
    assert.doesNotMatch(text, /example-laptop|office|old-box|GeForce|Radeon|secret/);
  }
  assert.deepEqual(fitCompute(intent(), []), {
    hostId: null,
    use: 'unavailable',
    reason: 'No machines available',
    candidates: [],
  });
});
