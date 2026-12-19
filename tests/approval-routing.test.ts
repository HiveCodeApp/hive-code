import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCodex } from '../packages/providers/src/codex.ts';
import { runClaude } from '../packages/providers/src/claude.ts';
import type { startProcess } from '../packages/providers/src/process.ts';
import type { ProviderEvent, RunProviderInput } from '../packages/providers/src/types.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { randomUUID } from 'node:crypto';
import { setImmediate as nextTick } from 'node:timers/promises';

test(
  'Claude Auto runs commands without asking on a computer with no sandbox, and Ask still asks',
  { timeout: 4000 },
  async () => {
    const run = async (permission: 'auto' | 'ask', sandboxAvailable: boolean, sandboxEnabled?: boolean) => {
      const { input, asked, events } = fixture();
      input.permission = permission;
      const results = new Map<string, string>();
      const start = processStub(({ type, response }, reply) => {
        if (type === 'control_request')
          return reply({
            type: 'control_response',
            response: {
              request_id: 'hive-init',
              subtype: 'success',
              response: { current_permission_mode: 'manual', sandbox_enabled: sandboxEnabled },
            },
          });
        if (type === 'control_response') {
          results.set(response.request_id, response.response.behavior);
          if (results.size === 3) reply({ type: 'result', subtype: 'success' });
          return;
        }
        const request = (id: string, extra: Record<string, unknown>) =>
          reply({
            type: 'control_request',
            request_id: id,
            request: {
              subtype: 'can_use_tool',
              tool_name: 'Bash',
              tool_use_id: id,
              input: { command: id, ...extra },
            },
          });
        request('plain', {});
        request('background', { run_in_background: true });
        request('unsandboxed', { dangerouslyDisableSandbox: true });
      });
      await runClaude({ ...input, provider: 'claude' }, workspace, start, sandboxAvailable);
      return { results, asked, events };
    };

    const none = await run('auto', false);
    assert.equal(none.results.get('plain'), 'allow');
    assert.equal(none.results.get('unsandboxed'), 'allow');
    assert.equal(none.results.get('background'), 'deny');
    assert.equal(none.asked.length, 1);
    assert.deepEqual(none.events, []);

    const ask = await run('ask', false);
    assert.equal(ask.asked.length, 3);
    assert.deepEqual(ask.events, []);

    const active = await run('auto', true, true);
    assert.equal(active.results.get('plain'), 'allow');
    assert.equal(active.results.get('unsandboxed'), 'deny');
    assert.equal(active.asked.length, 1);
    assert.deepEqual(active.events, ['Denied a command that asked to leave the sandbox']);

    const unconfirmed = await run('auto', true);
    assert.equal(unconfirmed.results.get('plain'), 'deny');
    assert.equal(unconfirmed.asked.length, 2);
    assert.match(unconfirmed.events[0]!, /did not start its command sandbox/);
  },
);

const workspace = { root: process.cwd(), contains: (path: string) => path !== 'outside' };

function fixture() {
  const asked: string[] = [],
    events: string[] = [];
  const input: RunProviderInput = {
    provider: 'codex',
    permission: 'auto',
    cwd: workspace.root,
    prompt: 'fixture',
    signal: new AbortController().signal,
    onSteer() {},
    emit(event) {
      if (event.type === 'status') events.push(event.text);
    },
    async approve(text, signal) {
      asked.push(text);
      if (text.includes('withdraw')) {
        return new Promise<boolean>((resolve) =>
          signal!.addEventListener('abort', () => {
            asked.push('withdrawn');
            resolve(false);
          }),
        );
      }
      return false;
    },
  };
  return { asked, input, events };
}

type Reply = (message: unknown) => void;
function processStub(handle: (message: Record<string, any>, reply: Reply) => void): typeof startProcess {
  return (_command, _args, { onLine }) => {
    let exit: () => void;
    return {
      pid: undefined,
      exited: new Promise((resolve) => {
        exit = () => resolve({ code: 0, signal: null });
      }),
      endInput() {
        exit();
      },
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

test('only untouched Claude quota rejections omit the diagnostic from chat output', async () => {
  for (const scenario of ['rate_limit', 'billing_error', 'partial', 'tokens']) {
    const error = scenario === 'billing_error' ? scenario : 'rate_limit';
    const { input } = fixture();
    const events: ProviderEvent[] = [];
    const start = processStub(({ type, request_id }, reply) => {
      if (type === 'control_request')
        return reply({
          type: 'control_response',
          response: { request_id, subtype: 'success', response: { current_permission_mode: 'manual' } },
        });
      if (type !== 'user') return;
      reply({ type: 'system', subtype: 'init', session_id: randomUUID() });
      reply({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } });
      const message = { content: [{ type: 'text', text: 'Usage limit reached' }] };
      // Identical wording in a real reply must still prevent an automatic retry.
      if (scenario === 'partial') reply({ type: 'assistant', message });
      const usage = { input_tokens: scenario === 'tokens' ? 1 : 0, output_tokens: 0 };
      reply({ type: 'assistant', error, message: { ...message, usage } });
      reply({ type: 'result', is_error: true });
    });
    await assert.rejects(
      runClaude({ ...input, provider: 'claude', emit: (e) => events.push(e) }, workspace, start, false),
      { kind: 'quota', message: 'Claude: Usage limit reached' },
    );
    assert.deepEqual(
      events.filter((e) => e.type !== 'usage').map((e) => e.type),
      scenario === 'partial' || scenario === 'tokens' ? ['session', 'text'] : ['session'],
    );
  }
});

test('both CLI adapters preserve text and image order on the wire', { timeout: 4000 }, async () => {
  const { input } = fixture();
  const before = { type: 'text' as const, text: 'Start [Image 1]' };
  const after = { type: 'text' as const, text: ' then finish' };
  input.parts = [before, { type: 'image', mime: 'image/png', data: 'abcd' }, after];
  let codex: unknown, claude: unknown;
  await runCodex(
    input,
    workspace,
    processStub(({ method, id, params }, reply) => {
      if (method === 'initialized') return;
      if (method === 'thread/start')
        return reply({
          id,
          result: {
            thread: { id: 'main' },
            approvalPolicy: params.approvalPolicy,
            approvalsReviewer: params.approvalsReviewer,
            sandbox: { type: 'workspaceWrite' },
          },
        });
      if (method !== 'turn/start') return reply({ id, result: {} });
      codex = params.input;
      reply({ id, result: { turn: { id: 'turn' } } });
      reply({
        method: 'turn/completed',
        params: { threadId: 'main', turn: { id: 'turn', status: 'completed' } },
      });
    }),
  );
  await runClaude(
    { ...input, provider: 'claude' },
    workspace,
    processStub(({ type, message }, reply) => {
      if (type === 'control_request')
        return reply({
          type: 'control_response',
          response: {
            request_id: 'hive-init',
            subtype: 'success',
            response: { current_permission_mode: 'manual' },
          },
        });
      if (type !== 'user') return;
      claude = message.content;
      reply({ type: 'result', subtype: 'success' });
    }),
  );
  assert.deepEqual(codex, [
    { ...before, text_elements: [] },
    { type: 'image', url: 'data:image/png;base64,abcd' },
    { ...after, text_elements: [] },
  ]);
  assert.deepEqual(claude, [
    before,
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'abcd' } },
    after,
  ]);
});

test(
  'switch the running Codex reviewer without starting another turn or granting a shell escalation',
  { timeout: 4000 },
  async (ctx) => {
    const updates: string[] = [];
    const results = new Map<string, string>();
    let starts = 0;
    let notify!: Reply;
    let rejectUpdate = false;
    const start = processStub(({ method, id, params, result }, reply) => {
      if (result) {
        assert.ok(!results.has(id));
        results.set(id, result.decision);
        return;
      }
      if (method === 'initialized') return;
      if (method === 'initialize') assert.equal(params.capabilities.experimentalApi, true);
      if (method === 'thread/start') {
        assert.equal(params.approvalPolicy, 'on-request');
        assert.equal(params.approvalsReviewer, 'user');
        assert.equal(params.sandbox, 'read-only');
        return reply({
          id,
          result: {
            thread: { id: 'provider' },
            sandbox: { type: 'readOnly' },
            approvalPolicy: 'on-request',
            approvalsReviewer: 'user',
          },
        });
      }
      if (method === 'turn/start') {
        starts++;
        assert.equal(params.approvalPolicy, 'on-request');
        assert.equal(params.sandboxPolicy.type, 'readOnly');
        notify = reply;
        return reply({ id, result: { turn: { id: 'provider-turn' } } });
      }
      if (method === 'turn/settings/update') {
        assert.equal(params.threadId, 'provider');
        assert.equal(params.turnId, 'provider-turn');
        updates.push(params.approvalsReviewer);
        return reply({ id, result: { status: rejectUpdate ? 'targetUnavailable' : 'applied' } });
      }
      reply({ id, result: {} });
    });
    const engine = new Engine({
      db: ':memory:',
      cwd: workspace.root,
      available: ['codex'],
      blocked: () => null,
      permission: () => 'ask',
      run: (input) => runCodex({ ...input, provider: 'codex' }, workspace, start),
    });
    ctx.after(() => engine.close());
    const id = engine.command(randomUUID(), { kind: 'create', provider: 'codex', prompt: 'fixture' });
    engine.tick();
    const t = engine.list[0];
    const turn = t.active!.id;
    await nextTick();
    const edit = (id: string) => {
      notify({
        method: 'item/started',
        params: { threadId: 'provider', item: { type: 'fileChange', id, changes: [{ path: 'file' }] } },
      });
      notify({ id, method: 'item/fileChange/requestApproval', params: { threadId: 'provider', itemId: id } });
    };
    edit('waiting');
    const approval = t.approval!.id;
    notify({
      id: 'shell',
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 'provider', command: 'requires review' },
    });
    await assert.rejects(engine.setTurnPermission(id, randomUUID(), 'auto'), /turn changed/);
    rejectUpdate = true;
    await assert.rejects(engine.setTurnPermission(id, turn, 'auto'), /could not switch/);
    assert.equal(t.active?.permission, 'ask');
    assert.equal(t.approval?.id, approval);
    rejectUpdate = false;
    await engine.setTurnPermission(id, turn, 'auto');
    assert.equal(t.active?.permission, 'auto');
    assert.match(t.approval!.text, /requires review/);
    assert.throws(
      () => engine.command(randomUUID(), { kind: 'decide', id, approval, accept: true }),
      /expired/,
    );
    edit('after');
    await nextTick();
    assert.equal(results.get('waiting'), 'accept');
    assert.equal(results.get('after'), 'accept');
    assert.ok(!results.has('shell'));
    await engine.setTurnPermission(id, turn, 'ask');
    edit('manual');
    await nextTick();
    assert.equal(results.size, 2);
    for (const expected of ['shell', 'manual']) {
      engine.command(randomUUID(), { kind: 'decide', id, approval: t.approval!.id, accept: false });
      await nextTick();
      assert.equal(results.get(expected), 'decline');
    }
    assert.equal(t.active?.id, turn);
    assert.equal(starts, 1);
    assert.deepEqual(updates, ['auto_review', 'auto_review', 'user']);
    notify({
      method: 'turn/completed',
      params: { threadId: 'provider', turn: { id: 'provider-turn', status: 'completed' } },
    });
    await nextTick();
    assert.equal(t.status, 'idle');
  },
);

test(
  'Claude rechecks pending edits and PowerShell commands when the live mode changes',
  { timeout: 4000 },
  async (ctx) => {
    const results = new Map<string, string>();
    let notify!: Reply;
    let moved = false;
    const start = processStub(({ type, response }, reply) => {
      if (type === 'control_request')
        return reply({
          type: 'control_response',
          response: {
            request_id: 'hive-init',
            subtype: 'success',
            response: { current_permission_mode: 'manual' },
          },
        });
      if (type === 'control_response') results.set(response.request_id, response.response.behavior);
      if (type === 'user') notify = reply;
    });
    const engine = new Engine({
      db: ':memory:',
      cwd: workspace.root,
      available: ['claude'],
      blocked: () => null,
      permission: () => 'ask',
      run: (input) =>
        runClaude(
          { ...input, provider: 'claude' },
          { root: workspace.root, contains: (path) => path !== 'moved' || !moved },
          start,
        ),
    });
    ctx.after(() => engine.close());
    const id = engine.command(randomUUID(), { kind: 'create', provider: 'claude', prompt: 'fixture' });
    engine.tick();
    await nextTick();
    const t = engine.list[0];
    const turn = t.active!.id;
    const edit = (key: string) =>
      notify({
        type: 'control_request',
        request_id: key,
        request: {
          subtype: 'can_use_tool',
          tool_name: 'Edit',
          tool_use_id: key,
          input: { file_path: key },
        },
      });
    edit('first');
    edit('moved');
    moved = true;
    await engine.setTurnPermission(id, turn, 'auto');
    edit('second');
    await nextTick();
    assert.equal(results.get('first'), 'allow');
    assert.equal(results.get('second'), 'allow');
    assert.match(t.approval!.text, /moved/);
    assert.ok(!results.has('moved'));
    notify({ type: 'control_cancel_request', request_id: 'moved' });
    await engine.setTurnPermission(id, turn, 'ask');
    edit('last');
    assert.match(t.approval!.text, /last/);
    notify({ type: 'control_cancel_request', request_id: 'last' });
    const powershell = (key: string) =>
      notify({
        type: 'control_request',
        request_id: key,
        request: {
          subtype: 'can_use_tool',
          tool_name: 'PowerShell',
          tool_use_id: key,
          input: { command: 'Get-Location' },
        },
      });
    powershell('before');
    assert.equal(t.approval?.canAllowCommands, true);
    await engine.setTurnPermission(id, turn, 'full');
    powershell('after');
    await nextTick();
    assert.equal(results.get('before'), 'allow');
    assert.equal(results.get('after'), 'allow');
    assert.equal(t.approval, undefined);
    notify({ type: 'result', subtype: 'success' });
    await nextTick();
    assert.equal(t.status, 'idle');
  },
);

test(
  'Codex associates spawn, activity, command and completion with one child',
  { timeout: 4000 },
  async () => {
    const { input } = fixture();
    const events: Extract<ProviderEvent, { type: 'status' }>[] = [];
    input.emit = (e) => {
      if (e.type === 'status') events.push(e);
    };
    const start = processStub(({ method, id, params }, reply) => {
      if (method === 'initialized') return;
      if (method === 'thread/start')
        return reply({
          id,
          result: {
            thread: { id: 'lead' },
            approvalPolicy: params.approvalPolicy,
            approvalsReviewer: params.approvalsReviewer,
            sandbox: { type: 'workspaceWrite' },
          },
        });
      if (method !== 'turn/start') return reply({ id, result: {} });
      reply({ id, result: { turn: { id: 't' } } });
      const spawn = {
        type: 'collabAgentToolCall',
        id: 'spawn',
        tool: 'spawnAgent',
        model: 'requested',
        prompt: 'Review the changes',
      };
      const item = (event: string, item: unknown, threadId = 'lead') =>
        reply({ method: 'item/' + event, params: { threadId, item } });
      item('started', spawn);
      item('completed', { ...spawn, receiverThreadIds: ['sub'] });
      item(
        'completed',
        { type: 'userMessage', id: 'prompt', content: [{ type: 'text', text: spawn.prompt }] },
        'sub',
      );
      item('completed', {
        type: 'subAgentActivity',
        id: 'created',
        kind: 'started',
        agentThreadId: 'sub',
        agentPath: '/root/scout',
        model: 'resolved',
      });
      item('started', { type: 'commandExecution', id: 'cmd', command: 'pwd' }, 'sub');
      item('completed', { type: 'commandExecution', id: 'cmd', exitCode: 0 }, 'sub');
      reply({
        method: 'item/agentMessage/delta',
        params: { threadId: 'sub', itemId: 'answer', delta: 'All ' },
      });
      item('completed', { type: 'agentMessage', id: 'answer', text: 'All checked.' }, 'sub');
      reply({
        method: 'turn/completed',
        params: { threadId: 'sub', turn: { id: 'child', status: 'completed' } },
      });
      item('completed', {
        type: 'collabAgentToolCall',
        tool: 'wait',
        id: 'wait',
        agentsStates: { sub: { status: 'completed', message: 'All checked.' } },
      });
      reply({
        method: 'turn/completed',
        params: { threadId: 'lead', turn: { id: 't', status: 'completed' } },
      });
    });
    await runCodex(input, workspace, start);
    assert.ok(events.every((e) => e.agent?.id === 'sub'));
    assert.deepEqual(
      events.flatMap((e) => (e.agent?.state ? [e.agent.state] : [])),
      ['running', 'finished'],
    );
    assert.ok(events.some((e) => e.agent?.name === 'scout'));
    assert.deepEqual(
      events.filter((e) => e.agent?.role).map((e) => [e.agent?.role, e.text]),
      [
        ['user', 'Review the changes'],
        ['assistant', 'All '],
        ['assistant', 'All checked.'],
      ],
    );
    assert.deepEqual(
      events.filter((e) => e.commandId).map((e) => e.model),
      ['resolved', undefined],
    );
  },
);

test(
  'Claude keeps background agent activity live until the task notification',
  { timeout: 4000 },
  async () => {
    const { input } = fixture();
    const events: Extract<ProviderEvent, { type: 'status' }>[] = [];
    input.emit = (e) => {
      if (e.type === 'status') events.push(e);
    };
    const start = processStub(({ type }, reply) => {
      if (type === 'control_request')
        return reply({
          type: 'control_response',
          response: {
            request_id: 'hive-init',
            subtype: 'success',
            response: { current_permission_mode: 'manual' },
          },
        });
      reply({
        type: 'assistant',
        message: {
          model: 'parent',
          content: [
            {
              type: 'tool_use',
              name: 'Agent',
              id: 'agent',
              input: {
                name: 'Scout',
                description: 'Inspect files',
                prompt: 'Check the README',
                run_in_background: true,
              },
            },
          ],
        },
      });
      reply({ type: 'system', subtype: 'task_started', tool_use_id: 'agent', task_id: 'bg' });
      reply({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'agent' }] } });
      reply({
        type: 'assistant',
        parent_tool_use_id: 'agent',
        message: {
          model: 'nested',
          content: [
            { type: 'tool_use', name: 'Read', id: 'read', input: { file_path: 'README.md' } },
            { type: 'text', text: 'The README is current.' },
          ],
        },
      });
      reply({ type: 'system', subtype: 'task_notification', task_id: 'bg', status: 'completed' });
      reply({ type: 'result', subtype: 'success' });
    });
    await runClaude({ ...input, provider: 'claude' }, workspace, start);
    assert.deepEqual(
      events.filter((e) => e.agent?.role).map((e) => [e.agent?.role, e.text]),
      [
        ['user', 'Check the README'],
        ['assistant', 'The README is current.'],
      ],
    );
    assert.deepEqual(
      events.filter((e) => e.agent).map((e) => [e.agent?.id, e.agent?.state, e.model]),
      [
        ['agent', 'running', undefined],
        ['agent', undefined, 'nested'],
        ['agent', undefined, 'nested'],
        ['agent', 'finished', undefined],
      ],
    );
  },
);

test('Codex attributes commands to the opened, nested and rerouted models', { timeout: 4000 }, async () => {
  const { input } = fixture();
  const commands: [string | undefined, string | undefined][] = [];
  input.model = 'requested';
  const replies: (string | undefined)[] = [];
  input.emit = (e) => {
    if (e.type === 'text') replies.push(e.model);
    if (e.type === 'status' && e.commandId) commands.push([e.commandId, e.model]);
  };
  const start = processStub(({ method, id, params }, reply) => {
    if (method === 'initialized') return;
    if (method === 'thread/start')
      return reply({
        id,
        result: {
          thread: { id: 'main' },
          model: 'resolved',
          approvalPolicy: params.approvalPolicy,
          approvalsReviewer: params.approvalsReviewer,
          sandbox: { type: 'workspaceWrite' },
        },
      });
    if (method !== 'turn/start') return reply({ id, result: {} });
    reply({ id, result: { turn: { id: 'turn' } } });
    const command = (threadId: string, id: string) =>
      reply({
        method: 'item/started',
        params: { threadId, item: { type: 'commandExecution', id, command: 'pwd' } },
      });
    command('main', 'a');
    reply({ method: 'thread/started', params: { thread: { id: 'child', model: 'nested' } } });
    command('child', 'b');
    reply({ method: 'item/agentMessage/delta', params: { threadId: 'main', delta: 'Start' } });
    reply({ method: 'model/rerouted', params: { threadId: 'main', toModel: 'rerouted' } });
    reply({ method: 'item/agentMessage/delta', params: { threadId: 'main', delta: 'Done' } });
    command('main', 'c');
    reply({
      method: 'item/completed',
      params: { threadId: 'main', item: { type: 'commandExecution', id: 'a', exitCode: 0 } },
    });
    reply({
      method: 'item/completed',
      params: { threadId: 'main', item: { type: 'commandExecution', id: 'd', command: 'pwd', exitCode: 0 } },
    });
    reply({
      method: 'turn/completed',
      params: { threadId: 'main', turn: { id: 'turn', status: 'completed' } },
    });
  });
  await runCodex(input, workspace, start);
  assert.deepEqual(replies, ['resolved', 'rerouted']);
  assert.deepEqual(commands, [
    ['a', 'resolved'],
    ['b', 'nested'],
    ['c', 'rerouted'],
    ['a', undefined],
    ['d', 'rerouted'],
    ['d', undefined],
  ]);
});

test(
  'Claude uses each tool message model and never assigns the parent default to nested tools',
  { timeout: 4000 },
  async () => {
    const { input } = fixture();
    const models: (string | undefined)[] = [];
    const measured: (string | undefined)[] = [];
    input.emit = (e) => {
      if (e.type === 'status' && e.text.includes('Tool:')) models.push(e.model);
      if (e.type === 'usage') measured.push(e.model);
    };
    const start = processStub(({ type }, reply) => {
      if (type === 'control_request')
        return reply({
          type: 'control_response',
          response: {
            request_id: 'hive-init',
            subtype: 'success',
            response: { current_permission_mode: 'manual' },
          },
        });
      reply({ type: 'system', subtype: 'init', model: 'default' });
      const tool = (parent_tool_use_id: string | null, model?: string) =>
        reply({
          type: 'assistant',
          parent_tool_use_id,
          message: { model, content: [{ type: 'tool_use', name: 'Bash' }] },
        });
      tool(null);
      tool(null, 'actual');
      tool('child', 'nested');
      tool('child');
      reply({ type: 'result', subtype: 'success', usage: { input_tokens: 10, output_tokens: 3 } });
    });
    await runClaude({ ...input, provider: 'claude' }, workspace, start);
    assert.deepEqual(models, ['default', 'actual', 'nested', undefined]);
    assert.deepEqual(measured, ['actual']);
  },
);

for (const mode of ['auto', 'ask', 'review'] as const) {
  test('Codex start, resume, turn and approval routing · ' + mode, { timeout: 4000 }, async () => {
    const { input, asked, events } = fixture();
    const auto = mode === 'auto';
    input.permission = mode === 'ask' ? 'ask' : 'auto';
    input.readOnly = mode === 'review';
    input.profileEnv = { CODEX_HOME: workspace.root };
    const results = new Map<string, string>();
    const policy = auto ? 'on-request' : 'untrusted';
    const reviewer = auto ? 'auto_review' : 'user';
    const start = processStub(({ method, id, result, params }, reply) => {
      if (result) {
        assert.ok(!results.has(id), 'one answer per request');
        results.set(id, result.decision);
        if (id === 'child')
          reply({
            id,
            method: 'item/commandExecution/requestApproval',
            params: { threadId: 'main', command: 'duplicate' },
          });
        if (results.size === 4)
          reply({
            method: 'turn/completed',
            params: { threadId: 'main', turn: { id: 'current', status: 'completed' } },
          });
        return;
      }
      if (method === 'initialized') return;
      if (method === 'windowsSandbox/readiness') return reply({ id, result: { status: 'notConfigured' } });
      if (method === 'config/read') return reply({ id, result: { config: {} } });
      if (method === 'configRequirements/read') return reply({ id, result: { requirements: null } });
      if (method === 'thread/start' || method === 'thread/resume') {
        assert.equal(params.approvalPolicy, policy);
        assert.equal(params.approvalsReviewer, reviewer);
        assert.equal(params.sandbox, input.readOnly ? 'read-only' : 'workspace-write');
        assert.equal(
          params.config?.['windows.sandbox'],
          auto && process.platform === 'win32' ? 'unelevated' : undefined,
        );
        return reply({
          id,
          result: {
            thread: { id: 'main' },
            approvalPolicy: policy,
            approvalsReviewer: reviewer,
            sandbox: { type: input.readOnly ? 'readOnly' : 'workspaceWrite' },
          },
        });
      }
      if (method !== 'turn/start') return reply({ id, result: {} });
      assert.equal(params.approvalPolicy, policy);
      assert.equal(params.approvalsReviewer, reviewer);
      assert.equal(params.sandboxPolicy.networkAccess, false);
      reply({ id, result: { turn: { id: 'current' } } });
      const command = (id: string, threadId: string, cwd = workspace.root) =>
        reply({
          id,
          method: 'item/commandExecution/requestApproval',
          params: { threadId, cwd, command: id },
        });
      command('child', 'nested');
      command('forbidden', 'main', 'outside');
      command('withdraw', 'main');
      reply({ method: 'serverRequest/resolved', params: { threadId: 'main', requestId: 'withdraw' } });
      command('escalate', 'main');
      command('escalate', 'main');
      reply({
        method: 'item/started',
        params: { threadId: 'main', item: { id: 'edit', type: 'fileChange', changes: [{ path: 'file' }] } },
      });
      reply({
        id: 'edit',
        method: 'item/fileChange/requestApproval',
        params: { threadId: 'main', itemId: 'edit' },
      });
    });
    for (const sessionId of [undefined, 'main']) {
      results.clear();
      asked.length = 0;
      await runCodex({ ...input, sessionId }, workspace, start);
      assert.equal(results.get('child'), 'decline');
      assert.equal(results.get('forbidden'), 'decline');
      assert.equal(results.get('edit'), auto ? 'accept' : 'decline');
      assert.equal(results.get('escalate'), 'decline');
      assert.ok(!results.has('withdraw'));
      assert.ok(events.includes('[sub-agent] Approval declined.'));
      assert.equal(asked.length, input.readOnly ? 0 : auto ? 3 : 4);
      if (!input.readOnly) assert.equal(asked[1], 'withdrawn');
    }
  });
}

test(
  'Claude auto allows workspace edits, drops cancelled requests and declines nested escalations',
  { timeout: 4000 },
  async () => {
    const { input, asked } = fixture();
    const results = new Map<string, string>();
    const start = processStub(({ type, response }, reply) => {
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
        assert.ok(!results.has(response.request_id), 'one answer per request');
        results.set(response.request_id, response.response.behavior);
        if (response.request_id === 'child')
          reply({
            type: 'control_request',
            request_id: 'child',
            request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'duplicate' } },
          });
        if (results.size === 3) reply({ type: 'result', subtype: 'success' });
        return;
      }
      const request = (id: string, tool: string) =>
        reply({
          type: 'control_request',
          request_id: id,
          request: {
            subtype: 'can_use_tool',
            tool_name: tool,
            tool_use_id: id,
            input: { command: id, file_path: 'file' },
          },
        });
      reply({
        type: 'assistant',
        parent_tool_use_id: 'nested',
        message: { content: [{ type: 'tool_use', id: 'child', name: 'Bash' }] },
      });
      request('child', 'Bash');
      request('withdraw', 'Bash');
      reply({ type: 'control_cancel_request', request_id: 'withdraw' });
      request('local', 'Edit');
      request('escalate', 'Bash');
      request('escalate', 'Bash');
    });
    // A sandbox that was requested and never confirmed: commands still ask in Auto.
    await runClaude({ ...input, provider: 'claude' }, workspace, start, true);
    assert.equal(results.get('child'), 'deny');
    assert.equal(results.get('local'), 'allow');
    assert.equal(results.get('escalate'), 'deny');
    assert.equal(asked.length, 3);
    assert.equal(asked[1], 'withdrawn');
    assert.ok(!results.has('withdraw'));
  },
);

test(
  'delegation confirmation uses only the final answer of the active provider turn',
  { timeout: 4000 },
  async () => {
    const { input } = fixture();
    const finals: string[] = [];
    input.onFinalText = (text) => finals.push(text);
    await runCodex(
      input,
      workspace,
      processStub(({ method, id, params }, reply) => {
        if (method === 'initialized') return;
        if (method === 'thread/start')
          return reply({
            id,
            result: {
              thread: { id: 'main' },
              approvalPolicy: params.approvalPolicy,
              approvalsReviewer: params.approvalsReviewer,
              sandbox: { type: 'workspaceWrite' },
            },
          });
        if (method !== 'turn/start') return reply({ id, result: {} });
        const turn = { id: 'turn' };
        reply({ id, result: { turn } });
        reply({ method: 'turn/started', params: { threadId: 'main', turn } });
        const finish = (threadId: string, turnId: string, text: string, phase = 'final_answer') =>
          reply({
            method: 'item/completed',
            params: { threadId, turnId, item: { id: text, type: 'agentMessage', text, phase } },
          });
        finish('main', 'turn', 'progress', 'commentary');
        finish('main', 'turn', 'lead answer');
        finish('child', 'turn', 'child answer');
        finish('main', 'old', 'stale answer');
        reply({
          method: 'turn/completed',
          params: { threadId: 'main', turn: { ...turn, status: 'completed' } },
        });
      }),
    );
    assert.deepEqual(finals.filter(Boolean), ['lead answer']);
    await runClaude(
      { ...input, provider: 'claude' },
      workspace,
      processStub(({ type }, reply) => {
        if (type === 'control_request')
          return reply({
            type: 'control_response',
            response: {
              request_id: 'hive-init',
              subtype: 'success',
              response: { current_permission_mode: 'manual' },
            },
          });
        if (type !== 'user') return;
        reply({ type: 'assistant', message: { content: [{ type: 'text', text: 'draft' }] } });
        reply({ type: 'result', parent_tool_use_id: 'child', subtype: 'success', result: 'child' });
        reply({ type: 'result', subtype: 'success', result: 'confirmed' });
      }),
      false,
    );
    assert.deepEqual(finals.at(-1), 'confirmed');
  },
);
