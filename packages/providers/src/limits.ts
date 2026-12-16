import { identity } from './accounts.ts';
import { ask, claudeArgs, claudeInit } from './cli-query.ts';
import { startProcess } from './process.ts';
import { dict, str } from './types.ts';
import { claudeUsageWindows, codexWindows } from './usage.ts';

// Check the identity in the same process that reads the limits. Neither CLI receives a prompt.
const errors = {
  cancelled: 'Limit refresh cancelled.',
  timeout: 'Limit refresh timed out.',
};

export function readCodexLimits(
  overrides: NodeJS.ProcessEnv,
  expectedEmail: string,
  signal: AbortSignal,
  start = startProcess,
) {
  return ask<ReturnType<typeof codexWindows>>(
    'codex',
    ['app-server'],
    overrides,
    signal,
    start,
    { ...errors, failed: 'Could not read ChatGPT limits.' },
    {
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'hive', title: 'Hive', version: '0.1.0' } },
    },
    ({ send, done, fail }) => {
      let expected = 1;
      return (message) => {
        if (message.id !== expected || message.method !== undefined) return;
        const result = dict(message.result);
        if (!result || message.error) return fail();
        if (expected === 1) {
          expected = 2;
          send({ method: 'initialized' });
          send({ id: expected, method: 'account/read', params: { refreshToken: false } });
        } else if (expected === 2) {
          const account = identity('codex', result.account, overrides.CODEX_HOME!);
          if (!account || account.email.toLowerCase() !== expectedEmail.toLowerCase()) return fail();
          expected = 3;
          send({ id: expected, method: 'account/rateLimits/read' });
        } else {
          const windows = codexWindows(result);
          if (!windows.length) return fail();
          done(windows);
        }
      };
    },
  );
}

export function readClaudeLimits(
  overrides: NodeJS.ProcessEnv,
  expectedEmail: string,
  signal: AbortSignal,
  start = startProcess,
) {
  return ask<ReturnType<typeof claudeUsageWindows>>(
    'claude',
    [...claudeArgs, '--no-session-persistence'],
    overrides,
    signal,
    start,
    { ...errors, failed: 'Could not read Claude limits.' },
    claudeInit,
    ({ send, done, fail }) => {
      let expected = claudeInit.request_id;
      return (message) => {
        const reply = dict(message.response);
        if (message.type !== 'control_response' || reply?.request_id !== expected) return;
        const result = dict(reply.response);
        if (reply.subtype !== 'success' || !result) return fail();
        if (expected === claudeInit.request_id) {
          const account = dict(result.account);
          if (account?.apiProvider != null && account.apiProvider !== 'firstParty') return fail();
          if (str(account?.email)?.trim().toLowerCase() !== expectedEmail.toLowerCase()) return fail();
          expected = 'hive-usage';
          return send({
            type: 'control_request',
            request_id: expected,
            request: { subtype: 'get_usage', skip_behaviors: true },
          });
        }
        const windows = claudeUsageWindows(result.rate_limits);
        if (!windows.length) return fail();
        done(windows);
      };
    },
  );
}
