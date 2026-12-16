import assert from 'node:assert/strict';
import { test } from 'node:test';
import { healthReport, machineReading, type HealthInput } from '../apps/web/src/workspaceHealth.ts';
import type { Snapshot, Thread } from '../packages/contracts/src/index.ts';
import { defaultLimits } from '../packages/contracts/src/machine-limits.ts';
import { DEFAULT_ADMISSION_POLICY as policy } from '../packages/worker/src/admission.ts';

const now = 1_800_000_000_000;
const gib = 1024 ** 3;
const input: HealthInput = {
  connected: true,
  build: 125,
  drafts: 2,
  sending: false,
  dictating: true,
  terminal: true,
};

function snapshot(readings: Partial<Snapshot['host']> = {}): Snapshot {
  const host = {
    sampledAt: now,
    cpuPercent: 12.7,
    memoryAvailable: 3 * gib,
    memoryTotal: 8 * gib,
    diskAvailable: 15 * gib,
    diskTotal: 64 * gib,
    gpu: false,
    ...readings,
  };
  return {
    host,
    hardware: {
      local: {
        ...host,
        id: 'local',
        local: true,
        ageMs: 0,
        agents: 0,
        gpus: [],
        gpuBusy: false,
        onBattery: false,
      },
      control: { batteryPercent: 83, limits: defaultLimits, idleSupported: false },
      cards: [],
    },
    service: { live: 2 },
    limit: 3,
    threads: [],
    accounts: [],
    checkingAccounts: false,
    drainage: { enabled: false, order: {} },
    usage: [],
    machines: [],
    project: '/fixture',
    machine: 'local',
    permission: 'ask',
    installed: [],
    available: [],
    desktopLogin: false,
    autoTitles: false,
    autoSettle: { enabled: false, minutes: 5 },
    inventoryStatus: 'unavailable',
    specs: null,
    encoder: null,
    revision: 1,
  };
}

test('clipboard is an allowlist of status categories and aggregate counts, even with hostile text', () => {
  const state = snapshot();
  const marker = 'PRIVATE\n"},"update":"ready","other":"\u202e';
  state.project = '/fixture/' + marker + '/project';
  state.machine = marker;
  state.workspaceScope = marker;
  state.machines = [{ id: marker, name: marker, lastReportAt: now, capabilities: null, activity: null }];
  state.hardware!.local.gpus.push({ name: marker, vramBytes: null });
  const profile = { id: marker, label: marker, email: marker, provider: 'codex' as const, verified: true };
  state.accounts = [
    { ...profile, connected: true },
    { ...profile, connected: true, mismatch: true },
    { ...profile, connected: false },
  ];
  const thread = (status: Thread['status'], extra: Partial<Thread> = {}): Thread => ({
    id: marker + status,
    title: marker,
    model: marker,
    accountId: marker,
    reason: marker,
    provider: 'codex',
    created: now,
    updated: now,
    status,
    children: [],
    messages: [{ id: marker, role: 'assistant', at: now, text: marker }],
    queue: [],
    ...extra,
  });
  const work = { id: marker, kind: 'chat' as const, prompt: marker, at: now };
  const approval = { id: marker, text: marker };
  const schedule = { at: now, prompt: marker };
  state.threads = [
    thread('approval', { approval, queue: [work, work] }),
    thread('approval', {
      secretRequest: {
        id: marker,
        action: { kind: 'command', command: marker },
        keys: [{ name: marker, label: marker, reason: marker, saved: false }],
      },
    }),
    thread('blocked', { queue: [work] }),
    thread('sleeping', { schedule }),
    thread('failed'),
    thread('interrupted'),
    thread('approval', { retired: true, approval, schedule, queue: [work] }),
  ];
  const clipboard = JSON.stringify(healthReport(state, input, now), null, 2);
  assert.ok(!clipboard.includes('PRIVATE'));
  assert.deepEqual(JSON.parse(clipboard), {
    version: 1,
    build: 125,
    service: 'connected',
    update: null,
    slots: { running: 2, limit: 3 },
    hardware: {
      reading: 'current',
      cpuPercent: 13,
      memoryFreePercent: 37,
      diskFreePercent: 23,
      onBattery: false,
    },
    threads: {
      total: 6,
      queuedMessages: 3,
      approvals: 2,
      quota: 1,
      interrupted: 1,
      failed: 1,
      sleeping: 1,
      schedules: 1,
    },
    accounts: { connected: 1, attention: 2 },
    editor: { drafts: 2, sending: false, dictating: true, terminal: true },
  });
});

test('only known update phases and safe integer counts cross the clipboard boundary', () => {
  const state = snapshot();
  for (const update of ['paired', 'workspace', 'hardware', 'ready'] as const) {
    state.service = { live: 0, update };
    const report = healthReport(state, input, now);
    assert.equal(report.update, update);
    assert.equal(report.slots.running, 0);
  }
  state.checkingAccounts = true;
  assert.equal(healthReport(state, input, now).accounts, null);
  Object.assign(state, { threads: [{ queue: { length: 'PRIVATE' } }] });
  assert.equal(healthReport(state, input, now).threads.queuedMessages, 0);
  Object.assign(state.hardware!.local, { onBattery: 'PRIVATE' });
  Object.assign(state.host, { cpuPercent: 'PRIVATE', diskTotal: 'PRIVATE', memoryAvailable: 'PRIVATE' });
  for (const invalid of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 'PRIVATE']) {
    // Exercise malformed wire data without broadening the public types.
    Object.assign(state.service!, { live: invalid, update: 'PRIVATE' });
    Object.assign(state, { limit: invalid });
    const local = Object.assign({ ...input }, { drafts: invalid, build: invalid });
    const report = healthReport(state, local, now);
    assert.deepEqual(report.slots, { running: null, limit: null });
    assert.equal(report.build, null);
    assert.equal(report.editor.drafts, null);
    assert.equal(report.update, null);
    assert.equal(report.hardware.onBattery, null);
    assert.ok(!JSON.stringify(report).includes('PRIVATE'));
  }
});

test('offline clears live slots, update readiness and readings while preserving a storage failure', () => {
  const state = snapshot();
  state.service = { live: 2, update: 'ready' };
  const offline = { ...input, connected: false };
  const report = healthReport(state, offline, now);
  assert.equal(report.service, 'offline');
  assert.equal(report.update, null);
  assert.deepEqual(report.slots, { running: null, limit: 3 });
  assert.deepEqual(report.hardware, {
    reading: 'offline',
    cpuPercent: null,
    memoryFreePercent: null,
    diskFreePercent: null,
    onBattery: null,
  });
  state.service.writeFailed = true;
  assert.equal(healthReport(state, input, now).service, 'storage-failure');
  assert.equal(healthReport(state, offline, now).service, 'storage-failure');
  delete state.service;
  const legacy = healthReport(state, input, now);
  assert.equal(legacy.slots.running, null);
  assert.equal(legacy.update, null);
});

test('only fresh local samples supply resource percentages', () => {
  const oldest = now - policy.maxSampleAgeMs;
  assert.equal(machineReading(snapshot({ sampledAt: oldest }), true, now).issue, 'current');
  for (const sampledAt of [oldest - 1, now + 1, now - 0.5, 0, NaN, Infinity]) {
    const reading = machineReading(snapshot({ sampledAt }), true, now);
    assert.equal(reading.issue, 'stale');
    assert.equal(reading.fresh, false);
    assert.deepEqual([reading.cpu, reading.memory, reading.disk], [null, null, null]);
  }
});

test('zero free capacity means pressure, but zero totals and invalid numbers mean unknown', () => {
  const read = (over: Partial<Snapshot['host']>) => machineReading(snapshot(over), true, now);
  assert.equal(read({ cpuPercent: 0 }).cpu, 0);
  assert.equal(read({ cpuPercent: policy.maxCpuPercent }).issue, 'busy');
  assert.equal(read({ diskAvailable: 0 }).issue, 'low-disk');
  assert.equal(read({ memoryAvailable: 0 }).issue, 'low-memory');
  assert.equal(read({ diskAvailable: policy.minDiskBytes - 1, diskTotal: 4 * gib }).issue, 'low-disk');
  assert.equal(read({ memoryAvailable: policy.minMemoryBytes - 1 }).issue, 'low-memory');
  assert.equal(read({ diskAvailable: 4 * gib, diskTotal: 100 * gib }).issue, 'low-disk');
  assert.equal(read({ memoryAvailable: 2 * gib, memoryTotal: 32 * gib }).issue, 'low-memory');
  assert.equal(read({ diskTotal: 0, diskAvailable: 0 }).issue, 'disk-unknown');
  assert.equal(read({ memoryTotal: 0, memoryAvailable: 0 }).issue, 'memory-unknown');
  for (const value of [NaN, Infinity, -1, 100 * gib]) {
    assert.equal(read({ diskAvailable: value }).issue, 'disk-unknown');
    assert.equal(read({ memoryAvailable: value }).issue, 'memory-unknown');
    assert.equal(read({ cpuPercent: value }).issue, 'cpu-unknown');
  }
  const mixed = read({ diskAvailable: 0, cpuPercent: 100 });
  assert.equal(mixed.issue, 'low-disk');
  assert.equal(mixed.disk, 0);
  assert.equal(mixed.cpu, 100);
  assert.equal(mixed.memory, 3 / 8);
});

test('battery charge cannot imply a power source or escape into diagnostics', () => {
  const state = snapshot();
  const power = (source: boolean | null, charge: number | null, connected = true) => {
    state.hardware!.local.onBattery = source;
    state.hardware!.control!.batteryPercent = charge;
    const reading = machineReading(state, connected, now);
    return [reading.battery, reading.charge];
  };
  assert.deepEqual(power(true, 0), [true, 0]);
  assert.deepEqual(power(false, 100), [false, 100]);
  assert.deepEqual(power(null, 50), [null, null]);
  assert.deepEqual(power(true, 25, false), [null, null]);
  for (const bad of [-1, 101, NaN, Infinity, null]) assert.deepEqual(power(true, bad), [true, null]);
  power(true, 42);
  const first = healthReport(state, input, now);
  assert.equal(first.hardware.onBattery, true);
  power(true, 80);
  assert.deepEqual(healthReport(state, input, now), first);
  delete state.hardware;
  assert.equal(healthReport(state, input, now).hardware.onBattery, null);
});
