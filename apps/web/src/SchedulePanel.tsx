import { CalendarClock, Pause, Pencil, Play, SkipForward, Trash2 } from 'lucide-react';
import { startTransition, useState, ViewTransition } from 'react';
import { permissionLabels } from './permissionLabels';
import type { Thread, PermissionMode } from '../../../packages/contracts/src/index.ts';
import {
  followingRun,
  type ScheduleTiming,
  type ScheduleChoice,
} from '../../../packages/contracts/src/scheduling.ts';
import { validTimeZone } from '../../../packages/contracts/src/calendar.ts';

export type ScheduleManager = {
  current: NonNullable<Thread['schedule']>;
  ready: boolean;
  target: string;
  permission: PermissionMode;
  change: (action: 'pause' | 'resume' | 'cancel' | 'run') => void;
};

export const intervals = [
  { value: '', label: 'Once' },
  { value: 'hourly', label: 'Every hour' },
  { value: 'calendarDay', label: 'Daily' },
  { value: 'calendarWeek', label: 'Weekly' },
  { value: 'daily', label: 'Every 24 hours' },
] as const;

export function scheduleChoice(s: ScheduleTiming): ScheduleChoice {
  return {
    at: s.at,
    interval: s.timeZone
      ? s.weekly
        ? 'calendarWeek'
        : 'calendarDay'
      : s.every === 3600000
        ? 'hourly'
        : s.every
          ? 'daily'
          : undefined,
    runs: s.remaining,
    timeZone: s.timeZone,
  };
}

export function nextLabel(s: ScheduleTiming) {
  const timeZone = s.timeZone && validTimeZone(s.timeZone) ? s.timeZone : undefined;
  const format = new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  return format.format(s.at);
}

export function SchedulePanel({
  manager,
  edit,
  pending,
}: {
  manager: ScheduleManager;
  edit: () => void;
  pending: boolean;
}) {
  const { current: s, ready, target, change } = manager;
  const [cancel, setCancel] = useState(false);
  const choice = scheduleChoice(s);
  const repeat = intervals.find((i) => i.value === (choice.interval ?? ''))!.label;
  const overdue = s.at <= Date.now();
  const invalid = s.timeZone && !validTimeZone(s.timeZone);
  let after: number | undefined;
  try {
    after = followingRun(s, Date.now());
  } catch {
    // A restored schedule may use a time zone this device doesn't know.
  }
  return (
    <div className="schedule-summary">
      <div className="schedule-card">
        <b>
          <CalendarClock size={16} />
          {s.paused ? 'Paused · ' : ''}
          {repeat}
          {s.remaining && ' · ' + s.remaining + ' left'}
        </b>
        <strong>{invalid ? 'Choose a new time zone' : nextLabel(s)}</strong>
        <span>
          {target} · {permissionLabels[s.requireAsk ? 'ask' : manager.permission]}
        </span>
      </div>
      <p>
        {invalid
          ? 'Edit the timing to choose a time zone this device supports.'
          : overdue
            ? 'One overdue run will queue when the schedule is active and the thread is idle.'
            : s.paused
              ? 'Resume to allow future runs.'
              : !ready
                ? 'Run now is available when the thread is idle and its account is connected.'
                : after
                  ? 'Run now uses this slot. The following run is ' + nextLabel({ ...s, at: after }) + '.'
                  : 'Run now uses the final scheduled slot.'}
      </p>
      <ViewTransition default="thread-move">
        <div className="schedule-grid">
          <button disabled={pending} onClick={() => change(s.paused ? 'resume' : 'pause')}>
            {s.paused ? <Play size={15} /> : <Pause size={15} />}
            {s.paused ? 'Resume schedule' : 'Pause schedule'}
          </button>
          <button disabled={pending || !ready || s.paused || !!invalid} onClick={() => change('run')}>
            <SkipForward size={15} />
            Run now
          </button>
          <button disabled={pending} onClick={edit}>
            <Pencil size={15} />
            Edit timing
          </button>
          <button disabled={pending} onClick={() => startTransition(() => setCancel(!cancel))}>
            <Trash2 size={15} />
            Cancel schedule
          </button>
        </div>
      </ViewTransition>
      <div className="schedule-expand" data-open={cancel} inert={!cancel}>
        <div>
          <p>Remove future runs? Work already in the queue will stay there.</p>
          <div className="time-actions">
            <button onClick={() => startTransition(() => setCancel(false))}>Keep schedule</button>
            <button className="gold" disabled={pending} onClick={() => change('cancel')}>
              Remove schedule
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
