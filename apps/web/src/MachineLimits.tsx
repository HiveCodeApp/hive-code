import { apiPath } from './api';
import { useState } from 'react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import {
  defaultLimits,
  machineLimitsSchema,
  type MachineLimits as Limits,
} from '../../../packages/contracts/src/machine-limits.ts';
import { RuntimeText } from './RuntimeCheck';
import './machine-limits.css';

const fields = {
  maxGpuPercent: ['GPU load limit', '%'],
  minGpuFreeMiB: ['Minimum free GPU memory', 'MiB'],
  batteryFloor: ['Battery floor', '%'],
  workerIdleMinutes: ['Worker idle time', 'min'],
} as const;
type Field = keyof typeof fields;
type Values = Record<Field, number | ''> & Pick<Limits, 'preferFaster'>;
type Draft = { previous: Limits; values: Values };

function matches(values: Values, limits: Limits) {
  return (Object.keys(limits) as (keyof Limits)[]).every((key) => values[key] === limits[key]);
}

export function MachineLimits({ state, online }: { state: Snapshot; online: boolean }) {
  const [draft, setDraft] = useState<Draft>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Limits>();
  const [error, setError] = useState('');
  const hardware = state.hardware;
  if (!hardware?.control) return null;
  const { limits, batteryPercent, idleSupported, paused, damaged } = hardware.control;
  const { onBattery, gpuPause } = hardware.local;
  const { previous, values } = draft ?? { previous: limits, values: limits };
  const dirty = !matches(values, limits);
  const changed = !matches(previous, limits);
  // Hardware refreshes frequently. Keep the original limits while editing and
  // the submitted values until the snapshot catches up with a successful POST.
  if (draft && !saving && (!dirty || (saved && changed))) setDraft(undefined);
  const pending = saving || (!!saved && dirty);
  const stale = changed && !pending;
  const disabled = !online || pending;
  const canSave = !disabled && !stale && (dirty || !!damaged);
  const power = onBattery === null ? 'Power unknown' : onBattery ? 'On battery' : 'Plugged in';
  const charge =
    batteryPercent !== null ? ' · ' + batteryPercent + '%' : onBattery ? ' · Charge unknown' : '';
  const idle = !idleSupported
    ? 'Idle signal unavailable'
    : paused === 'interactive'
      ? 'Waiting for idle time'
      : limits.workerIdleMinutes && !paused
        ? 'Idle time met'
        : 'Idle detection available';

  function feedback() {
    if (!online) return 'Offline';
    if (pending) return 'Saving…';
    if (dirty) return 'Unsaved changes';
    if (damaged) return 'Repair needed';
    if (saved && matches(saved, limits)) return 'Limits saved';
    return matches(values, defaultLimits) ? 'Using defaults' : 'Custom limits';
  }

  function edit(next: Values) {
    setDraft({ previous, values: next });
    setSaved(undefined);
    setError('');
  }

  async function save() {
    if (!canSave) return;
    const parsed = machineLimitsSchema.safeParse(values);
    if (!parsed.success) return setError('Enter a whole number in the allowed range for each limit.');
    setSaving(true);
    setError('');
    try {
      const response = await fetch(apiPath('/api/machine-limits'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous, limits: parsed.data }),
      });
      const result: unknown = await response.json();
      if (response.ok && result === true) setSaved(parsed.data);
      else setError(typeof result === 'string' ? result : 'Couldn’t save these limits. Try again.');
    } catch {
      setError('Couldn’t reach this computer. Try again.');
    } finally {
      setSaving(false);
    }
  }

  function field(key: Field, hint: string, reading?: string) {
    const [label, unit] = fields[key];
    const { minValue, maxValue } = machineLimitsSchema.shape[key];
    return (
      <label className="setting-line limit-field">
        <b>{label}</b>
        {reading && (
          <small>
            <RuntimeText text={reading} />
          </small>
        )}
        <span className="limit-value">
          <input
            name={key}
            aria-label={label}
            aria-describedby={key + '-unit ' + hint}
            type="number"
            inputMode="numeric"
            required
            min={minValue ?? undefined}
            max={maxValue ?? undefined}
            value={values[key]}
            disabled={disabled}
            onChange={({ currentTarget }) =>
              edit({ ...values, [key]: currentTarget.value === '' ? '' : currentTarget.valueAsNumber })
            }
          />
          <span id={key + '-unit'}>{unit}</span>
        </span>
      </label>
    );
  }

  return (
    <form
      aria-label="Machine limits"
      className="machine-limits"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="team-collapse" hidden={!damaged} inert={!damaged}>
        <div role="alert">
          Hive couldn’t read your limits. Review and save them to resume new GPU and incoming paired tasks.
        </div>
      </div>
      <div className="setting">
        <div className="limit-cards">
          {field('maxGpuPercent', 'limit-gpu')}
          {field('minGpuFreeMiB', 'limit-gpu')}
        </div>
        <p id="limit-gpu">
          One GPU must meet both limits. Stricter settings than {defaultLimits.maxGpuPercent}% load or{' '}
          {defaultLimits.minGpuFreeMiB} MiB free require live readings.
        </p>
        <div className="team-collapse" hidden={gpuPause !== 'limits'}>
          <small>No card currently meets the saved GPU limits.</small>
        </div>
      </div>
      <div className="setting">
        {field('batteryFloor', 'limit-battery', power + charge)}
        <p id="limit-battery">
          Pause new GPU and incoming tasks at or below this charge or when power is unknown. Set 0 to disable.
        </p>
        <div className="team-collapse" hidden={paused !== 'battery'}>
          <small>New GPU and incoming paired tasks are on hold.</small>
        </div>
      </div>
      <div className="setting">
        {field('workerIdleMinutes', 'limit-idle', idle)}
        <p id="limit-idle">
          Wait 1–{machineLimitsSchema.shape.workerIdleMinutes.maxValue} idle minutes before accepting paired
          tasks, or set 0 for no delay.
        </p>
        <div className="team-collapse" hidden={damaged || paused !== 'unknown'}>
          <small>Paired tasks must wait until Hive can read idle time.</small>
        </div>
      </div>
      <div className="setting thread-default">
        <div className="setting-line">
          <b>Prefer faster workers</b>
          <div
            className="segments"
            role="group"
            aria-label="Prefer faster workers"
            aria-describedby="limit-faster"
          >
            {[true, false].map((enabled) => (
              <button
                type="button"
                key={String(enabled)}
                aria-pressed={values.preferFaster === enabled}
                disabled={disabled}
                onClick={() => edit({ ...values, preferFaster: enabled })}
              >
                {enabled ? 'On' : 'Off'}
              </button>
            ))}
          </div>
        </div>
        <p id="limit-faster">Use an enabled worker if similar tasks ran faster there, including transfers.</p>
      </div>
      <div className="team-collapse" hidden={!stale} inert={!stale}>
        <div role="alert">
          Limits changed elsewhere.
          <button type="button" onClick={() => edit(limits)}>
            Load current limits
          </button>
        </div>
      </div>
      <div className="team-collapse" hidden={!error || stale}>
        <div role="alert">
          <RuntimeText text={error} />
        </div>
      </div>
      <div className="limit-actions">
        <small role="status">
          <RuntimeText text={feedback()} />
        </small>
        <button
          type="button"
          disabled={disabled || matches(values, defaultLimits)}
          onClick={() => edit(defaultLimits)}
        >
          Use defaults
        </button>
        <button className="gold" type="submit" disabled={!canSave}>
          Save limits
        </button>
      </div>
    </form>
  );
}
