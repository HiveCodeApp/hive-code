import { DEFAULT_ADMISSION_POLICY } from './admission.ts';
import type { HostSample } from './host.ts';

const GiB = 1024 ** 3;

// This is an admission budget, not an OS quota. Charge every live heavy
// adapter for another GiB of possible growth, even on the same host sample.
export function workloadBudget(
  host: Pick<HostSample, 'cores' | 'memoryTotal' | 'memoryAvailable'>,
  turns: number,
  configured: number | null,
) {
  const { cores, memoryTotal, memoryAvailable } = host;
  const cpuSlots = Number.isFinite(cores) ? Math.floor(cores / 4) : 1;
  const ramSlots = Number.isFinite(memoryTotal) ? Math.floor(memoryTotal / (8 * GiB)) : 1;
  // Keep room for interaction when more than one turn is available.
  const automatic = Math.max(1, Math.min(cpuSlots, ramSlots, turns - 1));
  const limit = Math.min(turns, configured ?? automatic);
  const reserve = Math.max(
    DEFAULT_ADMISSION_POLICY.minMemoryBytes,
    memoryTotal * DEFAULT_ADMISSION_POLICY.minMemoryFraction,
  );
  const headroom =
    Number.isSafeInteger(memoryTotal) &&
    Number.isSafeInteger(memoryAvailable) &&
    memoryAvailable <= memoryTotal
      ? Math.max(0, Math.floor((memoryAvailable - reserve) / GiB))
      : 0;
  return { configured, automatic, limit, capacity: Math.min(limit, headroom) };
}
