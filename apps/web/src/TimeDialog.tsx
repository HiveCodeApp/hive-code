import { validTimeZone, wallInstant } from '../../../packages/contracts/src/calendar.ts';
import {
  followingRun,
  scheduleTiming,
  type ScheduleChoice,
} from '../../../packages/contracts/src/scheduling.ts';
import { SchedulePanel, intervals, nextLabel, type ScheduleManager } from './SchedulePanel';
import { Dropdown } from './Dropdown';
import { startTransition, ViewTransition, useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { Modal, type ModalControls } from './Tools';
import './time-dialog.css';

export type Schedule = ScheduleChoice;

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
function wall(at: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  return {
    date: parts.year + '-' + parts.month + '-' + parts.day,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

const hours = Array.from({ length: 12 }, (_, i) => String(i + 1));
const minutes = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function Wheel({
  label,
  values,
  index,
  change,
  min = 0,
}: {
  label: string;
  values: string[];
  index: number;
  change: (index: number) => void;
  min?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const initial = useRef(index);
  function select(i: number) {
    const wheel = ref.current!;
    wheel.scrollTop = i * wheel.firstElementChild!.clientHeight;
  }
  useEffect(() => {
    // The native dialog must be open before its rows have a height.
    const frame = requestAnimationFrame(() => select(initial.current));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div
      ref={ref}
      className="time-wheel"
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={min + values.length - 1}
      aria-valuenow={min + index}
      aria-valuetext={values[index]}
      onScroll={({ currentTarget: el }) => {
        const i = Math.round(el.scrollTop / el.firstElementChild!.clientHeight);
        if (i !== index && values[i] !== undefined) change(i);
      }}
      onKeyDown={(e) => {
        const keys: Record<string, number> = {
          ArrowUp: index + 1,
          ArrowDown: index - 1,
          Home: 0,
          End: values.length - 1,
          PageUp: index + 5,
          PageDown: index - 5,
        };
        if (!(e.key in keys)) return;
        e.preventDefault();
        select(Math.max(0, Math.min(values.length - 1, keys[e.key])));
      }}
    >
      {values.map((value, i) => (
        <div aria-hidden key={value} data-selected={index === i} onClick={() => select(i)}>
          {value}
        </div>
      ))}
    </div>
  );
}

export function TimeDialog({
  sleep,
  snooze,
  schedule,
  manager,
  modal,
  save,
  pending,
  error,
}: {
  sleep: boolean;
  snooze?: boolean;
  schedule?: Schedule;
  manager?: ScheduleManager;
  modal: ModalControls;
  save: (choice?: Schedule) => void;
  pending: boolean;
  error: string;
}) {
  const [editing, setEditing] = useState(!manager);
  const [zone, setZone] = useState(
    schedule?.timeZone && validTimeZone(schedule.timeZone) ? schedule.timeZone : localZone,
  );
  const [zones] = useState(() =>
    Array.from(new Set([localZone, 'UTC', zone, ...(Intl.supportedValuesOf?.('timeZone') ?? [])])).map(
      (value) => ({
        value,
        label: value.replaceAll('_', ' '),
      }),
    ),
  );
  const [start] = useState(() => wall(schedule?.at ?? Date.now() + 3600000, zone));
  const [date, setDate] = useState(start.date);
  const [hour, setHour] = useState((start.hour + 11) % 12);
  const [minute, setMinute] = useState(start.minute);
  const [period, setPeriod] = useState(start.hour >= 12 ? 1 : 0);
  const [interval, repeat] = useState(schedule?.interval);
  const [count, setCount] = useState(schedule?.runs?.toString() ?? '');
  const [invalid, setInvalid] = useState(false);
  const calendar = interval === 'calendarDay' || interval === 'calendarWeek';
  const timeZone = calendar ? zone : undefined;
  const today = wall(Date.now(), timeZone ?? localZone).date;
  const tomorrow = new Date(Date.parse(today + 'T00:00Z') + 86400000).toISOString().slice(0, 10);
  const hour24 = ((hour + 1) % 12) + period * 12;
  const at = wallInstant(date, hour24, minute, timeZone ?? localZone);
  const runs = interval && count ? Number(count) : undefined;
  const badCount = runs !== undefined && (!Number.isInteger(runs) || runs < 1 || runs > 365);
  const valid = at !== undefined && at > Date.now() && !badCount;
  const custom = date !== today && date !== tomorrow;
  const upcoming: string[] = [];
  if (interval && valid && at) {
    const s = scheduleTiming({ at, interval, runs, timeZone });
    for (let i = 0; i < Math.min(2, runs ?? 2); i++) {
      upcoming.push(nextLabel(s));
      if (i === 0 && runs !== 1) s.at = followingRun(s, s.at)!;
    }
  }
  const toggleEditor = () => startTransition(() => setEditing(!editing));
  return (
    <Modal
      title={
        snooze ? 'Snooze until' : sleep ? 'Sleep thread' : manager ? 'Scheduled task' : 'Schedule message'
      }
      modal={modal}
    >
      <ViewTransition default="thread-move">
        <div className="time-picker">
          {manager && !editing ? (
            <SchedulePanel manager={manager} edit={toggleEditor} pending={pending} />
          ) : (
            <>
              <div className="time-days">
                {[today, tomorrow].map((day, i) => (
                  <button key={i} aria-pressed={date === day} onClick={() => setDate(day)}>
                    {i ? 'Tomorrow' : 'Today'}
                  </button>
                ))}
                <label data-custom={custom}>
                  <CalendarDays size={15} />
                  {date && custom
                    ? new Date(date + 'T00:00Z').toLocaleDateString(undefined, {
                        timeZone: 'UTC',
                        month: 'short',
                        day: 'numeric',
                      })
                    : 'Date'}
                  <input
                    type="date"
                    aria-label="Choose date"
                    min={today}
                    value={date}
                    onClick={(e) => e.currentTarget.showPicker?.()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.currentTarget.showPicker?.();
                      }
                    }}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
              </div>
              <div className="time-wheels" role="group" aria-label={sleep ? 'Wake time' : 'Start time'}>
                <Wheel label="Hour" min={1} values={hours} index={hour} change={setHour} />
                <span aria-hidden>:</span>
                <Wheel label="Minute" values={minutes} index={minute} change={setMinute} />
                <Wheel label="AM or PM" values={['AM', 'PM']} index={period} change={setPeriod} />
              </div>
              {!sleep && (
                <>
                  <div className="setting-line">
                    Repeat
                    <Dropdown
                      aria-label="Repeat"
                      value={interval ?? ''}
                      onChange={(value) => repeat((value as Schedule['interval']) || undefined)}
                      options={[...intervals]}
                    />
                  </div>
                  <div className="schedule-expand" data-open={calendar} inert={!calendar}>
                    <div>
                      <div className="setting-line">
                        Time zone
                        <Dropdown
                          aria-label="Time zone"
                          value={zone}
                          onChange={(value) => setZone(value)}
                          options={zones}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="schedule-expand" data-open={!!interval} inert={!interval}>
                    <div>
                      <label className="setting-line">
                        {manager ? 'Runs left' : 'Total runs'}
                        <input
                          className="run-count"
                          type="text"
                          inputMode="numeric"
                          placeholder="Unlimited"
                          maxLength={3}
                          value={count}
                          aria-invalid={badCount}
                          onChange={(e) => {
                            if (/^\d*$/.test(e.target.value)) setCount(e.target.value);
                          }}
                        />
                      </label>
                      <div className="schedule-next">
                        {upcoming.length ? (
                          upcoming.map((label, i) => (
                            <div className="schedule-when" key={i}>
                              <span>{i ? 'Then' : 'Next'}</span>
                              {label}
                            </div>
                          ))
                        ) : (
                          <span>
                            {badCount
                              ? 'Use 1–365 runs or leave blank for unlimited.'
                              : 'Choose a future start time.'}
                          </span>
                        )}
                        <small>
                          {calendar
                            ? 'Clock changes skip missing times and run repeated times once.'
                            : 'Fixed intervals can shift local time when clocks change.'}
                        </small>
                      </div>
                    </div>
                  </div>
                </>
              )}
              {invalid && !valid ? (
                <div role="alert">
                  {badCount
                    ? 'Use 1–365 runs or leave blank for unlimited.'
                    : at === undefined
                      ? 'Choose a valid time. This clock time may be skipped.'
                      : 'Choose a time in the future.'}
                </div>
              ) : null}
              <div className="time-actions">
                <button
                  disabled={pending}
                  onClick={() =>
                    snooze
                      ? modal.dismiss()
                      : manager
                        ? toggleEditor()
                        : sleep || schedule
                          ? save()
                          : modal.dismiss()
                  }
                >
                  {snooze
                    ? 'Cancel'
                    : sleep
                      ? 'Sleep indefinitely'
                      : manager
                        ? 'Back'
                        : schedule
                          ? 'Remove schedule'
                          : 'Cancel'}
                </button>
                <button
                  className="gold"
                  disabled={pending}
                  onClick={() => {
                    if (!valid || !at || at <= Date.now()) return setInvalid(true);
                    save({ at, interval, timeZone, runs });
                  }}
                >
                  {snooze ? 'Snooze' : sleep ? 'Set wake time' : manager ? 'Save timing' : 'Set schedule'}
                </button>
              </div>
            </>
          )}
          {error && <div role="alert">{error}</div>}
        </div>
      </ViewTransition>
    </Modal>
  );
}
