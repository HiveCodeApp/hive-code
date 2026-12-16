import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profileEnv, startProcess, type OwnedProcess } from './process.ts';
import { dict, ProviderError, type Dict, type ProviderName } from './types.ts';

export const claudeArgs = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--setting-sources',
  '',
  '--strict-mcp-config',
  '--settings',
  '{"disableAllHooks":true}',
  '--tools',
  '',
];
export const claudeInit = {
  type: 'control_request',
  request_id: 'hive-init',
  request: { subtype: 'initialize', hooks: null },
};

type Cli<T> = { send: (message: unknown) => void; done: (value: T) => void; fail: () => void };

// Runs one CLI in a disposable folder until the reader settles, then removes both. The reader sees
// parsed protocol messages only. Raw output, parse errors and diagnostics never reach the caller.
export async function ask<T>(
  provider: ProviderName,
  args: string[],
  overrides: NodeJS.ProcessEnv,
  signal: AbortSignal,
  start: typeof startProcess,
  errors: { cancelled: string; timeout: string; failed: string },
  first: unknown,
  read: (cli: Cli<T>) => (message: Dict) => void,
): Promise<T> {
  const cancelled = () => new ProviderError('cancelled', errors.cancelled, provider);
  if (signal.aborted) throw cancelled();
  const cwd = await mkdtemp(join(tmpdir(), 'hive-query-'));
  let proc: OwnedProcess | undefined;
  const limit = AbortSignal.timeout(15_000);
  const stop = AbortSignal.any([signal, limit]);
  let onStop: () => void = () => {};
  let settled = false;
  try {
    return await new Promise<T>((resolve, reject) => {
      function fail() {
        settled = true;
        reject(
          signal.aborted
            ? cancelled()
            : new ProviderError('protocol', limit.aborted ? errors.timeout : errors.failed, provider),
        );
      }
      onStop = fail;
      if (stop.aborted) return fail();
      stop.addEventListener('abort', onStop, { once: true });

      function send(message: unknown) {
        if (!settled && !proc?.send(message)) fail();
      }
      const onMessage = read({
        send,
        fail,
        done(value) {
          settled = true;
          resolve(value);
        },
      });
      function onLine(line: string) {
        if (settled) return;
        try {
          const message = dict(JSON.parse(line));
          if (message) onMessage(message);
        } catch {
          // Never pass raw protocol output or parse errors to the client.
          fail();
        }
      }
      try {
        proc = start(provider, args, { cwd, env: profileEnv(provider, overrides), onLine });
        void proc.exited.then(() => {
          if (!settled) fail();
        });
        send(first);
      } catch {
        fail();
      }
    });
  } finally {
    stop.removeEventListener('abort', onStop);
    try {
      await proc?.destroy();
    } finally {
      await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
