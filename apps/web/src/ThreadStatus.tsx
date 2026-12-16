import { useEffect, useState, ViewTransition, type ReactNode } from 'react';
import {
  ArrowUpRight,
  Play,
  FastForward,
  RefreshCw,
  Archive,
  CircleCheck,
  CirclePause,
  CircleHelp,
  Clock3,
  Cpu,
  Hourglass,
  LoaderCircle,
  Moon,
  RotateCcw,
  CircleAlert,
  UsersRound,
} from 'lucide-react';
import type { Command, Thread, Work } from '../../../packages/contracts/src/index.ts';
import { canSteerItem } from '../../../packages/contracts/src/coordination.ts';
import { needsHardwareCheck } from '../../../packages/contracts/src/compute.ts';

const states = {
  running: [LoaderCircle, 'Working', 'working'],
  failed: [RotateCcw, 'Failed · retry needed', 'failed'],
  interrupted: [RotateCcw, 'Interrupted · retry needed', 'failed'],
  blocked: [CircleAlert, 'Blocked', 'failed'],
  idle: [CircleCheck, 'Done', 'done'],
  approval: [CircleHelp, 'Needs approval', 'attention'],
  waiting: [UsersRound, 'Waiting for review', 'working'],
  queued: [Hourglass, 'Queued', 'working'],
  stopped: [CirclePause, 'Stopped', 'paused'],
  sleeping: [Moon, 'Sleeping', 'paused'],
  waitingForThread: [Hourglass, 'Waiting for another thread', 'paused'],
  schedulePaused: [CirclePause, 'Schedule paused', 'paused'],
  scheduled: [Clock3, 'Scheduled', 'paused'],
  retired: [Archive, 'Retired', 'paused'],
} as const;

export function statusLabel(thread: Pick<Thread, 'status' | 'waitFor'>) {
  return states[thread.waitFor ? 'waitingForThread' : thread.status][1];
}

export function Elapsed({ start, end }: { start: number; end?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end !== undefined) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  const seconds = Math.max(0, Math.floor(((end ?? now) - start) / 1000));
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  return (
    <time dateTime={`PT${seconds}S`}>
      {hours ? hours + ':' : ''}
      {pad(Math.floor(seconds / 60) % 60)}:{pad(seconds % 60)}
    </time>
  );
}

export function RemoteStatus({ waiting, compact }: { waiting?: true; compact: boolean }) {
  const [Icon, label, tone] = states.approval;
  return (
    <span className={'thread-status ' + tone} aria-hidden={!waiting} data-tip={waiting && label}>
      <Icon size={compact ? 14 : 16} aria-label={label} role="img" />
    </span>
  );
}

export function ThreadStatus({ thread }: { thread: Thread }) {
  const state = thread.retired
    ? 'retired'
    : thread.waitFor
      ? 'waitingForThread'
      : thread.status === 'idle' && thread.schedule
        ? thread.schedule.paused
          ? 'schedulePaused'
          : 'scheduled'
        : thread.status;
  const [Icon, label, tone] = states[thread.goalPaused ? 'approval' : state];
  const description =
    thread.preparing && thread.workingSwarm
      ? 'Working with agents'
      : thread.goalPaused
        ? 'Goal paused · Needs input'
        : thread.waitFor
          ? thread.reason || label
          : thread.reason
            ? label + ' · ' + thread.reason
            : label;
  if (thread.settled) {
    if (tone !== 'failed' && tone !== 'attention') return null;
    // Keep the failure indicator distinct from the adjacent restore arrow.
    const Signal = tone === 'failed' ? CircleAlert : Icon;
    return (
      <span className={'thread-status ' + tone} data-tip={description}>
        <Signal size={14} aria-label={description} role="img" />
      </span>
    );
  }
  return (
    <span className={'thread-status ' + tone} data-tip={description}>
      {state === 'waitingForThread' && <span aria-hidden>Waiting</span>}
      {state === 'queued' && <span aria-hidden>{thread.queue[0]?.priority ? 'Priority' : 'Queued'}</span>}
      {state === 'running' && thread.active && (
        <Elapsed key={thread.active.id} start={thread.active.startedAt} />
      )}
      <Icon size={16} aria-label={description} role="img" />
    </span>
  );
}

export function SteerButton({
  thread,
  item,
  disabled,
  send,
  explain,
}: {
  thread: Thread;
  item: Work;
  disabled: boolean;
  send: (command: Command) => void;
  explain: (reason: string) => void;
}) {
  if (thread.handoff || thread.retired || !canSteerItem(item)) return null;
  const { id, active, status, waitFor } = thread;
  let command: Command;
  let reason: string | undefined;
  if (status === 'sleeping' && waitFor && item.kind === 'chat') {
    command = { kind: 'steerWaiting', id, item: item.id, waitFor };
  } else if (active && (status === 'running' || status === 'approval')) {
    command = { kind: 'steerQueued', id, item: item.id, turn: active.id };
    if (!thread.canSteer)
      reason = 'The agent isn’t accepting live messages right now. This message stays queued.';
    else if (item.requireAsk && active.permission !== 'ask')
      reason = 'Switch this turn to Ask to steer this message.';
    else if (item.kind === 'chat' && item.compute && item.compute !== 'auto')
      reason = 'This message specifies hardware. Choose Auto to allow live steering of a regular message.';
    else if (item.kind === 'chat' && needsHardwareCheck(item, thread.lastCompute?.intent, item.displayIntent))
      reason = 'This message needs a separate hardware check. Hive will run it from the queue.';
  } else return null;
  const hint =
    reason ??
    (waitFor ? 'End the wait and run this message first' : 'Send this message to the current turn now');
  return (
    <button
      type="button"
      className="queue-steer"
      disabled={disabled}
      aria-disabled={reason ? true : undefined}
      aria-description={hint}
      data-tip={hint}
      onClick={() => (reason ? explain(reason) : send(command))}
    >
      Steer <ArrowUpRight size={14} aria-hidden />
    </button>
  );
}

function queueNotice(reason?: string) {
  const recovery = reason?.match(
    /^recovering from pressure: (\d+) of (\d+) clear samples over (\d+)s of (\d+)s$/,
  );
  if (recovery) {
    const [, samples, required, elapsed, duration] = recovery.map(Number);
    const remaining = duration - elapsed;
    return {
      detail:
        remaining > 0
          ? `Load is back to normal. Starting in about ${remaining}s.`
          : 'Load is back to normal. Waiting for a final check.',
      override: 'recovery' as const,
      progress: Math.min(samples / required, elapsed / duration, 1),
    };
  }
  const capacity = reason?.match(/^job limit reached: (\d+) of (\d+) running$/);
  const cpu = reason?.match(/^CPU pressure: (\d+)% busy/);
  if (capacity)
    return { detail: `${capacity[1]} of ${capacity[2]} slots in use. Hive will retry automatically.` };
  if (cpu)
    return {
      override: 'cpu' as const,
      detail: `CPU usage is at ${cpu[1]}%. Starting now may slow other work.`,
    };
  if (reason === 'Waiting for the shared project writer')
    return { detail: 'Another thread is editing the same folder. Hive will start when it finishes.' };
  return { detail: reason || 'Checking whether this turn can start…' };
}

export function QueueStatus({
  thread,
  resume,
  checkingAccounts,
  paused,
  disabled,
  start,
}: {
  thread?: Thread;
  resume?: { hardware: ReactNode; remove: ReactNode };
  checkingAccounts?: boolean;
  paused?: string;
  disabled: boolean;
  start: (item: string, override?: 'cpu' | 'recovery') => void;
}) {
  const first = thread?.status === 'queued' ? thread.queue[0] : undefined;
  const reason = first && (paused || (checkingAccounts ? 'Checking saved accounts…' : thread?.reason));
  // Keep just the displayed fields while the notification closes, never the queued prompt.
  const [last, setLast] = useState<{ id: string; at?: number; priority?: boolean; reason?: string }>();
  const id = first?.id;
  const at = first?.continuation ? undefined : first?.at;
  const priority = first?.priority;
  useEffect(() => {
    if (id) {
      setLast({ id, at, priority, reason });
      return;
    }
    const timer = window.setTimeout(() => setLast(undefined), 200);
    return () => window.clearTimeout(timer);
  }, [id, at, priority, reason]);
  const shown = id ? { id, at, priority, reason } : last;
  if (!shown) return null;
  const { detail, override, progress } = queueNotice(shown.reason);
  const Icon = override === 'cpu' ? Cpu : Clock3;
  const Action = override ? FastForward : shown.priority ? RefreshCw : Play;
  return (
    <div className="queue-collapse" hidden={!first} inert={!first || checkingAccounts}>
      {/* The wrapper fades and collapses on exit. Removing a captured child
          halfway through a sidebar move would end the document transition. */}
      <ViewTransition default={first ? 'thread-move' : 'none'}>
        <div className="queue-status" data-resuming={shown.at === undefined || undefined}>
          <div className="queue-clock" aria-hidden>
            <Icon size={18} />
            {progress !== undefined && (
              <svg className="queue-progress" viewBox="0 0 36 36">
                <circle
                  cx="18"
                  cy="18"
                  r="17"
                  pathLength="1"
                  strokeDasharray="1"
                  strokeDashoffset={1 - progress}
                />
              </svg>
            )}
          </div>
          <div className="queue-copy">
            <strong>
              {shown.at === undefined
                ? 'Resuming after update'
                : shown.priority
                  ? 'Queued with priority'
                  : 'Queued'}
              {shown.at !== undefined && <Elapsed key={shown.id} start={shown.at} />}
            </strong>
            <div role="status">{detail}</div>
          </div>
          <div className="queue-controls">
            {resume?.hardware}
            <button
              className={override || !shown.priority ? 'queue-start gold' : 'queue-start'}
              disabled={disabled}
              data-tip={
                override === 'cpu'
                  ? 'Start this message despite high CPU usage'
                  : override === 'recovery'
                    ? 'Skip the recovery wait for this message only'
                    : 'Check now and give this turn priority for the next available slot'
              }
              onClick={() => start(shown.id, override)}
            >
              <Action size={14} aria-hidden />
              {override ? 'Start anyway' : shown.priority ? 'Check again' : 'Start now'}
            </button>
            {resume?.remove}
          </div>
        </div>
      </ViewTransition>
    </div>
  );
}
