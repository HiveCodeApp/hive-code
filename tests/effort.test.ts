import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Profiles } from '../apps/server/src/profiles.ts';
import { runClaude } from '../packages/providers/src/claude.ts';
import { runCodex } from '../packages/providers/src/codex.ts';
import { discoverEffort, discoverModels } from '../packages/providers/src/models.ts';
import type { startProcess } from '../packages/providers/src/process.ts';
import type { ProviderEvent, RunProviderInput } from '../packages/providers/src/types.ts';

type Reply = (message: unknown) => void;
// A CLI that answers each message it is sent. Records the arguments, messages and cleanup.
function cli(handle: (message: Record<string, any>, reply: Reply) => void) {
  const sent: Record<string, any>[] = [];
  let args: string[] = [];
  let directory = '';
  let destroyed = 0;
  const start: typeof startProcess = (_name, argv, { cwd, onLine }) => {
    args = argv;
    directory = cwd;
    let exit: () => void;
    return {
      pid: undefined,
      exited: new Promise((resolve) => {
        exit = () => resolve({ code: 0, signal: null });
      }),
      endInput: () => exit(),
      stderrTail: () => 'sensitive diagnostics',
      async destroy() {
        destroyed++;
      },
      send(value) {
        const message = JSON.parse(JSON.stringify(value));
        sent.push(message);
        queueMicrotask(() => handle(message, (answer) => onLine(JSON.stringify(answer))));
        return true;
      },
    };
  };
  return {
    start,
    sent,
    get args() {
      return args;
    },
    cleaned() {
      assert.equal(destroyed, 1);
      assert.ok(directory);
      assert.equal(existsSync(directory), false);
    },
  };
}
const control = (request_id: string, response: unknown, subtype = 'success') => ({
  type: 'control_response',
  response: { request_id, subtype, response },
});
// Claude's CLI, answering initialization and the settings request.
const claude = (applied: unknown, subtype = 'success') =>
  cli(({ request_id, request }, reply) => {
    if (request?.subtype === 'initialize') reply(control(request_id, { account: 'private', models: [] }));
    if (request?.subtype === 'get_settings')
      reply(control(request_id, { effective: { private: true }, applied }, subtype));
  });
const home = { CLAUDE_CONFIG_DIR: join(tmpdir(), 'example-claude-home') };
const live = () => new AbortController().signal;

test('the catalogue carries the model an alias runs and the level a Codex model starts at', async () => {
  const anthropic = cli(({ request_id }, reply) =>
    reply(
      control(request_id, {
        models: [
          { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-opus-5-5' },
          { value: 'fable', displayName: 'Fable 5.2', resolvedModel: 'claude-fable-5-2' },
          // Nothing to add when the id is already the model, or the target is not an id.
          { value: 'claude-fable-5-1', displayName: 'Fable 5.1', resolvedModel: 'claude-fable-5-1' },
          { value: 'sonnet', displayName: 'Sonnet 5.5', resolvedModel: '--flag' },
          { value: 'haiku', displayName: 'Haiku 5.5', resolvedModel: 7, defaultReasoningEffort: 'low' },
        ],
      }),
    ),
  );
  assert.deepEqual(await discoverModels('claude', home, live(), anthropic.start), [
    { id: '', name: 'Default (recommended)', recommended: true, resolved: 'claude-opus-5-5' },
    { id: 'fable', name: 'Fable 5.2', recommended: false, resolved: 'claude-fable-5-2' },
    { id: 'claude-fable-5-1', name: 'Fable 5.1', recommended: false },
    { id: 'sonnet', name: 'Sonnet 5.5', recommended: false },
    { id: 'haiku', name: 'Haiku 5.5', recommended: false },
  ]);
  anthropic.cleaned();

  const openai = cli(({ id, method }, reply) => {
    if (method === 'initialize') return reply({ id, result: {} });
    if (method !== 'model/list') return;
    reply({
      id,
      result: {
        data: [
          { model: 'gpt-6.3-astra', displayName: 'GPT-6.3-Astra', defaultReasoningEffort: 'xhigh' },
          { model: 'gpt-6.2-sol', defaultReasoningEffort: 'Very High!', resolvedModel: 'other' },
          { model: 'gpt-6-luna', defaultReasoningEffort: null },
        ],
      },
    });
  });
  const models = await discoverModels(
    'codex',
    { CODEX_HOME: join(tmpdir(), 'example-codex-home') },
    live(),
    openai.start,
  );
  assert.deepEqual(models, [
    { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', recommended: false, effort: 'xhigh' },
    { id: 'gpt-6.2-sol', name: 'gpt-6.2-sol', recommended: false },
    { id: 'gpt-6-luna', name: 'gpt-6-luna', recommended: false },
  ]);
});

test('a Claude profile says which level a model starts at without a prompt or a leak', async () => {
  const picked = claude({ model: 'claude-fable-5-2', effort: 'xhigh', apiProvider: 'private' });
  assert.equal(await discoverEffort(home, live(), 'fable', picked.start), 'xhigh');
  assert.deepEqual(picked.args.slice(-2), ['--model', 'fable']);
  assert.deepEqual(
    picked.sent.map((m) => [m.type, m.request.subtype]),
    [
      ['control_request', 'initialize'],
      ['control_request', 'get_settings'],
    ],
  );
  picked.cleaned();

  // The profile's default model, a model with no levels and an answer that is not a level.
  const standard = claude({ model: 'claude-opus-5-5', effort: 'medium' });
  assert.equal(await discoverEffort(home, live(), undefined, standard.start), 'medium');
  assert.ok(!standard.args.includes('--model'));
  for (const applied of [{ model: 'claude-haiku-4-5', effort: null }, { effort: 'Extra High' }, null]) {
    const none = claude(applied);
    assert.equal(await discoverEffort(home, live(), 'haiku', none.start), undefined);
    none.cleaned();
  }

  const refused = claude({ effort: 'high' }, 'error');
  await assert.rejects(discoverEffort(home, live(), 'fable', refused.start), {
    message: 'Could not read the reasoning level from the CLI.',
  });
  refused.cleaned();

  // A model id becomes a command argument. Nothing flag-shaped starts a CLI.
  const never = claude({ effort: 'high' });
  await assert.rejects(discoverEffort(home, live(), '--dangerous', never.start), {
    message: /Invalid model/,
  });
  assert.equal(never.sent.length, 0);

  const stopped = new AbortController();
  const silent = cli(() => stopped.abort());
  await assert.rejects(discoverEffort(home, stopped.signal, 'fable', silent.start), { name: 'AbortError' });
  silent.cleaned();
});

const workspace = { root: process.cwd(), contains: () => true };
function turn(provider: 'claude' | 'codex') {
  const events: ProviderEvent[] = [];
  const input: RunProviderInput = {
    provider,
    permission: 'ask',
    cwd: workspace.root,
    prompt: 'fixture',
    signal: new AbortController().signal,
    onSteer() {},
    emit: (event) => void events.push(event),
    approve: async () => false,
  };
  return { events, input };
}

test('a Codex turn reports the level its thread runs at, and nothing for the model default', async () => {
  const run = async (reasoningEffort: unknown) => {
    const { events, input } = turn('codex');
    const codex = cli(({ method, id, params }, reply) => {
      if (method === 'initialized') return;
      if (method === 'thread/start')
        return reply({
          id,
          result: {
            thread: { id: 'main' },
            model: 'gpt-6.3-astra',
            reasoningEffort,
            approvalPolicy: params.approvalPolicy,
            approvalsReviewer: params.approvalsReviewer,
            sandbox: { type: 'readOnly' },
          },
        });
      if (method !== 'turn/start') return reply({ id, result: {} });
      // Hive reports the level. It never asks Codex for one.
      assert.equal(params.effort, undefined);
      reply({ id, result: { turn: { id: 'turn' } } });
      reply({
        method: 'turn/completed',
        params: { threadId: 'main', turn: { id: 'turn', status: 'completed' } },
      });
    });
    await runCodex(input, workspace, codex.start);
    return events.filter((e) => e.type === 'session');
  };
  assert.deepEqual(await run('xhigh'), [{ type: 'session', text: 'main', effort: 'xhigh' }]);
  assert.deepEqual(await run(null), [{ type: 'session', text: 'main' }]);
  assert.deepEqual(await run('--not a level'), [{ type: 'session', text: 'main' }]);
});

test('a Claude turn reports the level the CLI applied, and still runs when the CLI will not say', async () => {
  const run = async (settings: 'answers' | 'declines' | 'silent') => {
    const { events, input } = turn('claude');
    const anthropic = cli(({ type, request_id, request }, reply) => {
      if (request?.subtype === 'initialize')
        return reply(control(request_id, { current_permission_mode: 'manual' }));
      if (request?.subtype === 'get_settings') {
        if (settings === 'answers') reply(control(request_id, { applied: { effort: 'xhigh' } }));
        if (settings === 'declines') reply(control(request_id, undefined, 'error'));
        return;
      }
      if (type !== 'user') return;
      reply({
        type: 'system',
        subtype: 'init',
        session_id: 's1',
        model: 'claude-fable-5-2',
        permissionMode: 'manual',
      });
      reply({
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id: 'm1', model: 'claude-fable-5-2', content: [{ type: 'text', text: 'Done' }] },
      });
      reply({ type: 'result', subtype: 'success', result: 'Done' });
    });
    await runClaude(input, workspace, anthropic.start, false);
    // The request for the level goes out before the prompt, so the answer is usually first back.
    assert.deepEqual(
      anthropic.sent.map((m) => m.request?.subtype ?? m.type),
      ['initialize', 'get_settings', 'user'],
    );
    return events.filter((e) => e.type === 'session' || e.type === 'text');
  };
  assert.deepEqual(await run('answers'), [
    { type: 'session', text: 's1', effort: 'xhigh' },
    { type: 'text', text: 'Done', model: 'claude-fable-5-2', effort: 'xhigh', newBlock: false },
  ]);
  for (const mode of ['declines', 'silent'] as const)
    assert.deepEqual(await run(mode), [
      { type: 'session', text: 's1' },
      { type: 'text', text: 'Done', model: 'claude-fable-5-2', newBlock: false },
    ]);
});

test('the accounts service answers the starting level per model and asks each CLI once', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-effort-test-'));
  const asked: string[] = [];
  let catalogues = 0;
  let failing = false;
  const profiles = new Profiles(
    root,
    ['codex', 'claude'],
    () => {},
    new AbortController().signal,
    undefined,
    {
      inspect: async () => ({ email: 'owner@example.invalid', plan: 'Team' }),
      models: async () => {
        catalogues++;
        return [
          { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', recommended: true, effort: 'medium' },
          { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', recommended: false, effort: 'low' },
          { id: 'gpt-6-luna', name: 'GPT-6-Luna', recommended: false },
        ];
      },
      effort: async (_env, _signal, model) => {
        asked.push(model ?? 'default');
        if (failing) throw Error('offline');
        return model === 'haiku' ? undefined : model === 'fable' ? 'xhigh' : 'medium';
      },
    },
  );
  ctx.after(() => {
    profiles.close();
    rmSync(root, { recursive: true, force: true });
  });
  const request = (body: unknown) => profiles.request(body, () => false);
  const connect = async (provider: string) => {
    const id = await request({ kind: 'add', provider, label: provider });
    await assert.rejects(request({ kind: 'effort', id }), /Not connected/);
    await request({ kind: 'verify', id });
    await request({ kind: 'confirm', id });
    return id as string;
  };
  const codex = await connect('codex');
  const anthropic = await connect('claude');

  // Codex: straight from the catalogue, the recommended model standing in for the default.
  assert.equal(await request({ kind: 'effort', id: codex, model: 'gpt-6.2-sol' }), 'low');
  assert.equal(await request({ kind: 'effort', id: codex }), 'medium');
  assert.equal(await request({ kind: 'effort', id: codex, model: 'gpt-6-luna' }), null);
  assert.equal(await request({ kind: 'effort', id: codex, model: 'unlisted' }), null);
  assert.equal(catalogues, 1);
  assert.deepEqual(asked, []);

  // Claude: one CLI check per model, shared by simultaneous and later requests.
  const both = [
    request({ kind: 'effort', id: anthropic, model: 'fable' }),
    request({ kind: 'effort', id: anthropic, model: 'fable' }),
  ];
  assert.deepEqual(await Promise.all(both), ['xhigh', 'xhigh']);
  assert.equal(await request({ kind: 'effort', id: anthropic }), 'medium');
  assert.equal(await request({ kind: 'effort', id: anthropic, model: 'haiku' }), null);
  assert.equal(await request({ kind: 'effort', id: anthropic, model: 'haiku' }), null);
  assert.deepEqual(asked, ['fable', 'default', 'haiku']);
  await assert.rejects(request({ kind: 'effort', id: anthropic, model: '--flag' }));
  assert.deepEqual(asked, ['fable', 'default', 'haiku']);

  // A failed check is not remembered, and checking the account again forgets its answers.
  failing = true;
  await assert.rejects(request({ kind: 'effort', id: anthropic, model: 'opus' }), /offline/);
  failing = false;
  assert.equal(await request({ kind: 'effort', id: anthropic, model: 'opus' }), 'medium');
  await request({ kind: 'verify', id: anthropic });
  assert.equal(await request({ kind: 'effort', id: anthropic, model: 'fable' }), 'xhigh');
  assert.deepEqual(asked, ['fable', 'default', 'haiku', 'opus', 'opus', 'fable']);
});

test('the catalogue lists the levels each model accepts', async () => {
  const anthropic = cli(({ request_id }, reply) =>
    reply(
      control(request_id, {
        models: [
          {
            value: 'fable',
            supportsEffort: true,
            supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'high', 'Not A Level', 7],
          },
          // A model that takes no level lists none, whatever else the row says.
          { value: 'haiku', supportsEffort: false, supportedEffortLevels: ['low'] },
          { value: 'sonnet', supportedEffortLevels: ['low'] },
          { value: 'opus', supportsEffort: true },
        ],
      }),
    ),
  );
  assert.deepEqual(await discoverModels('claude', home, live(), anthropic.start), [
    { id: 'fable', name: 'fable', recommended: false, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { id: 'haiku', name: 'haiku', recommended: false },
    { id: 'sonnet', name: 'sonnet', recommended: false },
    { id: 'opus', name: 'opus', recommended: false },
  ]);

  const openai = cli(({ id, method }, reply) => {
    if (method === 'initialize') return reply({ id, result: {} });
    if (method !== 'model/list') return;
    reply({
      id,
      result: {
        data: [
          {
            model: 'gpt-6.3-astra',
            defaultReasoningEffort: 'medium',
            supportedReasoningEfforts: [
              { reasoningEffort: 'low', description: 'Fast responses with lighter reasoning' },
              { reasoningEffort: 'medium' },
              { reasoningEffort: 'ultra' },
              { reasoningEffort: '--flag' },
              'high',
              null,
            ],
          },
          { model: 'gpt-6-luna', supportedReasoningEfforts: 'low' },
        ],
      },
    });
  });
  const models = await discoverModels(
    'codex',
    { CODEX_HOME: join(tmpdir(), 'example-codex-home') },
    live(),
    openai.start,
  );
  assert.deepEqual(models, [
    {
      id: 'gpt-6.3-astra',
      name: 'gpt-6.3-astra',
      recommended: false,
      effort: 'medium',
      efforts: ['low', 'medium', 'ultra'],
    },
    { id: 'gpt-6-luna', name: 'gpt-6-luna', recommended: false },
  ]);
});

test('a chosen level reaches each CLI, and a malformed one starts nothing', async () => {
  const codexTurn = turn('codex');
  codexTurn.input.effort = 'xhigh';
  const seen: Record<string, any> = {};
  const codex = cli(({ method, id, params }, reply) => {
    if (method === 'initialized') return;
    if (method === 'thread/start') {
      seen.thread = params;
      return reply({
        id,
        result: {
          thread: { id: 'main' },
          reasoningEffort: params.config?.model_reasoning_effort ?? null,
          approvalPolicy: params.approvalPolicy,
          approvalsReviewer: params.approvalsReviewer,
          sandbox: { type: 'readOnly' },
        },
      });
    }
    if (method !== 'turn/start') return reply({ id, result: {} });
    seen.turn = params;
    reply({ id, result: { turn: { id: 'turn' } } });
    reply({
      method: 'turn/completed',
      params: { threadId: 'main', turn: { id: 'turn', status: 'completed' } },
    });
  });
  await runCodex(codexTurn.input, workspace, codex.start);
  // As a setting of the thread, so Codex reports it, and on the turn, so a resumed thread uses it.
  assert.equal(seen.thread.config.model_reasoning_effort, 'xhigh');
  assert.equal(seen.turn.effort, 'xhigh');
  assert.deepEqual(
    codexTurn.events.filter((e) => e.type === 'session'),
    [{ type: 'session', text: 'main', effort: 'xhigh' }],
  );

  const claudeTurn = turn('claude');
  claudeTurn.input.effort = 'max';
  const anthropic = cli(({ type, request_id, request }, reply) => {
    if (request?.subtype === 'initialize')
      return reply(control(request_id, { current_permission_mode: 'manual' }));
    if (type === 'user') reply({ type: 'result', subtype: 'success', result: '' });
  });
  await runClaude(claudeTurn.input, workspace, anthropic.start, false);
  const at = anthropic.args.indexOf('--effort');
  assert.equal(anthropic.args[at + 1], 'max');
  const plain = cli(({ type, request_id, request }, reply) => {
    if (request?.subtype === 'initialize')
      return reply(control(request_id, { current_permission_mode: 'manual' }));
    if (type === 'user') reply({ type: 'result', subtype: 'success', result: '' });
  });
  await runClaude(turn('claude').input, workspace, plain.start, false);
  assert.ok(!plain.args.includes('--effort'));

  for (const provider of ['claude', 'codex'] as const) {
    const bad = turn(provider);
    bad.input.effort = '--dangerously-skip-permissions';
    const never = cli(() => {});
    await assert.rejects(
      provider === 'claude'
        ? runClaude(bad.input, workspace, never.start, false)
        : runCodex(bad.input, workspace, never.start),
      { message: 'Invalid reasoning level' },
    );
    assert.equal(never.sent.length, 0);
  }
});

test('Claude reports lead compaction and pairs the latest message with its own model capacity', async () => {
  const { events, input } = turn('claude');
  const anthropic = cli(({ type, request_id, request }, reply) => {
    if (request?.subtype === 'initialize')
      return reply(control(request_id, { current_permission_mode: 'manual' }));
    if (type !== 'user') return;
    reply({ type: 'system', subtype: 'status', status: 'compacting' });
    reply({ type: 'system', subtype: 'compact_boundary' });
    reply({ type: 'system', subtype: 'compact_boundary', parent_tool_use_id: 'child' });
    for (const parent_tool_use_id of [null, 'child'])
      reply({
        type: 'assistant',
        parent_tool_use_id,
        message: {
          model: parent_tool_use_id || 'lead',
          content: [],
          usage: { input_tokens: 200, output_tokens: 30 },
        },
      });
    reply({
      type: 'result',
      subtype: 'success',
      result: 'Done',
      modelUsage: { lead: { contextWindow: 1000 } },
    });
  });
  await runClaude(input, workspace, anthropic.start, false);
  assert.deepEqual(
    events.flatMap((e) => (e.type === 'status' && e.compaction ? [e.compaction] : [])),
    ['started', 'completed'],
  );
  assert.deepEqual(
    events.flatMap((e) => (e.type === 'usage' && e.context ? [e.context] : [])),
    [
      { model: 'lead', used: 230 },
      { model: 'lead', used: 230, limit: 1000 },
    ],
  );
});
