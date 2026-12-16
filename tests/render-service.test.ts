import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderService } from '../apps/server/src/render-service.ts';
import type { EncodeResult } from '../packages/worker/src/encoder.ts';
import type { RenderBench } from '../packages/worker/src/render-benchmark.ts';

const verified: EncodeResult = { status: 'verified', verified: ['h264_nvenc'] };
const sample = (codec = 'libx264', first = 800) => ({ codec, ms: [first, 790, 801.25], bytes: 1_234_567 });
const ok = (first = 800): RenderBench => ({ status: 'ok', samples: [sample('libx264', first)] });

function gate<T>() {
  let open!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * A service whose probe and measure calls each wait for the test to answer them.
 * Neither fake reacts to the abort signal, so the test decides when a cancelled run ends.
 */
function harness(root?: string) {
  const probes: ReturnType<typeof gate<EncodeResult>>[] = [];
  const measures: (ReturnType<typeof gate<RenderBench>> & { hardware: readonly string[] })[] = [];
  const probed: EncodeResult[] = [];
  let notified = 0;
  const service = renderService(
    root,
    () => notified++,
    (result) => probed.push(result),
    () => {
      const next = gate<EncodeResult>();
      probes.push(next);
      return next.promise;
    },
    (_signal, hardware) => {
      const next = { ...gate<RenderBench>(), hardware };
      measures.push(next);
      return next.promise;
    },
  );
  async function idle() {
    for (let i = 0; i < 50 && service.busy(); i++) await tick();
    assert.equal(service.busy(), false, 'run did not finish');
  }
  /** Runs one whole test to the given result. */
  async function complete(result: RenderBench) {
    assert.equal(service.start(), true);
    probes.at(-1)!.open(verified);
    await tick();
    measures.at(-1)!.open(result);
    await idle();
  }
  return { service, probes, measures, probed, notified: () => notified, idle, complete };
}

async function withRoot(body: (root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'hive-render-service-'));
  try {
    await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a run moves through probing and encoding and records the result', async () => {
  const h = harness();
  const initial = h.service.state(null);
  assert.deepEqual(initial, { status: 'idle', latest: null, now: initial.now, blocked: null });

  assert.equal(h.service.start(), true);
  assert.equal(h.service.state('x').status, 'probing');
  assert.equal(h.service.state('x').blocked, 'x');
  h.probes[0].open(verified);
  await tick();
  assert.equal(h.service.state(null).status, 'encoding');
  assert.deepEqual(h.probed, [verified]);
  assert.deepEqual(h.measures[0].hardware, ['h264_nvenc']);

  const before = Date.now();
  h.measures[0].open(ok());
  await h.idle();
  const { status, latest } = h.service.state(null);
  assert.equal(status, 'ok');
  assert.deepEqual(latest?.samples, ok().samples);
  assert.ok(latest!.measuredAt >= before && latest!.measuredAt <= Date.now());
  assert.ok(h.notified() >= 3, 'each status change notifies');
  await h.service.close();
});

test('a second start or a clear is refused while a run is in flight', async () => {
  const h = harness();
  assert.equal(h.service.start(), true);
  assert.equal(h.service.start(), false);
  assert.equal(h.service.clear(), false);
  h.probes[0].open(verified);
  await tick();
  assert.equal(h.service.start(), false);
  assert.equal(h.service.clear(), false);
  assert.equal(h.probes.length, 1);
  assert.equal(h.measures.length, 1);

  h.measures[0].open(ok());
  await h.idle();
  assert.equal(h.service.start(), true, 'a new run may start once the first has ended');
  assert.equal(h.probes.length, 2);
  h.probes[1].open(verified);
  await tick();
  h.measures[1].open(ok());
  await h.service.close();
});

test('the latest result survives a restart, and clearing it survives one too', async () => {
  await withRoot(async (root) => {
    const first = harness(root);
    await first.complete(ok());
    const saved = first.service.state(null).latest;
    assert.ok(saved);
    await first.service.close();

    const second = harness(root);
    assert.equal(second.service.state(null).status, 'idle');
    assert.deepEqual(second.service.state(null).latest, saved);
    assert.deepEqual(second.service.report(), { render: saved });

    const before = second.notified();
    assert.equal(second.service.clear(), true);
    assert.equal(second.notified(), before + 1);
    assert.equal(second.service.state(null).status, 'idle');
    assert.equal(second.service.state(null).latest, null);
    assert.deepEqual(second.service.report(), {});
    await second.service.close();

    const third = harness(root);
    assert.equal(third.service.state(null).latest, null);
    await third.service.close();
  });
});

test('the report is withheld while a run is in flight', async () => {
  const h = harness();
  assert.deepEqual(h.service.report(), {});
  await h.complete(ok());
  const good = h.service.state(null).latest;
  assert.deepEqual(h.service.report(), { render: good });

  h.service.start();
  assert.deepEqual(h.service.report(), {});
  h.probes[1].open(verified);
  await tick();
  assert.deepEqual(h.service.report(), {});
  assert.deepEqual(h.service.state(null).latest, good, 'state still shows the last result');
  h.service.cancel();
  assert.deepEqual(h.service.report(), {}, 'still withheld until the cancelled run has ended');

  h.measures[1].open({ status: 'cancelled', samples: [] });
  await h.idle();
  assert.deepEqual(h.service.report(), { render: good });
  await h.service.close();
});

test('cancelling mid-run stops it and discards whatever it returns', async () => {
  await withRoot(async (root) => {
    const h = harness(root);
    h.service.cancel();
    assert.equal(h.service.state(null).status, 'idle', 'cancel with nothing running does nothing');
    await h.complete(ok(800));
    const good = h.service.state(null).latest;

    h.service.start();
    h.probes[1].open(verified);
    await tick();
    h.service.cancel();
    assert.equal(h.service.state(null).status, 'stopping');
    assert.equal(h.service.busy(), true);
    const afterCancel = h.notified();
    h.service.cancel();
    assert.equal(h.notified(), afterCancel, 'a repeated cancel does nothing');

    // The encoder finished anyway: a result that arrives after the cancel is not kept.
    h.measures[1].open(ok(500));
    await h.idle();
    assert.equal(h.service.state(null).status, 'cancelled');
    assert.deepEqual(h.service.state(null).latest, good);
    await h.service.close();

    const reopened = harness(root);
    assert.deepEqual(reopened.service.state(null).latest, good);
    await reopened.service.close();
  });
});

test('cancelling during the probe never starts the measurement', async () => {
  const h = harness();
  h.service.start();
  h.service.cancel();
  h.probes[0].open(verified);
  await h.idle();
  assert.equal(h.service.state(null).status, 'cancelled');
  assert.deepEqual(h.probed, []);
  assert.equal(h.measures.length, 0);
  await h.service.close();
});

test('shutdown cancels a pending run and waits for it to end', async () => {
  await withRoot(async (root) => {
    const h = harness(root);
    h.service.start();
    h.probes[0].open(verified);
    await tick();

    const notified = h.notified();
    let closed = false;
    const closing = h.service.close().then(() => (closed = true));
    await tick();
    await tick();
    assert.equal(closed, false, 'close must not return while the run is still going');
    assert.equal(h.service.busy(), true);
    assert.equal(h.service.start(), false);

    h.measures[0].open(ok());
    await closing;
    assert.equal(h.service.busy(), false);
    assert.equal(h.service.state(null).latest, null);
    assert.equal(h.notified(), notified, 'nothing is announced during shutdown');
    assert.equal(h.service.start(), false);
    assert.equal(h.service.clear(), false);

    const reopened = harness(root);
    assert.equal(reopened.service.state(null).latest, null, 'the interrupted run left nothing behind');
    await reopened.service.close();
  });
});

test('missing ffmpeg ends the run without measuring and keeps the last result', async () => {
  const h = harness();
  await h.complete(ok());
  const good = h.service.state(null).latest;

  const missing: EncodeResult = { status: 'missing', verified: [] };
  h.service.start();
  h.probes[1].open(missing);
  await h.idle();
  assert.equal(h.service.state(null).status, 'missing');
  assert.deepEqual(h.probed, [verified, missing]);
  assert.equal(h.measures.length, 1, 'no measurement without ffmpeg');
  assert.deepEqual(h.service.state(null).latest, good);
  assert.deepEqual(h.service.report(), { render: good });
  assert.equal(h.service.start(), true, 'the test can be tried again');
  h.probes[2].open(missing);
  await h.service.close();
});

test('a failed or partial run never replaces a good result', async () => {
  await withRoot(async (root) => {
    const h = harness(root);
    await h.complete(ok());
    const good = h.service.state(null).latest;
    assert.ok(good);

    const partial = [sample('libx264', 500)];
    for (const status of ['unavailable', 'missing', 'cancelled'] as const) {
      await h.complete({ status, samples: partial });
      assert.equal(h.service.state(null).status, status);
      assert.deepEqual(h.service.state(null).latest, good);
    }

    // The measurement throws.
    h.service.start();
    h.probes.at(-1)!.open(verified);
    await tick();
    h.measures.at(-1)!.fail(Error('encoder crashed'));
    await h.idle();
    assert.equal(h.service.state(null).status, 'unavailable');
    assert.deepEqual(h.service.state(null).latest, good);

    // The probe throws.
    h.service.start();
    h.probes.at(-1)!.fail(Error('spawn failed'));
    await h.idle();
    assert.equal(h.service.state(null).status, 'unavailable');
    assert.deepEqual(h.service.state(null).latest, good);

    // A result marked ok that the history refuses is not shown as the latest either.
    await h.complete({ status: 'ok', samples: [{ codec: 'libx264', ms: [800], bytes: 1 }] });
    assert.equal(h.service.state(null).status, 'unavailable');
    assert.deepEqual(h.service.state(null).latest, good);
    assert.deepEqual(h.service.report(), { render: good });
    await h.service.close();

    const reopened = harness(root);
    assert.deepEqual(reopened.service.state(null).latest, good);
    await reopened.service.close();
  });
});
