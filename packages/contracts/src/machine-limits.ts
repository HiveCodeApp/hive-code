import { z } from 'zod';

// The two card limits can only tighten Hive's own admission limits. They are
// applied to each card before runtime or task-specific checks are evaluated.
export const gpuLimitsSchema = z.strictObject({
  maxGpuPercent: z.number().int().min(25).max(90),
  minGpuFreeMiB: z.number().int().min(256).max(131072),
});
export type GpuLimits = z.infer<typeof gpuLimitsSchema>;

export const machineLimitsSchema = gpuLimitsSchema.extend({
  batteryFloor: z.number().int().min(0).max(100),
});
export type MachineLimits = z.infer<typeof machineLimitsSchema>;
export const defaultLimits: MachineLimits = {
  maxGpuPercent: 90,
  minGpuFreeMiB: 256,
  batteryFloor: 0,
};

/**
 * Limits saved by builds that paired machines through a sync folder also held a
 * worker idle time and a faster-worker preference. Drop them so those files still load.
 */
export function savedLimits(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { workerIdleMinutes: _, preferFaster: __, ...rest } = value as Record<string, unknown>;
  return rest;
}

export function cardLimits({ maxGpuPercent, minGpuFreeMiB }: GpuLimits): GpuLimits | undefined {
  if (maxGpuPercent !== defaultLimits.maxGpuPercent || minGpuFreeMiB !== defaultLimits.minGpuFreeMiB)
    return { maxGpuPercent, minGpuFreeMiB };
}

export type UseReading = {
  onBattery: boolean | null;
  batteryPercent: number | null;
};
export type WorkerPause = 'unknown' | 'battery';
export type MachineControl = {
  limits: MachineLimits;
  batteryPercent: number | null;
  paused?: WorkerPause;
  damaged?: true;
};

// New GPU work waits at or below the battery floor, or while the charge is unknown.
export function workerPause(limits: MachineLimits, reading: UseReading): WorkerPause | undefined {
  const { onBattery, batteryPercent } = reading;
  if (
    limits.batteryFloor > 0 &&
    onBattery !== false &&
    (onBattery === null ||
      batteryPercent === null ||
      !Number.isFinite(batteryPercent) ||
      batteryPercent > 100 ||
      batteryPercent <= limits.batteryFloor)
  )
    return 'battery';
}
