import { z } from 'zod';
import { nextCalendar, validTimeZone } from './calendar.ts';

export const timing = z.object({
  at: z.number().int().positive().max(8640000000000000).optional(),
  interval: z.enum(['daily', 'hourly', 'calendarDay', 'calendarWeek']).optional(),
  timeZone: z.string().max(96).optional(),
  runs: z.number().int().min(1).max(365).optional(),
});
export type Timing = z.infer<typeof timing>;
export type ScheduleChoice = Timing & { at: number };
export type ScheduleTiming = {
  at: number;
  every?: number;
  timeZone?: string;
  weekly?: boolean;
  remaining?: number;
  paused?: true;
  revision?: string;
  requireAsk?: true;
};

export function validTiming({ at, interval, timeZone, runs }: Timing) {
  if (interval && at === undefined) return false;
  if (runs !== undefined && !interval) return false;
  return interval === 'calendarDay' || interval === 'calendarWeek'
    ? timeZone !== undefined && validTimeZone(timeZone)
    : timeZone === undefined;
}

export const changeSchedule = z
  .strictObject({
    kind: z.literal('changeSchedule'),
    id: z.uuid(),
    revision: z.uuid().optional(),
    action: z.enum(['pause', 'resume', 'run', 'edit', 'cancel']),
    ...timing.shape,
  })
  .refine((c) =>
    c.action === 'edit'
      ? c.at !== undefined && validTiming(c)
      : c.at === undefined && c.interval === undefined && c.runs === undefined && c.timeZone === undefined,
  );

export function scheduleTiming({ at, interval, timeZone, runs }: ScheduleChoice): ScheduleTiming {
  return {
    at,
    every: interval === 'daily' ? 86400000 : interval === 'hourly' ? 3600000 : undefined,
    timeZone,
    weekly: interval === 'calendarWeek' || undefined,
    remaining: runs,
  };
}

// A manual early run spends its upcoming slot. Catch-up spends just one,
// however many intervals were missed. Keep the original phase in both cases.
export function followingRun(s: ScheduleTiming, now: number): number | undefined {
  if (s.remaining === 1) {
    if (s.timeZone !== undefined && !validTimeZone(s.timeZone)) throw Error('Invalid schedule time zone');
    return;
  }
  const from = Math.max(now, s.at);
  if (s.timeZone) return nextCalendar(s.at, from, s.timeZone, !!s.weekly);
  if (s.every === undefined) return;
  const next = s.at + s.every * (1 + Math.floor((from - s.at) / s.every));
  if (!(next > from && next <= 8640000000000000)) throw Error('Invalid next occurrence');
  return next;
}
