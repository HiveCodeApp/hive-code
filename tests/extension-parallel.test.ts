import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planParallel, type Hardware, type ParallelConfig } from '../packages/extensions/src/parallel.ts';

const job: ParallelConfig = Object.freeze({
  template: 'parallel',
  cores: 2,
  memoryMiB: 2048,
  diskMiB: 1024,
  limit: 8,
});
const host: Hardware = Object.freeze({
  cores: 16,
  cpuPercent: 15,
  memoryMiB: 20480,
  availableMiB: 18432,
  diskMiB: 12288,
  active: 1,
  blocked: false,
});

test('the estimate is deterministic, JSON-safe and counts only whole additional jobs', () => {
  const result = planParallel(job, host);
  assert.deepEqual(result, {
    slots: 6,
    cpuSlots: 6,
    memorySlots: 8,
    diskSlots: 8,
    reason: 'CPU capacity limits new jobs.',
  });
  assert.deepEqual(planParallel(job, host), JSON.parse(JSON.stringify(result)));
  assert.equal(planParallel(job, { ...host, cpuPercent: 15.01 }).slots, 5);
  assert.equal(planParallel(job, { ...host, cpuPercent: 77.5 }).slots, 1);
  for (const cpuPercent of [77.501, 90, 100]) {
    assert.equal(planParallel(job, { ...host, cpuPercent }).slots, 0);
  }
});

test('memory keeps 1 GiB or 10% of total rounded up to whole MiB, whichever is larger', () => {
  const small = { ...host, memoryMiB: 8192, availableMiB: 3072 };
  const result = planParallel(job, small);
  assert.equal(result.slots, 1);
  assert.equal(result.memorySlots, 1);
  assert.equal(result.reason, 'Free memory limits new jobs.');
  assert.equal(planParallel(job, { ...small, availableMiB: 3071 }).slots, 0);
  assert.equal(planParallel(job, { ...small, memoryMiB: 10241 }).slots, 0);
  assert.equal(planParallel(job, { ...host, availableMiB: 4096 }).slots, 1);
  assert.equal(planParallel(job, { ...host, availableMiB: 0 }).slots, 0);
});

test('disk keeps a 2 GiB reserve even when jobs need no scratch space', () => {
  const result = planParallel(job, { ...host, diskMiB: 4095 });
  assert.equal(result.slots, 1);
  assert.equal(result.diskSlots, 1);
  assert.equal(result.reason, 'Free disk space limits new jobs.');
  assert.equal(planParallel(job, { ...host, diskMiB: 4096 }).slots, 2);
  const noScratch = { ...job, diskMiB: 0 };
  assert.equal(planParallel(noScratch, { ...host, diskMiB: 2048 }).diskSlots, job.limit);
  assert.equal(planParallel(noScratch, { ...host, diskMiB: 2047 }).slots, 0);
  assert.equal(planParallel(noScratch, { ...host, diskMiB: 0 }).slots, 0);
});

test('active tasks consume the job limit exactly once and cannot create negative slots', () => {
  const result = planParallel(job, { ...host, active: 3 });
  assert.equal(result.slots, 5);
  assert.equal(result.cpuSlots, 6);
  assert.equal(result.reason, 'The job limit sets the maximum.');
  for (const active of [8, 9, 1024]) {
    const full = planParallel(job, { ...host, active });
    assert.equal(full.slots, 0);
    assert.equal(full.cpuSlots, 6);
    assert.equal(full.reason, 'The job limit has been reached.');
  }
});

test('both configuration boundaries are accepted and every count respects the limit', () => {
  const large = { ...host, cores: 4096, cpuPercent: 40, diskMiB: 32 * 1048576 + 2048, active: 0 };
  const machine = { ...large, memoryMiB: 20971520, availableMiB: 20971520 };
  for (const config of [
    { ...job, cores: 1, memoryMiB: 64, diskMiB: 0, limit: 1 },
    { ...job, cores: 64, memoryMiB: 524288, diskMiB: 1048576, limit: 32 },
  ]) {
    const { slots, cpuSlots, memorySlots, diskSlots } = planParallel(config, machine);
    assert.deepEqual([slots, cpuSlots, memorySlots, diskSlots], Array(4).fill(config.limit));
  }
});

function assertUnavailable(config: unknown, sample: unknown) {
  const { reason, ...counts } = planParallel(config as ParallelConfig, sample as Hardware);
  assert.deepEqual(counts, { slots: 0, cpuSlots: 0, memorySlots: 0, diskSlots: 0 });
  assert.match(reason, /^[A-Za-z ]+\.$/);
}

test('blocked hosts, unknown fields, partial readings and malformed payloads fail closed', () => {
  assertUnavailable(job, { ...host, blocked: true });
  assertUnavailable({ ...job, unknown: 1 }, host);
  assertUnavailable(job, { ...host, unknown: 1 });
  assertUnavailable(job, {
    ...host,
    get blocked() {
      throw new Error('Accessors must not run');
    },
  });
  for (const value of [null, undefined, [], {}, 'parallel', 3, { cores: 8 }]) {
    assertUnavailable(value, host);
    assertUnavailable(job, value);
  }
  for (const key of Object.keys(job)) {
    const partial = { ...job };
    Reflect.deleteProperty(partial, key);
    assertUnavailable(partial, host);
  }
  for (const key of Object.keys(host)) {
    const partial = { ...host };
    Reflect.deleteProperty(partial, key);
    assertUnavailable(job, partial);
  }
});

test('invalid job settings are never coerced or silently clamped', () => {
  for (const [field, values] of Object.entries({
    template: ['other', null],
    cores: [0, 65, 2.5, '2'],
    memoryMiB: [63, 524289, 64.5, NaN],
    diskMiB: [-1, 1048577, 0.5, null],
    limit: [0, 33, 2.5, Infinity],
  })) {
    for (const value of values) assertUnavailable({ ...job, [field]: value }, host);
  }
});

test('invalid and inconsistent hardware readings cannot produce a recommendation', () => {
  for (const [field, values] of Object.entries({
    cores: [0, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1],
    cpuPercent: [-1, 101, NaN, Infinity, '0'],
    memoryMiB: [0, host.availableMiB - 1, 20480.5, NaN],
    availableMiB: [-1, host.memoryMiB + 1, 1234.5, Infinity],
    diskMiB: [-1, 4096.5, NaN, undefined],
    active: [-1, 1025, 1.5, '0'],
    blocked: [null, 0, 'false'],
  })) {
    for (const value of values) assertUnavailable(job, { ...host, [field]: value });
  }
});
