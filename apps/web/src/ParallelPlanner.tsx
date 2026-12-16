import { useEffect, useState } from 'react';
import type { Hardware, ParallelConfig, ParallelResult } from '../../../packages/extensions/src/parallel.ts';
import { useExtensionWorker } from './useExtensionWorker';
import { RuntimeText } from './RuntimeCheck';

const fields = [
  ['cores', 'CPU cores', 1, 64],
  ['memoryMiB', 'RAM (MiB)', 64, 524288],
  ['diskMiB', 'Disk (MiB)', 0, 1048576],
  ['limit', 'Job limit', 1, 32],
] as const;

export function ParallelPlanner({ config, sample }: { config: ParallelConfig; sample: Hardware }) {
  const [inputs, edit] = useState(() => ({
    cores: String(config.cores),
    memoryMiB: String(config.memoryMiB),
    diskMiB: String(config.diskMiB),
    limit: String(config.limit),
  }));
  const [estimate, set] = useState<{ request: string; result: ParallelResult }>();
  const { failed, dispatch } = useExtensionWorker('workload', (value, request) => {
    if ('slots' in value) set({ request: JSON.stringify(request), result: value });
  });
  const valid = fields.every(
    ([key, , min, max]) =>
      /^\d+$/.test(inputs[key]) && Number(inputs[key]) >= min && Number(inputs[key]) <= max,
  );
  // Host snapshots also stream during provider output. Only recompute when the
  // numeric projection changes. No machine names, load causes or task data.
  const job = { ...config };
  for (const [key] of fields) job[key] = Number(inputs[key]);
  const reading = JSON.stringify({ op: 'plan', config: job, sample });
  const result = estimate?.request === reading ? estimate.result : undefined;
  useEffect(() => {
    if (!valid) return;
    const timer = window.setTimeout(() => dispatch.current?.(JSON.parse(reading)), 60);
    return () => clearTimeout(timer);
  }, [dispatch, valid, reading]);
  if (failed) return <p role="alert">Planner unavailable. Reopen this extension to try again.</p>;
  const slots = sample.blocked ? 0 : result?.slots;
  const text = !valid
    ? 'Check the job requirements below.'
    : sample.blocked
      ? 'This machine is not accepting new jobs.'
      : !result
        ? 'Checking capacity…'
        : result.reason;
  return (
    <div className="plug-planner">
      <div className="plug-fit" role="status">
        <b>
          <RuntimeText
            text={
              valid && slots !== undefined ? slots + (slots === 1 ? ' more job' : ' more jobs') : 'Capacity'
            }
          />
        </b>
        <span>
          <RuntimeText text={text} />
        </span>
      </div>
      <div className="plug-fields">
        {fields.map(([key, title, min, max]) => {
          const bad = !/^\d+$/.test(inputs[key]) || Number(inputs[key]) < min || Number(inputs[key]) > max;
          return (
            <label key={key}>
              {title}
              <input
                type="number"
                value={inputs[key]}
                min={min}
                max={max}
                step={1}
                aria-invalid={bad}
                onChange={(e) => edit({ ...inputs, [key]: e.target.value })}
              />
              {bad && (
                <small>
                  {min}–{max}
                </small>
              )}
            </label>
          );
        })}
      </div>
      <p>
        CPU, memory and disk are per job. The limit includes {sample.active} active. These estimates don’t
        change your machine limits.
      </p>
    </div>
  );
}
