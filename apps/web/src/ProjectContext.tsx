import { apiPath } from './api';
import { useEffect, useState } from 'react';
import { DraftTextarea } from './DraftField';
import { RefreshCw } from 'lucide-react';
import {
  contextPrefix,
  notesLimit,
  type ContextPreview,
  type ProjectContext,
} from '../../../packages/contracts/src/project-context';
import './project-context.css';

export function ProjectContextSettings({ project }: { project: string }) {
  const [saved, setSaved] = useState<ContextPreview>();
  const [notes, setNotes] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const dirty = saved && (notes !== saved.notes || enabled !== saved.enabled);

  async function load(signal?: AbortSignal) {
    setBusy(true);
    fail('');
    setConfirmed(false);
    try {
      const response = await fetch(apiPath('/api/project-context'), { signal });
      if (!response.ok) throw Error();
      const data: ContextPreview = await response.json();
      if (signal?.aborted) return;
      setSaved(data);
      setNotes(data.notes);
      setEnabled(data.enabled);
    } catch {
      if (!signal?.aborted) fail('Could not load project context. Try again.');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  async function save() {
    if (!saved || busy || !dirty) return;
    setBusy(true);
    fail('');
    try {
      const response = await fetch(apiPath('/api/project-context'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes, enabled, version: saved.version }),
      });
      if (!response.ok) return fail(await response.json());
      const result: ProjectContext = await response.json();
      setSaved({ ...saved, ...result });
      setNotes(result.notes);
      setConfirmed(true);
    } catch {
      fail('Could not confirm the save. Reload to check the current notes.');
    } finally {
      setBusy(false);
    }
  }
  const preview = enabled && saved ? contextPrefix(saved.overview, notes) : '';
  return (
    <fieldset
      className="workspace-list project-context"
      disabled={busy}
      aria-label="Project context settings"
    >
      <div className="workspace-bar">
        <b data-tip={project}>{project.split(/[\\/]/).at(-1)}</b>
        <button
          aria-label="Reload project context"
          data-tip="Reload project context"
          onClick={() => {
            if (!dirty || confirm('Discard unsaved changes and reload project context?')) void load();
          }}
        >
          <RefreshCw size={14} className={busy ? 'spinning' : ''} />
        </button>
      </div>
      {saved && (
        <>
          <label className="workspace-auto">
            <input
              type="checkbox"
              role="switch"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            Use in new threads
          </label>
          <p>
            {saved.scratch
              ? 'When enabled, the lead model gets your notes plus names and chat counts for up to three GitHub repos from this account’s recent chats. Only notes appear in the preview.'
              : 'When enabled, Hive sends the lead model your notes, project structure, guide names and recent local commits once per thread.'}
          </p>
          <label className="context-notes">
            <span>
              Project notes{' '}
              <small>
                {notes.length} / {notesLimit}
              </small>
            </span>
            <DraftTextarea
              aria-label="Project notes"
              value={notes}
              onValue={setNotes}
              maxLength={notesLimit}
              rows={4}
              placeholder="Add decisions or conventions. Leave out secrets."
            />
          </label>
          {preview ? (
            <details className="context-preview">
              <summary>Preview context · ~{Math.ceil(preview.length / 4)} tokens</summary>
              <pre>{preview.trimEnd()}</pre>
              <small>Hive refreshes context when the thread starts.</small>
            </details>
          ) : (
            <small>
              {enabled
                ? saved.scratch
                  ? 'No saved notes.'
                  : 'No project details detected.'
                : 'Off · Notes stay saved locally.'}
            </small>
          )}
          <div className="context-actions">
            <small role="status">{dirty ? 'Unsaved changes' : confirmed ? 'Context saved' : ''}</small>
            <button className="gold" disabled={!dirty} onClick={() => void save()}>
              Save context
            </button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
