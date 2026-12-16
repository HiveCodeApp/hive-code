import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Engine } from '../packages/core/src/engine.ts';

test('a killed overnight host keeps approved edits, expires unanswered requests and catches up once', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-night-crash-'));
  let engine: Engine;
  t.after(async () => {
    try {
      await engine?.close();
    } finally {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
    }
  });
  const file = join(cwd, 'math.mts');
  const source = () => readFileSync(file, 'utf8');
  const sum = 'export const sum = (a: number, b: number) => a + b;\n';
  const double = 'export const double = (n: number) => sum(n, n);\n';
  const key = randomUUID();
  const evening = Date.UTC(2026, 11, 15, 22);
  const hour = 3_600_000;
  const edit = {
    kind: 'create',
    provider: 'codex',
    accountId: randomUUID(),
    prompt: 'Implement sum and double.',
    at: evening,
  } as const;
  const audit = { ...edit, accountId: randomUUID(), prompt: 'Inspect the source.', at: evening + 4 * hour };

  const host = fork(new URL('./fixtures/overnight-host.ts', import.meta.url), [], {
    execArgv: ['--import', 'tsx'],
    windowsHide: true,
    timeout: 25_000,
    killSignal: 'SIGKILL',
  });
  const exit = once(host, 'exit');
  const ready = once(host, 'message');
  let checkpoint: { id: string; auditId: string; stale: string };
  try {
    host.send({ cwd, key, edit, audit });
    const [message] = await Promise.race([
      ready,
      exit.then(() => {
        throw Error('Overnight host exited before the second approval');
      }),
    ]);
    checkpoint = message;
    assert.equal(source(), sum);
  } finally {
    if (!host.killed && host.exitCode === null) host.kill('SIGKILL');
    await exit;
  }

  const { id, auditId, stale } = checkpoint;
  const calls: unknown[] = [];
  const open = () =>
    new Engine({
      cwd,
      db: join(cwd, 'project.sqlite'),
      available: ['codex'],
      autoTitles: () => false,
      // The machine default changed overnight. Both saved schedules still require Ask.
      permission: () => 'auto',
      now: () => evening + 9 * hour,
      blocked: () => null,
      run: async ({ accountId, sessionId, permission, approve, emit }) => {
        calls.push([accountId, sessionId, permission]);
        if (accountId === audit.accountId) {
          emit({ type: 'text', text: 'Checked the source.' });
          return;
        }
        // The scripted adapter inspects partial work before continuing a session.
        assert.equal(source(), sum);
        if (!(await approve('Add the double function?'))) return;
        appendFileSync(file, double);
        emit({ type: 'text', text: 'Added double.' });
      },
    });
  engine = open();
  const thread = () => engine.list.find((item) => item.id === id)!;
  const decide = (approval: string) => ({ kind: 'decide', id, approval, accept: true }) as const;
  const rejectStale = () =>
    assert.throws(() => engine.command(randomUUID(), decide(stale)), /Decision expired/);
  const tick = async () => {
    engine.tick();
    await settle();
  };

  assert.equal(engine.command(key, edit), id);
  assert.equal(engine.list.length, 2);
  assert.equal(thread().status, 'interrupted');
  assert.equal(thread().approval, undefined);
  assert.equal(thread().session, 'evening');
  assert.ok(
    thread().messages.some((m) => m.text.startsWith('Expired approval request') && m.text.includes('double')),
  );
  rejectStale();
  assert.deepEqual(calls, []);
  await tick();
  await tick();
  assert.deepEqual(calls, [[audit.accountId, undefined, 'ask']]);
  const caughtUp = engine.list.find((item) => item.id === auditId)!;
  assert.equal(caughtUp.status, 'idle');
  assert.equal(caughtUp.schedule, undefined);
  assert.equal(thread().status, 'interrupted');

  const retry = { kind: 'retry', id } as const;
  const retryKey = randomUUID();
  engine.command(retryKey, retry);
  await tick();
  assert.equal(thread().status, 'approval');
  const fresh = thread().approval!.id;
  assert.notEqual(fresh, stale);
  rejectStale();
  assert.equal(source(), sum);
  const answerKey = randomUUID();
  const answer = decide(fresh);
  engine.command(answerKey, answer);
  await settle();
  assert.equal(thread().status, 'idle');

  // Deliver the three client requests again after an update restart.
  engine.setDraining(true);
  await engine.closeForUpdate();
  engine = open();
  const revision = engine.revision;
  assert.equal(engine.command(key, edit), id);
  assert.equal(engine.command(retryKey, retry), id);
  assert.equal(engine.command(answerKey, answer), id);
  await tick();
  assert.equal(engine.revision, revision);
  assert.deepEqual(calls, [
    [audit.accountId, undefined, 'ask'],
    [edit.accountId, 'evening', 'ask'],
  ]);
  assert.equal(source(), sum + double);
  const math = await import(pathToFileURL(file).href);
  assert.equal(math.double(21), 42);
});
