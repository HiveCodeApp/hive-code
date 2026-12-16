// Host capability sampling. `sampleHost` is the hot path: synchronous, a handful of
// small reads (procfs, statfs), no subprocesses. `hostReport` is the slower, read-only
// CLI report and may run short, bounded probes of installed tools.

import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, readdirSync, statfsSync } from 'node:fs';
import os from 'node:os';
import { inventory } from './inventory.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import { admission, DEFAULT_ADMISSION_POLICY } from './admission.ts';

export interface HostSample {
  /** Date.now() when the sample was taken. */
  sampledAt: number;
  /** Whole-machine CPU use, 0-100, including other applications. */
  cpuPercent: number;
  /** How cpuPercent was derived. `loadavg` is a coarse 1-minute estimate. */
  cpuSource: 'delta' | 'loadavg' | 'synthetic';
  cores: number;
  loadAverage1: number;
  /** Bytes. Linux: MemAvailable (reclaimable cache counted). Elsewhere: free memory only. */
  memoryAvailable: number;
  memoryTotal: number;
  memorySource: 'meminfo' | 'os.freemem' | 'synthetic';
  swapTotal: number;
  swapFree: number;
  /** Bytes available to this user on the filesystem holding `cwd`. */
  diskAvailable: number;
  diskTotal: number;
  /** A GPU device was detected. Presence does not prove usable acceleration. */
  gpu: boolean;
  gpuEvidence: string | null;
  /** Linux PSI "some avg10" percentages, null where the kernel does not expose them. */
  memoryPressure10: number | null;
  ioPressure10: number | null;
  platform: string;
  /** Measurements that could not be taken. Admission treats missing data as unknown, not as healthy. */
  errors: string[];
}

interface CpuTimes {
  at: number;
  idle: number;
  total: number;
}

let previousCpu: CpuTimes | null = null;
let gpuCache: { gpu: boolean; evidence: string | null } | null = null;

function readCpuTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { at: Date.now(), idle, total };
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

function readSmall(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function meminfoBytes(text: string, key: string): number | null {
  const match = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm').exec(text);
  return match?.[1] === undefined ? null : Number(match[1]) * 1024;
}

function pressure10(resource: 'memory' | 'io' | 'cpu'): number | null {
  const text = readSmall(`/proc/pressure/${resource}`);
  if (text === null) return null;
  const match = /^some\s+avg10=([\d.]+)/m.exec(text);
  return match?.[1] === undefined ? null : Number(match[1]);
}

function detectGpu(): { gpu: boolean; evidence: string | null } {
  if (gpuCache) return gpuCache;
  let found: { gpu: boolean; evidence: string | null } = { gpu: false, evidence: null };
  if (process.platform === 'linux') {
    for (const path of ['/proc/driver/nvidia/version', '/dev/nvidia0', '/dev/dri/renderD128']) {
      if (existsSync(path)) {
        found = { gpu: true, evidence: path };
        break;
      }
    }
  } else if (process.platform === 'darwin' && process.arch === 'arm64') {
    found = { gpu: true, evidence: 'Apple silicon integrated GPU' };
  }
  gpuCache = found;
  return found;
}

/** Fast synchronous sample of the host that owns `cwd`. Safe to call from a scheduler tick. */
export function sampleHost(cwd: string): HostSample {
  const errors: string[] = [];
  const now = readCpuTimes();
  const cores = Math.max(1, os.availableParallelism());
  const loadAverage1 = os.loadavg()[0] ?? 0;

  let cpuPercent: number;
  let cpuSource: HostSample['cpuSource'];
  const prev = previousCpu;
  if (prev && now.at - prev.at >= 50 && now.total > prev.total) {
    cpuPercent = clampPercent(100 * (1 - (now.idle - prev.idle) / (now.total - prev.total)));
    cpuSource = 'delta';
    previousCpu = now;
  } else if (prev && now.at - prev.at < 50) {
    // Too soon for a meaningful delta: keep the older baseline and fall back.
    cpuPercent = clampPercent((loadAverage1 / cores) * 100);
    cpuSource = 'loadavg';
  } else {
    cpuPercent = clampPercent((loadAverage1 / cores) * 100);
    cpuSource = 'loadavg';
    previousCpu = now;
  }

  const memoryTotal = os.totalmem();
  let memoryAvailable = os.freemem();
  let memorySource: HostSample['memorySource'] = 'os.freemem';
  let swapTotal = 0;
  let swapFree = 0;
  if (process.platform === 'linux') {
    const meminfo = readSmall('/proc/meminfo');
    if (meminfo === null) {
      errors.push('memory: /proc/meminfo unreadable, using free memory only');
    } else {
      const available = meminfoBytes(meminfo, 'MemAvailable');
      if (available !== null) {
        memoryAvailable = available;
        memorySource = 'meminfo';
      }
      swapTotal = meminfoBytes(meminfo, 'SwapTotal') ?? 0;
      swapFree = meminfoBytes(meminfo, 'SwapFree') ?? 0;
    }
  }

  let diskAvailable = 0;
  let diskTotal = 0;
  try {
    const fsStat = statfsSync(cwd);
    diskAvailable = fsStat.bavail * fsStat.bsize;
    diskTotal = fsStat.blocks * fsStat.bsize;
  } catch (error) {
    errors.push(`disk: cannot stat filesystem for ${cwd} (${(error as { code?: string }).code ?? 'error'})`);
  }

  const gpu = detectGpu();
  return {
    sampledAt: now.at,
    cpuPercent,
    cpuSource,
    cores,
    loadAverage1,
    memoryAvailable,
    memoryTotal,
    memorySource,
    swapTotal,
    swapFree,
    diskAvailable,
    diskTotal,
    gpu: gpu.gpu,
    gpuEvidence: gpu.evidence,
    memoryPressure10: pressure10('memory'),
    ioPressure10: pressure10('io'),
    platform: process.platform,
    errors,
  };
}

const GIB = 1024 ** 3;

/** A healthy made-up sample for pressure simulation and tests. Override the fields under test. */
export function syntheticSample(overrides: Partial<HostSample> = {}): HostSample {
  return {
    sampledAt: Date.now(),
    cpuPercent: 10,
    cpuSource: 'synthetic',
    cores: 8,
    loadAverage1: 0.8,
    memoryAvailable: 12 * GIB,
    memoryTotal: 16 * GIB,
    memorySource: 'synthetic',
    swapTotal: 0,
    swapFree: 0,
    diskAvailable: 200 * GIB,
    diskTotal: 500 * GIB,
    gpu: false,
    gpuEvidence: null,
    memoryPressure10: 0,
    ioPressure10: 0,
    platform: 'synthetic',
    errors: [],
    ...overrides,
  };
}

interface ToolProbe {
  found: boolean;
  detail: string;
}

function run(command: string, args: string[], timeoutMs = 3000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        resolve(error ? null : String(stdout));
      },
    );
  });
}

function cgroupProbe(): Record<string, unknown> {
  if (process.platform !== 'linux') {
    return {
      version: null,
      enforcement: 'advisory',
      note: 'cgroups are Linux-only; limits on this host are advisory',
    };
  }
  const controllers = readSmall('/sys/fs/cgroup/cgroup.controllers');
  if (controllers === null) {
    return {
      version: null,
      enforcement: 'advisory',
      note: 'cgroup v2 unified hierarchy not found; limits are advisory',
    };
  }
  const own = /^0::(.*)$/m.exec(readSmall('/proc/self/cgroup') ?? '')?.[1]?.trim() ?? null;
  const dir = own === null ? null : `/sys/fs/cgroup${own === '/' ? '' : own}`;
  let delegated = false;
  if (dir !== null) {
    try {
      accessSync(dir, constants.W_OK);
      delegated = true;
    } catch {
      delegated = false;
    }
  }
  return {
    version: 2,
    controllers: controllers.trim().split(/\s+/).filter(Boolean),
    ownGroup: own,
    memoryMax: dir === null ? null : (readSmall(`${dir}/memory.max`)?.trim() ?? null),
    cpuMax: dir === null ? null : (readSmall(`${dir}/cpu.max`)?.trim() ?? null),
    // Write access to our own group is necessary, not sufficient, for creating bounded
    // child groups. Nothing is written here, so enforcement stays unproven.
    enforcement: 'advisory',
    delegationLikely: delegated,
    note: delegated
      ? 'cgroup v2 present and our group looks writable; hard limits are untested, so treat them as advisory'
      : 'cgroup v2 present but not delegated to this user; limits are advisory and jobs needing hard isolation should be declined',
  };
}

function batteryProbe(): Record<string, unknown> | null {
  if (process.platform !== 'linux') return null;
  try {
    for (const name of readdirSync('/sys/class/power_supply')) {
      if (!name.startsWith('BAT')) continue;
      const capacity = readSmall(`/sys/class/power_supply/${name}/capacity`);
      const status = readSmall(`/sys/class/power_supply/${name}/status`);
      return {
        name,
        percent: capacity === null ? null : Number(capacity.trim()),
        status: status?.trim() ?? null,
      };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Detailed read-only host report for the CLI. Takes ~250 ms plus bounded tool probes.
 * Changes no machine configuration. Every unsupported probe is reported as such.
 */
export async function hostReport(cwd: string): Promise<Record<string, unknown>> {
  sampleHost(cwd); // establish a CPU baseline
  await sleep(250);
  const sample = sampleHost(cwd);

  const [specs, nvidia, ffmpegVersion, ffmpegEncoders] = await Promise.all([
    inventory(),
    run('nvidia-smi', ['--query-gpu=name,memory.total,memory.used', '--format=csv,noheader']),
    run('ffmpeg', ['-hide_banner', '-version']),
    run('ffmpeg', ['-hide_banner', '-encoders']),
  ]);
  if (specs.graphicsStatus === 'detected') {
    sample.gpu = true;
    sample.gpuEvidence ??= specs.gpus.map((g) => g.name).join(', ');
  }
  const hardwareEncoders = (ffmpegEncoders ?? '')
    .split('\n')
    .map((line) => /^\s*V\S*\s+(\S+_(?:nvenc|vaapi|qsv|videotoolbox|amf))\b/.exec(line)?.[1])
    .filter((name): name is string => name !== undefined);
  const ffmpeg: ToolProbe & { hardwareEncodersListed: string[] } = {
    found: ffmpegVersion !== null,
    detail: ffmpegVersion?.split('\n')[0] ?? 'ffmpeg not found on PATH',
    hardwareEncodersListed: hardwareEncoders,
  };

  const unsupported: string[] = [];
  if (sample.memoryPressure10 === null) unsupported.push('pressure stall information (PSI) is not exposed');
  if (process.platform !== 'linux')
    unsupported.push('process-group membership accounting needs Linux procfs');
  if (process.platform === 'win32') unsupported.push('process groups: only the direct child can be stopped');
  unsupported.push('interactive-use detection is not implemented');
  unsupported.push('network throughput is not sampled here; placement needs measured link speeds');

  return {
    cwd,
    specs,
    host: {
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
      node: process.version,
      uptimeSeconds: Math.round(os.uptime()),
    },
    sample,
    cpu: { model: os.cpus()[0]?.model ?? 'unknown', cores: sample.cores, loadAverage: os.loadavg() },
    pressure: { cpu10: pressure10('cpu'), memory10: sample.memoryPressure10, io10: sample.ioPressure10 },
    gpu: {
      present: sample.gpu,
      evidence: sample.gpuEvidence,
      nvidiaSmi: nvidia === null ? null : nvidia.trim().split('\n'),
      accelerationVerified: false,
      note: 'Device presence and listed encoders do not prove acceleration; only a test encode on this host does.',
    },
    ffmpeg,
    battery: specs.battery ?? batteryProbe(),
    limits: cgroupProbe(),
    processControl:
      process.platform === 'win32'
        ? { containment: 'single-process', note: 'descendants are not tracked on Windows' }
        : {
            containment: 'process-group',
            note: 'descendants that call setsid/setpgid escape the group; cgroups are needed to prevent that',
          },
    admission: {
      policy: DEFAULT_ADMISSION_POLICY,
      // What the gate would say for a first job with one slot. The real active count and limit belong to the scheduler.
      blockedReasonForFirstJob: admission(sample, 0, 1),
    },
    unsupported,
  };
}
