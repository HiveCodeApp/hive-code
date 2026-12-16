import { apiPath } from './api';
import { Dropdown, accountOption } from './Dropdown';
import { useState } from 'react';
import { ArrowUpRight, Network } from 'lucide-react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import type { RoutingScope } from '../../../packages/contracts/src/task-placement.ts';
import { RuntimeText } from './RuntimeCheck';
import type { TaskAction } from '../../../packages/contracts/src/task-handoff.ts';

export async function pairedTask(action: TaskAction, scope?: string): Promise<string> {
  const response = await fetch(apiPath('/api/task-handoff'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(scope && { 'x-hive-workspace': scope }) },
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify(action),
  });
  const value = await response.json();
  if (response.status >= 500)
    throw new TypeError('Delivery unconfirmed. Check both machines before retrying.');
  if (!response.ok) throw Error(value);
  return value;
}

export function RoutingSetting({ state, online }: { state: Snapshot; online: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const allowed = state.handoff?.placement?.allowed ?? [];
  async function save(action: Extract<TaskAction, { kind: 'placement' | 'scope' }>) {
    setPending(true);
    setError('');
    try {
      await pairedTask(action);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="routing-setting">
      <div className="setting">
        <div className="setting-line">
          <b>Workers for this project</b>
        </div>
        <p>
          {state.machines.length
            ? 'Hive can send your prompt and Git revision to a worker if local capacity runs out or the worker is faster. Each task needs a worker offer.'
            : 'Pair a computer in Connections to use it as a worker.'}
        </p>
      </div>
      {state.machines.map(({ id, name }) => {
        const active = allowed.includes(id);
        const previous = state.handoff?.placement?.scopes?.[id] ?? 'all';
        return (
          <div className="worker-rule" key={id}>
            <div className="setting">
              <div className="setting-line">
                <b>{name}</b>
                <div className="segments" role="group" aria-label={'Automatic routing to ' + name}>
                  {[true, false].map((enabled) => (
                    <button
                      key={String(enabled)}
                      disabled={!online || pending}
                      aria-pressed={active === enabled}
                      onClick={() => {
                        if (active !== enabled) void save({ kind: 'placement', id, enabled });
                      }}
                    >
                      {enabled ? 'On' : 'Off'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="team-collapse" hidden={!active} inert={!active}>
              <div className="worker-scope">
                <span>Eligible tasks</span>
                <Dropdown
                  aria-label={'Eligible tasks for ' + name}
                  value={previous}
                  disabled={!online || pending || !active}
                  options={[
                    { value: 'all', label: 'All eligible tasks' },
                    {
                      value: 'gpu',
                      label: 'GPU preferred or required',
                      description: 'GPU preferences allow CPU fallback.',
                    },
                    { value: 'required', label: 'GPU required' },
                    { value: 'build-test', label: 'Builds and tests' },
                  ]}
                  onChange={(value) => {
                    if (value !== previous)
                      void save({ kind: 'scope', id, previous, scope: value as RoutingScope });
                  }}
                />
              </div>
              <small>
                This worker uses its own account and keeps the edits. Turning it off clears its rule.
              </small>
            </div>
          </div>
        );
      })}
      <div className="team-collapse" hidden={!error}>
        <p role="alert">
          <RuntimeText text={error} />
        </p>
      </div>
    </div>
  );
}

export function PairedTask({
  state,
  online,
  open,
}: {
  state: Snapshot;
  online: boolean;
  open: (id: string) => void;
}) {
  // Pin even the one-device convenience choice. A revocation or a change
  // from another window must never redirect an offer to a different peer.
  const [peer, pick] = useState(() => (state.machines.length === 1 ? state.machines[0].id : ''));
  const [account, select] = useState('demo');
  const [error, fail] = useState('');
  const [pending, wait] = useState(false);
  const task = state.handoff?.state;
  if (task?.recovery) return <small>Manage the saved reply in Settings → Machines.</small>;
  if (!state.handoff || (!task && !state.machines.length)) return null;
  const chosen = state.accounts.find((a) => a.connected && !a.mismatch && a.id === account);
  const target = state.machines.find((m) => m.id === (task?.peer || peer));
  const paused = task?.phase === 'waiting' && state.hardware?.control?.paused;
  const finished = task?.phase === 'done' || task?.phase === 'failed';
  async function act(action: TaskAction) {
    fail('');
    wait(true);
    try {
      await pairedTask(action);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <details className="paired-task" open={task ? true : undefined}>
      <summary>
        <Network size={15} /> Paired tasks
      </summary>
      {task ? (
        <>
          <strong>{target?.name ?? 'Paired computer'}</strong>
          <p role="status">
            <RuntimeText
              text={
                (paused
                  ? paused === 'interactive'
                    ? 'Offer paused until this desktop is idle.'
                    : paused === 'battery'
                      ? 'Offer paused by the battery limit.'
                      : 'Offer paused. Check machine limits in Settings.'
                  : task.message) +
                (task.phase === 'waiting' && task.expiresAt
                  ? ' Expires at ' + new Date(task.expiresAt).toLocaleTimeString()
                  : '')
              }
            />
          </p>
          <div className="row">
            {task.thread && (
              <button onClick={() => open(task.thread!)}>
                Open thread <ArrowUpRight size={14} />
              </button>
            )}
            <button
              disabled={pending || !online}
              onClick={() => act({ kind: finished ? 'dismiss' : 'stop', run: task.run })}
            >
              {finished ? 'Dismiss' : task.phase === 'waiting' ? 'Withdraw access' : 'Stop task'}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Allow one task from a trusted computer within 10 minutes. Both computers need the same clean Git
            revision.
          </p>
          <label>
            Accept from
            <Dropdown
              value={target?.id ?? ''}
              onChange={pick}
              aria-label="Accept from"
              options={[
                { value: '', disabled: true, label: 'Choose a computer' },
                ...state.machines.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          </label>
          <label>
            Run here with
            <Dropdown
              value={account}
              onChange={select}
              aria-label="Run here with"
              options={[
                { value: 'demo', label: 'Local demo' },
                ...state.accounts.filter((a) => a.connected && !a.mismatch).map(accountOption),
              ]}
            />
          </label>
          <small>
            {chosen
              ? 'The task uses your account in a separate Git worktree ' +
                (state.permission === 'auto' ? 'with auto approvals. ' : 'with approvals shown here. ')
              : 'The demo simulates a reply without using your account. '}
            Only the reply goes back to the sender.
          </small>
          <button
            className="gold"
            disabled={!online || !target || pending || (!chosen && account !== 'demo')}
            onClick={() =>
              target &&
              act({
                kind: 'allow',
                peer: target.id,
                provider: chosen?.provider ?? 'demo',
                accountId: chosen?.id,
              })
            }
          >
            Allow one task
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
