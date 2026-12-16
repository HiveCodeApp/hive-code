import { useEffect, useState, ViewTransition, startTransition, type ReactNode } from 'react';
import { Menu, X } from 'lucide-react';
import type { Thread } from '../../../packages/contracts/src/index';
import type { ThreadCopy } from '../../../packages/contracts/src/library';
import type { ProjectThread } from '../../../packages/contracts/src/projects';
import { Dropdown } from './Dropdown';
import { ChatAlerts } from './ChatNotice';
import { copyAge } from './computerProjects';

export function CopyReader({
  row,
  name,
  menu,
  close,
  theme,
  notice,
  actions,
  children,
}: {
  row: ProjectThread;
  name: string;
  menu: () => void;
  close: () => void;
  theme: ReactNode;
  notice: ReactNode;
  actions: ReactNode;
  children: (thread: Thread) => ReactNode;
}) {
  const [result, set] = useState<ThreadCopy | string>();
  const [member, select] = useState(row.id);
  const [attempt, retry] = useState(0);
  const [now, tick] = useState(Date.now);
  const host = row.copy!.host;
  useEffect(() => {
    const abort = new AbortController();
    async function read() {
      try {
        const response = await fetch(
          '/api/library/copy/' + encodeURIComponent(host) + '/' + encodeURIComponent(row.id),
          { signal: abort.signal },
        );
        if (response.status === 404 || response.status === 410)
          return startTransition(() => set('This copy is no longer available.'));
        if (!response.ok) throw Error();
        const copy: ThreadCopy = await response.json();
        if (
          copy.host !== host ||
          copy.family[0]?.id !== row.id ||
          !copy.family.every((t) => Array.isArray(t.messages))
        )
          throw Error();
        startTransition(() => set(copy));
      } catch {
        if (!abort.signal.aborted) startTransition(() => set('Could not load this copy.'));
      }
    }
    void read();
    const timer = setInterval(() => startTransition(() => tick(Date.now())), 60000);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [host, row.id, attempt]);
  const copy = typeof result === 'object' ? result : undefined;
  const thread = copy?.family.find((t) => t.id === member);
  return (
    <>
      <header className="copy-header">
        <button className="mobile icon" onClick={menu} aria-label="Threads">
          <Menu size={19} />
        </button>
        <b>{row.copy!.projectName}</b>
        <span>{row.title}</span>
        {theme}
        <button className="icon" aria-label="Close copy" onClick={close}>
          <X size={17} />
        </button>
      </header>
      <ViewTransition default="chat-change">
        <div className="conversation copy-reader">
          <div className="chat-notices">
            <ChatAlerts inactive={false}>{notice}</ChatAlerts>
          </div>
          <ViewTransition default="thread-heading">
            <div className="copy-caption">
              <span>
                Read-only copy · {name} · Saved {copyAge(copy?.at ?? row.copy!.seen, now)}
              </span>
              {copy && copy.family.length > 1 && (
                <Dropdown
                  aria-label="Team member"
                  value={member}
                  onChange={(id) => startTransition(() => select(id))}
                  options={copy.family.map((t) => ({
                    value: t.id,
                    label: t.id === row.id ? 'Lead' : t.title,
                  }))}
                />
              )}
              {actions}
            </div>
          </ViewTransition>
          <div className="log" key={member}>
            <section className="timeline">
              {thread ? (
                children(thread)
              ) : (
                <p role="status" className="muted">
                  {typeof result === 'string' ? (
                    <>
                      {result}{' '}
                      <button
                        onClick={() =>
                          startTransition(() => {
                            set(undefined);
                            retry((n) => n + 1);
                          })
                        }
                      >
                        Retry
                      </button>
                    </>
                  ) : (
                    'Loading copy…'
                  )}
                </p>
              )}
            </section>
          </div>
        </div>
      </ViewTransition>
    </>
  );
}
