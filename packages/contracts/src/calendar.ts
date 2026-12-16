const day = 86_400_000;
const maxTime = 8_640_000_000_000_000;

function clock(zone: string) {
  // Intl also accepts fixed offsets and defaults to the host zone for undefined.
  if (typeof zone !== 'string' || zone.length > 128 || !/^[A-Za-z][A-Za-z0-9_+./-]*$/.test(zone))
    throw new RangeError('Invalid schedule time zone');
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
}

export function validTimeZone(zone: string): boolean {
  try {
    clock(zone);
    return true;
  } catch {
    return false;
  }
}

// Use UTC as a coordinate system for local date arithmetic. In this space,
// adding one day keeps the same clock reading through offset changes.
function wall(format: Intl.DateTimeFormat, epoch: number): number {
  const p: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(epoch)) {
    if (type !== 'literal') p[type] = Number(value);
  }
  const date = new Date(epoch);
  date.setUTCFullYear(p.year, p.month - 1, p.day);
  date.setUTCHours(p.hour, p.minute, p.second);
  return date.getTime();
}

// Check offsets on both sides of a transition. Round-tripping rejects
// nonexistent times, including a whole skipped date. Pick the earlier
// instant before checking now, so a repeated hour never runs twice.
function firstInstant(format: Intl.DateTimeFormat, target: number): number | undefined {
  let first = Infinity;
  for (const sample of [target - day, target, Math.min(target + day, maxTime)]) {
    const offset = wall(format, sample) - sample;
    const candidate = target - offset;
    if (Math.abs(candidate) <= maxTime && wall(format, candidate) === target)
      first = Math.min(first, candidate);
  }
  return Number.isFinite(first) ? first : undefined;
}

export function wallInstant(date: string, hour: number, minute: number, zone: string): number | undefined {
  if (
    typeof date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    date.startsWith('0000') ||
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59
  )
    return undefined;
  const target = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(target.getTime()) || target.toISOString().slice(0, 10) !== date) return undefined;
  try {
    return firstInstant(clock(zone), target.setUTCHours(hour, minute));
  } catch {
    return undefined;
  }
}

export function nextCalendar(at: number, now: number, zone: string, weekly: boolean): number {
  if (
    !Number.isSafeInteger(at) ||
    !Number.isSafeInteger(now) ||
    at < 0 ||
    at > now ||
    now > maxTime ||
    typeof weekly !== 'boolean'
  )
    throw new RangeError('Invalid schedule time');
  const format = clock(zone);
  const anchor = wall(format, at);
  const step = weekly ? 7 * day : day;
  // Jump directly to the current calendar period, even after years offline.
  const periods = Math.max(1, Math.floor((wall(format, now) - anchor) / step));
  let target = anchor + periods * step;
  for (let i = 0; i < 4 && target <= maxTime; i++, target += step) {
    const first = firstInstant(format, target);
    if (first !== undefined && first > now) return first;
  }
  throw new RangeError('No upcoming calendar occurrence');
}
