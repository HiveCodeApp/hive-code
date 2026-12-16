import { launch, type Launch } from './executable.ts';
import { join } from 'node:path';
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { redact } from './types.ts';

const TRACK_INTERVAL_MS = 3000;
const TERM_GRACE_MS = 2000;
const STDERR_TAIL_CHARS = 4000;
const MAX_LINE_CHARS = 64 * 1024 * 1024;

interface ProcStat {
  ppid: number;
  start: string;
}

function readStat(pid: number): ProcStat | undefined {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
    const ppid = Number(fields[1]);
    const start = fields[19];
    if (!Number.isInteger(ppid) || start === undefined) return undefined;
    return { ppid, start };
  } catch {
    return undefined;
  }
}

function snapshot(): Map<number, ProcStat> | undefined {
  let names: string[];
  try {
    names = readdirSync('/proc');
  } catch {
    return undefined;
  }
  const table = new Map<number, ProcStat>();
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    const stat = readStat(pid);
    if (stat) table.set(pid, stat);
  }
  return table;
}

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface OwnedProcess {
  readonly pid: number | undefined;
  /** Resolves when the direct child exits or fails to spawn. Never rejects. */
  readonly exited: Promise<ExitInfo & { spawnError?: Error }>;
  /** Writes one JSON line. Returns false when the pipe is closed. */
  send(message: unknown): boolean;
  endInput(): void;
  /** Redacted tail of stderr for diagnostics. */
  stderrTail(): string;
  /** Terminates the child and every descendant this adapter observed. Idempotent. */
  destroy(): Promise<void>;
}

export interface StartOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  onLine: (line: string) => void;
}

/**
 * Starts a provider CLI in its own process group and keeps a record of its descendants
 * (pid plus kernel start time, so a recycled pid is never signalled).
 */
export function startProcess(command: string, args: string[], options: StartOptions): OwnedProcess {
  return startResolvedProcess(launch(command, args, options.env), options);
}

export function startResolvedProcess(
  spec: Launch,
  options: Pick<StartOptions, 'cwd' | 'onLine'>,
): OwnedProcess {
  const child: ChildProcessWithoutNullStreams = spawn(spec.command, spec.args, {
    cwd: options.cwd,
    env: spec.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    shell: false,
    windowsHide: true,
  });

  const tracked = new Map<number, string>();
  let stderr = '';
  let closed = false;
  let destroying: Promise<void> | undefined;

  const track = (): void => {
    const rootPid = child.pid;
    if (rootPid === undefined) return;
    const table = snapshot();
    if (!table) return;
    const owned = new Set<number>();
    const rootStat = table.get(rootPid);
    if (rootStat && !tracked.has(rootPid)) tracked.set(rootPid, rootStat.start);
    for (const [pid, start] of tracked) {
      if (table.get(pid)?.start === start) owned.add(pid);
    }
    let grew = true;
    while (grew) {
      grew = false;
      for (const [pid, stat] of table) {
        if (!owned.has(pid) && owned.has(stat.ppid) && pid !== process.pid) {
          owned.add(pid);
          tracked.set(pid, stat.start);
          grew = true;
        }
      }
    }
  };

  const alive = (): number[] => {
    const pids: number[] = [];
    for (const [pid, start] of tracked) {
      if (readStat(pid)?.start === start) pids.push(pid);
    }
    return pids;
  };

  const signalAll = (signal: NodeJS.Signals): void => {
    if (process.platform === 'win32') {
      if (child.exitCode === null && child.signalCode === null && child.pid) child.kill(signal);
      return;
    }
    const rootPid = child.pid;
    if (rootPid !== undefined && (tracked.size === 0 || alive().includes(rootPid))) {
      try {
        process.kill(-rootPid, signal);
      } catch {
        // group already gone
      }
    }
    for (const pid of alive()) {
      try {
        process.kill(pid, signal);
      } catch {
        // already gone
      }
    }
  };

  const timer = setInterval(track, TRACK_INTERVAL_MS);
  timer.unref();
  track();

  const decoder = new StringDecoder('utf8');
  let buffer = '';
  child.stdout.on('data', (chunk: Buffer) => {
    buffer += decoder.write(chunk);
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) {
        try {
          options.onLine(line);
        } catch {
          // a handler fault must not break the reader
        }
      }
      index = buffer.indexOf('\n');
    }
    if (buffer.length > MAX_LINE_CHARS) buffer = '';
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARS);
  });
  child.stdin.on('error', () => {
    closed = true;
  });
  child.stdout.on('error', () => undefined);
  child.stderr.on('error', () => undefined);

  const exited = new Promise<ExitInfo & { spawnError?: Error }>((resolveExit) => {
    child.once('error', (error) => {
      closed = true;
      resolveExit({ code: null, signal: null, spawnError: error });
    });
    child.once('close', (code, signal) => {
      closed = true;
      resolveExit({ code, signal });
    });
  });

  return {
    pid: child.pid,
    exited,
    send(message: unknown): boolean {
      if (closed || child.stdin.destroyed || !child.stdin.writable) return false;
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`);
        return true;
      } catch {
        return false;
      }
    },
    endInput(): void {
      if (closed) return;
      closed = true;
      try {
        child.stdin.end();
      } catch {
        // already closed
      }
    },
    stderrTail(): string {
      // eslint-disable-next-line no-control-regex
      return redact(stderr.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')).trim();
    },
    destroy(): Promise<void> {
      destroying ??= (async () => {
        clearInterval(timer);
        if (
          process.platform === 'win32' &&
          child.pid &&
          child.exitCode === null &&
          child.signalCode === null
        ) {
          const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
          const pid = child.pid;
          await new Promise<void>((resolve) =>
            execFile(taskkill, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 2500 }, () =>
              resolve(),
            ),
          );
        }
        track();
        closed = true;
        try {
          child.stdin.destroy();
        } catch {
          // already closed
        }
        signalAll('SIGTERM');
        const deadline = Date.now() + TERM_GRACE_MS;
        while (Date.now() < deadline) {
          track();
          const rootGone = child.exitCode !== null || child.signalCode !== null;
          if (alive().length === 0 && (rootGone || child.pid === undefined)) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        track();
        signalAll('SIGKILL');
        child.stdout.destroy();
        child.stderr.destroy();
      })();
      return destroying;
    },
  };
}

/** Copy of the host environment without the named variables. Values are never read or logged. */
export function childEnv(remove: string[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (remove.includes(key.toUpperCase())) delete env[key];
  return env;
}

// Claude Code keeps some Console sign-ins in a second folder that belongs to the
// whole computer. Give every account its own, or two accounts would share one.
export function profileFolders(provider: 'codex' | 'claude', path: string): Record<string, string> {
  return provider === 'codex'
    ? { CODEX_HOME: path }
    : { CLAUDE_CONFIG_DIR: path, ANTHROPIC_CONFIG_DIR: join(path, 'anthropic') };
}

// Take profile paths exclusively from the host registry. Explicit-profile launches
// must never inherit another account, a nested session, or a billing override.
export function profileEnv(
  provider: 'codex' | 'claude',
  overrides?: NodeJS.ProcessEnv,
  projectPython?: string,
): NodeJS.ProcessEnv {
  const key = provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR';
  const remove = [
    'OPENAI_API_KEY',
    'CODEX_API_KEY',
    'CODEX_ACCESS_TOKEN',
    'OPENAI_ACCESS_TOKEN',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_PROFILE',
    'ANTHROPIC_CONFIG_DIR',
    'ANTHROPIC_FEDERATION_RULE_ID',
    'ANTHROPIC_IDENTITY_TOKEN',
    'ANTHROPIC_IDENTITY_TOKEN_FILE',
    'ANTHROPIC_SERVICE_ACCOUNT_ID',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR',
    'CLAUDE_CODE_OAUTH_REFRESH_TOKEN',
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_VERTEX',
    'CLAUDE_CODE_USE_FOUNDRY',
    'CLAUDECODE',
    'CLAUDE_CODE_ENTRYPOINT',
    'CODEX_THREAD_ID',
    'HIVE_PROJECT_PYTHON',
  ];
  if (overrides) {
    remove.push('CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'OPENAI_BASE_URL', 'ANTHROPIC_BASE_URL');
    if (!overrides[key]) throw Error('Missing isolated CLI profile');
  }
  const env = childEnv(remove);
  if (overrides) Object.assign(env, profileFolders(provider, overrides[key]!));
  if (projectPython) env.HIVE_PROJECT_PYTHON = projectPython;
  return env;
}
