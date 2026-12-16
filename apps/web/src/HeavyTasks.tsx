import { apiPath } from './api';
import { Minus, Plus } from 'lucide-react';
import { useState, ViewTransition } from 'react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';

export function HeavyTasks({ state, online }: { state: Snapshot; online: boolean }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const budget = state.heavy;
  if (!budget) return null;
  const { configured, limit, active, capacity } = budget;
  const disabled = saving || !online;
  async function save(value: number | null) {
    if (disabled || value === configured) return;
    setSaving(true);
    setFailed(false);
    try {
      const response = await fetch(apiPath('/api/heavy-turns'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value),
      });
      if (!response.ok) throw Error();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="setting thread-default heavy-tasks">
      <div className="setting-line">
        <b>Heavy tasks</b>
        <div className="segments" role="group" aria-label="Heavy task limit" aria-describedby="heavy-hint">
          <button disabled={disabled} aria-pressed={configured === null} onClick={() => void save(null)}>
            Auto
          </button>
          <button
            disabled={disabled || limit <= 1}
            aria-label="Decrease heavy task limit"
            onClick={() => void save(limit - 1)}
          >
            <Minus size={14} />
          </button>
          <ViewTransition default="thread-heading">
            <output aria-label="Heavy tasks at once">{limit}</output>
          </ViewTransition>
          <button
            disabled={disabled || limit >= state.limit}
            aria-label="Increase heavy task limit"
            onClick={() => void save(limit + 1)}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>
      <p id="heavy-hint">
        Limit concurrent builds, tests and compute jobs. Auto estimates capacity from CPU and memory.
      </p>
      <ViewTransition default="thread-move">
        <small>
          {active} running ·{' '}
          {capacity < limit ? 'Memory allows ' + capacity + ' at once' : 'Up to ' + limit + ' at once'}
          {configured !== null && configured > state.limit ? ' · Capped by simultaneous turns' : ''}
        </small>
      </ViewTransition>
      <div className="save-feedback">
        <small role="alert" hidden={!failed}>
          Couldn’t save this limit. Try again.
        </small>
      </div>
    </div>
  );
}
