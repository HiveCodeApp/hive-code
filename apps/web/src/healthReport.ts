import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import { DEFAULT_ADMISSION_POLICY as policy } from '../../../packages/worker/src/admission.ts';

function fraction(free: number, total: number) {
  return Number.isFinite(total) && total > 0 && Number.isFinite(free) && free >= 0 && free <= total
    ? free / total
    : null;
}

// A successful HTTP request can still contain an old sample. A zero-sized
// volume is an unavailable reading, not an empty disk and not a full one.
export function machineReading(state: Snapshot, connected: boolean, now: number) {
  const h = state.host;
  const age = now - h.sampledAt;
  const fresh =
    connected &&
    Number.isSafeInteger(h.sampledAt) &&
    h.sampledAt > 0 &&
    age >= 0 &&
    age <= policy.maxSampleAgeMs;
  const cpu =
    fresh && Number.isFinite(h.cpuPercent) && h.cpuPercent >= 0 && h.cpuPercent <= 100 ? h.cpuPercent : null;
  const memory = fresh ? fraction(h.memoryAvailable, h.memoryTotal) : null;
  const disk = fresh ? fraction(h.diskAvailable, h.diskTotal) : null;
  const issue = !connected
    ? 'offline'
    : !fresh
      ? 'stale'
      : disk === null
        ? 'disk-unknown'
        : disk < policy.minDiskFraction || h.diskAvailable < policy.minDiskBytes
          ? 'low-disk'
          : memory === null
            ? 'memory-unknown'
            : memory < policy.minMemoryFraction || h.memoryAvailable < policy.minMemoryBytes
              ? 'low-memory'
              : cpu === null
                ? 'cpu-unknown'
                : cpu >= policy.maxCpuPercent
                  ? 'busy'
                  : 'current';
  const source = state.hardware?.local.onBattery;
  const percent = state.hardware?.control?.batteryPercent;
  return {
    issue,
    fresh,
    cpu,
    memory,
    disk,
    battery: connected && typeof source === 'boolean' ? source : null,
    charge:
      connected &&
      typeof source === 'boolean' &&
      typeof percent === 'number' &&
      Number.isFinite(percent) &&
      percent >= 0 &&
      percent <= 100
        ? percent
        : null,
  } as const;
}

export const resourceMessage = {
  offline: 'Connection lost',
  stale: 'Waiting for fresh machine readings',
  'disk-unknown': 'Storage reading unavailable',
  'low-disk': 'Low disk space',
  'memory-unknown': 'Memory reading unavailable',
  'low-memory': 'Low available memory',
  'cpu-unknown': 'CPU reading unavailable',
  busy: 'High CPU usage',
  current: 'Machine readings current',
};

export const updateWait = {
  paired: 'Waiting for the paired task to finish.',
  workspace: 'Finishing a workspace operation.',
  hardware: 'Finishing a hardware check.',
  ready: 'Ready to restart.',
};
export type HealthInput = {
  connected: boolean;
  drafts: number;
  sending: boolean;
  dictating: boolean;
  terminal: boolean;
  build?: number;
};

function count(n: number | undefined) {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// This is the complete clipboard payload. Produce numbers and fixed categories
// from scratch. A title, provider error, path or queue reason can contain user text.
export function healthReport(state: Snapshot, input: HealthInput, now: number) {
  const reading = machineReading(state, input.connected, now);
  const threads = state.threads.filter((t) => !t.retired);
  const profiles = state.accounts.filter((a) => a.connected && !a.mismatch && !a.unconfirmed).length;
  const live = input.connected ? count(state.service?.live) : null;
  const update = state.service?.update;
  return {
    version: 1,
    build: count(input.build),
    service: state.service?.writeFailed ? 'storage-failure' : input.connected ? 'connected' : 'offline',
    update: !input.connected
      ? null
      : update === 'paired' || update === 'workspace' || update === 'hardware' || update === 'ready'
        ? update
        : null,
    slots: { running: live, limit: count(state.limit) },
    hardware: {
      reading: reading.issue,
      cpuPercent: reading.cpu === null ? null : Math.round(reading.cpu),
      memoryFreePercent: reading.memory === null ? null : Math.floor(reading.memory * 100),
      diskFreePercent: reading.disk === null ? null : Math.floor(reading.disk * 100),
      onBattery: reading.battery,
    },
    threads: {
      total: threads.length,
      queuedMessages: threads.reduce((n, t) => n + (Array.isArray(t.queue) ? t.queue.length : 0), 0),
      approvals: threads.filter((t) => !!t.approval || !!t.secretRequest).length,
      quota: threads.filter((t) => t.status === 'blocked').length,
      interrupted: threads.filter((t) => t.status === 'interrupted').length,
      failed: threads.filter((t) => t.status === 'failed').length,
      sleeping: threads.filter((t) => t.status === 'sleeping').length,
      schedules: threads.filter((t) => !!t.schedule).length,
    },
    accounts: state.checkingAccounts
      ? null
      : { connected: profiles, attention: state.accounts.length - profiles },
    editor: {
      drafts: count(input.drafts),
      sending: !!input.sending,
      dictating: !!input.dictating,
      terminal: !!input.terminal,
    },
  } as const;
}
