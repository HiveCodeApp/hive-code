import { apiPath } from './api';
import { startTransition, useRef, useState, ViewTransition } from 'react';
import { Dropdown } from './Dropdown';
import { Check, ChevronDown, Copy, GitBranch, X } from 'lucide-react';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import {
  integrationOrder,
  maxIntegrationSources,
  type IntegrationCreated,
  type IntegrationPreview,
} from '../../../packages/contracts/src/integration.ts';
import './integration.css';

type Props = { workspace: string; threads: Thread[] };

function CreatedBranch({ branch, commit }: IntegrationCreated) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<'copied' | 'manual'>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(branch);
      setCopied('copied');
    } catch {
      field.current?.select();
      setCopied('manual');
    }
  }
  return (
    <>
      <strong role="status">Review branch created</strong>
      <small>Check and test this local branch before merging. Hive hasn’t run project tests.</small>
      <div className="workspace-path">
        <input
          ref={field}
          aria-label="Review branch"
          readOnly
          value={branch}
          data-tip={branch}
          onFocus={(event) => event.currentTarget.select()}
        />
        <button aria-label="Copy branch name" data-tip="Copy branch name" onClick={copy}>
          {copied === 'copied' ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </div>
      {copied && (
        <small role="status">
          {copied === 'copied' ? 'Branch name copied.' : 'Name selected. Use your keyboard to copy it.'}
        </small>
      )}
      <small>
        Commit <code>{commit}</code>
      </small>
    </>
  );
}

function Review({ workspace, threads }: Props) {
  const [ids, setIds] = useState([workspace]);
  const [result, setResult] = useState<{ revision: string; data: IntegrationPreview }>();
  const [created, setCreated] = useState<IntegrationCreated>();
  const [busy, setBusy] = useState<'preview' | 'create'>();
  const [error, setError] = useState('');
  const roots = threads.filter((t) => t.isolated && (!t.parent || t.separateWorkers) && !t.retired);
  const byId = new Map(roots.map((t) => [t.id, t]));
  const lead = byId.get(workspace);
  const team = lead?.separateWorkers ? (lead.parent ?? lead.id) : undefined;
  const available = roots
    .filter((t) => !ids.includes(t.id))
    .sort((a, b) => (team ? Number(b.parent === team) - Number(a.parent === team) : 0));
  const omitted = new Set(
    ids.flatMap((id) => byId.get(id)?.workspaceInputs ?? []).filter((id) => !ids.includes(id)),
  );
  const canAddInputs =
    omitted.size > 0 &&
    omitted.size + ids.length <= maxIntegrationSources &&
    [...omitted].every((id) => byId.has(id));
  const missing = ids.some((id) => !byId.has(id));
  // A late response must never enable creation for a different or newly active workspace.
  const revision = threads
    .filter((t) => ids.includes(t.separateWorkers ? t.id : (t.parent ?? t.id)))
    .map((t) => [t.id, t.updated, t.status, t.retired].join('/'))
    .sort()
    .join(',');
  const preview = !missing && result?.revision === revision ? result.data : undefined;
  const blocked = preview?.blocker || (preview?.conflicts.length ? 'Resolve these conflicts first.' : '');
  const token = !blocked && preview?.diff ? preview.token : undefined;
  function choose(next: string[]) {
    const ordered = integrationOrder(
      next.map((id) => ({ id, workspaceInputs: byId.get(id)?.workspaceInputs })),
    );
    startTransition(() => {
      setIds(ordered.map((t) => t.id));
      setResult(undefined);
      setError('');
    });
  }
  async function request(action: { kind: 'preview'; ids: string[] } | { kind: 'create'; token: string }) {
    setBusy(action.kind);
    setError('');
    if (action.kind === 'preview') setResult(undefined);
    try {
      const response = await fetch(apiPath('/api/integration'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action),
      });
      const data = await response.json();
      if (!response.ok) {
        if (typeof data !== 'string' || !data) throw Error();
        setResult(undefined);
        setError(data);
      } else if (action.kind === 'preview') setResult({ revision, data });
      else setCreated(data);
    } catch {
      setResult(undefined);
      setError(
        action.kind === 'create'
          ? 'Couldn’t confirm branch creation. Check your local branches before trying again.'
          : 'Couldn’t preview these changes. Try again when the workspaces are idle.',
      );
    } finally {
      setBusy(undefined);
    }
  }
  if (created) return <CreatedBranch {...created} />;
  return (
    <>
      <small>
        Combine changes in the order shown on a new local branch. Selected prerequisites go first. Your
        current branch and working files stay untouched. Select up to {maxIntegrationSources} workspaces.
      </small>
      {omitted.size > 0 && (
        <small role="status">
          This selection excludes {omitted.size} prerequisite{' '}
          {omitted.size === 1 ? 'workspace' : 'workspaces'}.{' '}
          {canAddInputs ? (
            <button className="include-inputs" disabled={!!busy} onClick={() => choose([...ids, ...omitted])}>
              Add prerequisites
            </button>
          ) : (
            'Check for missing changes before integrating.'
          )}
        </small>
      )}
      <ol>
        {ids.map((id) => {
          const source = preview?.sources.find((s) => s.id === id);
          const title = byId.get(id)?.title ?? 'Unavailable workspace';
          return (
            <li key={id}>
              <div className="row">
                <b>{title}</b>
                <code data-tip={id}>{id.slice(0, 8)}</code>
                {(id !== workspace || (lead?.separateWorkers && ids.length > 1)) && (
                  <button
                    aria-label={'Remove ' + title}
                    data-tip="Remove from review"
                    disabled={!!busy}
                    onClick={() => choose(ids.filter((item) => item !== id))}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              {source && (
                <details>
                  <summary>
                    Base {source.base.slice(0, 8)} → HEAD {source.head.slice(0, 8)} · {source.paths.length}{' '}
                    {source.paths.length === 1 ? 'file' : 'files'}
                  </summary>
                  <small>
                    Base <code>{source.base}</code>
                  </small>
                  <small>
                    HEAD <code>{source.head}</code>
                  </small>
                  {source.paths.map((path) => (
                    <code key={path}>{path}</code>
                  ))}
                </details>
              )}
            </li>
          );
        })}
      </ol>
      <div className="integration-actions">
        {ids.length < maxIntegrationSources && available.length > 0 && (
          <Dropdown
            aria-label="Add workspace"
            value=""
            disabled={!!busy}
            onChange={(value) => choose([...ids, value])}
            options={[
              { value: '', disabled: true, label: 'Add workspace' },
              ...available.map((t) => ({ value: t.id, label: t.title + ' · ' + t.id.slice(0, 8) })),
            ]}
          />
        )}
        <button disabled={!!busy || missing} onClick={() => request({ kind: 'preview', ids })}>
          {busy === 'preview' ? 'Previewing…' : 'Preview integration'}
        </button>
      </div>
      {error && <div role="alert">{error}</div>}
      {missing ? (
        <div role="alert">A workspace is no longer available. Update your selection.</div>
      ) : result && !preview ? (
        <small role="status">A workspace changed. Preview again before creating a branch.</small>
      ) : null}
      {preview && (
        <>
          <small>
            Shared HEAD <code>{preview.target}</code>
          </small>
          {blocked && (
            <div role="alert">
              {blocked}
              {preview.conflicts.map((path) => (
                <code key={path}>{path}</code>
              ))}
            </div>
          )}
          {preview.diff ? (
            <pre role="region" aria-label="Integration diff" tabIndex={0}>
              {preview.diff}
            </pre>
          ) : (
            !blocked && <small role="status">No changes to integrate.</small>
          )}
          {token && (
            <button className="gold" disabled={!!busy} onClick={() => request({ kind: 'create', token })}>
              <GitBranch size={15} />
              {busy === 'create' ? 'Creating branch…' : 'Create review branch'}
            </button>
          )}
        </>
      )}
    </>
  );
}

export function Integration(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <ViewTransition default="thread-move">
      <section className="integration" aria-label="Workspace integration">
        <button
          className="integration-toggle"
          aria-expanded={open}
          onClick={() => startTransition(() => setOpen((value) => !value))}
        >
          <GitBranch size={15} /> Review integration <ChevronDown size={15} />
        </button>
        {open && (
          <div className="integration-body">
            <Review {...props} />
          </div>
        )}
      </section>
    </ViewTransition>
  );
}
