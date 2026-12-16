import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProvider, ProviderError } from '../packages/providers/src/index.ts';
import assert from 'node:assert/strict';
const cwd = mkdtempSync(join(tmpdir(), 'hive-controls-'));
try {
  for (const provider of ['claude', 'codex'] as const) {
    let message = '',
      steered = false,
      requested = false;
    let steer: ((prompt: string) => Promise<void>) | undefined;
    const timeout = AbortSignal.timeout(75000);
    await runProvider({
      provider,
      cwd,
      prompt:
        'Use the file edit tool once to create sample.txt with just HELLO. Do not use the shell or other tools. If denied, do not retry. Reply in one word.',
      signal: timeout,
      onSteer: (cb) => {
        steer = cb;
      },
      emit: (e) => {
        if (e.type === 'text') message += e.text;
      },
      approve: async () => {
        requested = true;
        if (steer && !steered) {
          await steer('New instruction: do not try to write again. Reply with the single word AMBER.');
          steered = true;
        }
        return false;
      },
    });
    console.log({ provider, requested, steered, reflected: message.includes('AMBER') });
    assert.ok(requested && steered && !existsSync(join(cwd, 'sample.txt')));
    const kill = new AbortController();
    let aborted = false;
    try {
      await runProvider({
        provider,
        cwd,
        prompt: 'Reply OK, without tools.',
        signal: AbortSignal.any([kill.signal, AbortSignal.timeout(30000)]),
        onSteer: () => {},
        emit: (e) => {
          if (e.type === 'session') kill.abort();
        },
        approve: async () => false,
      });
    } catch (e) {
      aborted = kill.signal.aborted && e instanceof ProviderError && e.kind === 'cancelled';
    }
    assert.ok(aborted);
    console.log(provider, 'abort confirmed');
  }
} catch {
  process.exitCode = 1;
  console.log('Live control test did not complete. Raw provider output omitted.');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
