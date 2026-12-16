import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, test } from 'node:test';
import {
  admission,
  AdmissionGate,
  hostReport,
  ManagedSet,
  placeRender,
  sampleHost,
  spawnManaged,
  syntheticCandidate,
  syntheticSample,
  type ManagedProcess,
  type RenderJob,
} from '../packages/worker/src/index.ts';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const posix = process.platform !== 'win32';

// ---------------------------------------------------------------- host sampling

describe('host sampling', () => {
  test('sampleHost returns timestamped, finite measurements in bytes', () => {
    const before = Date.now();
    const sample = sampleHost(process.cwd());
    assert.ok(sample.sampledAt >= before && sample.sampledAt <= Date.now());
    for (const key of [
      'cpuPercent',
      'memoryAvailable',
      'memoryTotal',
      'diskAvailable',
      'diskTotal',
    ] as const) {
      assert.ok(Number.isFinite(sample[key]) && sample[key] >= 0, `${key} = ${sample[key]}`);
    }
    assert.ok(sample.cpuPercent <= 100);
    assert.ok(sample.memoryTotal > 0 && sample.memoryAvailable <= sample.memoryTotal);
    assert.ok(sample.diskTotal > 0 && sample.diskAvailable <= sample.diskTotal);
    assert.equal(typeof sample.gpu, 'boolean');
    assert.ok(['delta', 'loadavg'].includes(sample.cpuSource));
  });

  test('sampleHost reports an unreadable path instead of inventing disk numbers', () => {
    const sample = sampleHost('/definitely/not/a/real/path/hive');
    assert.equal(sample.diskTotal, 0);
    assert.ok(sample.errors.some((e) => e.startsWith('disk:')));
    // Judge only the disk fields so real load on the test machine cannot change the reason.
    const diskOnly = syntheticSample({ diskTotal: sample.diskTotal, diskAvailable: sample.diskAvailable });
    assert.equal(admission(diskOnly, 0, 1), 'disk measurement unavailable');
  });

  test('hostReport is JSON-serialisable and labels limits honestly', async () => {
    const report = await hostReport(process.cwd());
    const round = JSON.parse(JSON.stringify(report)) as Record<string, any>;
    assert.equal(round.sample.memoryTotal > 0, true);
    assert.equal(round.limits.enforcement, 'advisory');
    assert.equal(round.gpu.accelerationVerified, false);
    assert.ok(Array.isArray(round.unsupported));
  });
});

// ---------------------------------------------------------------- admission under pressure

describe('admission under synthetic pressure', () => {
  test('admits a healthy host below its limit', () => {
    assert.equal(admission(syntheticSample(), 0, 1), null);
  });

  test('blocks at the job limit', () => {
    assert.match(admission(syntheticSample(), 1, 1) ?? '', /job limit reached: 1 of 1/);
    assert.match(admission(syntheticSample(), 0, 0) ?? '', /admits nothing/);
  });

  test('blocks on low memory, low disk and busy CPU with the measured numbers', () => {
    assert.match(
      admission(syntheticSample({ memoryAvailable: 0.5 * GIB }), 0, 3) ?? '',
      /memory pressure: 0\.5 GiB available/,
    );
    assert.match(
      admission(syntheticSample({ diskAvailable: 1 * GIB }), 0, 3) ?? '',
      /disk pressure: 1\.0 GiB available, 25\.0 GiB needed/,
    );
    assert.match(admission(syntheticSample({ cpuPercent: 97 }), 0, 3) ?? '', /CPU pressure: 97% busy/);
  });

  test('blocks on stall pressure, and ignores it where the host cannot report it', () => {
    assert.match(admission(syntheticSample({ memoryPressure10: 35 }), 0, 3) ?? '', /memory stalls/);
    assert.match(admission(syntheticSample({ ioPressure10: 60 }), 0, 3) ?? '', /I\/O stalls/);
    assert.equal(admission(syntheticSample({ memoryPressure10: null, ioPressure10: null }), 0, 3), null);
  });

  test('treats stale and missing measurements as blocking, not healthy', () => {
    const now = Date.now();
    assert.match(
      admission(syntheticSample({ sampledAt: now - 120_000 }), 0, 3, {}, now) ?? '',
      /stale \(120s old/,
    );
    assert.equal(admission(syntheticSample({ memoryTotal: 0 }), 0, 3), 'memory measurement unavailable');
    assert.equal(admission(syntheticSample({ cpuPercent: Number.NaN }), 0, 3), 'CPU measurement unavailable');
  });

  test('counts the job reservation on top of protected headroom', () => {
    const sample = syntheticSample({ memoryAvailable: 4 * GIB });
    assert.equal(admission(sample, 0, 3), null);
    assert.match(admission(sample, 0, 3, { reserveMemoryBytes: 6 * GIB }) ?? '', /plus job reservation/);
    assert.match(admission(syntheticSample(), 0, 3, { reserveDiskBytes: 400 * GIB }) ?? '', /disk pressure/);
  });

  test('gate needs sustained recovery after pressure before admitting again', () => {
    const gate = new AdmissionGate({ limit: 2, recoverySamples: 3, recoveryMs: 10_000 });
    const t0 = 1_000_000;
    const at = (offset: number, overrides = {}) => syntheticSample({ sampledAt: t0 + offset, ...overrides });

    assert.equal(gate.evaluate(at(0), 0, t0), null);
    assert.match(gate.evaluate(at(1_000, { cpuPercent: 99 }), 0, t0 + 1_000) ?? '', /CPU pressure/);

    // Pressure clears, but one good sample is not recovery.
    assert.match(gate.evaluate(at(2_000), 0, t0 + 2_000) ?? '', /recovering from pressure: 1 of 3/);
    // Re-reading the same sample does not count twice.
    assert.match(gate.evaluate(at(2_000), 0, t0 + 2_000) ?? '', /recovering from pressure: 1 of 3/);
    assert.match(gate.evaluate(at(7_000), 0, t0 + 7_000) ?? '', /2 of 3/);
    // Enough samples but not yet enough time.
    assert.match(gate.evaluate(at(9_000), 0, t0 + 9_000) ?? '', /3 of 3 clear samples over 7s of 10s/);
    // A relapse restarts the count.
    assert.match(
      gate.evaluate(at(10_000, { memoryAvailable: 0.2 * GIB }), 0, t0 + 10_000) ?? '',
      /memory pressure/,
    );
    assert.match(gate.evaluate(at(11_000), 0, t0 + 11_000) ?? '', /1 of 3/);
    assert.match(gate.evaluate(at(16_000), 0, t0 + 16_000) ?? '', /2 of 3/);
    assert.equal(gate.evaluate(at(21_000), 0, t0 + 21_000), null);
    // The job limit is not pressure and needs no recovery.
    assert.match(gate.evaluate(at(22_000), 2, t0 + 22_000) ?? '', /job limit reached/);
    assert.equal(gate.evaluate(at(23_000), 1, t0 + 23_000), null);
  });
});

// ---------------------------------------------------------------- managed process trees

const IDLE = 'setInterval(()=>{},1000)';
const SLEEPER = `console.log(process.pid);${IDLE}`;
const STUBBORN = `process.on('SIGTERM',()=>{});console.log(process.pid);${IDLE}`;

/** A leader that starts one descendant, waits until it is ready, then prints both pids. */
function leader(descendant: string, afterwards: string): string {
  return (
    `const {spawn}=require('node:child_process');` +
    `const c=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:['ignore','pipe','ignore']});` +
    `c.stdout.once('data',d=>{console.log(String(d).trim());console.log(process.pid);${afterwards}});`
  );
}

function readPids(managed: ManagedProcess, count: number): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const stdout = managed.child.stdout;
    if (!stdout) return reject(new Error('stdout is not piped'));
    let buffer = '';
    const timer = setTimeout(() => reject(new Error(`timed out waiting for pids, got: ${buffer}`)), 15_000);
    stdout.on('data', (chunk) => {
      buffer += String(chunk);
      const pids = buffer
        .split('\n')
        .slice(0, -1)
        .map((line) => Number(line.trim()))
        .filter((n) => n > 1);
      if (pids.length >= count) {
        clearTimeout(timer);
        resolve(pids);
      }
    });
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      if (stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')) return false; // exited, awaiting reaping
    } catch {
      return false;
    }
  }
  return true;
}

async function assertDead(pid: number, label: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (alive(pid)) {
    if (Date.now() > deadline) assert.fail(`${label} (pid ${pid}) is still running`);
    await sleep(25);
  }
}

const PIPE_OUT = ['ignore', 'pipe', 'ignore'] as const;

describe('managed process trees', { skip: posix ? false : 'process groups are POSIX-only' }, () => {
  test('cancel stops the whole tree and nothing else', async () => {
    const bystander = spawn(process.execPath, ['-e', IDLE], { stdio: 'ignore' });
    const managed = spawnManaged(process.execPath, ['-e', leader(SLEEPER, '')], { stdio: [...PIPE_OUT] });
    try {
      const [descendant, lead] = await readPids(managed, 2);
      assert.equal(lead, managed.pid);
      assert.ok(descendant !== undefined && alive(descendant));

      const outcome = await managed.cancel('user cancelled');
      assert.equal(outcome.cancelled, true);
      assert.equal(outcome.reason, 'user cancelled');
      assert.equal(outcome.escalated, false);
      assert.equal(outcome.groupGone, true);
      assert.equal(outcome.containment, 'process-group');
      assert.equal(outcome.signal, 'SIGTERM');
      await assertDead(lead!, 'leader');
      await assertDead(descendant, 'descendant');

      assert.ok(bystander.pid !== undefined && alive(bystander.pid), 'an unrelated process must survive');
      // Cancelling again is harmless and returns the same outcome.
      assert.deepEqual(await managed.cancel('again'), outcome);
    } finally {
      managed.child.stdout?.destroy();
      bystander.kill('SIGKILL');
    }
  });

  test('escalates to SIGKILL when a descendant ignores SIGTERM', async () => {
    const managed = spawnManaged(process.execPath, ['-e', leader(STUBBORN, '')], {
      stdio: [...PIPE_OUT],
      graceMs: 200,
    });
    try {
      const [descendant, lead] = await readPids(managed, 2);
      const outcome = await managed.cancel();
      assert.equal(outcome.escalated, true);
      assert.equal(outcome.groupGone, true);
      await assertDead(lead!, 'leader');
      await assertDead(descendant!, 'stubborn descendant');
    } finally {
      managed.child.stdout?.destroy();
    }
  });

  test('sweeps descendants left behind when the leader exits on its own', async () => {
    const managed = spawnManaged(process.execPath, ['-e', leader(SLEEPER, 'process.exit(0)')], {
      stdio: [...PIPE_OUT],
    });
    try {
      const [descendant] = await readPids(managed, 2);
      const outcome = await managed.done;
      assert.equal(outcome.code, 0);
      assert.equal(outcome.cancelled, false);
      assert.equal(outcome.orphansSwept, true);
      assert.equal(outcome.groupGone, true);
      await assertDead(descendant!, 'orphaned descendant');
    } finally {
      managed.child.stdout?.destroy();
    }
  });

  test('a clean exit is reported as such and later cancels signal nothing', async () => {
    const managed = spawnManaged(process.execPath, ['-e', 'process.exit(3)']);
    const outcome = await managed.done;
    assert.equal(outcome.code, 3);
    assert.equal(outcome.cancelled, false);
    assert.equal(outcome.orphansSwept, false);
    assert.equal(outcome.groupGone, true);
    assert.deepEqual(await managed.cancel('late'), outcome);
  });

  test('timeout, abort signal and shutdown all cancel', async () => {
    const timed = await spawnManaged(process.execPath, ['-e', IDLE], { timeoutMs: 150 }).done;
    assert.equal(timed.timedOut, true);
    assert.equal(timed.reason, 'timeout');
    assert.equal(timed.groupGone, true);

    const controller = new AbortController();
    const aborted = spawnManaged(process.execPath, ['-e', IDLE], { signal: controller.signal });
    controller.abort();
    assert.equal((await aborted.done).reason, 'aborted');

    const set = new ManagedSet();
    const a = set.spawn(process.execPath, ['-e', IDLE]);
    const b = set.spawn(process.execPath, ['-e', IDLE]);
    assert.equal(set.size, 2);
    const outcomes = await set.cancelAll();
    assert.deepEqual(
      outcomes.map((o) => o.reason),
      ['shutdown', 'shutdown'],
    );
    assert.ok(outcomes.every((o) => o.groupGone));
    await assertDead(a.pid!, 'set member a');
    await assertDead(b.pid!, 'set member b');
    await sleep(0);
    assert.equal(set.size, 0);
  });

  test('a command that cannot start resolves with the error instead of throwing', async () => {
    const outcome = await spawnManaged('/nonexistent/hive-no-such-binary').done;
    assert.equal(outcome.pid, null);
    assert.ok(outcome.error);
    assert.equal(outcome.cancelled, false);
  });
});

// ---------------------------------------------------------------- placement

const job = (overrides: Partial<RenderJob> = {}): RenderJob => ({
  id: 'clip-1',
  requires: ['ffmpeg', 'codec:h264'],
  needsGpu: false,
  inputBytes: 100 * MIB,
  outputBytes: 50 * MIB,
  scratchBytes: 1 * GIB,
  verifyMs: 2_000,
  ...overrides,
});
const CAPS = ['ffmpeg', 'codec:h264'];
const here = (overrides = {}) =>
  syntheticCandidate({ id: 'laptop', local: true, capabilities: CAPS, ...overrides });
const there = (overrides = {}) => syntheticCandidate({ id: 'tower', capabilities: CAPS, ...overrides });

describe('render placement', () => {
  test('moves the job when the remote gain clearly exceeds uncertainty, and says what moves', () => {
    const result = placeRender(job(), [
      here({ processing: { ms: 600_000, samples: 6, spreadMs: 20_000 } }),
      there({ processing: { ms: 100_000, samples: 6, spreadMs: 10_000 } }),
    ]);
    assert.equal(result.chosen, 'tower');
    assert.equal(result.decision, 'fastest');
    assert.deepEqual(result.moves, { hostId: 'tower', inputBytes: 100 * MIB, outputBytes: 50 * MIB });
    const tower = result.estimates.find((e) => e.hostId === 'tower')!;
    // queue 0 + setup 0 + 100 MiB at 50 MiB/s + render + 50 MiB back + verify
    assert.equal(tower.predictedMs, 2_000 + 100_000 + 1_000 + 2_000);
    assert.match(result.explanation.join('\n'), /Would send 100 MiB of inputs to tower and return 50 MiB/);
    assert.match(result.explanation.join('\n'), /estimates from past runs, not guarantees/);
  });

  test('stays local when transfer overhead outweighs a faster renderer', () => {
    const result = placeRender(job({ inputBytes: 4 * GIB }), [
      here({ processing: { ms: 60_000, samples: 6, spreadMs: 5_000 } }),
      there({ processing: { ms: 20_000, samples: 6, spreadMs: 2_000 }, uploadBytesPerSec: 10 * MIB }),
    ]);
    assert.equal(result.chosen, 'laptop');
    assert.equal(result.moves, null);
    const tower = result.estimates.find((e) => e.hostId === 'tower')!;
    assert.ok(tower.inputTransferMs > 400_000);
    assert.match(result.explanation.join('\n'), /Nothing leaves this machine/);
  });

  test('inputs already on the remote host are not counted as transfer', () => {
    const result = placeRender(job({ inputBytes: 4 * GIB, outputBytes: 0 }), [
      here({ processing: { ms: 600_000, samples: 6, spreadMs: 5_000 } }),
      there({
        processing: { ms: 20_000, samples: 6, spreadMs: 2_000 },
        uploadBytesPerSec: 10 * MIB,
        presentInputBytes: 4 * GIB,
      }),
    ]);
    assert.equal(result.chosen, 'tower');
    assert.deepEqual(result.moves, { hostId: 'tower', inputBytes: 0, outputBytes: 0 });
  });

  test('prefers local when the predicted gain is inside the uncertainty', () => {
    const hosts = (samples: number) => [
      here({ processing: { ms: 140_000, samples: 6, spreadMs: 5_000 } }),
      there({ processing: { ms: 100_000, samples, spreadMs: 5_000 }, presentInputBytes: 100 * MIB }),
    ];
    const weak = placeRender(job({ outputBytes: 0 }), hosts(1));
    assert.equal(weak.chosen, 'laptop');
    assert.equal(weak.decision, 'prefer-local');
    assert.match(weak.explanation[0] ?? '', /within the .* of uncertainty and margin/);
    assert.match(weak.explanation.join('\n'), /weak history, uncertainty widened/);

    // The same numbers with solid history justify the move.
    const solid = placeRender(job({ outputBytes: 0 }), hosts(6));
    assert.equal(solid.chosen, 'tower');
  });

  test('an unmeasured link widens uncertainty and is labelled as assumed', () => {
    const measured = placeRender(job(), [there()]).estimates[0]!;
    const assumed = placeRender(job(), [there({ linkMeasured: false })]).estimates[0]!;
    assert.ok(assumed.uncertaintyMs > measured.uncertaintyMs);
    assert.match(assumed.basis, /link speed is assumed, not measured/);
  });

  test('eliminates untrusted, incompatible, stale, full and pressured hosts with reasons', () => {
    const result = placeRender(job(), [
      here(),
      there({ id: 'stranger', trusted: false }),
      there({ id: 'no-assets', assetsPermitted: false }),
      there({ id: 'old-ffmpeg', capabilities: ['ffmpeg'] }),
      there({ id: 'stale', reportAgeMs: 600_000 }),
      there({ id: 'full', diskAvailable: 10 * MIB }),
      there({ id: 'busy', admissionBlock: 'CPU pressure: 97% busy (limit 90%)' }),
      there({ id: 'unknown', processing: null }),
      there({ id: 'no-link', uploadBytesPerSec: null }),
    ]);
    assert.equal(result.chosen, 'laptop');
    assert.equal(result.decision, 'only-eligible');
    const why = Object.fromEntries(result.rejected.map((r) => [r.hostId, r.reasons.join('; ')]));
    assert.match(why['stranger'] ?? '', /not in the trusted pool/);
    assert.match(why['no-assets'] ?? '', /not permitted to receive/);
    assert.match(why['old-ffmpeg'] ?? '', /missing codec:h264/);
    assert.match(why['stale'] ?? '', /needs a fresh probe/);
    assert.match(why['full'] ?? '', /working disk/);
    assert.match(why['busy'] ?? '', /not admitting work: CPU pressure/);
    assert.match(why['unknown'] ?? '', /benchmark a sample first/);
    assert.match(why['no-link'] ?? '', /upload speed to this host is unknown/);
    assert.ok(result.explanation.some((line) => line.startsWith('Ruled out busy:')));
  });

  test('a missing GPU worker leaves an explainable recovery path', () => {
    const result = placeRender(job({ needsGpu: true }), [
      here(),
      there({ gpuPresent: true, gpuVerified: false }),
    ]);
    assert.equal(result.chosen, null);
    assert.equal(result.decision, 'none');
    assert.equal(result.moves, null);
    const why = Object.fromEntries(result.rejected.map((r) => [r.hostId, r.reasons.join('; ')]));
    assert.match(why['laptop'] ?? '', /no GPU/);
    assert.match(why['tower'] ?? '', /GPU present but acceleration is unverified/);
    assert.match(result.recovery.join('\n'), /test encode on tower/);
    assert.match(result.recovery.join('\n'), /CPU render/);
    assert.equal(result.recovery.at(-1), 'Nothing was started and no data was moved.');

    const verified = placeRender(job({ needsGpu: true }), [
      here(),
      there({ gpuPresent: true, gpuVerified: true }),
    ]);
    assert.equal(verified.chosen, 'tower');
  });

  test('profiles change which hosts qualify', () => {
    const slowLocal = here({ processing: { ms: 600_000, samples: 6, spreadMs: 10_000 } });
    const fast = { processing: { ms: 60_000, samples: 6, spreadMs: 5_000 } };

    const interactive = [slowLocal, there({ ...fast, interactive: true })];
    assert.equal(placeRender(job(), interactive, 'balanced').chosen, 'laptop');
    assert.equal(placeRender(job(), interactive, 'fastest').chosen, 'tower');

    const onBattery = [slowLocal, there({ ...fast, onBattery: true, batteryPercent: 40 })];
    assert.equal(placeRender(job(), onBattery, 'balanced').chosen, 'laptop');
    assert.equal(placeRender(job(), onBattery, 'fastest').chosen, 'tower');
    assert.match(
      placeRender(job(), onBattery, 'quiet').rejected[0]?.reasons.join() ?? '',
      /mains power only/,
    );

    const asleep = [
      slowLocal,
      there({ ...fast, asleep: true, reachable: false, wakeSupported: true, setupMs: 30_000 }),
    ];
    assert.equal(placeRender(job(), asleep, 'balanced').chosen, 'laptop');
    const woken = placeRender(job(), asleep, 'fastest');
    assert.equal(woken.chosen, 'tower');
    assert.equal(woken.estimates.find((e) => e.hostId === 'tower')?.setupMs, 30_000);

    const gaming = [slowLocal, there({ ...fast, gaming: true })];
    assert.equal(placeRender(job(), gaming, 'fastest').chosen, 'laptop');

    assert.equal(placeRender(job(), [slowLocal, there(fast)], 'local-only').chosen, 'laptop');

    // "quiet" also keeps this machine free while it is in use.
    const busyHere = placeRender(job(), [here({ interactive: true })], 'quiet');
    assert.equal(busyHere.chosen, null);
    assert.match(busyHere.recovery.join('\n'), /less restrictive profile/);
  });

  test('a pin overrides profile preferences but not safety checks', () => {
    const hosts = [here(), there({ interactive: true, onBattery: true, batteryPercent: 30 })];
    const pinned = placeRender(job({ pinnedHostId: 'tower' }), hosts, 'quiet');
    assert.equal(pinned.chosen, 'tower');
    assert.match(pinned.rejected[0]?.reasons.join() ?? '', /job is pinned to tower/);

    const unsafe = placeRender(job({ pinnedHostId: 'tower' }), [here(), there({ trusted: false })]);
    assert.equal(unsafe.chosen, null);
    assert.match(unsafe.recovery.join('\n'), /Remove the pin to tower/);
  });

  test('does not flap away from the host already running the job', () => {
    const hosts = [
      here({ processing: { ms: 90_000, samples: 6, spreadMs: 5_000 } }), // time remaining
      there({ processing: { ms: 40_000, samples: 6, spreadMs: 5_000 }, presentInputBytes: 100 * MIB }),
    ];
    const running = job({ outputBytes: 0, currentHostId: 'laptop', switchCostMs: 60_000 });
    const stay = placeRender(running, hosts, 'fastest');
    assert.equal(stay.chosen, 'laptop');
    assert.match(stay.explanation[0] ?? '', /already running on laptop/);

    // Remote-to-remote: the same rule keeps a running job where it is.
    const remotes = [
      there({ id: 'a', processing: { ms: 90_000, samples: 6, spreadMs: 5_000 } }),
      there({ id: 'b', processing: { ms: 40_000, samples: 6, spreadMs: 5_000 } }),
    ];
    const kept = placeRender(job({ currentHostId: 'a', switchCostMs: 60_000 }), remotes);
    assert.equal(kept.chosen, 'a');
    assert.equal(kept.decision, 'keep-current');
    assert.equal(placeRender(job({ currentHostId: 'a', switchCostMs: 0 }), remotes).chosen, 'b');
  });
});
