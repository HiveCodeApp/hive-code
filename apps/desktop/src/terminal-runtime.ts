import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import type { ConsoleCommand } from '../../../packages/contracts/src/console-command.ts';

/** The owner's environment, without Hive's own settings and ambient tokens. */
export function shellEnvironment(source: NodeJS.ProcessEnv = process.env) {
  const env = { ...source };
  for (const key of Object.keys(env)) {
    if (
      /^(?:HIVE_|ELECTRON_|OPENAI_|ANTHROPIC_|CODEX_|CLAUDE|GH_TOKEN$|GITHUB_TOKEN$|NODE_OPTIONS$)/i.test(key)
    )
      delete env[key];
  }
  return env;
}

export function projectShell(cwd: string, source: NodeJS.ProcessEnv = process.env): ConsoleCommand {
  return {
    title: 'PowerShell · Project folder',
    command: win32.join(
      source.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    ),
    args: ['-NoLogo', '-NoProfile'],
    cwd,
    env: shellEnvironment(source),
  };
}

// Workers and native modules need real paths. Read only bundled files, never
// reuse a previous extraction, and remove them after the helper releases its DLL.
export function unpack(source: string, dest: string) {
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, name.name),
      to = join(dest, name.name);
    if (name.isDirectory()) unpack(from, to);
    else if (name.isFile()) writeFileSync(to, readFileSync(from), { flag: 'wx' });
    else throw Error('Unexpected terminal runtime file');
  }
}

export type ConsoleInput =
  | { kind: 'input'; value: string }
  | { kind: 'resize'; cols: number; rows: number }
  | { kind: 'ack'; chars: number };
export function input(kind: unknown, a: unknown, b?: unknown): ConsoleInput | undefined {
  if (kind === 'input' && typeof a === 'string' && a.length > 0 && a.length <= 128 * 1024)
    return { kind, value: a };
  if (typeof a !== 'number' || !Number.isInteger(a) || a < 1) return;
  if (kind === 'ack' && a <= 1024 * 1024) return { kind, chars: a };
  if (kind === 'resize' && a <= 1000 && typeof b === 'number' && Number.isInteger(b) && b > 0 && b <= 500)
    return { kind, cols: a, rows: b };
}
export function runConsole(
  folder: string,
  root: string,
  spec: ConsoleCommand,
  cols: number,
  rows: number,
  output: (data: string) => void,
) {
  const dir = mkdtempSync(join(root, 'hive-console-'));
  const clean = () => rm(dir, { recursive: true, force: true, maxRetries: 4 }).catch(() => {});
  try {
    unpack(join(folder, 'console-runtime'), dir);
    const child = spawn(process.execPath, [join(dir, 'host.cjs')], {
      cwd: dir,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: {
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        ELECTRON_RUN_AS_NODE: '1',
        ELECTRON_NO_ASAR: '1',
      },
    });
    const send = (message: unknown) => {
      if (child.connected) child.send(message as object, () => {});
    };
    let started = false;
    const timer = setTimeout(() => child.kill(), 15000);
    child.on('message', (m: { kind: string; value: string }) => {
      if (m.kind === 'started') {
        started = true;
        clearTimeout(timer);
      }
      if (m.kind === 'data') output(m.value);
    });
    child.on('error', () => {
      /* close settles startup failures */
    });
    const exit = new Promise<boolean>((resolve) =>
      child.once('close', (code) => {
        clearTimeout(timer);
        void clean().then(() => resolve(started && code === 0));
      }),
    );
    send({ kind: 'start', spec, cols, rows });
    return {
      exit,
      send: (message: ConsoleInput) => send(message),
      async stop() {
        send({ kind: 'stop' });
        const force = setTimeout(() => child.kill(), 4500);
        await exit;
        clearTimeout(force);
      },
    };
  } catch {
    void clean();
    throw Error('Could not prepare terminal');
  }
}
