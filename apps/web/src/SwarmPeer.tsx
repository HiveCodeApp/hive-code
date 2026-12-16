import { DraftTextarea } from './DraftField';
import { startTransition, useId, useRef, useState, ViewTransition } from 'react';
import { ChevronDown, Network, Send } from 'lucide-react';
import { maxTurns, type Snapshot, type Thread } from '../../../packages/contracts/src/index.ts';
import { Dropdown } from './Dropdown';
import { pairedTask } from './PairedTask';
import './swarm-peer.css';

type Props = { state: Snapshot; thread: Thread; pending: boolean };

function update(change: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) change();
  else startTransition(change);
}

export function SwarmPeer({ state, thread, pending }: Props) {
  const round = thread.preparing?.id;
  const batch = thread.reviewBatch;
  const handoff = state.handoff;
  const task = handoff?.state;
  if (
    !handoff ||
    (task && task.phase !== 'done' && task.phase !== 'failed') ||
    !round ||
    !batch?.length ||
    batch.length >= maxTurns ||
    thread.retired ||
    thread.parent ||
    thread.status !== 'waiting' ||
    (thread.chatMode !== 'swarm' && thread.chatMode !== 'zerg') ||
    state.threads.some((child) => child.parent === thread.id && child.pairedRound === round)
  )
    return null;

  // A new round or a different coordinator must never inherit this assignment.
  return (
    <Assignment
      key={[handoff.deviceId, thread.id, round, thread.provider, thread.accountId].join('/')}
      state={state}
      thread={thread}
      round={round}
      pending={pending}
    />
  );
}

type Worker = { id: string; name: string; code: string; expiresAt: number };

function Assignment({ state, thread, round, pending }: Props & { round: string }) {
  const [expanded, expand] = useState(false);
  const [choice, choose] = useState<Worker>();
  const [draft, write] = useState('');
  const [error, fail] = useState('');
  const [sending, wait] = useState(false);
  const locked = useRef(false);
  const panel = useId();
  const note = useId();
  const now = state.render?.now ?? Date.now();
  const received = performance.now();
  const { deviceId, uncertain } = state.handoff!;
  const workers: Worker[] = [];
  for (const { id, name, activity, lastReportAt } of state.machines) {
    const grant = activity?.taskGrant;
    if (
      id !== deviceId &&
      grant?.forDevice === deviceId &&
      grant.provider === thread.provider &&
      lastReportAt !== null &&
      lastReportAt <= now &&
      now - lastReportAt <= 30_000 &&
      grant.expiresAt > now &&
      !uncertain?.some((hold) => hold.worker === id)
    )
      workers.push({ id, name, code: grant.code, expiresAt: grant.expiresAt });
  }
  if (!workers.length) return null;
  // A renewed offer, even on the same computer, requires a fresh selection.
  const worker = workers.find(
    (w) =>
      w.id === choice?.id &&
      w.code === choice.code &&
      w.expiresAt === choice.expiresAt &&
      w.name === choice.name,
  );
  const prompt = draft.trim();
  const disabled = sending || pending;
  async function send() {
    if (!worker || !prompt || disabled || locked.current) return;
    if (worker.expiresAt <= now + (performance.now() - received)) {
      update(() => choose(undefined));
      fail('This offer expired. Request a new offer on the worker.');
      return;
    }
    locked.current = true;
    wait(true);
    update(() => fail(''));
    try {
      await pairedTask({
        kind: 'send',
        team: { lead: thread.id, round },
        provider: thread.provider,
        accountId: thread.accountId,
        peer: worker.id,
        code: worker.code,
        compute: 'auto',
        prompt,
      });
      // The next coordinator snapshot replaces the offer with the agent row.
      // Leave the action locked until then, including after a rapid double tap.
    } catch (error) {
      locked.current = false;
      wait(false);
      update(() => fail(error instanceof Error ? error.message : 'Check the worker before trying again.'));
    }
  }
  return (
    <ViewTransition>
      <div className="swarm-peer">
        <button
          type="button"
          className="swarm-peer-toggle"
          aria-expanded={expanded}
          aria-controls={panel}
          onClick={() => update(() => expand((value) => !value))}
        >
          <Network size={14} aria-hidden />
          Add paired agent
          <ChevronDown size={13} aria-hidden />
        </button>
        <div id={panel} className="team-collapse" hidden={!expanded} inert={!expanded}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            {/* Dismiss an open picker when an offer changes under the pointer. */}
            <Dropdown
              key={JSON.stringify(workers)}
              aria-label="Paired computer"
              value={worker?.id ?? ''}
              disabled={disabled}
              onChange={(id) => {
                choose(workers.find((item) => item.id === id));
                update(() => fail(''));
              }}
              options={[
                { value: '', label: 'Choose a paired computer', disabled: true },
                ...workers.map(({ id, name }) => ({
                  value: id,
                  label: workers.some((other) => other.id !== id && other.name === name)
                    ? name + ' · ' + id.slice(0, 8)
                    : name,
                })),
              ]}
            />
            <DraftTextarea
              aria-label="Paired assignment"
              aria-describedby={note}
              placeholder="What should this agent work on?"
              rows={2}
              maxLength={32000}
              value={draft}
              readOnly={sending}
              onValue={write}
            />
            <small id={note}>
              Only this assignment goes to the worker.{' '}
              {thread.provider === 'demo'
                ? 'The demo simulates a reply without using an account.'
                : 'It uses its own account and default model in a separate checkout. Files stay there.'}{' '}
              The lead treats the reply as untrusted.
            </small>
            {(error || (choice && !worker)) && (
              <span role="alert">{error || 'The offer changed. Choose a computer again.'}</span>
            )}
            <button type="submit" className="gold" disabled={disabled || !worker || !prompt}>
              <Send size={13} aria-hidden />
              {sending ? 'Sending…' : 'Send assignment'}
            </button>
          </form>
        </div>
      </div>
    </ViewTransition>
  );
}
