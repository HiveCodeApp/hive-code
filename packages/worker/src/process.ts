// Managed process trees. Each job runs as the leader of its own process group so the
// whole tree, tool children included, can be stopped without touching anything else.
//
// Safety rules:
//   - Only a group this module created is ever signalled, and only by its own id.
//   - Once a group is confirmed empty it is never signalled again, so a recycled id
//     cannot be hit later.
//   - Stopping is graceful first (SIGTERM), forced (SIGKILL) only after a grace period.
//   - The outcome says what was confirmed. `groupGone: false` means survivors may exist.

import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

export interface ManagedOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Defaults to 'ignore'. Pipes are the caller's to drain and close. */
  stdio?: StdioOptions;
  /** Time between SIGTERM and SIGKILL. Default 3000 ms. */
  graceMs?: number;
  /** Time to wait for the group to disappear after SIGKILL. Default 2000 ms. */
  killWaitMs?: number;
  /** Cancel automatically after this long. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Leave descendants running when the leader exits on its own. Default false. */
  keepOrphans?: boolean;
}

export interface ManagedOutcome {
  pid: number | null;
  code: number | null;
  signal: string | null;
  cancelled: boolean;
  reason: string | null;
  timedOut: boolean;
  /** SIGKILL was needed. */
  escalated: boolean;
  /** Descendants outlived the leader and were stopped. */
  orphansSwept: boolean;
  /** Confirmed that no process remains in the group. False means unconfirmed, not "still running". */
  groupGone: boolean;
  containment: 'process-group' | 'single-process';
  durationMs: number;
  /** Spawn failure, if any. */
  error: string | null;
}

export interface ManagedProcess {
  readonly pid: number | null;
  readonly child: ChildProcess;
  readonly done: Promise<ManagedOutcome>;
  /** Stop the whole tree. Idempotent. Resolves with the same outcome as `done`. */
  cancel(reason?: string): Promise<ManagedOutcome>;
}

const POLL_MS = 25;

type Probe = 'alive' | 'gone' | 'denied';

export function spawnManaged(
  command: string,
  args: readonly string[] = [],
  options: ManagedOptions = {},
): ManagedProcess {
  const posix = process.platform !== 'win32';
  const graceMs = options.graceMs ?? 3000;
  const killWaitMs = options.killWaitMs ?? 2000;
  const startedAt = Date.now();

  const child = spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    stdio: options.stdio ?? 'ignore',
    detached: posix, // new session and process group, led by the child
    shell: false,
    windowsHide: true,
  });

  // Never signal group 0 or 1, and never a negative or missing id.
  const pgid = posix && typeof child.pid === 'number' && child.pid > 1 ? child.pid : null;

  let leaderExit: { code: number | null; signal: string | null } | null = null;
  let groupConfirmedGone = false;
  let stopping = false;
  let stopAt = 0;
  let killAt = 0;
  let escalated = false;
  let orphansSwept = false;
  let cancelReason: string | null = null;
  let timedOut = false;
  let spawnError: string | null = null;
  let settled = false;
  let pollTimer: NodeJS.Timeout | null = null;
  let timeoutTimer: NodeJS.Timeout | null = null;
  let resolveDone!: (outcome: ManagedOutcome) => void;
  const done = new Promise<ManagedOutcome>((resolve) => {
    resolveDone = resolve;
  });

  function signalGroup(sig: NodeJS.Signals | 0): Probe {
    if (pgid === null) {
      // Windows, or spawn failed: only the direct child can be reached.
      if (leaderExit !== null || typeof child.pid !== 'number') return 'gone';
      if (sig !== 0) child.kill(sig);
      return 'alive';
    }
    if (groupConfirmedGone) return 'gone';
    try {
      process.kill(-pgid, sig);
      return 'alive';
    } catch (error) {
      if ((error as { code?: string }).code === 'ESRCH') {
        groupConfirmedGone = true;
        return 'gone';
      }
      return 'denied'; // exists but is not ours to signal: leave it alone
    }
  }

  function finish(): void {
    if (settled) return;
    settled = true;
    if (pollTimer) clearTimeout(pollTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    options.signal?.removeEventListener('abort', onAbort);
    resolveDone({
      pid: child.pid ?? null,
      code: leaderExit?.code ?? null,
      signal: leaderExit?.signal ?? null,
      cancelled: cancelReason !== null,
      reason: cancelReason,
      timedOut,
      escalated,
      orphansSwept,
      groupGone: pgid === null ? leaderExit !== null || spawnError !== null : groupConfirmedGone,
      containment: pgid === null ? 'single-process' : 'process-group',
      durationMs: Date.now() - startedAt,
      error: spawnError,
    });
  }

  function tick(): void {
    pollTimer = null;
    if (settled) return;
    const state = signalGroup(0);
    if (leaderExit !== null && state === 'gone') return finish();
    const now = Date.now();
    if (!escalated && now - stopAt >= graceMs) {
      escalated = true;
      killAt = now;
      signalGroup('SIGKILL');
    } else if (escalated && now - killAt >= killWaitMs) {
      // Exited members that nobody has reaped yet still answer signal 0. If procfs
      // shows only such zombies, the group holds no running process.
      if (pgid !== null && state === 'alive' && groupUsage(pgid)?.pids.length === 0)
        groupConfirmedGone = true;
      return finish(); // otherwise unconfirmed: reported as groupGone false
    }
    pollTimer = setTimeout(tick, POLL_MS);
  }

  function beginStop(): void {
    if (stopping || settled) return;
    stopping = true;
    stopAt = Date.now();
    signalGroup('SIGTERM');
    pollTimer = setTimeout(tick, POLL_MS);
  }

  function cancel(reason = 'cancelled'): Promise<ManagedOutcome> {
    if (!settled && cancelReason === null && leaderExit === null) cancelReason = reason;
    beginStop();
    return done;
  }

  function onAbort(): void {
    void cancel('aborted');
  }

  child.once('error', (error) => {
    if (typeof child.pid !== 'number') {
      spawnError = error.message;
      finish();
    }
  });

  child.once('exit', (code, signal) => {
    leaderExit = { code, signal };
    if (stopping) return; // the poll loop finishes the job
    const state = signalGroup(0);
    if (state === 'gone' || options.keepOrphans) return finish();
    orphansSwept = state === 'alive';
    beginStop();
  });

  if (options.timeoutMs !== undefined) {
    timeoutTimer = setTimeout(() => {
      timedOut = true;
      void cancel('timeout');
    }, options.timeoutMs);
  }
  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }

  return { pid: child.pid ?? null, child, done, cancel };
}

/** Tracks running managed processes so a host can stop all of its own work on shutdown. */
export class ManagedSet {
  private readonly active = new Set<ManagedProcess>();

  get size(): number {
    return this.active.size;
  }

  spawn(command: string, args: readonly string[] = [], options: ManagedOptions = {}): ManagedProcess {
    const managed = spawnManaged(command, args, options);
    this.active.add(managed);
    void managed.done.then(() => this.active.delete(managed));
    return managed;
  }

  cancelAll(reason = 'shutdown'): Promise<ManagedOutcome[]> {
    return Promise.all([...this.active].map((managed) => managed.cancel(reason)));
  }
}

export interface GroupUsage {
  pids: number[];
  /** Resident memory, assuming 4 KiB pages. Approximate on hosts with another page size. */
  rssBytesApprox: number;
}

/**
 * Members of a process group and their resident memory, from Linux procfs.
 * Returns null where procfs is unavailable. Reads one small file per process on the
 * host, so use it for reports and periodic accounting, not per scheduler tick.
 */
export function groupUsage(pgid: number): GroupUsage | null {
  if (process.platform !== 'linux') return null;
  let entries: string[];
  try {
    entries = readdirSync('/proc');
  } catch {
    return null;
  }
  const pids: number[] = [];
  let pages = 0;
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    let stat: string;
    try {
      stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
    } catch {
      continue; // exited while we were looking
    }
    // The command name may contain spaces and parentheses: fields start after the last ')'.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (Number(fields[2]) !== pgid || fields[0] === 'Z') continue;
    pids.push(Number(entry));
    pages += Number(fields[21]) || 0;
  }
  return { pids, rssBytesApprox: pages * 4096 };
}
