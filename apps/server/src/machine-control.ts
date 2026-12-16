import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import {
  defaultLimits,
  machineLimitsSchema,
  workerPause,
  type MachineControl,
  type MachineLimits,
  type UseReading,
} from '../../../packages/contracts/src/machine-limits.ts';
import type { MachineUse } from '../../../packages/worker/src/machine-use.ts';

const update = z.strictObject({ previous: machineLimitsSchema, limits: machineLimitsSchema });

export type DesktopUse = () => Pick<UseReading, 'onBattery' | 'idleSeconds'>;
export function machineControl(root?: string) {
  const file = root && join(root, 'machine-limits.json');
  let limits = defaultLimits;
  let damaged = false;
  try {
    if (file) limits = machineLimitsSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      // A failed read must not silently relax an existing worker or GPU limit.
      damaged = true;
      limits = { ...defaultLimits, preferFaster: false };
    }
  }
  function save(raw: unknown) {
    const data = update.safeParse(raw);
    if (!data.success) return 'invalid';
    const { previous, limits: next } = data.data;
    if ((Object.keys(limits) as (keyof MachineLimits)[]).some((k) => previous[k] !== limits[k]))
      return 'stale';
    if (file) {
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
        renameSync(temp, file);
      } catch {
        try {
          rmSync(temp, { force: true });
        } catch {
          /* only our staging path */
        }
        return 'storage';
      }
    }
    limits = next;
    damaged = false;
    return 'ok';
  }
  function read(sample: MachineUse | null, desktop?: DesktopUse, initialPower?: boolean | null) {
    let live: ReturnType<DesktopUse> | undefined;
    try {
      live = desktop?.();
    } catch {
      /* unavailable on headless systems or during shutdown */
    }
    const onBattery = live?.onBattery ?? sample?.onBattery ?? initialPower ?? null;
    const reading: UseReading = {
      onBattery,
      idleSeconds: live?.idleSeconds ?? sample?.idleSeconds ?? null,
      // A change to battery can arrive from Electron before the next OS sample.
      batteryPercent: sample?.onBattery === onBattery ? sample.batteryPercent : null,
    };
    const state: MachineControl = {
      limits,
      batteryPercent: reading.batteryPercent,
      idleSupported: reading.idleSeconds !== null,
      paused: damaged ? 'unknown' : workerPause(limits, reading),
      ...(damaged && { damaged: true as const }),
    };
    return { state, onBattery };
  }
  return { save, read };
}
