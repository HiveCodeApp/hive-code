import { startTransition, ViewTransition, useEffect, useState, type ReactNode } from 'react';
import { PanelRight, X, RefreshCw, MousePointer2, MapPin, GitBranch } from 'lucide-react';
import type { Thread } from '../../../packages/contracts/src/index';
import { apiPath } from './api';
import './thread-panel.css';

export function PanelToggle({ open, toggle }: { open: boolean; toggle: () => void }) {
  return (
    <button
      aria-label="Thread details"
      data-tip="Thread details"
      aria-expanded={open}
      aria-controls="thread-panel"
      onClick={toggle}
    >
      <PanelRight size={17} />
    </button>
  );
}

type Feedback = { disabled: boolean; append: (text: string) => void };

function Preview({ disabled, append }: Feedback) {
  const [address, setAddress] = useState('');
  const [url, load] = useState('');
  const [revision, reload] = useState(0);
  const [error, fail] = useState(false);
  const [mark, annotate] = useState(false);
  const [pin, place] = useState<{ x: number; y: number; width: number; height: number }>();
  const [note, edit] = useState('');
  function open() {
    try {
      const target = new URL(/^https?:\/\//i.test(address) ? address : 'http://' + address);
      if (
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.protocol !== 'http:' ||
        target.username ||
        target.password ||
        target.origin === location.origin
      )
        throw Error();
      if (url !== target.href) edit('');
      load(target.href);
      reload((n) => n + 1);
      place(undefined);
      annotate(false);
      fail(false);
    } catch {
      fail(true);
    }
  }
  return (
    <div className="site-review">
      <div className="inspect-row">
        <input
          aria-label="Local website"
          placeholder="localhost:3000"
          spellCheck={false}
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            fail(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') open();
          }}
        />
        <button onClick={open} disabled={!address.trim()}>
          Open
        </button>
      </div>
      <small role="status">
        {error
          ? 'Use an HTTP localhost or 127.0.0.1 address on a different port.'
          : 'Use a trusted local server on this device. Some sites block embedded previews.'}
      </small>
      {url && (
        <>
          <div className="inspect-row">
            <button aria-pressed={!mark} onClick={() => annotate(false)}>
              <MousePointer2 size={14} />
              Browse
            </button>
            <button aria-pressed={mark} onClick={() => annotate(true)}>
              <MapPin size={14} />
              Annotate
            </button>
            <button
              aria-label="Refresh preview"
              onClick={() => {
                reload((n) => n + 1);
                place(undefined);
              }}
            >
              <RefreshCw size={14} />
            </button>
          </div>
          <div className="site-frame">
            <iframe
              key={revision}
              title="Local website preview"
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              src={url}
            />
            <button
              hidden={!mark}
              aria-label="Place annotation pin"
              onClick={(event) => {
                const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
                place({
                  x: event.detail ? (event.clientX - left) / width : 0.5,
                  y: event.detail ? (event.clientY - top) / height : 0.5,
                  width,
                  height,
                });
              }}
            >
              <i hidden={!pin} style={{ left: (pin?.x ?? 0) * 100 + '%', top: (pin?.y ?? 0) * 100 + '%' }} />
            </button>
          </div>
          <div className="pin-feedback" hidden={!mark} inert={!mark}>
            <textarea
              aria-label="Annotation"
              placeholder="Pin a spot above and describe the change"
              value={note}
              onChange={(e) => edit(e.target.value)}
            />
            <button
              disabled={!pin || !note.trim() || disabled}
              onClick={() => {
                if (!pin) return;
                const page = new URL(url);
                append(
                  `Website feedback for ${page.origin}${page.pathname} (viewport ${Math.round(pin.width)} x ${Math.round(pin.height)}, ${Math.round(pin.x * 100)}% from left, ${Math.round(pin.y * 100)}% from top)\n${note.trim()}`,
                );
                edit('');
                place(undefined);
              }}
            >
              Add to draft
            </button>
          </div>
        </>
      )}
    </div>
  );
}

type Stats = { paths: string[]; added: number; deleted: number };

export function ThreadPanel({
  thread,
  open,
  close,
  review,
  children,
  ...feedback
}: Feedback & { thread: Thread; open: boolean; close: () => void; review: () => void; children: ReactNode }) {
  const [stats, set] = useState<Stats | null>();
  const [revision, refresh] = useState(0);
  const workspace = thread.isolated
    ? thread.separateWorkers
      ? thread.id
      : thread.parent || thread.id
    : undefined;
  useEffect(() => {
    if (!open || thread.retired) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ summary: '1' });
    if (workspace) params.set('workspace', workspace);
    fetch(apiPath('/api/changes') + '?' + params, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const result: Stats = await r.json();
        if (!controller.signal.aborted) startTransition(() => set(result));
      })
      .catch(() => {
        if (!controller.signal.aborted) startTransition(() => set(null));
      });
    return () => controller.abort();
  }, [open, workspace, revision, thread.status, thread.retired]);
  return (
    <section
      id="thread-panel"
      aria-label="Thread details"
      hidden={!open}
      inert={!open}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) close();
      }}
    >
      <div className="inspect-row inspect-title">
        <strong>Thread details</strong>
        <button aria-label="Close thread details" onClick={close}>
          <X size={17} />
        </button>
      </div>
      <div className="inspect-body">
        <ViewTransition default="thread-heading">
          <div className="inspect-row">
            <strong>{thread.settled ? 'Settled' : 'Working'}</strong>
            <span>{thread.status === 'sleeping' ? 'Snoozing' : thread.status}</span>
          </div>
        </ViewTransition>
        <ViewTransition default="thread-heading">
          {thread.status === 'sleeping' && (
            <small>
              {thread.waitFor
                ? 'Waiting for another thread'
                : thread.wakeAt
                  ? 'Wakes ' + new Date(thread.wakeAt).toLocaleString()
                  : 'Waiting to resume'}
            </small>
          )}
        </ViewTransition>
        {children && <div className="inspect-row">Permissions {children}</div>}
        <div className="inspect-row inspect-divider">
          <strong>Git changes</strong>
          <button
            disabled={thread.retired}
            aria-label="Refresh changes"
            onClick={() => refresh((n) => n + 1)}
          >
            <RefreshCw size={14} />
          </button>
        </div>
        <ViewTransition default="thread-heading">
          <button className="inspect-row inspect-changes" disabled={thread.retired} onClick={review}>
            <GitBranch size={15} />
            {thread.retired || stats === null ? (
              'Preview unavailable'
            ) : stats === undefined ? (
              'Reading changes…'
            ) : (
              <>
                {stats.paths.length} {stats.paths.length === 1 ? 'file' : 'files'}
                <b>+{stats.added}</b>
                <em>−{stats.deleted}</em>
              </>
            )}
          </button>
        </ViewTransition>
        <small>
          {workspace ? 'Since the starting commit' : 'Shared checkout'} · Line totals cover tracked text in
          the filtered file list.
        </small>
        <strong className="inspect-divider">Website preview</strong>
        <Preview {...feedback} />
      </div>
    </section>
  );
}
