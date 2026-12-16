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
  workerIdleMinutes: z.number().int().min(0).max(5),
  preferFaster: z.boolean(),
});
export type MachineLimits = z.infer<typeof machineLimitsSchema>;
export const defaultLimits: MachineLimits = {
  maxGpuPercent: 90,
  minGpuFreeMiB: 256,
  batteryFloor: 0,
  workerIdleMinutes: 0,
  preferFaster: true,
};

export function cardLimits({ maxGpuPercent, minGpuFreeMiB }: GpuLimits): GpuLimits | undefined {
  if (maxGpuPercent !== defaultLimits.maxGpuPercent || minGpuFreeMiB !== defaultLimits.minGpuFreeMiB)
    return { maxGpuPercent, minGpuFreeMiB };
}

export type UseReading = {
  onBattery: boolean | null;
  batteryPercent: number | null;
  idleSeconds: number | null;
};
export type WorkerPause = 'interactive' | 'unknown' | 'battery';
export type MachineControl = {
  limits: MachineLimits;
  batteryPercent: number | null;
  idleSupported: boolean;
  paused?: WorkerPause;
  damaged?: true;
};

// Keep exact idle time and charge off the shared folder. The sender only sees
// a one-use grant when this worker is prepared to accept it.
export function workerPause(limits: MachineLimits, reading: UseReading): WorkerPause | undefined {
  const { onBattery, batteryPercent, idleSeconds } = reading;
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
  if (limits.workerIdleMinutes) {
    if (idleSeconds === null || !Number.isFinite(idleSeconds) || idleSeconds < 0) return 'unknown';
    if (idleSeconds < limits.workerIdleMinutes * 60) return 'interactive';
  }
}
