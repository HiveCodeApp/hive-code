// Picks a machine and a compute mode (CPU or GPU) for a task. Pure and browser-safe: every
// input is supplied by the caller, and the supplied hosts are already trusted.
//
import { gpuBackend, type CardRuntime } from './runtime-evidence.ts';
import type { ComputeIntent } from './task-compute.ts';

export type ComputeHost = {
  id: string;
  local: boolean;
  /** Age of the resource report below. */
  ageMs: number;
  cpuPercent: number;
  memoryAvailable: number;
  memoryTotal: number;
  diskAvailable: number;
  diskTotal: number;
  /** Agents already running on the host. */
  agents: number;
  // A live reading is a fraction. Missing means only inventory was available.
  gpus: {
    name: string;
    vramBytes: number | null;
    utilization?: number;
    runtime?: CardRuntime;
    projectTorch?: boolean;
  }[];
  separatePython?: true;
  projectCheckedAt?: number;
  gpuPause?: 'battery' | 'settings' | 'limits' | 'inventory';
  /** Null when the host has no battery or its state is unknown. */
  onBattery: boolean | null;
  /** The host's GPU slot is taken. */
  gpuBusy: boolean;
};

type Use = 'cpu' | 'gpu' | 'unavailable';

export type ComputeFit = {
  hostId: string | null;
  use: Use;
  reason: string;
  candidates: { id: string; use: Use; reason: string }[];
};

const GIB = 1024 ** 3;
const STALE_MS = 30_000;
const CPU_BUSY_PERCENT = 90;
const MIN_MEMORY_FRACTION = 0.1;
const MIN_DISK_BYTES = 2 * GIB;

const UNVERIFIED = 'Driver and runtime support are not verified.';

/** Null when the host can take more work, otherwise why not. */
function blocked(intent: ComputeIntent, host: ComputeHost, deferCpu: boolean): string | null {
  const numbers = [
    host.ageMs,
    host.cpuPercent,
    host.memoryAvailable,
    host.memoryTotal,
    host.diskAvailable,
    host.diskTotal,
    host.agents,
  ];
  if (
    numbers.some((n) => !Number.isFinite(n) || n < 0) ||
    host.memoryTotal === 0 ||
    host.memoryAvailable > host.memoryTotal ||
    host.diskAvailable > host.diskTotal ||
    !Number.isInteger(host.agents)
  ) {
    return 'Resource report is incomplete';
  }
  if (host.ageMs > STALE_MS) return 'Resource report is stale';
  if (!deferCpu && host.cpuPercent >= CPU_BUSY_PERCENT) return 'CPU is busy';
  const memoryFloor = Math.max(
    (intent.workload === 'general' ? 1 : 2) * GIB,
    host.memoryTotal * MIN_MEMORY_FRACTION,
  );
  if (host.memoryAvailable < memoryFloor) return 'Not enough free memory';
  if (host.diskAvailable < Math.max(MIN_DISK_BYTES, host.diskTotal * 0.05)) return 'Not enough free disk';
  return null;
}

// Restrict both admission and ranking to the same cards. A quiet integrated GPU
// cannot improve the score of a busy discrete GPU needed for a CUDA job.
function matchingCards(
  intent: ComputeIntent,
  host: ComputeHost,
  automaticPeer: boolean,
  requireProof: boolean,
): ComputeHost['gpus'] | string {
  if (host.gpuPause === 'battery') return 'battery limit reached or charge unavailable';
  if (host.gpuPause === 'settings') return 'review machine limits in Settings';
  if (host.gpuPause === 'inventory') return 'GPU inventory changed. Refresh hardware in Machine activity';
  if (host.gpuPause === 'limits')
    return 'GPU load or free memory is outside machine limits, or the live reading is unavailable';
  if (host.gpuBusy) return 'GPU is in use';
  if (!host.gpus.length) return 'no GPU reported';
  let cards =
    intent.backend === 'any' ? host.gpus : host.gpus.filter((gpu) => gpuBackend(gpu.name) === intent.backend);
  if (intent.torch) cards = cards.filter((card) => !!gpuBackend(card.name));
  if (!cards.length) return 'no GPU from the requested vendor';
  if (intent.minVramBytes > 0) {
    if (cards.every((gpu) => gpu.vramBytes === null)) return 'GPU memory size is unknown';
    cards = cards.filter((gpu) => (gpu.vramBytes ?? 0) >= intent.minVramBytes);
    if (!cards.length) return 'not enough GPU memory';
  }
  if (intent.torch && host.separatePython && !intent.environmentPinned && !intent.systemPython) {
    if (cards.some((c) => c.projectTorch === false))
      return 'Project PyTorch check failed. Recheck in Settings → Machines';
    if (cards.some((c) => c.projectTorch !== true))
      return 'Project PyTorch check needed in Settings → Machines';
    if (cards.some((c) => c.runtime?.driver === false)) return 'GPU driver check failed';
  } else if (intent.torch || intent.backend !== 'any' || requireProof) {
    const checked = cards.filter((card) => {
      const proof = card.runtime;
      return (
        proof &&
        gpuBackend(card.name) === proof.backend &&
        proof.driver !== false &&
        (intent.torch ? proof.torch === true : proof.driver === true || proof.torch === true)
      );
    });
    // The adapter chooses an ordinal. Do not assume it can select the
    // passing card if several otherwise suitable cards disagree.
    if ((automaticPeer || requireProof || intent.torch) && checked.length && checked.length !== cards.length)
      return 'Runtime checks disagree across matching GPUs';
    if (checked.length) cards = checked;
    else {
      if (intent.torch)
        return cards.some((c) => c.runtime?.torch === false)
          ? 'PyTorch GPU check failed. Recheck in Settings → Machines'
          : 'PyTorch GPU check needed in Settings → Machines';
      if (automaticPeer || requireProof) return 'Run Check GPU runtimes on the worker first';
      cards = cards.filter((card) => card.runtime?.driver !== false);
      if (!cards.length) return 'GPU driver check failed';
    }
  }
  if (host.onBattery && intent.demand !== 'require-gpu') return 'on battery';
  return cards;
}

type Assessment = { use: Use; reason: string; gpuBand?: number };

export function assessCompute(
  intent: ComputeIntent,
  host: ComputeHost,
  { automaticPeer = false, deferCpu = false, requireProof = false } = {},
): Assessment {
  // Local dispatch can defer the CPU decision to its admission warning.
  // Placement and peer requests always check the full report.
  const block = blocked(intent, host, deferCpu && host.local && !automaticPeer);
  if (block) return { use: 'unavailable', reason: block };
  if (automaticPeer && (intent.localOnly || intent.systemPython))
    return { use: 'unavailable', reason: 'This task must stay on the original machine' };
  if (automaticPeer && intent.environmentPinned)
    return {
      use: 'unavailable',
      reason: 'The selected Python environment has not been verified on this worker',
    };
  if (automaticPeer && intent.devicePinned)
    return { use: 'unavailable', reason: 'Task specifies a local device index or visibility mask' };
  if (intent.demand === 'cpu') return { use: 'cpu', reason: 'Enough capacity for CPU work.' };
  const cards = matchingCards(intent, host, automaticPeer, requireProof);
  if (typeof cards !== 'string') {
    // Unknown load takes the middle band, so a missing sample cannot look idle.
    const lowest = Math.min(...cards.map((card) => card.utilization ?? Infinity));
    const known = Number.isFinite(lowest);
    const gpuBand = known ? Math.round(lowest * 5) : 2;
    const matched = intent.backend === 'any' ? 'A GPU' : 'A GPU from the requested vendor';
    const load = known ? ` Reported load is ${Math.round(lowest * 100)}%.` : '';
    const evidence =
      intent.torch && host.separatePython && !intent.environmentPinned && !intent.systemPython
        ? 'Project PyTorch calculations passed in .venv.'
        : cards.every(
              (c) =>
                c.runtime &&
                c.runtime.backend === gpuBackend(c.name) &&
                c.runtime.driver !== false &&
                c.runtime.torch === true,
            )
          ? 'PyTorch calculations passed on the host. Check the project environment.'
          : cards.every(
                (c) => c.runtime && c.runtime.backend === gpuBackend(c.name) && c.runtime.driver === true,
              )
            ? 'Driver memory check passed. Check the project runtime.'
            : cards.every(
                  (c) =>
                    c.runtime &&
                    c.runtime.backend === gpuBackend(c.name) &&
                    c.runtime.driver !== false &&
                    (c.runtime.driver === true || c.runtime.torch === true),
                )
              ? 'Host checks passed. Check the project runtime.'
              : UNVERIFIED;
    return { use: 'gpu', gpuBand, reason: `${matched} matches the request.${load} ${evidence}` };
  }
  if (requireProof || (automaticPeer && (intent.backend !== 'any' || (intent.torch && host.separatePython))))
    return { use: 'unavailable', reason: cards };
  if (intent.demand === 'require-gpu') {
    return { use: 'unavailable', reason: `GPU required · ${cards}` };
  }
  return { use: 'cpu', reason: `CPU available · ${cards}` };
}

/** Coarse load band, so that near-equal hosts tie and the local one wins. */
function pressure(host: ComputeHost): number {
  const memoryUsed = 100 * (1 - host.memoryAvailable / host.memoryTotal);
  return Math.round(Math.max(host.cpuPercent, memoryUsed) / 20) + host.agents;
}

export function fitCompute(intent: ComputeIntent, hosts: ComputeHost[], automaticPeer = false): ComputeFit {
  const judged = hosts.map((host) => {
    const { use, reason, gpuBand } = assessCompute(intent, host, { automaticPeer });
    return { host, use, reason, load: use === 'unavailable' ? Infinity : pressure(host) + (gpuBand ?? 0) };
  });
  const candidates = judged.map(({ host, use, reason }) => ({ id: host.id, use, reason }));

  const gpu = judged.filter((entry) => entry.use === 'gpu');
  const pool = gpu.length ? gpu : judged.filter((entry) => entry.use === 'cpu');
  const battery = (host: ComputeHost) => Number(host.onBattery === true);
  const remote = (host: ComputeHost) => Number(!host.local);
  const [best] = pool.sort(
    gpu.length
      ? (a, b) =>
          battery(a.host) - battery(b.host) ||
          a.load - b.load ||
          remote(a.host) - remote(b.host) ||
          (a.host.id < b.host.id ? -1 : 1)
      : // CPU work stays local whenever the local machine can take it.
        (a, b) =>
          remote(a.host) - remote(b.host) ||
          battery(a.host) - battery(b.host) ||
          a.load - b.load ||
          (a.host.id < b.host.id ? -1 : 1),
  );
  if (best) return { hostId: best.host.id, use: best.use, reason: best.reason, candidates };

  const reason = !hosts.length
    ? 'No machines available'
    : intent.demand === 'require-gpu' && judged.some((entry) => entry.reason.startsWith('GPU required'))
      ? 'No machine has a free GPU that fits, and this task cannot fall back to CPU'
      : 'No machine has a fresh report with enough headroom';
  return { hostId: null, use: 'unavailable', reason, candidates };
}
