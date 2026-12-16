// Resource admission. Pure functions over a HostSample so pressure can be simulated.
// Admission only ever declines new work: it never stops or signals anything.

import type { HostSample } from './host.ts';

export interface AdmissionPolicy {
  /** Samples older than this are too stale to admit on. */
  maxSampleAgeMs: number;
  maxCpuPercent: number;
  /** Protected memory headroom: the larger of the fraction of total and the byte floor. */
  minMemoryFraction: number;
  minMemoryBytes: number;
  minDiskFraction: number;
  minDiskBytes: number;
  /** PSI "some avg10" ceilings. Ignored where the host does not report PSI. */
  maxMemoryPressure10: number;
  maxIoPressure10: number;
  /** Extra demand the new job is expected to add on top of the headroom. */
  reserveMemoryBytes: number;
  reserveDiskBytes: number;
}

const GIB = 1024 ** 3;

export const DEFAULT_ADMISSION_POLICY: AdmissionPolicy = {
  maxSampleAgeMs: 30_000,
  maxCpuPercent: 90,
  minMemoryFraction: 0.1,
  minMemoryBytes: 1 * GIB,
  minDiskFraction: 0.05,
  minDiskBytes: 2 * GIB,
  maxMemoryPressure10: 20,
  maxIoPressure10: 40,
  reserveMemoryBytes: 0,
  reserveDiskBytes: 0,
};

function gib(bytes: number): string {
  return `${(bytes / GIB).toFixed(1)} GiB`;
}

function usable(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

// Soft limits a person can override for one selected turn. Everything else is a hard block.
export type AdmissionWarning = { kind: 'cpu' | 'recovery' | 'limit'; reason: string };
type Block = string | AdmissionWarning | null;

function message(block: Block): string | null {
  return block && typeof block === 'object' ? block.reason : block;
}

function slotBlock(active: number, limit: number): Block {
  if (!Number.isInteger(limit) || limit < 1) return `job limit ${limit} admits nothing`;
  if (active >= limit) return { kind: 'limit', reason: `job limit reached: ${active} of ${limit} running` };
  return null;
}

/**
 * Returns the reason a new job must not start, or null when it may.
 * `active` is the number of jobs running in this class, `limit` its cap.
 * Unknown or stale measurements block: missing data is never read as healthy.
 */
export function admission(
  sample: HostSample,
  active: number,
  limit: number,
  policy: Partial<AdmissionPolicy> = {},
  now: number = Date.now(),
): string | null {
  return message(slotBlock(active, limit)) ?? message(resourceBlock(sample, policy, now));
}

function resourceBlock(sample: HostSample, policy: Partial<AdmissionPolicy>, now: number): Block {
  const p = { ...DEFAULT_ADMISSION_POLICY, ...policy };
  const age = now - sample.sampledAt;
  if (!Number.isFinite(age) || age > p.maxSampleAgeMs) {
    return `host sample is stale (${Math.round(age / 1000)}s old, limit ${Math.round(p.maxSampleAgeMs / 1000)}s): take a fresh sample`;
  }

  if (!usable(sample.memoryTotal) || sample.memoryTotal === 0 || !usable(sample.memoryAvailable)) {
    return 'memory measurement unavailable';
  }
  const memoryNeed =
    Math.max(p.minMemoryFraction * sample.memoryTotal, p.minMemoryBytes) + p.reserveMemoryBytes;
  if (sample.memoryAvailable < memoryNeed) {
    return `memory pressure: ${gib(sample.memoryAvailable)} available, ${gib(memoryNeed)} needed (protected headroom${p.reserveMemoryBytes > 0 ? ' plus job reservation' : ''})`;
  }
  if (sample.memoryPressure10 !== null && sample.memoryPressure10 > p.maxMemoryPressure10) {
    return `memory stalls: tasks stalled ${sample.memoryPressure10.toFixed(1)}% of the last 10s (limit ${p.maxMemoryPressure10}%)`;
  }

  if (!usable(sample.diskTotal) || sample.diskTotal === 0 || !usable(sample.diskAvailable)) {
    return 'disk measurement unavailable';
  }
  const diskNeed = Math.max(p.minDiskFraction * sample.diskTotal, p.minDiskBytes) + p.reserveDiskBytes;
  if (sample.diskAvailable < diskNeed) {
    return `disk pressure: ${gib(sample.diskAvailable)} available, ${gib(diskNeed)} needed (protected headroom${p.reserveDiskBytes > 0 ? ' plus job reservation' : ''})`;
  }
  if (sample.ioPressure10 !== null && sample.ioPressure10 > p.maxIoPressure10) {
    return `I/O stalls: tasks stalled ${sample.ioPressure10.toFixed(1)}% of the last 10s (limit ${p.maxIoPressure10}%)`;
  }

  if (!usable(sample.cpuPercent)) return 'CPU measurement unavailable';
  if (sample.cpuPercent >= p.maxCpuPercent) {
    return {
      kind: 'cpu',
      reason: `CPU pressure: ${sample.cpuPercent.toFixed(0)}% busy (limit ${p.maxCpuPercent}%)`,
    };
  }

  return null;
}

export interface GateOptions {
  limit: number;
  policy?: Partial<AdmissionPolicy>;
  /** Distinct clear samples required after pressure before admitting again. */
  recoverySamples?: number;
  /** The clear samples must also span at least this long. */
  recoveryMs?: number;
}

/**
 * Stateful gate that requires sustained recovery after resource pressure before it
 * ramps up again. Hitting the job limit is not pressure and needs no recovery.
 */
export class AdmissionGate {
  private limit: number;
  private readonly policy: Partial<AdmissionPolicy>;
  private readonly recoverySamples: number;
  private readonly recoveryMs: number;
  private recovering = false;
  private clearSince: number | null = null;
  private clearCount = 0;
  private lastSampleAt = -1;

  constructor(options: GateOptions) {
    this.limit = options.limit;
    this.policy = options.policy ?? {};
    this.recoverySamples = options.recoverySamples ?? 3;
    this.recoveryMs = options.recoveryMs ?? 15_000;
  }

  // Changing the slot count must not clear a resource recovery window.
  setLimit(limit: number) {
    this.limit = limit;
  }

  /** Feed every sample here, including when no job is waiting, so recovery is observed. */
  evaluate(sample: HostSample, active: number, now: number = Date.now()): string | null {
    return message(this.assess(sample, active, now));
  }

  /**
   * Only the job limit, CPU load and recovery can be overridden. A CPU or recovery
   * warning is reported ahead of a full job limit, so overriding it starts the turn.
   */
  assess(sample: HostSample, active: number, now: number = Date.now()): Block {
    const slots = slotBlock(active, this.limit);
    if (typeof slots === 'string') return slots;
    // Judge resources alone first so the job limit cannot hide pressure.
    const pressure = resourceBlock(sample, this.policy, now);
    if (pressure !== null) {
      this.recovering = true;
      this.clearSince = null;
      this.clearCount = 0;
      this.lastSampleAt = sample.sampledAt;
      return pressure;
    }

    if (this.recovering) {
      if (sample.sampledAt !== this.lastSampleAt) {
        this.clearCount += 1;
        this.clearSince ??= sample.sampledAt;
        this.lastSampleAt = sample.sampledAt;
      }
      const span = sample.sampledAt - (this.clearSince ?? sample.sampledAt);
      if (this.clearCount < this.recoverySamples || span < this.recoveryMs) {
        return {
          kind: 'recovery',
          reason: `recovering from pressure: ${this.clearCount} of ${this.recoverySamples} clear samples over ${Math.round(span / 1000)}s of ${Math.round(this.recoveryMs / 1000)}s`,
        };
      }
      this.recovering = false;
    }

    return slots;
  }
}
