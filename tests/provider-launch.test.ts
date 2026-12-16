import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runClaude } from '../packages/providers/src/claude.ts';
import { runCodex } from '../packages/providers/src/codex.ts';
import type { startProcess } from '../packages/providers/src/process.ts';
import { dict, type RunProviderInput } from '../packages/providers/src/types.ts';
import { openWorkspace } from '../packages/providers/src/workspace.ts';

const prompt = 'Only send this after the hardware check';

function fakeCli(events: unknown[]): typeof startProcess {
  return (_command, args, { onLine }) => {
    const reply = (value: unknown) => onLine(JSON.stringify(value));
    if (args.some((arg) => arg.includes(prompt))) events.push('prompt in argv');
    let exit: () => void;
    return {
      pid: undefined,
      exited: new Promise((resolve) => {
        exit = () => resolve({ code: 0, signal: null });
      }),
      endInput: () => exit(),
      stderrTail: () => '',
      async destroy() {
        events.push('destroy');
        exit();
      },
      send(value) {
        const { id, method, params, type, request_id, message } = dict(value)!;
        // Record writes synchronously so a check after send cannot pass by racing the reply.
        if (method === 'turn/start') events.push(dict(params)?.input);
        else if (type === 'user') events.push(dict(message)?.content);
        else if (JSON.stringify(value).includes(prompt)) events.push('prompt during setup');

        queueMicrotask(() => {
          if (method === 'initialize' || method === 'account/rateLimits/read') reply({ id, result: {} });
          if (method === 'thread/start') {
            reply({
              id,
              result: {
                thread: { id: 'main' },
                sandbox: { type: 'readOnly' },
                approvalPolicy: 'untrusted',
                approvalsReviewer: 'user',
              },
            });
            events.push('ready');
          }
          if (request_id === 'hive-init') {
            reply({
              type: 'control_response',
              response: { request_id, subtype: 'success', response: { current_permission_mode: 'manual' } },
            });
            events.push('ready');
          }
          if (method === 'turn/start') {
            reply({ id, result: { turn: { id: 'turn' } } });
            reply({
              method: 'turn/completed',
              params: { threadId: 'main', turn: { id: 'turn', status: 'completed' } },
            });
          }
          if (type === 'user') reply({ type: 'result', subtype: 'success' });
        });
        return true;
      },
    };
  };
}

for (const provider of ['codex', 'claude'] as const) {
  for (const allowed of [false, true]) {
    const action = allowed ? 'sends the first prompt' : 'withholds the first prompt';
    test(`${provider} ${action} after rechecking hardware at startup`, { timeout: 4000 }, async (t) => {
      // The fake CLI exits immediately. Don't keep the test process alive for Claude's exit grace timer.
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const cwd = mkdtempSync(join(tmpdir(), 'hive-provider-launch-'));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      const workspace = openWorkspace(cwd, provider);
      const events: unknown[] = [];
      const input: RunProviderInput = {
        provider,
        cwd,
        prompt,
        profileEnv: { CODEX_HOME: join(cwd, 'codex'), CLAUDE_CONFIG_DIR: join(cwd, 'claude') },
        signal: t.signal,
        onSteer() {},
        emit() {},
        approve: async () => false,
        confirmHardware() {
          events.push('check');
          if (!allowed) throw Error('Hardware capacity changed before launch');
        },
      };
      const start = fakeCli(events);
      const run =
        provider === 'codex' ? runCodex(input, workspace, start) : runClaude(input, workspace, start, false);
      if (allowed) {
        await run;
        assert.deepEqual(events, ['ready', 'check', [{ type: 'text', text: prompt }], 'destroy']);
      } else {
        await assert.rejects(run, { name: 'ProviderError', provider, message: /Hardware capacity changed/ });
        assert.deepEqual(events, ['ready', 'check', 'destroy']);
      }
    });
  }
}
