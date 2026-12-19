import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { setImmediate as nextTick } from 'node:timers/promises';
import { runCodex } from '../packages/providers/src/codex.ts';
import { runClaude } from '../packages/providers/src/claude.ts';
import type { startProcess } from '../packages/providers/src/process.ts';
import type { Permission, RunProviderInput } from '../packages/providers/src/types.ts';
import { Engine } from '../packages/core/src/engine.ts';
import type { PermissionMode } from '../packages/contracts/src/index.ts';

const workspace = { root: process.cwd(), contains: (path: string) => path !== 'outside' };

function fixture(permission: Permission) {
  const asked: string[] = [];
  const commands: boolean[] = [];
  const input: RunProviderInput = {
    provider: 'codex',
    permission,
    cwd: workspace.root,
    prompt: 'fixture',
    signal: new AbortController().signal,
    onSteer() {},
    emit() {},
    async approve(text, _cancelled, _auto, commandEligible) {
      asked.push(text);
      commands.push(!!commandEligible?.());
      return false;
    },
  };
  return { asked, input, commands };
}

type Reply = (message: unknown) => void;
function processStub(
  handle: (message: Record<string, any>, reply: Reply) => void,
  args?: (args: string[]) => void,
): typeof startProcess {
  return (_command, list, { onLine }) => {
    args?.(list);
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

async function claude(permission: Permission, sandboxAvailable = true) {
  const { input, asked, commands } = fixture(permission);
  const results = new Map<string, string>();
  let settings: Record<string, any> = {};
  const calls: [string, Record<string, unknown>][] = [
    ['edit', { tool: 'Edit', file_path: 'notes.md' }],
    ['outside', { tool: 'Write', file_path: 'outside' }],
    ['command', { tool: 'Bash', command: 'ls' }],
    ['powershell', { tool: 'PowerShell', command: 'Get-ChildItem' }],
    ['powershell-outside', { tool: 'PowerShell', command: 'Get-Item .', path: 'outside' }],
    ['unsandboxed', { tool: 'Bash', command: 'ls', dangerouslyDisableSandbox: true }],
  ];
  const start = processStub(
    ({ type, response }, reply) => {
      if (type === 'control_request')
        return reply({
          type: 'control_response',
          response: {
            request_id: 'hive-init',
            subtype: 'success',
            response: { current_permission_mode: 'manual', sandbox_enabled: true },
          },
        });
      if (type === 'control_response') {
        results.set(response.request_id, response.response.behavior);
        if (results.size === calls.length) reply({ type: 'result', subtype: 'success' });
        return;
      }
      for (const [id, { tool, ...rest }] of calls)
        reply({
          type: 'control_request',
          request_id: id,
          request: { subtype: 'can_use_tool', tool_name: tool, tool_use_id: id, input: rest },
        });
    },
    (args) => (settings = JSON.parse(args[args.indexOf('--settings') + 1]!)),
  );
  await runClaude({ ...input, provider: 'claude' }, workspace, start, sandboxAvailable);
  return { results, asked, settings, commands };
}

test('Claude offers a turn grant for shell commands but not edits', async () => {
  const { commands, asked } = await claude('ask');
  assert.deepEqual(commands, [false, true, true]);
  assert.match(asked[2], /PowerShell.*\nGet-ChildItem/);
});

test('Claude Auto handles native Windows PowerShell commands like Bash', async () => {
  const { results, asked, settings } = await claude('auto', false);
  assert.ok(settings.permissions.ask.includes('PowerShell'));
  assert.equal(results.get('powershell'), 'allow');
  assert.equal(results.get('powershell-outside'), 'deny');
  assert.deepEqual(asked, []);
});

test(
  'Claude Auto-accept edits writes files in the project and asks before commands',
  { timeout: 4000 },
  async () => {
    const { results, asked, settings } = await claude('edits');
    assert.equal(results.get('edit'), 'allow');
    assert.equal(results.get('outside'), 'deny');
    assert.equal(results.get('command'), 'deny');
    assert.equal(results.get('unsandboxed'), 'deny');
    assert.equal(results.get('powershell'), 'deny');
    assert.equal(asked.length, 2);
    assert.equal(settings.sandbox?.enabled, true);
  },
);

test(
  'Claude Full access runs every tool without a sandbox and keeps files in the project',
  { timeout: 4000 },
  async () => {
    const { results, asked, settings } = await claude('full');
    assert.equal(results.get('powershell'), 'allow');
    assert.equal(results.get('powershell-outside'), 'deny');
    assert.equal(results.get('edit'), 'allow');
    assert.equal(results.get('command'), 'allow');
    assert.equal(results.get('unsandboxed'), 'allow');
    assert.equal(results.get('outside'), 'deny');
    assert.equal(asked.length, 0);
    assert.equal(settings.sandbox, undefined);
  },
);

async function codex(permission: PermissionMode) {
  const seen: Record<string, any> = {};
  const results = new Map<string, string>();
  let notify!: Reply;
  const start = processStub(({ method, id, params, result }, reply) => {
    if (result) return void results.set(id, result.decision);
    if (method === 'initialized') return;
    if (method === 'thread/start') {
      seen.thread = params;
      const sandbox =
        params.sandbox === 'danger-full-access'
          ? { type: 'dangerFullAccess' }
          : params.sandbox === 'read-only'
            ? { type: 'readOnly' }
            : { type: 'workspaceWrite', writableRoots: [workspace.root], networkAccess: false };
      return reply({
        id,
        result: {
          thread: { id: 'provider' },
          sandbox,
          approvalPolicy: params.approvalPolicy,
          approvalsReviewer: params.approvalsReviewer,
        },
      });
    }
    if (method === 'turn/start') {
      seen.turn = params;
      notify = reply;
      return reply({ id, result: { turn: { id: 'provider-turn' } } });
    }
    if (method === 'turn/settings/update') return reply({ id, result: { status: 'applied' } });
    reply({ id, result: {} });
  });
  const engine = new Engine({
    db: ':memory:',
    cwd: workspace.root,
    available: ['codex'],
    blocked: () => null,
    permission: () => permission,
    run: (input) => runCodex({ ...input, provider: 'codex' }, workspace, start),
  });
  const id = engine.command(randomUUID(), { kind: 'create', provider: 'codex', prompt: 'fixture' });
  engine.tick();
  const t = engine.list[0]!;
  for (let i = 0; i < 20 && !seen.turn; i++) await nextTick();
  const finish = async () => {
    notify({
      method: 'turn/completed',
      params: { threadId: 'provider', turn: { id: 'provider-turn', status: 'completed' } },
    });
    await nextTick();
    await engine.close();
  };
  return { engine, id, t, seen, results, notify: (m: unknown) => notify(m), finish };
}

test(
  'Codex Auto-accept edits writes in the workspace sandbox with the owner as reviewer',
  { timeout: 4000 },
  async () => {
    const run = await codex('edits');
    assert.equal(run.t.permission, 'edits');
    assert.equal(run.seen.thread.approvalPolicy, 'on-request');
    assert.equal(run.seen.thread.sandbox, 'workspace-write');
    assert.equal(run.seen.thread.approvalsReviewer, 'user');
    assert.equal(run.seen.turn.sandboxPolicy.type, 'workspaceWrite');
    run.notify({
      method: 'item/started',
      params: { threadId: 'provider', item: { type: 'fileChange', id: 'edit', changes: [{ path: 'file' }] } },
    });
    run.notify({
      id: 'edit',
      method: 'item/fileChange/requestApproval',
      params: { threadId: 'provider', itemId: 'edit' },
    });
    run.notify({
      id: 'shell',
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 'provider', command: 'needs the owner' },
    });
    await nextTick();
    await nextTick();
    assert.equal(run.results.get('edit'), 'accept');
    assert.ok(!run.results.has('shell'));
    assert.match(run.t.approval!.text, /needs the owner/);
    await run.finish();
  },
);

test('a shell grant covers queued and later commands only until the mode changes', async () => {
  const run = await codex('auto');
  try {
    const shell = (id: string, extra = {}) =>
      run.notify({
        id,
        method: 'item/commandExecution/requestApproval',
        params: { threadId: 'provider', command: id, cwd: workspace.root, ...extra },
      });
    shell('first');
    shell('network', { networkApprovalContext: { host: 'example.invalid' } });
    shell('queued');
    await nextTick();
    const approve = () =>
      run.engine.command(randomUUID(), {
        kind: 'decide',
        id: run.id,
        approval: run.t.approval!.id,
        accept: true,
        allowCommands: true,
      });
    assert.equal(run.t.approval?.canAllowCommands, true);
    approve();
    shell('later');
    shell('outside', { cwd: 'outside' });
    shell('child', { threadId: 'child' });
    await nextTick();
    for (const id of ['first', 'queued', 'later']) assert.equal(run.results.get(id), 'accept');
    for (const id of ['outside', 'child']) assert.equal(run.results.get(id), 'decline');
    assert.match(run.t.approval!.text, /network/);
    assert.equal(run.t.approval?.canAllowCommands, undefined);
    assert.throws(approve, /unavailable/);
    run.engine.command(randomUUID(), {
      kind: 'decide',
      id: run.id,
      approval: run.t.approval!.id,
      accept: false,
    });
    await run.engine.setTurnPermission(run.id, run.t.active!.id, 'edits');
    shell('after change');
    await nextTick();
    assert.match(run.t.approval!.text, /after change/);
    await run.engine.setTurnPermission(run.id, run.t.active!.id, 'full');
    await nextTick();
    assert.equal(run.results.get('after change'), 'accept');
    assert.equal(run.results.get('network'), 'decline');
  } finally {
    await run.finish();
  }
});

test(
  'Codex Full access starts without a sandbox or approvals and keeps it for the turn',
  { timeout: 4000 },
  async () => {
    const run = await codex('full');
    assert.equal(run.seen.thread.approvalPolicy, 'never');
    assert.equal(run.seen.thread.sandbox, 'danger-full-access');
    assert.equal(run.seen.turn.approvalPolicy, 'never');
    assert.equal(run.seen.turn.sandboxPolicy.type, 'dangerFullAccess');
    run.notify({
      id: 'shell',
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 'provider', command: 'git status' },
    });
    await nextTick();
    assert.equal(run.results.get('shell'), 'accept');
    assert.equal(run.t.approval, undefined);
    const turn = run.t.active!.id;
    await assert.rejects(run.engine.setTurnPermission(run.id, turn, 'ask'), /starts with the next turn/);
    assert.equal(run.t.active?.permission, 'full');
    // The turn keeps its access, and the owner's stricter choice waits for the next one.
    assert.equal(run.t.permission, 'ask');
    await run.finish();
  },
);

test('a thread keeps the mode it started in when the default changes', async (ctx) => {
  let mode: PermissionMode = 'edits';
  const engine = new Engine({
    db: ':memory:',
    cwd: workspace.root,
    available: ['codex', 'claude'],
    blocked: () => 'held',
    permission: () => mode,
    run: async () => {},
  });
  ctx.after(() => engine.close());
  const first = engine.command(randomUUID(), { kind: 'create', provider: 'codex', prompt: 'first' });
  const chosen = engine.command(randomUUID(), {
    kind: 'create',
    provider: 'claude',
    prompt: 'second',
    permission: 'full',
  });
  mode = 'ask';
  const thread = (id: string) => engine.list.find((t) => t.id === id)!;
  assert.equal(thread(first).permission, 'edits');
  assert.equal(thread(chosen).permission, 'full');
  engine.setThreadPermission(first, 'auto');
  assert.equal(thread(first).permission, 'auto');
  assert.equal(mode, 'ask');
});
