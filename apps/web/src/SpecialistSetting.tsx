import { apiPath } from './api';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { RuntimeText } from './RuntimeCheck';
import {
  specialistLimits,
  type Specialist,
  type SpecialistInput,
} from '../../../packages/contracts/src/specialist.ts';
import './specialist.css';

const empty: SpecialistInput = { version: 0, name: '', instructions: '', decision: '', enabled: false };
const labels = { name: 'Specialist name', instructions: 'Instructions', decision: 'Saved decision' };
export function SpecialistSetting({ project }: { project: string }) {
  const [saved, setSaved] = useState<SpecialistInput>();
  const [draft, setDraft] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState<'forget' | 'reload' | null>(null);
  const dirty =
    saved && (Object.keys(empty) as (keyof SpecialistInput)[]).some((key) => saved[key] !== draft[key]);
  const complete = !!draft.name.trim() && !!draft.instructions.trim();
  async function sync(value?: SpecialistInput, signal?: AbortSignal) {
    setBusy(true);
    setConfirming(null);
    try {
      const response = await fetch(
        apiPath('/api/specialist'),
        value
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(value),
            }
          : { signal },
      );
      if (!response.ok) {
        const error = await response.json();
        if (!signal?.aborted)
          setMessage(typeof error === 'string' ? error : 'Reload the specialist and try again.');
        return;
      }
      const { version, enabled, name, instructions, decision }: Specialist = await response.json();
      if (signal?.aborted) return;
      const stored = { version, enabled, name, instructions, decision };
      setSaved(stored);
      setDraft(stored);
      setMessage(value ? (name ? 'Specialist saved' : 'Specialist forgotten') : '');
    } catch {
      if (!signal?.aborted) setMessage('Could not reach Hive. Reload to check what was saved.');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void sync(undefined, controller.signal);
    return () => controller.abort();
  }, []);
  function edit(patch: Partial<SpecialistInput>) {
    setConfirming(null);
    setMessage('');
    setDraft({ ...draft, ...patch });
  }
  const status =
    confirming === 'reload'
      ? 'Select reload again to discard unsaved changes.'
      : confirming === 'forget'
        ? 'Earlier chats, provider sessions and backups keep their copies.'
        : message ||
          (dirty ? 'Unsaved changes' : saved?.name ? 'Version ' + saved.version : 'Omit credentials.');
  return (
    <fieldset className="workspace-list specialist" aria-label="Project specialist" disabled={busy}>
      <div className="workspace-bar">
        <b data-tip={project}>{project.split(/[\\/]/).at(-1)}</b>
        <button
          type="button"
          aria-label={confirming === 'reload' ? 'Discard changes and reload' : 'Reload specialist'}
          data-tip={confirming === 'reload' ? 'Discard changes and reload' : 'Reload specialist'}
          onBlur={() => setConfirming(null)}
          onClick={() => {
            if (!dirty || confirming === 'reload') void sync();
            else setConfirming('reload');
          }}
        >
          <RefreshCw size={14} className={busy ? 'spinning' : ''} />
        </button>
      </div>
      <p>
        With project context on, Hive sends these notes when a local Normal chat starts. Scheduled runs,
        paired tasks and demos skip them.
      </p>
      <label className="workspace-auto">
        <input
          type="checkbox"
          role="switch"
          checked={draft.enabled}
          disabled={!saved}
          onChange={(event) => edit({ enabled: event.target.checked })}
        />
        Use specialist in new chats
      </label>
      <label className="context-notes">
        {labels.name}
        <input
          type="text"
          placeholder="Code reviewer"
          value={draft.name}
          disabled={!saved}
          maxLength={specialistLimits.name}
          onChange={(event) => edit({ name: event.target.value })}
        />
      </label>
      {(['instructions', 'decision'] as const).map((key) => (
        <label key={key} className="context-notes">
          <span>
            {labels[key]}
            <small aria-hidden="true">
              {draft[key].length} / {specialistLimits[key]}
            </small>
          </span>
          <textarea
            rows={key === 'instructions' ? 3 : 2}
            aria-label={labels[key]}
            disabled={!saved}
            value={draft[key]}
            maxLength={specialistLimits[key]}
            onChange={(event) => edit({ [key]: event.target.value })}
            placeholder={
              key === 'instructions'
                ? 'Check failure cases and cite the affected lines.'
                : 'Optional · Use pnpm for this project.'
            }
          />
        </label>
      ))}
      <div className="context-actions">
        <small role="status">
          <RuntimeText text={status} />
        </small>
        <button
          type="button"
          disabled={!saved?.name}
          onBlur={() => setConfirming(null)}
          onClick={() =>
            confirming === 'forget'
              ? void sync({ ...empty, version: draft.version })
              : setConfirming('forget')
          }
        >
          <RuntimeText text={confirming === 'forget' ? 'Confirm forget' : 'Forget'} />
        </button>
        <button
          type="button"
          className="gold"
          disabled={!complete || !dirty}
          onClick={() => void sync(draft)}
        >
          Save specialist
        </button>
      </div>
    </fieldset>
  );
}
