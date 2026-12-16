import { apiPath } from './api';
import { useEffect, useState } from 'react';
import { ChevronLeft, FileText, GitCompare, RefreshCw } from 'lucide-react';

import { Modal, useModal } from './Tools';
import { ThreadBoard, useThreadBoard } from './ThreadBoard';
import { Integration } from './Integration';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import type { OverlapReport } from '../../../packages/contracts/src/overlaps.ts';

function Comparison({
  workspace,
  threads,
  paths,
  open,
}: {
  workspace: string;
  threads: Thread[];
  paths: string[];
  open: (path: string) => void;
}) {
  const [report, set] = useState<OverlapReport>();
  const [loading, busy] = useState(false);
  const [error, fail] = useState(false);
  async function compare() {
    busy(true);
    fail(false);
    set(undefined);
    try {
      const response = await fetch(apiPath('/api/overlaps'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(workspace),
      });
      if (!response.ok) throw Error();
      set(await response.json());
    } catch {
      fail(true);
    } finally {
      busy(false);
    }
  }
  const overlaps = report?.comparisons.filter((item) => item.paths.length) ?? [];
  return (
    <section className="comparison" aria-label="Workspace comparison">
      <div className="row">
        <strong>File overlap</strong>
        <button onClick={compare} disabled={loading}>
          <GitCompare size={15} />
          {loading ? 'Comparing…' : report ? 'Compare again' : 'Compare workspaces'}
        </button>
      </div>
      {error && (
        <small role="alert">
          Comparison unavailable. Wait for workspace operations to finish and try again.
        </small>
      )}
      {!report && !error && (
        <small>
          Check the shared checkout and up to eight other isolated workspaces for changes to the same files.
        </small>
      )}
      {report && (
        <>
          <small role="status">
            {overlaps.length
              ? 'These files changed on both sides. Review each diff before combining work.'
              : 'No overlapping files found in the paths checked.'}{' '}
            {report.truncated && 'Partial comparison. Some workspaces or paths could not be checked.'}
          </small>
          {report.comparisons.map((item) => (
            <div className="comparison-entry" key={item.id}>
              <div className="row">
                <b>
                  {item.id === 'shared'
                    ? 'Shared checkout'
                    : (threads.find((t) => t.id === item.id)?.title ?? 'Isolated workspace')}
                </b>
                <small>
                  {item.unavailable
                    ? 'Unavailable'
                    : item.paths.length + ' shared ' + (item.paths.length === 1 ? 'path' : 'paths')}
                  {item.differentBase ? ' · Different base' : ''}
                  {!item.unavailable && item.truncated ? ' · Partial' : ''}
                </small>
              </div>
              {item.paths.map((path) =>
                paths.includes(path) ? (
                  <button key={path} onClick={() => open(path)} data-tip="Preview this thread’s changes">
                    <FileText size={14} />
                    {path}
                  </button>
                ) : (
                  <code key={path}>{path}</code>
                ),
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

export function Changes({
  close,
  thread,
  navigate,
  workspace,
  threads,
}: {
  close: () => void;
  thread?: string;
  navigate: (id: string) => void;
  workspace?: string;
  threads: Thread[];
}) {
  const modal = useModal(close);
  const [paths, list] = useState<string[]>(),
    [file, open] = useState(''),
    [patch, show] = useState<string>(),
    [error, fail] = useState(''),
    [rev, refresh] = useState(0);
  const board = useThreadBoard(thread, rev);
  useEffect(() => {
    const controller = new AbortController();
    fail('');
    show(undefined);
    const params = new URLSearchParams();
    if (file) params.set('file', file);
    if (workspace) params.set('workspace', workspace);
    fetch(apiPath('/api/changes') + (params.size ? '?' + params.toString() : ''), {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!controller.signal.aborted) {
          list(data.paths);
          show(data.patch);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          fail(
            file
              ? 'This preview is unavailable. The file may have changed or exceeded the size limit.'
              : 'Open a Git repository root to view changes.',
          );
      });
    return () => controller.abort();
  }, [file, rev, workspace]);
  return (
    <Modal
      title={workspace ? 'Isolated changes' : 'Project changes'}
      modal={modal}
      actions={
        <button aria-label="Refresh changes" data-tip="Refresh changes" onClick={() => refresh(rev + 1)}>
          <RefreshCw size={16} />
        </button>
      }
    >
      <div className="changes" key={file}>
        {file ? (
          <div className="change-path">
            <button aria-label="Back to files" data-tip="Back to files" onClick={() => open('')}>
              <ChevronLeft size={16} /> Files
            </button>
            <code>{file}</code>
          </div>
        ) : (
          <small>
            {workspace ? 'Since the starting commit' : 'Changes in the shared checkout'} · tracked files and
            new files in known folders · filtered preview
          </small>
        )}
        {thread && !file && (
          <ThreadBoard thread={thread} {...board} open={(id) => void modal.dismiss(() => navigate(id))} />
        )}
        {workspace && !file && !error && paths && (
          <>
            <Comparison key={rev} workspace={workspace} threads={threads} paths={paths} open={open} />
            <Integration key={workspace + rev} workspace={workspace} threads={threads} />
          </>
        )}
        {error ? (
          <p>{error}</p>
        ) : !paths || (file && patch === undefined) ? (
          <p>Reading changes…</p>
        ) : file ? (
          <pre>
            {patch?.split('\n').map((line, i) => (
              <span
                key={i}
                className={line.startsWith('+') ? 'addition' : line.startsWith('-') ? 'deletion' : ''}
              >
                {line + '\n'}
              </span>
            ))}
          </pre>
        ) : paths.length ? (
          paths.map((path) => (
            <button className="child" key={path} onClick={() => open(path)}>
              <FileText size={16} />
              {path}
            </button>
          ))
        ) : (
          <p>No changes to preview.</p>
        )}
      </div>
    </Modal>
  );
}
