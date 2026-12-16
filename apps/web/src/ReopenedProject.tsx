import { type ReactNode } from 'react';
import { Mark } from './Mark';

// Text in an open browser tab belongs to the previous session. Deliberately
// leave out thread titles, file names, links, commands, history and model data.
export function ReopenedProject({
  same,
  drafts,
  pending,
  check,
  discard,
  bar,
}: {
  same: boolean;
  drafts?: Record<string, string>;
  pending: boolean;
  check: () => void;
  discard: () => void;
  bar: ReactNode;
}) {
  const reopen = () => {
    if (!confirm('Discard the unsent drafts in this tab and reopen Hive?')) return;
    discard();
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  };
  return (
    <main className="lock draft-return">
      {bar}
      <section aria-labelledby="draft-return-title">
        <Mark />
        <h2 id="draft-return-title">{same ? 'Hive restarted' : 'Workspace changed'}</h2>
        {same ? (
          <>
            <p>
              Copy any text you want to keep before reopening. Check the conversation for delivered messages
              and reattach any files.
            </p>
            {Object.entries(drafts ?? {})
              .filter(([, text]) => text.trim())
              .map(([slot, text], i) => (
                <label className="draft-text" key={slot}>
                  Unsent message {i + 1} ·{' '}
                  {slot.startsWith('team:') ? 'Team' : slot ? 'Thread' : 'New thread'}
                  <textarea
                    readOnly
                    rows={3}
                    value={text}
                    spellCheck={false}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                </label>
              ))}
          </>
        ) : (
          <p>
            This tab has unsent work from a different session. Reconnect to the original project with its
            access key to view it, or discard the drafts to continue here.
          </p>
        )}
        <div className="row">
          {!same && (
            <button disabled={pending} onClick={check}>
              Check again
            </button>
          )}
          <button type="button" className="gold" disabled={pending} onClick={reopen}>
            Reopen workspace
          </button>
        </div>
      </section>
    </main>
  );
}
