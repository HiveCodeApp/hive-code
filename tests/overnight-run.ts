// A real-time M3 run. No connection to user projects, provider CLIs or desktop state.
// Use a separate command so ordinary test runs can never start an eight-hour wait.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { background } from '../apps/desktop/src/background.ts';
import { command } from '../packages/contracts/src/index.ts';
import { createBackup, restoreBackup, verifyBackup } from '../packages/core/src/backup.ts';
import type { Adapter } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { ProviderError } from '../packages/providers/src/types.ts';

const mode = process.argv[2];
if (process.argv.length !== 3 || (mode !== '--quick' && mode !== '--overnight'))
  throw Error('Choose --quick or --overnight (eight hours).');
const full = mode === '--overnight';
const hour = 3600_000;
// Each scheduled turn adds one executable regression to a copy of Hive's own
// TypeScript classifier. Only literal test cases from this file can become code.
const cases = [
  ['Build the app', 'build'],
  ['Run the unit tests', 'test'],
  ['Train the classifier locally', 'ml'],
  ['Simulate a fluid flow', 'compute'],
  ['Render a 3D scene', 'graphics'],
  ['Explain CUDA', 'general'],
  ['Compile the project', 'build'],
  ['Test the new implementation', 'test'],
] as const;
const spacing = full ? hour : 1500;
const started = Date.now();
const startClock = performance.now();
const root = mkdtempSync(join(tmpdir(), 'hive-elapsed-'));
const cwd = join(root, 'project');
const suite = join(cwd, 'check.mts');
const work = randomUUID(),
  secondary = randomUUID();
const alerts: string[] = [];
const attention = background(root, (text) => alerts.push(text));
const stop = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => stop.abort());
let engine: Engine | undefined;
let edits = 0,
  limitCalls = 0,
  resumed = 0,
  missed = 0,
  quiet = 0;
let reset = 0,
  held = false;
let peakBytes = 0,
  peakRss = 0;
function sample() {
  peakBytes = Math.max(peakBytes, engine!.storage().databaseBytes ?? 0);
  peakRss = Math.max(peakRss, process.memoryUsage.rss());
  console.log(
    JSON.stringify({
      elapsedSeconds: Math.floor((performance.now() - startClock) / 1000),
      edits,
      limitCalls,
      resumed,
      missed,
      quiet,
      peakBytes,
      peakRss,
    }),
  );
}
function verify() {
  execFileSync(process.execPath, [suite], {
    cwd,
    timeout: 15_000,
    windowsHide: true,
    stdio: 'pipe',
    env: { SystemRoot: process.env.SystemRoot },
  });
}
const run: Adapter = async (input) => {
  const { prompt, accountId, signal, emit, sessionId } = input;
  assert.equal(input.provider, 'codex');
  assert.equal(input.cwd, cwd);
  const task = prompt.match(/case=(quota|edit|missed|quiet)\b/)?.[1];
  assert.ok(task);
  assert.equal(accountId, task === 'quota' ? secondary : work);
  if (task === 'quota') {
    assert.equal(sessionId, undefined);
    if (++limitCalls === 1) {
      reset = Date.now() + (full ? hour : 3500);
      emit({ type: 'usage', windows: [{ label: '5h', status: 'rejected', resetsAt: reset }] });
      throw new ProviderError('quota', 'Scripted usage limit', 'codex');
    }
    assert.ok(Date.now() >= reset && limitCalls === 2);
  }
  if (task === 'quiet') {
    quiet++;
    return;
  }
  if (task === 'missed') {
    assert.equal(++missed, 1);
    assert.equal(resumed, 1);
  }
  if (task === 'edit') {
    // A real hourly repeat has one session. The quick pass uses independent
    // one-time schedules instead of changing Hive's allowed repeat periods.
    const continuation = prompt.includes('Hive paused this unfinished turn for a desktop update.');
    if (continuation || (full && edits > 0)) assert.equal(sessionId, 'edit-session');
    else {
      assert.equal(sessionId, undefined);
      emit({ type: 'session', text: 'edit-session' });
    }
    if (continuation) {
      assert.equal(edits, 4);
      assert.equal(++resumed, 1);
    } else {
      const due = started + 1000 + edits * spacing;
      const now = Date.now();
      assert.ok(now >= due, 'scheduled edit started early');
      if (full) assert.ok(now - due < 60_000, 'scheduled edit ran over a minute late');
      const [request, expected] = cases[edits++];
      writeFileSync(
        suite,
        'assert.equal(inferCompute(' +
          JSON.stringify(request) +
          ').workload,' +
          JSON.stringify(expected) +
          ');\n',
        { flag: 'a' },
      );
      if (edits === 4) {
        held = true;
        emit({ type: 'status', text: 'Test written. Verification pending.' });
        await wait(60_000, undefined, { signal });
        throw Error('The update did not interrupt the turn.');
      }
    }
  }
  verify();
  emit({ type: 'text', text: 'All current checks passed.' });
};
const open = (db: string) =>
  new Engine({
    cwd,
    db,
    run,
    available: ['codex'],
    autoTitles: () => false,
    permission: () => 'auto',
    connected: (p, id) => p === 'codex' && (id === work || id === secondary),
    blocked: (n) => (n ? 'One turn at a time' : null),
  });
try {
  mkdirSync(cwd);
  copyFileSync(
    new URL('../packages/worker/src/task-compute.ts', import.meta.url),
    join(cwd, 'classifier.mts'),
  );
  writeFileSync(
    suite,
    "import assert from 'node:assert/strict';\nimport {inferCompute} from './classifier.mts';\n",
  );
  attention.save({ notifications: true, keepRunning: true });
  attention.observe([], false);
  const db = join(root, 'project.sqlite');
  engine = open(db);
  const create = (name: string, at: number, repeat = false) => {
    const body = command.parse({
      kind: 'create',
      provider: 'codex',
      accountId: name === 'quota' ? secondary : work,
      prompt: 'case=' + name,
      at,
      ...(repeat && { interval: 'hourly', runs: cases.length }),
    });
    const key = randomUUID();
    const id = engine!.command(key, body);
    return { id, replay: () => assert.equal(engine!.command(key, body), id) };
  };
  const quota = create('quota', started);
  const silent = create('quiet', started + 500);
  const tasks = Array.from({ length: full ? 1 : cases.length }, (_, i) =>
    create('edit', started + 1000 + i * spacing, full),
  );
  const finish = startClock + cases.length * spacing;
  let wakeSent = false;
  let nextSample = startClock;
  const thread = (id: string) => engine!.list.find((t) => t.id === id)!;
  while (true) {
    stop.signal.throwIfAborted();
    engine.tick();
    await wait(full ? 300 : 70, undefined, { signal: stop.signal });
    attention.observe(engine.list, false);
    for (const t of engine.list) {
      assert.ok(!['failed', 'approval', 'interrupted'].includes(t.status), t.messages.at(-1)?.text);
    }
    const limited = thread(quota.id);
    if (limited.status === 'blocked') {
      assert.ok(!wakeSent);
      engine.command(
        randomUUID(),
        command.parse({ kind: 'sleepUntilReset', id: quota.id, item: limited.queue[0].id, at: reset }),
      );
      wakeSent = true;
    }
    if (held) {
      held = false;
      const at = Date.now() + (full ? 30_000 : 750);
      const check = create('missed', at);
      engine.setDraining(true);
      assert.ok(engine.readyToRestart);
      await engine.closeForUpdate();
      engine = undefined;
      assert.ok(Date.now() < at, 'missed check must fall during downtime');
      const backup = join(root, 'snapshot');
      createBackup(db, backup);
      verifyBackup(backup);
      const restored = join(root, 'restored.sqlite');
      restoreBackup(backup, restored);
      await wait(Math.max(0, at + 150 - Date.now()), undefined, { signal: stop.signal });
      assert.ok(Date.now() >= at);
      engine = open(restored);
      for (const req of [...tasks, quota, silent, check]) req.replay();
      assert.equal(thread(check.id).schedule?.at, at);
    }
    if (performance.now() >= nextSample) {
      sample();
      nextSample += spacing;
    }
    if (
      performance.now() >= finish &&
      engine.list.every((t) => !t.schedule && !t.queue.length && !t.active && t.status === 'idle')
    )
      break;
    assert.ok(performance.now() < finish + 60000, 'host failed to become idle');
  }
  verify();
  assert.equal(readFileSync(suite, 'utf8').match(/assert\.equal/g)?.length, cases.length);
  assert.deepEqual([edits, limitCalls, resumed, missed, quiet], [cases.length, 2, 1, 1, 1]);
  assert.equal(thread(silent.id).settled, true);
  assert.deepEqual(alerts, ['A thread paused at a usage limit.']);
  sample();
  console.log('Elapsed workload passed with scripted accounts.');
} finally {
  try {
    await engine?.close();
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}
