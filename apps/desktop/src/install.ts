import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { once } from 'node:events';
import { discard } from './feed.ts';
import { readFileSync } from 'node:fs';
import type { UpdateWindow } from './updateWindow.ts';

export async function prepareInstall(options: {
  dir: string;
  digest: string;
  exe: string;
  parent: number;
  test?: boolean;
  runtime?: string;
  threadId?: string;
  window: UpdateWindow;
}) {
  const ps = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const helper = readFileSync(new URL('./updateHelper.cjs', import.meta.url), 'utf8');
  const proc = spawn(options.runtime ?? process.execPath, ['--input-type=commonjs', '-e', helper], {
    detached: true,
    windowsHide: true,
    stdio: ['pipe', 'pipe', options.test ? 'inherit' : 'ignore'],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      ELECTRON_NO_ASAR: '1',
      HIVE_PATCH_EXE: options.exe,
      HIVE_PATCH_PS: ps,
      HIVE_PATCH_HASH: options.digest,
      HIVE_PATCH_WINDOW: JSON.stringify(options.window),
      HIVE_RESTORE_THREAD: options.threadId ?? '',
      HIVE_PATCH_STAGE: options.dir,
      HIVE_PATCH_PID: String(options.parent),
      HIVE_PATCH_TEST: options.test ? 'yes' : 'no',
    },
  });
  const finished = new Promise<number | null>((resolve) => {
    proc.once('error', () => resolve(null));
    proc.once('close', resolve);
  });
  proc.stdin.on('error', () => {});
  const timer = setTimeout(() => proc.kill(), 50000);
  try {
    const result = await Promise.race([
      once(proc.stdout, 'data').then(([data]) => String(data).trim()),
      finished,
    ]);
    if (result !== 'staged') throw Error('Could not start update helper, exit ' + result);
  } catch (e) {
    proc.kill();
    await finished;
    await discard(options.dir);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  return {
    finished,
    async commit() {
      const ack = once(proc.stdout, 'data').then(([data]) => String(data).trim());
      const deadline = setTimeout(() => proc.kill(), 10000);
      try {
        proc.stdin.end('commit\n');
        if ((await Promise.race([ack, finished])) !== 'committed') throw Error('Update handoff failed');
      } finally {
        clearTimeout(deadline);
      }
    },
    async cancel() {
      if (!proc.stdin.writableEnded) proc.stdin.end('cancel\n');
      else proc.kill();
      const code = await finished;
      await discard(options.dir);
      return code;
    },
  };
}
