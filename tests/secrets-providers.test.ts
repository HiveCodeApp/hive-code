import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { runClaude } from '../packages/providers/src/claude.ts';
import { runCodex } from '../packages/providers/src/codex.ts';
import type { startProcess } from '../packages/providers/src/process.ts';
import type { RunProviderInput } from '../packages/providers/src/types.ts';

// The adapters may let a CLI call Hive's two key tools without a second
// question. Everything else a CLI asks for keeps its usual answer.

const workspace = { root: process.cwd(), contains: () => true };
const keys = { url: 'http://127.0.0.1:9/mcp', token: 'fixture-token-that-must-stay-out-of-argv' };

type Reply = (message: unknown) => void;
type Launch = { args: string[]; env: NodeJS.ProcessEnv };
function stub(
  handle: (message: Record<string, any>, reply: Reply) => void,
  launched: (launch: Launch) => void = () => undefined,
): typeof startProcess {
  return (_command, args, { onLine, env }) => {
    launched({ args: [...args], env: env ?? {} });
    let exit: () => void;
    return {
      pid: undefined,
      exited: new Promise((resolve) => {
        exit = () => resolve({ code: 0, signal: null });
      }),
      endInput: () => exit(),
      stderrTail: () => '',
      async destroy() {},
      send(value) {
        queueMicrotask(() =>
          handle(value as Record<string, any>, (message) => onLine(JSON.stringify(message))),
        );
        return true;
      },
    };
  };
}

function turn(extra: Partial<RunProviderInput>) {
  const asked: string[] = [];
  const input: RunProviderInput = {
    provider: 'claude',
    permission: 'ask',
    cwd: workspace.root,
    prompt: 'fixture',
    signal: new AbortController().signal,
    onSteer() {},
    emit() {},
    async approve(text) {
      asked.push(text);
      return false;
    },
    ...extra,
  };
  return { input, asked };
}

async function claude(extra: Partial<RunProviderInput>, tools: Record<string, string>) {
  const { input, asked } = turn(extra);
  const results: Record<string, string> = {};
  let launch: Launch | undefined;
  let file: string | undefined;
  let config: any;
  const start = stub(
    ({ type, response }, reply) => {
      if (type === 'control_request')
        return reply({
          type: 'control_response',
          response: {
            request_id: 'hive-init',
            subtype: 'success',
            response: { current_permission_mode: 'manual' },
          },
        });
      if (type === 'control_response') {
        results[response.request_id] = response.response.behavior;
        if (Object.keys(results).length === Object.keys(tools).length)
          reply({ type: 'result', subtype: 'success' });
        return;
      }
      reply({
        type: 'assistant',
        parent_tool_use_id: 'nested',
        message: { content: [{ type: 'tool_use', id: 'nested', name: tools.nested }] },
      });
      for (const [id, tool_name] of Object.entries(tools))
        reply({
          type: 'control_request',
          request_id: id,
          request: { subtype: 'can_use_tool', tool_name, tool_use_id: id, input: { command: id } },
        });
    },
    (value) => {
      launch = value;
      const at = value.args.indexOf('--mcp-config');
      if (at < 0) return;
      file = value.args[at + 1];
      config = JSON.parse(readFileSync(file, 'utf8'));
      if (process.platform !== 'win32') {
        assert.equal(statSync(file).mode & 0o777, 0o600);
        assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
      }
    },
  );
  await runClaude({ ...input, provider: 'claude' }, workspace, start);
  return { results, asked, launch: launch!, file, config };
}

test('Claude may call the two key tools, and every other tool still asks', { timeout: 4000 }, async () => {
  const tools = {
    run: 'mcp__hive_keys__run_with_secrets',
    save: 'mcp__hive_keys__save_secrets_to_env_file',
    unknown: 'mcp__hive_keys__something_else',
    other: 'mcp__other__run_with_secrets',
    plain: 'run_with_secrets',
    nested: 'mcp__hive_keys__run_with_secrets',
  };
  const { results, asked, launch, file, config } = await claude({ keys }, tools);
  assert.deepEqual(results, {
    run: 'allow',
    save: 'allow',
    unknown: 'deny',
    other: 'deny',
    plain: 'deny',
    nested: 'deny',
  });
  assert.equal(asked.length, 3);
  assert.equal(config.mcpServers.hive_keys.url, keys.url);
  assert.equal(config.mcpServers.hive_keys.headers.Authorization, 'Bearer ' + keys.token);
  assert.ok(!JSON.stringify(launch).includes(keys.token));
  assert.ok(launch.args.includes('--strict-mcp-config'));
  // Nothing is left behind once the turn ends.
  assert.ok(file && !existsSync(dirname(file)));
});

test('Claude gets no key tools without an offer or in a read-only run', { timeout: 4000 }, async () => {
  const tools = { run: 'mcp__hive_keys__run_with_secrets' } as Record<string, string>;
  for (const extra of [{}, { keys, readOnly: true }]) {
    const { results, launch, file } = await claude(extra, tools);
    assert.deepEqual(results, { run: 'deny' });
    assert.equal(file, undefined);
    assert.ok(!launch.args.includes('--mcp-config'));
  }
});

async function codex(extra: Partial<RunProviderInput>) {
  const { input } = turn({ provider: 'codex', permission: 'auto', ...extra });
  const asks: Record<string, [string, Record<string, unknown>]> = {
    run: ['provider', { serverName: 'hive_keys', _meta: meta('run_with_secrets') }],
    unknown: ['provider', { serverName: 'hive_keys', _meta: meta('something_else') }],
    other: ['provider', { serverName: 'other', _meta: meta('run_with_secrets') }],
    question: ['provider', { serverName: 'hive_keys', _meta: null }],
    nested: ['child', { serverName: 'hive_keys', _meta: meta('run_with_secrets') }],
  };
  const results: Record<string, string> = {};
  let config: any;
  let launch: Launch | undefined;
  const start = stub(
    ({ method, id, params, result }, reply) => {
      if (method === undefined) {
        results[id] = result?.action ?? 'error';
        if (Object.keys(results).length === Object.keys(asks).length)
          reply({
            method: 'turn/completed',
            params: { threadId: 'provider', turn: { id: 'provider-turn', status: 'completed' } },
          });
        return;
      }
      if (method === 'initialized') return;
      if (method === 'thread/start') {
        config = params.config;
        return reply({
          id,
          result: {
            thread: { id: 'provider' },
            sandbox: { type: input.readOnly ? 'readOnly' : 'workspaceWrite' },
            approvalPolicy: params.approvalPolicy,
            approvalsReviewer: params.approvalsReviewer,
          },
        });
      }
      if (method === 'turn/start') {
        reply({ id, result: { turn: { id: 'provider-turn' } } });
        for (const [key, [threadId, body]] of Object.entries(asks))
          reply({ id: key, method: 'mcpServer/elicitation/request', params: { threadId, ...body } });
        return;
      }
      reply({ id, result: {} });
    },
    (value) => (launch = value),
  );
  await runCodex({ ...input, provider: 'codex' }, workspace, start);
  return { results, config, launch: launch! };
}
const meta = (tool_name: string) => ({ codex_approval_kind: 'mcp_tool_call', tool_name });

test('Codex gets the tools over stdin and accepts only their calls', { timeout: 4000 }, async () => {
  const { results, config, launch } = await codex({ keys });
  assert.deepEqual(results, {
    run: 'accept',
    unknown: 'decline',
    other: 'decline',
    question: 'decline',
    nested: 'decline',
  });
  const server = config['mcp_servers.hive_keys'];
  assert.equal(server.url, keys.url);
  assert.deepEqual(server.enabled_tools, ['run_with_secrets', 'save_secrets_to_env_file']);
  assert.ok(server.tool_timeout_sec >= 86400);
  assert.ok(!JSON.stringify(launch).includes(keys.token));
});

test('Codex gets no key tools without an offer or in a read-only run', { timeout: 4000 }, async () => {
  for (const extra of [{}, { keys, readOnly: true, permission: 'ask' as const }]) {
    const { results, config } = await codex(extra);
    assert.ok(Object.values(results).every((action) => action === 'decline'));
    assert.ok(!JSON.stringify(config ?? {}).includes('hive_keys'));
  }
});
