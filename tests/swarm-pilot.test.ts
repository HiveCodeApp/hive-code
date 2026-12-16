import assert from 'node:assert/strict';
import { execFileSync, fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Command } from '../packages/contracts/src/index.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { openWorkspaces } from '../packages/worker/src/workspaces.ts';

function git(cwd: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Hive pilot',
      '-c',
      'user.email=pilot@example.invalid',
      '-c',
      'core.autocrlf=false',
      ...args,
    ],
    {
      cwd,
      windowsHide: true,
      timeout: 10000,
      encoding: 'utf8',
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
    },
  ).trim();
}

// Git checkout creation is asynchronous. Wait for observable progress without
// advancing the scheduler or assuming a fixed number of event loop turns.
async function until(description: string, ready: () => boolean) {
  const deadline = performance.now() + 15000;
  while (!ready()) {
    if (performance.now() > deadline) assert.fail('Timed out waiting for ' + description);
    await delay(10);
  }
}

for (const provider of ['codex', 'claude'] as const) {
  const peer = provider === 'codex' ? 'claude' : 'codex';
  test(`scripted M2 pilot: ${provider} delegates to ${peer} under pressure, restart and cancellation`, async (t) => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-pilot-')));
    const root = join(dir, 'data');
    const project = join(dir, 'project');
    let close = async () => {};
    t.after(async () => {
      try {
        await close();
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      }
    });
    mkdirSync(root, { mode: 0o700 });
    mkdirSync(project);
    git(project, 'init', '-q');
    git(project, 'config', 'core.autocrlf', 'false');
    const answer = (cwd: string) => readFileSync(join(cwd, 'answer.txt'), 'utf8');
    writeFileSync(join(project, 'answer.txt'), '41\n');
    git(project, 'add', 'answer.txt');
    git(project, 'commit', '-qm', 'baseline');
    const head = git(project, 'rev-parse', 'HEAD');
    const branch = git(project, 'symbolic-ref', 'HEAD');

    let workspaces = openWorkspaces(root, project);
    let limit = 1;
    const pressure = 'Waiting for a pilot slot';
    const calls: AdapterInput[] = [];
    const turns = (model: string) => calls.filter((call) => call.model === model);
    let finishOther!: () => void;
    const config: ConstructorParameters<typeof Engine>[0] = {
      cwd: project,
      db: join(root, 'engine.sqlite'),
      workspace: (id, signal) => workspaces.acquire(id, signal),
      available: [provider, peer],
      parallelShared: () => true,
      autoTitles: () => false,
      blocked: (active) => (active >= limit ? pressure : null),
      run: async (input) => {
        calls.push(input);
        const { model, cwd, signal, approve, emit } = input;
        if (model === 'lead') {
          const marker = /HIVE_DELEGATE [a-f0-9-]{36} /.exec(input.prompt);
          assert.ok(marker);
          const text =
            marker[0] +
            JSON.stringify([
              { slot: 1, brief: 'Fix the calculation.' },
              { slot: 2, brief: 'Write the calculation notes.' },
              { slot: 3, brief: 'Verify the fix and its documentation.' },
            ]);
          input.onFinalText?.(text);
          emit({ type: 'text', text });
          return;
        }
        if (model === 'writer') {
          if (!(await approve('Correct the answer?'))) return;
          signal.throwIfAborted();
          writeFileSync(join(cwd, 'answer.txt'), '42\n');
          await approve('Publish the result?');
          return;
        }
        if (model === 'parallel' && turns(model).length === 1) throw Error('Usage limit reached');
        if (model === 'other' && turns(model).length === 1) {
          emit({ type: 'text', text: 'Independent question answered.' });
          return;
        }
        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
          if (model === 'other') finishOther = resolve;
        });
        if (!signal.aborted) emit({ type: 'text', text: 'Independent task finished.' });
      },
    };
    let engine = new Engine(config);
    close = async () => {
      await engine.close();
      workspaces.close();
    };
    const command = (input: Command) => engine.command(randomUUID(), input);
    const thread = (id: string) => engine.list.find((item) => item.id === id)!;
    const lead = command({
      kind: 'create',
      provider,
      chatMode: 'swarm',
      delegate: true,
      model: 'lead',
      isolated: true,
      prompt: 'Fix the answer to six times seven.',
      reviewers: [
        { provider: peer, focus: 'Fix the answer', model: 'writer' },
        { provider, focus: 'Document the calculation', model: 'parallel' },
        { provider, focus: 'Check the edit', model: 'dependent', after: [1, 2] },
      ],
    });
    engine.tick();
    await until('agent selection', () => thread(lead).status === 'waiting');
    const [writer, parallel, dependent] = thread(lead).children;
    assert.deepEqual(thread(dependent).prerequisite, [writer, parallel]);
    engine.tick();
    const checkDependency = () => {
      assert.equal(thread(dependent).status, 'queued');
      assert.ok(thread(dependent).reason);
      assert.equal(thread(dependent).active, undefined);
      assert.equal(turns('dependent').length, 0);
    };
    await until('writer approval', () => !!thread(writer).approval);
    const checkout = workspaces.path(lead)!;
    assert.ok(checkout && checkout !== project);
    assert.equal(calls[0].cwd, checkout);
    assert.equal(calls[0].provider, provider);
    assert.equal(calls[1].cwd, checkout);
    assert.equal(calls[1].provider, peer);
    assert.ok(!calls[1].readOnly);
    assert.notEqual(Number(answer(checkout)), 6 * 7);
    assert.equal(thread(parallel).reason, pressure);
    checkDependency();

    // The older sibling must yield the next slot to a newly arrived lead.
    const other = command({ kind: 'create', provider, model: 'other', prompt: 'What is the status?' });
    limit = 2;
    engine.tick();
    await until('independent answer', () => thread(other).status === 'idle');
    assert.equal(turns('other')[0].cwd, project);
    assert.equal(thread(parallel).reason, pressure);
    assert.equal(turns('parallel').length, 0);
    engine.tick();
    await until('quota pause', () => thread(parallel).status === 'blocked');
    checkDependency();

    const accept = {
      kind: 'decide',
      id: writer,
      approval: thread(writer).approval!.id,
      accept: true,
    } as const;
    command(accept);
    assert.throws(() => command(accept), /Decision expired/);
    await until('second approval', () => !!thread(writer).approval);
    const expired = thread(writer).approval!.id;
    assert.equal(Number(answer(checkout)), 6 * 7);

    // Close leaves the in-flight turn in SQLite, as after service loss.
    await engine.close();
    workspaces.close();
    workspaces = openWorkspaces(root, project);
    engine = new Engine(config);
    engine.tick();
    assert.equal(thread(writer).status, 'interrupted');
    assert.equal(thread(writer).approval, undefined);
    assert.throws(() => command({ ...accept, approval: expired }), /Decision expired/);
    assert.equal(thread(parallel).status, 'blocked');
    assert.equal(workspaces.path(lead), checkout);
    assert.match(git(checkout, 'diff', '--', 'answer.txt'), /-41\r?\n\+42/);
    checkDependency();

    command({ kind: 'resume', id: parallel });
    command({ kind: 'send', id: other, prompt: 'Finish the independent task.', mode: 'queue' });
    engine.tick();
    await until('both live turns', () => turns('parallel').length === 2 && turns('other').length === 2);
    const stalled = turns('parallel')[1];
    assert.equal(stalled.cwd, checkout);
    assert.equal(stalled.signal.aborted, false);
    checkDependency();
    command({ kind: 'stop', id: lead });
    assert.equal(stalled.signal.aborted, true);
    assert.equal(turns('other')[1].signal.aborted, false);
    assert.equal(thread(other).status, 'running');
    finishOther();
    await until('independent completion', () => thread(other).status === 'idle');
    engine.tick();
    for (const id of [lead, writer, dependent, parallel]) {
      assert.equal(thread(id).status, 'stopped');
      assert.equal(thread(id).active, undefined);
      assert.deepEqual(thread(id).queue, []);
    }
    assert.deepEqual(calls.map((call) => call.model).sort(), [
      'lead',
      'other',
      'other',
      'parallel',
      'parallel',
      'writer',
    ]);
    assert.match((await workspaces.inspect(lead))!, /changes/);
    assert.equal(await workspaces.clean(lead), false);
    const ledger = new DatabaseSync(join(root, 'workspaces', 'ownership.sqlite'), { readOnly: true });
    try {
      const row = ledger
        .prepare('SELECT event FROM workspace_audit WHERE id=? ORDER BY rowid DESC LIMIT 1')
        .get(lead);
      assert.equal(row?.event, 'blocked');
    } finally {
      ledger.close();
    }
    assert.equal(answer(checkout), '42\n');
    assert.equal(answer(project), '41\n');
    assert.equal(git(project, 'rev-parse', 'HEAD'), head);
    assert.equal(git(project, 'symbolic-ref', 'HEAD'), branch);
    assert.equal(git(project, 'status', '--porcelain'), '');
  });
}

test('a hard stop after an edit expires the pending decision and keeps the join held', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-interrupted-team-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const worker = fork(new URL('./fixtures/swarm-interrupt.ts', import.meta.url), [], {
    execArgv: ['--import', 'tsx'],
    windowsHide: true,
    timeout: 25000,
    killSignal: 'SIGKILL',
  });
  const exit = new Promise<void>((resolve, reject) => {
    worker.once('error', reject);
    worker.once('exit', () => resolve());
  });
  let checkpoint: { lead: string; approval: string } | undefined;
  worker.on('message', (data: { lead: string; approval: string }) => {
    checkpoint = data;
  });
  try {
    worker.send(dir);
    await until(
      'durable approval checkpoint',
      () => !!checkpoint || worker.exitCode !== null || !!worker.signalCode,
    );
    assert.ok(checkpoint);
    assert.ok(worker.kill('SIGKILL'));
  } finally {
    if (!worker.killed && worker.exitCode === null) worker.kill('SIGKILL');
    await exit;
  }
  const { lead, approval } = checkpoint;
  const calls: string[] = [];
  const open = () =>
    new Engine({
      cwd: dir,
      db: join(dir, 'project.sqlite'),
      available: ['codex', 'claude'],
      blocked: () => null,
      run: async (input) => {
        calls.push(input.model ?? 'lead');
      },
    });
  for (let attempt = 0; attempt < 2; attempt++) {
    const engine = open();
    try {
      engine.tick();
      const thread = (id: string) => engine.list.find((t) => t.id === id)!;
      const [schema, parser, integration] = thread(lead).children;
      assert.equal(thread(schema).status, 'idle');
      assert.equal(thread(parser).status, 'interrupted');
      assert.equal(thread(parser).approval, undefined);
      assert.equal(
        thread(parser).messages.filter((m) => m.text.includes('Expired approval request')).length,
        1,
      );
      assert.throws(
        () => engine.command(randomUUID(), { kind: 'decide', id: parser, approval, accept: true }),
        /Decision expired/,
      );
      assert.equal(thread(integration).status, 'queued');
      assert.deepEqual(thread(integration).prerequisite, [schema, parser]);
      assert.equal(thread(integration).queue[0].prerequisiteReport, undefined);
      assert.equal(thread(lead).status, 'waiting');
      assert.deepEqual(calls, []);
      assert.equal(readFileSync(join(dir, 'changes.txt'), 'utf8'), 'one edit\n');
    } finally {
      await engine.close();
    }
  }
});
