/** Parallel workload adapter v1. A job requests whole logical cores and peak MiB. */
export type ParallelConfig = {
  template: 'parallel';
  cores: number;
  memoryMiB: number;
  diskMiB: number;
  limit: number;
};

/** The host supplies a whole-machine sample. Disk space is free space on the working volume. */
export type Hardware = {
  cores: number;
  cpuPercent: number;
  memoryMiB: number;
  availableMiB: number;
  diskMiB: number;
  active: number;
  blocked: boolean;
};

export type ParallelResult = {
  slots: number;
  cpuSlots: number;
  memorySlots: number;
  diskSlots: number;
  reason: string;
};

function hasFields<T extends object>(value: T, fields: (keyof T)[]) {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  if (Reflect.ownKeys(value).length !== fields.length) return false;
  return fields.every((field) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
  });
}

function integer(value: number, min: number, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

function unavailable(reason: string): ParallelResult {
  return { slots: 0, cpuSlots: 0, memorySlots: 0, diskSlots: 0, reason };
}

/**
 * Estimate additional jobs from a single sample. The host owns freshness and admission.
 * Resource counts show each constraint in isolation, capped at the configured job limit.
 * Current usage already includes active tasks, so only the job limit needs their count.
 */
export function planParallel(config: ParallelConfig, host: Hardware): ParallelResult {
  if (
    !hasFields(config, ['template', 'cores', 'memoryMiB', 'diskMiB', 'limit']) ||
    config.template !== 'parallel' ||
    !integer(config.cores, 1, 64) ||
    !integer(config.memoryMiB, 64, 524288) ||
    !integer(config.diskMiB, 0, 1048576) ||
    !integer(config.limit, 1, 32)
  ) {
    return unavailable('Check the job requirements.');
  }
  if (
    !hasFields(host, ['cores', 'cpuPercent', 'memoryMiB', 'availableMiB', 'diskMiB', 'active', 'blocked']) ||
    !integer(host.cores, 1) ||
    !Number.isFinite(host.cpuPercent) ||
    host.cpuPercent < 0 ||
    host.cpuPercent > 100 ||
    !integer(host.memoryMiB, 1) ||
    !integer(host.availableMiB, 0, host.memoryMiB) ||
    !integer(host.diskMiB, 0) ||
    !integer(host.active, 0, 1024) ||
    typeof host.blocked !== 'boolean'
  ) {
    return unavailable('Hardware readings are unavailable.');
  }
  if (host.blocked) return unavailable('This machine cannot accept new jobs.');

  function fit(remaining: number, perJob: number) {
    if (remaining < 0) return 0;
    if (perJob === 0) return config.limit;
    return Math.min(config.limit, Math.floor(remaining / perJob));
  }

  // Keep CPU at or below 90% and leave at least 10% of RAM or 1 GiB free, whichever is larger.
  // Only free disk is shared, so use the 2 GiB floor and rely on the host for volume-wide policy.
  const cpuSlots = fit((90 - host.cpuPercent) * host.cores, 100 * config.cores);
  const memoryReserve = Math.max(1024, Math.ceil(host.memoryMiB / 10));
  const memorySlots = fit(host.availableMiB - memoryReserve, config.memoryMiB);
  const diskSlots = fit(host.diskMiB - 2048, config.diskMiB);
  const remaining = Math.max(0, config.limit - host.active);
  const slots = Math.min(remaining, cpuSlots, memorySlots, diskSlots);
  let reason: string;
  if (remaining === 0) reason = 'The job limit has been reached.';
  else if (slots === remaining) reason = 'The job limit sets the maximum.';
  else if (slots === memorySlots) reason = 'Free memory limits new jobs.';
  else if (slots === diskSlots) reason = 'Free disk space limits new jobs.';
  else reason = 'CPU capacity limits new jobs.';
  return { slots, cpuSlots, memorySlots, diskSlots, reason };
}
