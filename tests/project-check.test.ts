import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { projectCheck } from '../apps/server/src/project-check.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { profileEnv } from '../packages/providers/src/process.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';
import type { Inventory } from '../packages/worker/src/inventory.ts';
import { runtimeMaxAge, type RuntimeEvidence } from '../packages/worker/src/runtime-evidence.ts';

const GiB = 2 ** 30;
const gpu = { name: 'NVIDIA private GPU', vramBytes: 12 * GiB, driver: null };
const inventory: Inventory = {
  os: 'Linux',
  arch: 'x64',
  cpu: 'test',
  physicalCores: 4,
  logicalCores: 8,
  memoryBytes: 16 * GiB,
  gpus: [gpu],
  graphicsStatus: 'detected',
  battery: null,
  warnings: [],
};
const checkedAt = 1_800_000_000_000;
const passed = { backend: 'cuda', torch: true } as const;
const proof = { stamp: 'a'.repeat(64), evidence: { checkedAt, cards: [passed] } };

function project(t: TestContext, withEnv = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-private-project-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  if (withEnv) mkdirSync(join(cwd, '.venv'));
  return cwd;
}

function hold() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

test('only an explicit check with a local .venv and supported inventory probes the open project', async (t) => {
  const cwd = project(t, false);
  let stamp: string | null = null;
  const calls: { root: string; cards: { name: string }[] }[] = [];
  const check = projectCheck(
    cwd,
    () => {},
    async (root, cards) => {
      calls.push({ root, cards });
      return proof;
    },
    () => stamp,
    () => checkedAt,
  );
  t.after(() => check.close());
  assert.equal(check.state(), undefined);
  assert.equal(check.start(inventory), false);
  mkdirSync(join(cwd, '.venv'));
  assert.equal(check.state(true)?.phase, 'idle');
  assert.equal(check.start(null), false);
  for (const gpus of [[], [{ ...gpu, name: 'Intel' }], Array(17).fill(gpu)])
    assert.equal(check.start({ ...inventory, gpus }), false);
  assert.ok(check.start(inventory));
  assert.equal(check.state()?.phase, 'missing');
  assert.equal(check.busy(), false);
  stamp = proof.stamp;
  check.state(true);
  await settle();
  assert.equal(calls.length, 0);
  assert.ok(check.start(inventory));
  assert.equal(check.state()?.phase, 'checking');
  assert.equal(check.start(inventory), false);
  await settle();
  assert.deepEqual(calls, [{ root: cwd, cards: inventory.gpus }]);
  assert.deepEqual(check.state(), { phase: 'complete', runtime: proof.evidence });
  check.reset();
  assert.equal(check.state()?.phase, 'idle');
  assert.equal(check.state()?.runtime, undefined);
  assert.throws(() => check.interpreter(checkedAt));
});

test('rechecking withdraws proof immediately and late success cannot undo cancellation or close', async (t) => {
  let gate: ReturnType<typeof hold> | undefined;
  let notifications = 0;
  const signals: AbortSignal[] = [];
  const check = projectCheck(
    project(t),
    () => notifications++,
    async (_, __, signal) => {
      signals.push(signal);
      await gate?.pending;
      return proof;
    },
    () => proof.stamp,
    () => checkedAt,
  );
  t.after(async () => {
    gate?.release();
    await check.close();
  });
  assert.ok(check.start(inventory));
  await settle();
  assert.ok(check.state()?.runtime);
  gate = hold();
  assert.ok(check.start(inventory));
  assert.equal(check.state()?.runtime, undefined);
  await settle();
  check.cancel();
  assert.ok(signals[1].aborted);
  gate.release();
  await settle();
  assert.equal(check.state()?.phase, 'cancelled');
  assert.equal(check.state()?.runtime, undefined);
  gate = hold();
  assert.ok(check.start(inventory));
  await settle();
  const before = notifications;
  const closing = check.close();
  assert.ok(signals[2].aborted);
  assert.ok(check.busy());
  gate.release();
  await closing;
  assert.equal(check.busy(), false);
  assert.equal(check.state()?.runtime, undefined);
  assert.equal(notifications, before);
  assert.equal(check.start(inventory), false);
});

test('project, probe and launch stamps must agree, and expired proof never revives', async (t) => {
  const cwd = project(t);
  let now = checkedAt;
  let stamp = 'b'.repeat(64);
  const check = projectCheck(
    cwd,
    () => {},
    async () => proof,
    () => stamp,
    () => now,
  );
  t.after(() => check.close());
  const run = async () => {
    assert.ok(check.start(inventory));
    await settle();
    return check.state()?.phase;
  };
  assert.equal(await run(), 'unknown');
  stamp = proof.stamp;
  assert.ok(check.start(inventory));
  stamp = 'c'.repeat(64);
  await settle();
  assert.equal(check.state()?.phase, 'unknown');
  stamp = proof.stamp;
  assert.equal(await run(), 'complete');
  const bin = process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python'];
  assert.equal(check.interpreter(checkedAt), join(cwd, '.venv', ...bin));
  assert.throws(() => check.interpreter(checkedAt - 1));
  stamp = 'd'.repeat(64);
  assert.throws(() => check.interpreter(checkedAt));
  assert.equal(check.state()?.phase, 'expired');
  stamp = proof.stamp;
  assert.equal(check.state()?.runtime, undefined);
  for (const age of [runtimeMaxAge, -1]) {
    assert.equal(await run(), 'complete');
    now = checkedAt + runtimeMaxAge - 1;
    assert.ok(check.state()?.runtime);
    now = checkedAt + age;
    assert.equal(check.state()?.phase, 'expired');
    now = checkedAt;
    assert.throws(() => check.interpreter(checkedAt));
  }
});

test('invalid project evidence is withheld, while a valid negative result cannot authorize Python', async (t) => {
  const cwd = project(t);
  let now = checkedAt;
  let evidence: unknown;
  const check = projectCheck(
    cwd,
    () => {},
    async () => {
      if (evidence instanceof Error) throw evidence;
      return evidence === null ? null : { stamp: proof.stamp, evidence: evidence as RuntimeEvidence };
    },
    () => proof.stamp,
    () => now,
  );
  t.after(() => check.close());
  const cards = (...cards: unknown[]) => ({ checkedAt, cards });
  const timed = (time: number) => ({ ...proof.evidence, checkedAt: time });
  const invalid: [string, unknown, number?][] = [
    ['absent', null],
    ['error', Error(cwd)],
    ['no result', cards(null)],
    ['card count', cards(passed, passed)],
    ['backend', cards({ backend: 'rocm', torch: true })],
    ['missing outcome', cards({ backend: 'cuda' })],
    ['nonboolean', cards({ ...passed, torch: 1 })],
    ['driver', cards({ ...passed, driver: true })],
    ['private card field', cards({ ...passed, path: cwd })],
    ['private project field', { ...proof.evidence, path: cwd }],
    ['expired', timed(checkedAt - runtimeMaxAge)],
    ['future', timed(checkedAt + 1)],
    ['zero', timed(0), 1],
    ['fraction', timed(checkedAt - 0.5)],
    ['unsafe integer', timed(2 ** 53), 2 ** 53],
  ];
  for (const [label, result, time = checkedAt] of invalid) {
    evidence = result;
    now = time;
    assert.ok(check.start(inventory));
    await settle();
    assert.equal(check.state()?.phase, 'unknown', label);
    assert.equal(check.state()?.runtime, undefined, label);
  }
  now = checkedAt;
  evidence = cards({ ...passed, torch: false });
  assert.ok(check.start(inventory));
  await settle();
  assert.deepEqual(check.state(), { phase: 'complete', runtime: evidence });
  assert.throws(() => check.interpreter(checkedAt));
});

const task = {
  kind: 'create',
  provider: 'codex',
  prompt: 'Train the PyTorch model locally on CUDA',
} as const;

function harness(t: TestContext) {
  const cwd = project(t);
  const host: ComputeHost = {
    local: true,
    id: 'local',
    ageMs: 0,
    agents: 0,
    separatePython: true,
    projectCheckedAt: checkedAt,
    gpus: [{ ...gpu, projectTorch: true, runtime: { ...passed, driver: true } }],
    cpuPercent: 10,
    memoryAvailable: 12 * GiB,
    memoryTotal: 16 * GiB,
    diskAvailable: 80 * GiB,
    diskTotal: 120 * GiB,
    gpuBusy: false,
    onBattery: false,
  };
  const calls: AdapterInput[] = [];
  const gate = hold();
  let acquiring = false;
  const engine: Engine = new Engine({
    cwd,
    db: ':memory:',
    available: ['codex'],
    autoTitles: () => false,
    blocked: () => null,
    hardware: (reserved) => ({ ...host, gpuBusy: !reserved && engine.gpuBusy }),
    workspace: async (id) => {
      acquiring = true;
      await gate.pending;
      return join(cwd, id);
    },
    run: async (input) => {
      calls.push(input);
      input.emit({ type: 'text', text: 'Done.' });
    },
  });
  t.after(() => {
    gate.release();
    return engine.close();
  });
  return { engine, host, calls, acquiring: () => acquiring, release: gate.release };
}

test('a GPU turn uses only its own project check and keeps the interpreter path out of chat', async (t) => {
  const { engine, host, calls } = harness(t);
  delete host.gpus[0].runtime;
  delete host.projectCheckedAt;
  const id = engine.command(randomUUID(), task);
  engine.tick();
  const [thread] = engine.list;
  assert.equal(thread.status, 'queued');
  assert.match(thread.reason!, /project PyTorch/i);
  assert.equal(calls.length, 0);
  host.projectCheckedAt = checkedAt;
  engine.tick();
  await settle();
  assert.equal(thread.status, 'idle');
  assert.equal(thread.lastCompute?.use, 'gpu');
  assert.ok(thread.lastCompute?.projectRuntime);
  assert.doesNotMatch(JSON.stringify(thread), /hive-private-project-|HIVE_PROJECT_PYTHON|projectCheckedAt/);
  host.projectCheckedAt = checkedAt + 1;
  for (const prompt of ['Run that again', 'Explain the algorithm']) {
    engine.command(randomUUID(), { kind: 'send', mode: 'queue', id, prompt });
    engine.tick();
    await settle();
  }
  assert.deepEqual(
    calls.map((input) => input.projectCheckedAt),
    [checkedAt, checkedAt + 1, undefined],
  );
  for (const input of calls.slice(0, 2)) {
    assert.match(input.prompt, /HIVE_PROJECT_PYTHON/);
    assert.doesNotMatch(input.prompt, /hive-private-project-|private GPU/);
    assert.equal(input.prompt.includes(String(input.projectCheckedAt)), false);
  }
  assert.doesNotMatch(calls[2].prompt, /HIVE_PROJECT_PYTHON/);
  assert.doesNotMatch(JSON.stringify(thread), /hive-private-project-|HIVE_PROJECT_PYTHON|projectCheckedAt/);
});

for (const change of ['new project check', 'removed environment', 'unverified GPU'] as const) {
  test('provider launch stops after workspace setup detects a change · ' + change, async (t) => {
    const h = harness(t);
    h.engine.command(randomUUID(), { ...task, isolated: true });
    h.engine.tick();
    await settle();
    assert.ok(h.acquiring());
    assert.ok(h.engine.gpuBusy);
    assert.equal(h.calls.length, 0);
    if (change === 'new project check') h.host.projectCheckedAt = checkedAt + 1;
    if (change === 'removed environment') delete h.host.separatePython;
    if (change === 'unverified GPU') delete h.host.gpus[0].projectTorch;
    h.release();
    await settle();
    const [thread] = h.engine.list;
    assert.equal(thread.status, 'failed');
    assert.match(thread.messages.at(-1)!.text, /changed before launch/);
    assert.equal(h.calls.length, 0);
    assert.equal(h.engine.gpuBusy, false);
  });
}

test('CLI profiles discard inherited and profile-supplied project Python unless explicitly selected', () => {
  const previous = process.env.HIVE_PROJECT_PYTHON;
  const overrides = { CODEX_HOME: 'codex', CLAUDE_CONFIG_DIR: 'claude', HIVE_PROJECT_PYTHON: 'ignored' };
  const chosen = join(tmpdir(), 'fake trusted project', '.venv', 'bin', 'python');
  try {
    process.env.HIVE_PROJECT_PYTHON = 'inherited';
    for (const provider of ['codex', 'claude'] as const) {
      assert.equal(profileEnv(provider).HIVE_PROJECT_PYTHON, undefined);
      assert.equal(profileEnv(provider, overrides).HIVE_PROJECT_PYTHON, undefined);
      assert.equal(profileEnv(provider, overrides, chosen).HIVE_PROJECT_PYTHON, chosen);
      assert.equal(profileEnv(provider, overrides).HIVE_PROJECT_PYTHON, undefined);
    }
  } finally {
    if (previous === undefined) delete process.env.HIVE_PROJECT_PYTHON;
    else process.env.HIVE_PROJECT_PYTHON = previous;
  }
});

test('system Python and a later .venv opt-out never adopt the project interpreter', async (t) => {
  const { engine, calls } = harness(t);
  const id = engine.command(randomUUID(), task);
  engine.tick();
  await settle();
  for (const prompt of [
    'Run it again without the .venv',
    'Repeat it',
    'Train the PyTorch model using system Python with CUDA',
  ]) {
    engine.command(randomUUID(), { kind: 'send', mode: 'queue', id, prompt });
    engine.tick();
    await settle();
  }
  assert.deepEqual(
    calls.map((c) => c.projectCheckedAt),
    [checkedAt, undefined, undefined, undefined],
  );
  for (const c of calls.slice(1)) assert.doesNotMatch(c.prompt, /HIVE_PROJECT_PYTHON/);
});

test('an unsupported integrated adapter cannot invalidate a checked PyTorch card', async (t) => {
  const { engine, host, calls } = harness(t);
  host.gpus.unshift({ name: 'Intel UHD Graphics', vramBytes: null });
  engine.command(randomUUID(), { ...task, prompt: 'Train the PyTorch model locally' });
  engine.tick();
  await settle();
  assert.equal(calls[0].projectCheckedAt, checkedAt);
});
