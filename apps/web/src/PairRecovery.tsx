import { startTransition, useId, useState, ViewTransition } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Snapshot, Thread } from '../../../packages/contracts/src/index.ts';
import type { TaskAction, UncertainTask } from '../../../packages/contracts/src/task-handoff.ts';
import { Dropdown } from './Dropdown';
import { pairedTask } from './PairedTask';
import './pair-recovery.css';

function update(change: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) change();
  else startTransition(change);
}

function canShare({ paired, handoff }: Thread) {
  return paired?.role === 'worker' && !!paired.digest && !paired.delivered && !paired.reconciled && !handoff;
}

function canConfirm(state: Snapshot, thread: Thread) {
  const pair = thread.paired;
  return (
    state.handoff &&
    pair?.role === 'sender' &&
    pair.delivered &&
    pair.digest &&
    thread.transferId &&
    state.machines.some((m) => m.id === pair.proof.worker)
  );
}

export function hasRecovery(state: Snapshot): boolean {
  return (
    !!state.handoff?.uncertain?.length ||
    !!state.handoff?.state?.recovery ||
    state.threads.some(
      (thread) =>
        thread.paired?.recovered || (state.handoff && canShare(thread)) || canConfirm(state, thread),
    )
  );
}

// A hold can outlive its thread, and a saved reply can outlive the hold.
function recoveryRows({ handoff, threads }: Snapshot) {
  const rows = new Map<string, { hold?: UncertainTask; thread?: Thread }>();
  for (const hold of handoff?.uncertain ?? []) {
    const thread = threads.find((t) => t.transferId === hold.transfer || t.id === hold.thread);
    rows.set(hold.transfer, { hold, thread });
  }
  const task = handoff?.state;
  const transfer = task?.recovery?.transfer;
  if (transfer && !rows.has(transfer)) {
    const thread = threads.find((t) => t.transferId === transfer || t.id === task?.thread);
    rows.set(transfer, { thread });
  }
  for (const thread of threads) {
    const id = thread.transferId ?? thread.paired?.proof?.transfer;
    if (id && !rows.has(id) && (thread.paired?.recovered || (handoff && canShare(thread)))) {
      rows.set(id, { thread });
    }
  }
  return rows;
}

function RetrieveReply({
  disabled,
  get,
  confirming = false,
}: {
  confirming?: boolean;
  disabled: boolean;
  get: (code: string) => void;
}) {
  const [value, setValue] = useState('');
  const code = value.replace(/\s/g, '');
  const valid = /^[0-9a-f]{12}$/.test(code);
  const invalid = /[^0-9a-f]/.test(code) || code.length > 12;
  const hint = useId();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !disabled) get(code);
      }}
    >
      <p id={hint}>
        Choose “Share saved reply” on the worker, then enter its 12-character code (0–9 and a–f).
      </p>
      <div className="recovery-actions">
        <input
          aria-label="Reply code"
          aria-describedby={hint}
          aria-invalid={invalid}
          placeholder="Reply code"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={disabled}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <button disabled={disabled || !valid}>{confirming ? 'Resend receipt' : 'Retrieve reply'}</button>
      </div>
    </form>
  );
}

function ReleaseHold({ disabled, release }: { disabled: boolean; release: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const warning = useId();
  return (
    <div className="recovery-release">
      <div id={warning} className="team-collapse" hidden={!confirm} inert={!confirm}>
        <p>
          Stop all pending and running tasks on the worker and check its files first. Releasing the hold
          allows new tasks and ends reply recovery without stopping authorized work.
        </p>
      </div>
      <div className="recovery-actions">
        <button
          aria-expanded={confirm}
          aria-controls={warning}
          disabled={disabled}
          onClick={() => update(() => setConfirm(!confirm))}
        >
          {confirm ? 'Cancel' : 'Release hold'}
        </button>
        {confirm && (
          <button className="danger" aria-describedby={warning} disabled={disabled} onClick={release}>
            Confirm release
          </button>
        )}
      </div>
    </div>
  );
}

function RecoveredReply({ text, use }: { text: string; use: 'cpu' | 'gpu' }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="recovery-read">
      <button aria-expanded={open} aria-controls={id} onClick={() => update(() => setOpen(!open))}>
        <ChevronRight size={15} aria-hidden />
        View recovered reply
      </button>
      <div id={id} className="team-collapse" hidden={!open} inert={!open}>
        <small>Read only · {use.toUpperCase()} · This late reply doesn’t mark the task complete.</small>
        <div className="recovery-text" dir="auto" tabIndex={0}>
          {text}
        </div>
      </div>
    </div>
  );
}

export function PairRecovery({ state, online }: { state: Snapshot; online: boolean }) {
  const [pending, setPending] = useState(false);
  const [choosing, choose] = useState(false);
  const [selection, select] = useState('');
  const delivered = state.threads.filter((t) => canConfirm(state, t)).sort((a, b) => b.created - a.created);
  const selected = delivered.find((t) => t.transferId === selection);
  const [error, setError] = useState<{ transfer: string; message: string }>();
  const task = state.handoff?.state;
  const finished = task?.phase === 'done' || task?.phase === 'failed';
  const busy = !online || pending || (!!task && !finished);
  async function act(transfer: string, action: TaskAction) {
    if (!online || pending) return;
    setPending(true);
    update(() => setError(undefined));
    try {
      await pairedTask(action);
    } catch (e) {
      update(() => setError({ transfer, message: (e as Error).message }));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="pair-recovery">
      {task && !task.recovery && !finished && (
        <small role="status">Finish the active handoff before managing saved replies or holds.</small>
      )}
      {Array.from(recoveryRows(state), ([transfer, { hold, thread }]) => {
        const session = task?.recovery?.transfer === transfer ? task : undefined;
        const paired = thread?.paired;
        const worker = (session?.role ?? paired?.role) === 'worker';
        const id =
          hold?.worker ?? session?.peer ?? (worker ? paired?.proof?.coordinator : paired?.proof?.worker);
        const peer = state.machines.find((machine) => machine.id === id);
        const date = hold?.createdAt ?? thread?.created;
        const code = session?.recovery?.code;
        return (
          <ViewTransition key={transfer} default="thread-move">
            <div className="setting">
              <div className="setting-line">
                <b>
                  <bdi>{thread?.title || 'Paired task'}</bdi>
                </b>
                {hold && <strong>Check worker</strong>}
              </div>
              <small>
                <bdi>{peer?.name ?? (worker ? 'Original sender' : 'Original worker')}</bdi>
                {date != null && ' · ' + new Date(date).toLocaleString()} · {transfer.slice(0, 6)}
              </small>
              {hold && <p>Check the worker’s tasks and files before release.</p>}
              {session ? (
                <>
                  <p role="status">
                    {session.message}{' '}
                    {session.phase === 'waiting' && session.expiresAt
                      ? 'Expires at ' + new Date(session.expiresAt).toLocaleTimeString()
                      : ''}
                  </p>
                  <div className="recovery-actions">
                    {code && !finished && (
                      <code aria-label="Reply code" translate="no">
                        {code.replace(/(.{4})(?=.)/g, '$1 ')}
                      </code>
                    )}
                    <button
                      disabled={pending || !online}
                      onClick={() => act(transfer, { kind: finished ? 'dismiss' : 'stop', run: session.run })}
                    >
                      {finished ? 'Dismiss' : 'Stop'}
                    </button>
                  </div>
                </>
              ) : hold && !worker && paired?.proof && !paired.recovered ? (
                <RetrieveReply
                  key="retrieve"
                  disabled={busy || !peer}
                  get={(code) => act(transfer, { kind: 'getReply', transfer, code })}
                />
              ) : thread && canShare(thread) ? (
                <>
                  <p>
                    Only the original sender can retrieve this reply. Hive won’t share files or rerun the
                    task.
                  </p>
                  <button
                    disabled={busy || !peer}
                    onClick={() => act(transfer, { kind: 'offerReply', transfer })}
                  >
                    Share saved reply
                  </button>
                </>
              ) : null}
              {!peer && !session && paired && !paired.recovered && (
                <small>Reconnect the original paired computer to exchange this reply.</small>
              )}
              {paired?.recovered && <RecoveredReply {...paired.recovered} />}
              {paired?.recovered &&
                (hold || state.handoff?.receiptOnly?.includes(transfer)) &&
                !session &&
                peer && (
                  <RetrieveReply
                    key="acknowledge"
                    confirming
                    disabled={busy}
                    get={(code) => act(transfer, { kind: 'getReply', transfer, code })}
                  />
                )}
              {hold && (
                <ReleaseHold
                  disabled={busy}
                  release={() => act(transfer, { kind: 'abandon', transfer, inspected: true })}
                />
              )}
              {error?.transfer === transfer && <div role="alert">{error.message}</div>}
            </div>
          </ViewTransition>
        );
      })}
      {!!delivered.length && !task?.recovery && (
        <div className="setting">
          <button aria-expanded={choosing} onClick={() => update(() => choose((v) => !v))}>
            {choosing ? 'Cancel' : 'Confirm a past delivery'}
          </button>
          <div className="team-collapse" hidden={!choosing} inert={!choosing}>
            <p>Resend a missing receipt without rerunning the task.</p>
            <Dropdown
              aria-label="Delivered task"
              disabled={busy}
              value={selected ? selection : ''}
              onChange={(id) => update(() => select(id))}
              options={[
                { value: '', label: 'Choose a saved reply', disabled: true },
                ...delivered.map((t) => ({
                  value: t.transferId!,
                  label: t.title,
                  description: new Date(t.created).toLocaleString() + ' · ' + t.transferId!.slice(0, 6),
                })),
              ]}
            />
            {selected && (
              <RetrieveReply
                key={selection}
                confirming
                disabled={busy}
                get={(code) => act(selection, { kind: 'getReply', transfer: selection, code })}
              />
            )}
            {error?.transfer === selection && <div role="alert">{error.message}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
