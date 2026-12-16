import {
  currentEvidence,
  gpuBackend,
  type RuntimePhase,
  type RuntimeEvidence,
} from '../../worker/src/runtime-evidence.ts';
import { inferCompute, type ComputeIntent } from '../../worker/src/task-compute.ts';
import type { ComputeHost } from '../../worker/src/compute-fit.ts';
import type { PoolMachine } from './index.ts';
import { defaultLimits, type GpuLimits } from './machine-limits.ts';

export type ComputeChoice = 'auto' | 'cpu' | 'gpu';
export type ComputeAssignment = { intent: ComputeIntent; use: 'cpu' | 'gpu'; projectRuntime?: true };
export type CardLoad = { freeBytes: number; utilization: number };
export type HardwareState = {
  local: ComputeHost;
  phase?: RuntimePhase;
  runtime?: RuntimeEvidence;
  projectCheck?: { phase: RuntimePhase; runtime?: RuntimeEvidence };
  control?: import('./machine-limits.ts').MachineControl;
  cards: (CardLoad | null)[];
};

export function taskIntent(
  prompt: string,
  choice: ComputeChoice = 'auto',
  previous?: ComputeIntent,
): ComputeIntent {
  return withComputeChoice(inferCompute(prompt, previous), choice);
}

export function withComputeChoice(intent: ComputeIntent, choice: ComputeChoice = 'auto'): ComputeIntent {
  if (choice === 'cpu')
    return {
      ...intent,
      demand: 'cpu',
      backend: 'any',
      minVramBytes: 0,
      reason: 'You selected CPU for this task.',
    };
  if (choice === 'gpu')
    return { ...intent, demand: 'require-gpu', reason: 'You selected a GPU for this task.' };
  return intent;
}

export function heavyIntent(intent: ComputeIntent) {
  return intent.demand !== 'cpu' || intent.workload !== 'general';
}

// A live steering message has no admission step of its own.
export function needsHardwareCheck(
  task: { prompt: string; compute?: ComputeChoice },
  previous?: ComputeIntent,
  // Owner snapshots can mask text used by the classifier. The engine never
  // trusts a caller's display hint and recomputes from the original prompt.
  displayIntent?: ComputeIntent,
) {
  return (
    (task.compute !== undefined && task.compute !== 'auto') ||
    heavyIntent(displayIntent ?? taskIntent(task.prompt, task.compute, previous))
  );
}

// Load and installed memory are different measurements. Keep installed capacity
// visible in the machine view even when only a fraction is available for work.
export function availableCards(
  cards: ComputeHost['gpus'],
  loads: (CardLoad | null)[] = [],
  runtime?: RuntimeEvidence,
  limits?: GpuLimits,
  projectRuntime?: RuntimeEvidence,
): ComputeHost['gpus'] {
  return cards.flatMap((card, i) => {
    const proof = runtime?.cards.length === cards.length ? runtime.cards[i] : null;
    if (proof && gpuBackend(card.name) === proof.backend) card = { ...card, runtime: proof };
    const project = projectRuntime?.cards.length === cards.length ? projectRuntime.cards[i] : null;
    if (project && gpuBackend(card.name) === project.backend && typeof project.torch === 'boolean')
      card = { ...card, projectTorch: project.torch };
    const load = loads[i];
    // A custom threshold needs a current measurement. Installed memory and a
    // card's model name alone say nothing about load or free space.
    if (!load) return limits && (limits.maxGpuPercent < 90 || limits.minGpuFreeMiB > 256) ? [] : [card];
    if (
      !Number.isFinite(load.utilization) ||
      !Number.isFinite(load.freeBytes) ||
      load.utilization < 0 ||
      load.utilization >= Math.min(90, (limits ?? defaultLimits).maxGpuPercent) / 100 ||
      load.freeBytes < Math.max(256, (limits ?? defaultLimits).minGpuFreeMiB) * 1024 ** 2
    )
      return [];
    return [
      {
        ...card,
        utilization: load.utilization,
        vramBytes: Math.min(card.vramBytes ?? load.freeBytes, load.freeBytes),
      },
    ];
  });
}

export function poolHosts(machines: PoolMachine[], now: number): ComputeHost[] {
  return machines.map(({ id, capabilities: cap, activity: a, lastReportAt }) => ({
    id,
    local: false,
    ageMs: a && lastReportAt ? now - lastReportAt : Number.MAX_SAFE_INTEGER,
    agents: a?.agents ?? 0,
    cpuPercent: a?.cpuPercent ?? 0,
    memoryTotal: cap?.memoryBytes ?? 0,
    memoryAvailable: a?.memoryAvailable ?? 0,
    diskTotal: a?.diskTotal ?? 0,
    diskAvailable: a?.diskAvailable ?? 0,
    onBattery: a?.onBattery ?? null,
    gpuBusy: a?.gpuBusy ?? false,
    ...(a?.taskGrant?.separatePython && { separatePython: true as const }),
    gpus: availableCards(
      cap?.gpus ?? [],
      a?.gpuLoad,
      currentEvidence(a?.runtime, now),
      a?.taskGrant?.gpuLimits,
      currentEvidence(a?.taskGrant?.projectRuntime, now),
    ),
  }));
}
