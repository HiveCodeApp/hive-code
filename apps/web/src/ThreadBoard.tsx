import { apiPath } from './api';
import { startTransition, useEffect, useState, ViewTransition } from 'react';
import { ChevronRight, Folder, GitFork } from 'lucide-react';
import type { Board, BoardThread, WorkspaceFacts } from '../../../packages/contracts/src/coordination.ts';
import { statusLabel } from './ThreadStatus';
import './thread-board.css';

// Keep the result while previewing a diff. Only opening Changes or refreshing it reads Git.
export function useThreadBoard(thread: string | undefined, revision: number) {
  const [result, setResult] = useState<{ revision: number; board?: Board }>();
  useEffect(() => {
    if (!thread) return;
    const controller = new AbortController();
    async function read(thread: string) {
      let board: Board | undefined;
      try {
        const response = await fetch(apiPath('/api/board?thread=') + encodeURIComponent(thread), {
          signal: controller.signal,
        });
        if (response.ok) board = await response.json();
      } catch {
        // Leave the file preview usable if the board is unavailable.
      }
      if (!controller.signal.aborted) {
        // The first result expands in the document flow. Crossfade later replacements.
        const apply = () => setResult({ revision, board });
        if (revision && matchMedia('(prefers-reduced-motion: no-preference)').matches) startTransition(apply);
        else apply();
      }
    }
    void read(thread);
    return () => controller.abort();
  }, [thread, revision]);
  return { board: result?.board, loading: result?.revision !== revision };
}

const pathKey = (path: string) => path.normalize('NFC').toLowerCase();

function FileList({ files, overlaps }: { files?: WorkspaceFacts; overlaps: string[] }) {
  if (!files) return <small>Changed files unavailable</small>;
  const count = files.paths.length;
  if (!count) return <small>{files.truncated ? 'File list incomplete' : '0 files'}</small>;
  const matches = new Set(overlaps.map(pathKey));
  return (
    <details open={matches.size > 0}>
      <summary>
        <ChevronRight size={14} />
        {count}
        {files.truncated && '+'} {count === 1 && !files.truncated ? 'file' : 'files'}
        {matches.size > 0 && (
          <strong>
            {matches.size} {matches.size === 1 ? 'overlap' : 'overlaps'}
          </strong>
        )}
      </summary>
      <ul>
        {files.paths.map((path) => (
          <li key={path}>
            <code>{path}</code>
            {matches.has(pathKey(path)) && <strong data-tip="Also changed in this thread">Overlap</strong>}
          </li>
        ))}
        {files.truncated && (
          <li>
            <small>Only some changed files are shown.</small>
          </li>
        )}
      </ul>
    </details>
  );
}

export function ThreadBoard({
  thread,
  board,
  loading,
  open,
}: {
  thread: string;
  board?: Board;
  loading: boolean;
  open: (id: string) => void;
}) {
  const peers = board?.threads.filter((t) => t.id !== thread) ?? [];
  const shared = peers.filter((t) => t.workspace === 'shared');
  const own = board?.threads.find((t) => t.id === thread)?.workspace === 'shared' ? 'shared' : thread;
  function threadLink(t: BoardThread) {
    const isolated = t.workspace === 'isolated';
    const Icon = isolated ? GitFork : Folder;
    return (
      <div className="row" key={t.id}>
        <button onClick={() => open(t.id)} data-tip="Open thread">
          {t.title}
        </button>
        <small>
          <Icon size={14} /> {isolated ? 'Own worktree' : 'Project folder'} · {statusLabel(t)}
        </small>
      </div>
    );
  }
  function overlaps(id: string) {
    return (
      board?.overlaps.find(({ a, b }) => (a === own && b === id) || (b === own && a === id))?.paths ?? []
    );
  }
  return (
    <section className="thread-board" aria-label="Other threads" aria-busy={loading}>
      <div className="row">
        <strong>Other threads</strong>
        <small role="status" hidden={!loading}>
          Reading changes…
        </small>
      </div>
      {(board || !loading) && (
        <ViewTransition default="board-update">
          <div className="board-results">
            {!board ? (
              <small role="alert">Couldn’t load other threads. Refresh changes to try again.</small>
            ) : !peers.length ? (
              <small>No other threads are working in this project.</small>
            ) : (
              <>
                {peers
                  .filter((t) => t.workspace === 'isolated')
                  .map((t) => (
                    <div className="board-entry" key={t.id}>
                      {threadLink(t)}
                      <FileList files={t.changes} overlaps={overlaps(t.id)} />
                    </div>
                  ))}
                {shared.length > 0 && (
                  <div className="board-entry">
                    {shared.map(threadLink)}
                    <small>
                      {own === 'shared' ? 'You work in this folder too. ' : ''}Files are counted for the whole
                      folder.
                    </small>
                    <FileList files={board.shared} overlaps={overlaps('shared')} />
                  </div>
                )}
              </>
            )}
          </div>
        </ViewTransition>
      )}
    </section>
  );
}
