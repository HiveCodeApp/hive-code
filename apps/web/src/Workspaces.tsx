import { apiPath } from './api';
import { ViewTransition, startTransition, useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, Folder, GitFork, Pin, PinOff, RefreshCw, Trash2 } from 'lucide-react';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import { Dropdown } from './Dropdown';
import { RuntimeText } from './RuntimeCheck';
import { useProjectStorage, StorageSummary } from './Storage';
import {
  retentionDays,
  storagePageSize,
  type CleanupPolicy,
  type WorkspaceState,
} from '../../../packages/contracts/src/workspaces.ts';
import './workspaces.css';

export function WorkspaceChoice({
  available,
  isolated,
  change,
}: {
  available: boolean;
  isolated: boolean;
  change: (value: boolean) => void;
}) {
  const hint = useId();
  const label = isolated ? 'Own worktree' : 'Project folder';
  return (
    <div className="workspace-choice">
      <button
        type="button"
        aria-label={label}
        aria-disabled={!available}
        aria-pressed={available ? isolated : undefined}
        aria-describedby={hint}
        className={isolated ? 'lit' : ''}
        onClick={() => available && change(!isolated)}
      >
        <span aria-hidden={!isolated}>
          <GitFork size={16} /> <span>Own worktree</span>
        </span>
        <span aria-hidden={isolated}>
          <Folder size={16} /> <span>Project folder</span>
        </span>
      </button>
      <span id={hint} className="hive-tip" role="tooltip">
        <span aria-hidden={!isolated}>
          <strong>Own worktree</strong>
          Start from the current commit. Uncommitted files and installed dependencies stay in the project
          folder. Edits stay separate until you integrate them.
        </span>
        <span aria-hidden={isolated}>
          <strong>Project folder</strong>
          {available
            ? 'Edit the project’s files directly, alongside other threads working in this folder.'
            : 'This project can’t create Git worktrees. New threads edit the project folder directly.'}
        </span>
      </span>
    </div>
  );
}

type Action =
  | { kind: 'list' }
  | { kind: 'retention'; previous: CleanupPolicy; value: CleanupPolicy }
  | { kind: 'pin'; id: string; value: boolean }
  | { kind: 'inspect' | 'clean'; id: string };

function WorkspacePath({ path }: { path: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<'copied' | 'manual'>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      setStatus('copied');
    } catch {
      field.current?.select();
      setStatus('manual');
    }
  }
  return (
    <>
      <div className="workspace-path">
        <input
          ref={field}
          aria-label="Workspace path"
          readOnly
          value={path}
          data-tip={path}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button aria-label="Copy path" data-tip="Copy path" onClick={copy}>
          {status === 'copied' ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      {status === 'manual' && <small role="status">Path selected. Use your keyboard to copy it.</small>}
    </>
  );
}

export function WorkspaceManager({ threads, readOnly }: { threads: Thread[]; readOnly?: boolean }) {
  const [state, setState] = useState<WorkspaceState>();
  const [preview, setPreview] = useState<{ id: string; updated?: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const [page, setPage] = useState(0);
  const pages = Math.ceil((state?.items.length ?? 0) / storagePageSize);
  const index = Math.min(page, Math.max(0, pages - 1));
  const visible = state?.items.slice(index * storagePageSize, (index + 1) * storagePageSize);
  const storage = useProjectStorage(
    visible?.map((item) => item.id),
    revision,
  );
  function changePage(next: number) {
    const change = () => {
      setPreview(undefined);
      setPage(next);
    };
    if (matchMedia('(prefers-reduced-motion: no-preference)').matches) startTransition(change);
    else change();
  }
  function configure(value: Partial<CleanupPolicy>) {
    if (!state || busy || readOnly) return;
    const previous = { auto: state.auto, days: state.days };
    void run({ kind: 'retention', previous, value: { ...previous, ...value } });
  }
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  async function run(action: Action, signal?: AbortSignal) {
    if (readOnly && action.kind !== 'list') return;
    setPreview(undefined);
    setBusy(true);
    setError('');
    try {
      const result = await fetch(apiPath('/api/workspaces'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(action),
        signal,
      });
      if (!result.ok) throw Error();
      const next: WorkspaceState = await result.json();
      if (signal?.aborted) return;
      setState(next);
      if (action.kind === 'list' || (action.kind === 'inspect' && !storage.loading)) refresh((n) => n + 1);
      if (action.kind === 'inspect' && next.checked?.id === action.id) {
        setPreview({ id: action.id, updated: byId.get(action.id)?.updated });
      }
    } catch {
      if (!signal?.aborted) {
        setError(
          action.kind === 'clean'
            ? 'Couldn’t confirm cleanup. Refresh the list and preview again.'
            : action.kind === 'retention'
              ? 'Couldn’t save cleanup settings. Refresh to check the current choice.'
              : 'Couldn’t update workspaces. Refresh the list and try again.',
        );
      }
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void run({ kind: 'list' }, controller.signal);
    return () => controller.abort();
  }, []);

  return (
    <fieldset className="workspace-list" disabled={busy} aria-label="Workspace settings">
      <div className="workspace-bar">
        <b>This project</b>
        <button
          aria-label="Refresh workspaces"
          disabled={storage.loading && !!state}
          data-tip="Refresh storage and workspaces"
          onClick={() => void run({ kind: 'list' })}
        >
          <RefreshCw size={14} className={busy ? 'spinning' : ''} />
        </button>
      </div>
      <StorageSummary report={storage.report} loading={storage.loading && !error} />
      {error && <p role="alert">{error}</p>}
      {state && (
        <>
          <div className="workspace-bar cleanup-policy">
            <label className="workspace-auto">
              <input
                type="checkbox"
                role="switch"
                aria-checked={state.auto}
                disabled={readOnly || state.unavailable}
                checked={state.auto}
                onChange={(e) => configure({ auto: e.target.checked })}
              />
              Automatic cleanup
            </label>
            <Dropdown
              aria-label="Inactivity period"
              value={String(state.days)}
              disabled={readOnly || busy || state.unavailable}
              options={retentionDays.map((days) => ({
                value: String(days),
                label: 'After ' + days + ' days',
              }))}
              onChange={(v) => configure({ days: retentionDays.find((n) => String(n) === v)! })}
            />
          </div>
          <p>
            {state.unavailable
              ? 'Workspace cleanup is unavailable on this host.'
              : 'Only clean, unpinned workspaces qualify after the selected idle period. Cleanup makes their threads permanently read-only.'}
          </p>
          <div className="workspace-bar">
            <b>
              <RuntimeText
                text={
                  state.items.length + ' isolated ' + (state.items.length === 1 ? 'workspace' : 'workspaces')
                }
              />
            </b>
            <div className="storage-pages" hidden={pages <= 1}>
              <button disabled={!index || storage.loading} onClick={() => changePage(index - 1)}>
                Previous
              </button>
              <RuntimeText text={index + 1 + ' / ' + pages} />
              <button disabled={index + 1 >= pages || storage.loading} onClick={() => changePage(index + 1)}>
                Next
              </button>
            </div>
          </div>
          <ViewTransition default="storage-page">
            <div className="workspace-rows">
              {visible?.map((item) => {
                const thread = byId.get(item.id);
                const title = thread?.title || 'Thread ' + item.id.slice(0, 8);
                const checked =
                  preview?.id === item.id && state.checked?.id === item.id ? state.checked : undefined;
                const changed = preview?.updated !== thread?.updated;
                const blocker = changed
                  ? 'Thread activity changed. Preview cleanup again.'
                  : item.pin && !checked?.blocker
                    ? 'Unpin this workspace before cleanup.'
                    : checked?.blocker;
                const ready = checked && blocker === null;
                return (
                  <div key={item.id} className="workspace-entry" role="group" aria-label={title}>
                    <div className="workspace-bar">
                      <b data-tip={title}>{title}</b>
                      <button
                        data-tip={item.pin ? 'Unpin workspace' : 'Pin workspace'}
                        aria-label={item.pin ? 'Unpin workspace' : 'Pin workspace'}
                        disabled={readOnly}
                        aria-pressed={item.pin}
                        onClick={() => void run({ kind: 'pin', id: item.id, value: !item.pin })}
                      >
                        {item.pin ? <PinOff size={14} /> : <Pin size={14} />}
                        {item.pin ? 'Unpin' : 'Pin'}
                      </button>
                    </div>
                    <small>
                      <span className="workspace-size">
                        <RuntimeText
                          text={
                            storage.estimate(item.id) +
                            ' · Last active ' +
                            new Date(item.lastUsed).toLocaleDateString()
                          }
                        />
                      </span>
                      {' · '}
                      <span className="workspace-base">
                        From <code data-tip={item.base}>{item.base.slice(0, 8)}</code>
                      </span>
                    </small>
                    <WorkspacePath path={item.path} />
                    {checked && (
                      <p role="status">
                        {ready ? 'Remove this checkout and make the thread permanently read-only?' : blocker}
                      </p>
                    )}
                    <div className="workspace-actions" data-confirming={!!ready}>
                      {ready ? (
                        <>
                          <button onClick={() => setPreview(undefined)}>Cancel</button>
                          <button
                            className="workspace-delete"
                            disabled={readOnly}
                            onClick={() => void run({ kind: 'clean', id: item.id })}
                          >
                            <Trash2 size={13} /> Confirm cleanup
                          </button>
                        </>
                      ) : (
                        <button
                          disabled={readOnly}
                          onClick={() => void run({ kind: 'inspect', id: item.id })}
                        >
                          Preview cleanup
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </ViewTransition>
        </>
      )}
    </fieldset>
  );
}
