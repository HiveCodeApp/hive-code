import { sampleGpuLoad, type GpuLoad } from '../../../packages/worker/src/gpu-load.ts';
import type { Inventory } from '../../../packages/worker/src/inventory.ts';
import type { HostSample } from '../../../packages/worker/src/host.ts';
import { cardLimits } from '../../../packages/contracts/src/machine-limits.ts';
import {
  availableCards,
  type CardLoad,
  type HardwareState,
} from '../../../packages/contracts/src/compute.ts';

// Unknown load is common. A live reading that contradicts inventory is
// different. Keep the GPU unavailable until the owner refreshes discovery.
function align(gpus: { name: string; vramBytes: number | null }[], loads: GpuLoad[]) {
  const remaining = [...loads];
  const cards = gpus.map(({ name, vramBytes }): CardLoad | null => {
    const i = remaining.findIndex(
      (row) => row.name.toLowerCase() === name.toLowerCase() && (!vramBytes || row.totalBytes === vramBytes),
    );
    if (i === -1) return null;
    const [{ freeBytes, utilization }] = remaining.splice(i, 1);
    return { freeBytes, utilization };
  });
  return { cards, conflict: remaining.length > 0 };
}

export function gpuMonitor(signal: AbortSignal, sample = sampleGpuLoad, now = Date.now) {
  let loads: GpuLoad[] = [];
  let updated = 0;
  let next = 0;
  let pending: Promise<void> | undefined;

  let conflict = false;
  function refresh(specs: Inventory | null, force = false): Promise<void> | undefined {
    if (pending) return force ? pending.then(() => refresh(specs, true)) : pending;
    if (force) {
      conflict = false;
      loads = [];
    }
    if (
      signal.aborted ||
      !specs?.gpus.some((card) => /nvidia|geforce|quadro|tesla/i.test(card.name)) ||
      (!force && now() < next)
    )
      return;
    next = now() + 10000;
    return (pending = sample(signal)
      .then((rows) => {
        if (signal.aborted) return;
        conflict ||= align(specs.gpus, rows).conflict;
        loads = rows;
        updated = now();
      })
      .catch(() => {
        loads = [];
      })
      .finally(() => {
        pending = undefined;
      }));
  }
  return {
    refresh,
    snapshot(
      host: HostSample,
      specs: Inventory | null,
      agents: number,
      gpuBusy: boolean,
      check?: Pick<HardwareState, 'runtime' | 'phase' | 'projectCheck' | 'control'>,
      use?: { onBattery: boolean | null; separatePython: boolean },
    ): HardwareState {
      const age = now() - updated;
      const gpus = (specs?.gpus ?? []).slice(0, 16).map(({ name, vramBytes }) => ({ name, vramBytes }));
      const { cards } = align(gpus, age >= 0 && age < 20000 ? loads : []);
      if (conflict && check)
        check = {
          ...check,
          phase: 'expired',
          runtime: undefined,
          projectCheck: check.projectCheck ? { phase: 'expired' } : undefined,
        };
      const limits = check?.control && cardLimits(check.control.limits);
      const project = check?.projectCheck?.runtime;
      const usable = availableCards(gpus, cards, check?.runtime, limits, project);
      const gpuPause = check?.control?.damaged
        ? 'settings'
        : check?.control?.paused === 'battery'
          ? 'battery'
          : conflict
            ? 'inventory'
            : limits && gpus.length && !usable.length
              ? 'limits'
              : undefined;
      const power = specs?.battery?.pluggedIn;
      return {
        ...check,
        cards,
        local: {
          id: 'local',
          local: true,
          ageMs: now() - host.sampledAt,
          agents,
          cpuPercent: host.cpuPercent,
          memoryAvailable: host.memoryAvailable,
          memoryTotal: host.memoryTotal,
          diskTotal: host.diskTotal,
          diskAvailable: host.diskAvailable,
          onBattery: use ? use.onBattery : power == null ? null : !power,
          ...(use?.separatePython && { separatePython: true as const }),
          ...(project && { projectCheckedAt: project.checkedAt }),
          ...(gpuPause && { gpuPause }),
          gpuBusy: gpuBusy || !!gpuPause || (gpus.length > 0 && !usable.length),
          gpus: usable.length ? usable : gpus,
        },
      };
    },
  };
}
