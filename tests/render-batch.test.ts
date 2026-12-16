import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { frameBytes } from '../packages/worker/src/render-quality.ts';
import { openDeviceLink } from '../apps/server/src/device-link.ts';

const gib = 1024 ** 3;
const frames = 48;
const clipMarker = 'marker-private-clip';
const outputMarker = 'marker-private-output';
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const encoded = (input: Buffer, codec: string) => Buffer.from(`${outputMarker}:${codec}:${sha(input)}`);
const local = (input: Buffer) => encoded(input, 'libx264');
const remote = (input: Buffer) => encoded(input, 'h264_nvenc');
// Small distinct inputs. The second spans two transfer chunks.
const one = Buffer.from(`${clipMarker} one`);
const two = Buffer.alloc(300 * 1024, `${clipMarker} two `);
const three = Buffer.from(`${clipMarker} three, a little longer`);
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

// The service must stay quiet. Anything it prints is recorded here, never forwarded.
const logged: unknown[][] = [];
for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const)
  console[method] = (...args: unknown[]) => void logged.push(args);

async function until(what: string, done: () => boolean, ms = 15_000) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

type Encoded = { data: Buffer; frames: number; ms: number };
function fakeMedia() {
  const held: { finish(): void; drop(): void }[] = [];
  const media = {
    calls: { generate: 0, encode: 0, verify: 0 },
    hold: false,
    failEncode: false,
    /** Hashes of encoded outputs whose sampled frames show a different picture. */
    mismatch: new Set<string>(),
    held,
    inputs: [] as string[],
    codecs: [] as string[],
    drop() {
      for (const item of held.splice(0)) item.drop();
    },
    async generateClip(_signal: AbortSignal) {
      media.calls.generate++;
      return Buffer.from(one);
    },
    // A held encode ignores the abort signal, like a child process that answers late.
    encodeClip(_signal: AbortSignal, input: Buffer, codec: string): Promise<Encoded> {
      media.calls.encode++;
      media.inputs.push(sha(input));
      media.codecs.push(codec);
      if (media.failEncode) return Promise.reject(Error('fake encoder failed'));
      const out = { data: encoded(input, codec), frames, ms: 7 };
      if (!media.hold) return Promise.resolve(out);
      return new Promise((resolve, reject) => {
        held.push({ finish: () => resolve(out), drop: () => reject(Error('fake encoder dropped')) });
      });
    },
    async sampleFrames(_signal: AbortSignal, data: Buffer) {
      return Buffer.alloc(frameBytes * frames, media.mismatch.has(sha(data)) ? 45 : 0);
    },
    async verifyClip(_signal: AbortSignal, _data: Buffer, expected: number) {
      media.calls.verify++;
      return { frames: expected, ms: 3 };
    },
  };
  return media;
}

function setup(t: TestContext, reciprocal = true) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-batch-')));
  const dir = (id: string) => {
    const path = join(root, id);
    mkdirSync(path);
    return path;
  };
  const a = dir('a'),
    b = dir('b'),
    folder = dir('mail'),
    project = dir('project');
  const second = openDeviceLink(b);
  const pair = (host: typeof second, device: typeof second) => {
    const code = host.request({ kind: 'invite' }).code;
    const reply = device.request({ kind: 'join', name: 'fixture', code });
    host.request({ kind: 'submit', code: reply.code });
    host.request({ kind: 'approve', id: device.deviceId });
    assert.ok(
      host.accept(
        device.report(
          reply.targets[0],
          { os: 'linux', arch: 'x64', logicalCores: 8, memoryBytes: 16 * gib, gpus: [], encoders: [] },
          {
            agents: 0,
            cpuPercent: 8,
            memoryAvailable: 10 * gib,
            diskTotal: 300 * gib,
            diskAvailable: 90 * gib,
          },
        ),
      ),
    );
  };
  const opts = { at: Date.now(), senderFolder: folder, senderBusy: false, workerBusy: false };
  const notes: number[] = [];
  const notify = (...args: unknown[]) => void notes.push(args.length);
  const now = () => opts.at;
  // Same arguments as tests/render-trial.test.ts.
  const openSender = () => {
    const link = openDeviceLink(a);
    const media = fakeMedia();
    const trials = link.trials(
      () => opts.senderFolder,
      project,
      () => opts.senderBusy,
      () => 'libx264',
      notify,
      { media, intervalMs: 5, now },
    );
    return { link, media, trials };
  };
  let live = openSender();
  pair(live.link, second);
  if (reciprocal) pair(second, live.link);
  const workerMedia = fakeMedia();
  const worker = second.trials(
    () => folder,
    project,
    () => opts.workerBusy,
    () => 'h264_nvenc',
    notify,
    { media: workerMedia, intervalMs: 5, now },
  );
  t.after(async () => {
    // A held encode would keep close() waiting, and an open database keeps Windows from
    // removing the folder: release, await both services, close both stores, then delete.
    try {
      live.media.drop();
      workerMedia.drop();
      await live.trials.close();
      await worker.close();
    } finally {
      try {
        live.link.close();
      } finally {
        try {
          second.close();
        } finally {
          rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 50 });
        }
      }
    }
  });
  const files = () => readdirSync(folder).sort();
  const h = {
    database: join(a, 'render-batch.sqlite'),
    opts,
    folder,
    second,
    worker,
    workerMedia,
    files,
    get first() {
      return live.link;
    },
    get sender() {
      return live.trials;
    },
    get senderMedia() {
      return live.media;
    },
    /** Shuts the sender down like a restart and opens it again on the same data folder. */
    async reopen() {
      live.media.drop();
      await live.trials.close();
      live.link.close();
      live = openSender();
    },
    /** Stages a batch on the sender and returns its durable record. */
    stage(...inputs: Buffer[]) {
      live.trials.batches.create(inputs);
      const record = live.trials.batches.state().record;
      assert.ok(record);
      return record;
    },
    /** Starts a paired run and waits for its one code. */
    async offer(id: string) {
      live.trials.batches.request({ kind: 'run', id, peer: second.deviceId });
      await until('the batch code', () => !!live.trials.batches.state().active?.code);
      return live.trials.batches.state().active!;
    },
    join(count: number, code: string) {
      worker.batches.request({ kind: 'receive', peer: live.link.deviceId, count, code });
    },
    idle: () => until('both sides to finish', () => !live.trials.busy() && !worker.busy()),
    quiet() {
      assert.deepEqual(logged, []);
      assert.ok(notes.length > 0);
      assert.ok(notes.every((count) => count === 0));
      const text = JSON.stringify([live.trials.batches.state(), worker.batches.state()]);
      assert.doesNotMatch(text, /marker-private|privateKey|hive-batch-|fake encoder/);
      assert.ok(!text.includes(folder) && !text.includes(JSON.stringify(folder).slice(1, -1)));
    },
  };
  return h;
}

test('one code carries a three-clip batch to a paired worker and each side keeps its own record', async (t) => {
  const h = setup(t);
  const inputs = [one, two, three];
  assert.deepEqual(h.sender.batches.state().record, null);
  assert.equal(h.sender.batches.state().active, null);
  assert.equal(typeof h.sender.batches.state().message, 'string');

  const staged = h.stage(...inputs);
  assert.equal(typeof staged.id, 'string');
  assert.ok(staged.id.length > 0);
  assert.ok(staged.expiresAt > staged.createdAt);
  assert.deepEqual(
    staged.items,
    inputs.map((input) => ({ bytes: input.length, sha256: sha(input) })),
  );
  // Staging alone starts nothing and publishes nothing.
  assert.equal(h.sender.busy(), false);
  assert.equal(h.sender.batches.state().active, null);
  assert.equal(h.sender.batches.output(staged.id, 0), undefined);
  assert.deepEqual(h.files(), []);
  // The worker has a staged batch of its own. Serving the sender must not touch it.
  h.worker.batches.create([three]);
  const own = h.worker.batches.state().record!;
  assert.notEqual(own.id, staged.id);

  h.sender.batches.request({ kind: 'run', id: staged.id, peer: h.second.deviceId });
  assert.equal(h.sender.busy(), true);
  await until('the batch code', () => !!h.sender.batches.state().active?.code);
  const offered = h.sender.batches.state().active!;
  assert.match(offered.code!, /^[a-f0-9]{12}$/);
  assert.equal(offered.role, 'sender');
  assert.equal(offered.count, 3);

  h.workerMedia.hold = true;
  h.join(3, offered.code!);
  assert.equal(h.worker.busy(), true);
  assert.equal(h.worker.batches.state().active?.role, 'worker');
  assert.equal(h.worker.batches.state().active?.count, 3);
  for (let index = 0; index < inputs.length; index++) {
    await until(
      `the worker encode of clip ${index + 1}`,
      () =>
        h.workerMedia.held.length === index + 1 &&
        h.sender.batches.state().active?.index === index &&
        h.worker.batches.state().active?.index === index,
    );
    const mid = h.sender.batches.state();
    assert.equal(mid.active!.run, offered.run);
    assert.equal(mid.active!.code, undefined);
    // Earlier clips are finished, this one and later ones are not.
    assert.deepEqual(
      mid.record!.items.map((item) => !!item.result),
      inputs.map((_, at) => at < index),
    );
    assert.equal(h.sender.batches.output(staged.id, index), undefined);
    // The folder holds ciphertext only.
    for (const name of h.files()) {
      const data = readFileSync(join(h.folder, name));
      for (const secret of [clipMarker, outputMarker, 'privateKey', offered.code!])
        assert.equal(data.includes(secret), false);
    }
    h.workerMedia.held[index]!.finish();
  }
  await until('the batch to complete', () =>
    h.sender.batches.state().record!.items.every((item) => !!item.result),
  );
  await h.idle();

  const s = h.sender.batches.state();
  assert.equal(s.active, null);
  assert.equal(h.worker.batches.state().active, null);
  assert.equal(s.record!.id, staged.id);
  assert.equal(s.record!.createdAt, staged.createdAt);
  // The worker encoded every clip exactly once, in order, under the single code.
  assert.deepEqual(h.workerMedia.inputs, inputs.map(sha));
  assert.deepEqual(h.workerMedia.codecs, ['h264_nvenc', 'h264_nvenc', 'h264_nvenc']);
  inputs.forEach((input, index) => {
    const item = s.record!.items[index]!;
    assert.equal(item.bytes, input.length);
    assert.equal(item.sha256, sha(input));
    assert.equal(item.result!.peer, h.second.deviceId);
    const mine = item.result!.local,
      theirs = item.result!.remote!;
    assert.deepEqual(
      { codec: mine.codec, frames: mine.frames, bytes: mine.bytes, sha256: mine.sha256 },
      { codec: 'libx264', frames, bytes: local(input).length, sha256: sha(local(input)) },
    );
    assert.deepEqual(
      { codec: theirs.codec, frames: theirs.frames, bytes: theirs.bytes, sha256: theirs.sha256 },
      { codec: 'h264_nvenc', frames, bytes: remote(input).length, sha256: sha(remote(input)) },
    );
    assert.equal(theirs.encodeMs, 7);
    // Which verified encode is the download is the implementation's choice; it must be one of them.
    const output = h.sender.batches.output(staged.id, index);
    assert.ok(output);
    assert.ok([sha(local(input)), sha(remote(input))].includes(sha(output)));
  });
  assert.equal(h.sender.batches.output(staged.id, 3), undefined);
  assert.equal(h.sender.batches.output(randomUUID(), 0), undefined);
  // The finished run is stale: it cannot be stopped, and the used code opens nothing.
  assert.throws(() => h.sender.batches.request({ kind: 'stop', run: offered.run }));
  h.quiet();

  // The worker's own batch is exactly as it staged it, and holds none of the sender's results.
  const w = h.worker.batches.state();
  assert.deepEqual(plain(w.record), plain(own));
  assert.equal(h.worker.batches.output(staged.id, 0), undefined);
  assert.equal(h.worker.batches.output(own.id, 0), undefined);
  h.workerMedia.hold = false;
  h.worker.batches.request({ kind: 'run', id: own.id, peer: null });
  await until(
    'the worker batch',
    () => !h.worker.busy() && !!h.worker.batches.state().record?.items[0]?.result,
  );
  const mine = h.worker.batches.state();
  assert.equal(mine.active, null);
  assert.equal(mine.record!.items[0]!.result!.peer, null);
  assert.equal(mine.record!.items[0]!.result!.remote, undefined);
  assert.deepEqual(h.worker.batches.output(own.id, 0), remote(three));
  // Neither run disturbed the sender's finished record, and no single trial appeared.
  assert.deepEqual(plain(h.sender.batches.state().record), plain(s.record));
  assert.equal(h.sender.state(), null);
  h.quiet();
});

test('stopping during the second held encode keeps the first result, and a reopened sender finishes the rest locally', async (t) => {
  const h = setup(t);
  const staged = h.stage(one, two, three);
  const offered = await h.offer(staged.id);
  h.workerMedia.hold = true;
  h.join(3, offered.code!);
  await until('the first worker encode', () => h.workerMedia.held.length === 1);
  h.workerMedia.held[0]!.finish();
  await until(
    'the second worker encode',
    () => h.workerMedia.held.length === 2 && h.sender.batches.state().active?.index === 1,
  );
  assert.ok(h.sender.batches.state().record!.items[0]!.result);

  assert.throws(() => h.sender.batches.request({ kind: 'stop', run: randomUUID() }));
  assert.equal(h.sender.busy(), true);
  h.sender.batches.request({ kind: 'stop', run: offered.run });
  await until('the sender to stop', () => !h.sender.busy() && h.sender.batches.state().active === null);
  // The encoder answers after the stop. Its result must never be accepted.
  h.workerMedia.held[1]!.finish();
  await h.idle();
  assert.equal(h.worker.batches.state().active, null);
  // The worker never reached the third clip.
  assert.deepEqual(h.workerMedia.inputs, [sha(one), sha(two)]);

  const stopped = h.sender.batches.state();
  assert.equal(typeof stopped.message, 'string');
  assert.deepEqual(
    stopped.record!.items.map((item) => !!item.result),
    [true, false, false],
  );
  assert.equal(stopped.record!.items[0]!.result!.peer, h.second.deviceId);
  assert.equal(stopped.record!.items[0]!.result!.remote!.sha256, sha(remote(one)));
  assert.ok(h.sender.batches.output(staged.id, 0));
  assert.equal(h.sender.batches.output(staged.id, 1), undefined);
  assert.equal(h.sender.batches.output(staged.id, 2), undefined);
  // The stopped run is stale.
  assert.throws(() => h.sender.batches.request({ kind: 'stop', run: offered.run }));
  h.quiet();

  // A restart keeps the batch, its first result and that result's bytes.
  const firstOutput = Buffer.from(h.sender.batches.output(staged.id, 0)!);
  await h.reopen();
  assert.equal(h.sender.busy(), false);
  const reopened = h.sender.batches.state();
  assert.equal(reopened.active, null);
  assert.deepEqual(plain(reopened.record), plain(stopped.record));
  assert.deepEqual(h.sender.batches.output(staged.id, 0), firstOutput);
  assert.equal(h.sender.batches.output(staged.id, 1), undefined);

  h.sender.batches.request({ kind: 'run', id: staged.id, peer: null });
  assert.equal(h.sender.busy(), true);
  assert.equal(h.sender.batches.state().active?.role, 'local');
  assert.equal(h.sender.batches.state().active?.code, undefined);
  await until('the local run', () => !h.sender.busy());
  const done = h.sender.batches.state();
  assert.equal(done.active, null);
  // Only the two unfinished clips were encoded after the restart. The worker saw nothing new.
  assert.deepEqual(h.senderMedia.inputs, [sha(two), sha(three)]);
  assert.deepEqual(h.senderMedia.codecs, ['libx264', 'libx264']);
  assert.deepEqual(h.workerMedia.inputs, [sha(one), sha(two)]);
  assert.deepEqual(plain(done.record!.items[0]), plain(stopped.record!.items[0]));
  [two, three].forEach((input, at) => {
    const item = done.record!.items[at + 1]!;
    assert.equal(item.result!.peer, null);
    assert.equal(item.result!.remote, undefined);
    assert.deepEqual(
      {
        codec: item.result!.local.codec,
        frames: item.result!.local.frames,
        sha256: item.result!.local.sha256,
      },
      { codec: 'libx264', frames, sha256: sha(local(input)) },
    );
    assert.deepEqual(h.sender.batches.output(staged.id, at + 1), local(input));
  });
  assert.deepEqual(h.sender.batches.output(staged.id, 0), firstOutput);
  // Nothing is left to run.
  h.sender.batches.request({ kind: 'clear', id: staged.id });
  assert.equal(h.sender.batches.state().record, null);
  assert.equal(h.sender.batches.output(staged.id, 0), undefined);
  h.quiet();
});

test('a returned clip that fails the quality check stays pending and can be finished locally', async (t) => {
  const h = setup(t);
  const staged = h.stage(one, two);
  // The worker's encode of the second clip decodes to a different picture.
  h.senderMedia.mismatch.add(sha(remote(two)));
  const offered = await h.offer(staged.id);
  h.join(2, offered.code!);
  await until('the second clip to reach the worker', () => h.workerMedia.inputs.length === 2);
  await h.idle();

  const s = h.sender.batches.state();
  assert.equal(s.active, null);
  assert.equal(h.worker.batches.state().active, null);
  assert.ok(s.message.length > 0);
  assert.deepEqual(
    s.record!.items.map((item) => !!item.result),
    [true, false],
  );
  assert.equal(s.record!.items[0]!.result!.remote!.sha256, sha(remote(one)));
  assert.ok(h.sender.batches.output(staged.id, 0));
  // Neither the rejected bytes nor a half result is ever offered for the failed clip.
  assert.equal(h.sender.batches.output(staged.id, 1), undefined);
  assert.deepEqual(h.workerMedia.inputs, [sha(one), sha(two)]);
  h.quiet();

  // A local encode that fails leaves it pending as well, without leaking the cause.
  const before = h.senderMedia.calls.encode;
  h.senderMedia.failEncode = true;
  h.sender.batches.request({ kind: 'run', id: staged.id, peer: null });
  await until('the failing local run', () => !h.sender.busy());
  assert.equal(h.sender.batches.state().active, null);
  assert.equal(h.sender.batches.state().record!.items[1]!.result, undefined);
  assert.equal(h.sender.batches.output(staged.id, 1), undefined);
  assert.deepEqual(h.senderMedia.inputs.slice(before), [sha(two)]);
  h.quiet();

  h.senderMedia.failEncode = false;
  h.sender.batches.request({ kind: 'run', id: staged.id, peer: null });
  await until('the local run', () => !h.sender.busy());
  const done = h.sender.batches.state();
  assert.deepEqual(plain(done.record!.items[0]), plain(s.record!.items[0]));
  assert.equal(done.record!.items[1]!.result!.peer, null);
  assert.equal(done.record!.items[1]!.result!.remote, undefined);
  assert.deepEqual(h.sender.batches.output(staged.id, 1), local(two));
  // The first clip was never encoded again by either side.
  assert.deepEqual(h.senderMedia.inputs.slice(before), [sha(two), sha(two)]);
  assert.deepEqual(h.workerMedia.inputs, [sha(one), sha(two)]);
  h.quiet();
});

test('bad input, stale actions and competing starts are refused without side effects', async (t) => {
  const oneWay = setup(t, false);
  const lonely = oneWay.stage(one, two);
  const waiting = await oneWay.offer(lonely.id);
  // The worker never approved the sender, so the code alone grants nothing.
  assert.throws(() => oneWay.join(2, waiting.code!));
  assert.equal(oneWay.worker.busy(), false);
  assert.equal(oneWay.worker.batches.state().active, null);
  assert.equal(oneWay.workerMedia.calls.encode, 0);

  const h = setup(t);
  const batches = h.sender.batches;
  for (const inputs of [[], [Buffer.alloc(0)], [one, Buffer.alloc(10 * 1024 * 1024 + 1)]])
    assert.throws(() => batches.create(inputs));
  assert.equal(batches.state().record, null);
  const { id } = h.stage(one, two);
  const peer = h.second.deviceId,
    code = 'abcdef012345';
  for (const body of [
    null,
    { kind: 'run', id },
    { kind: 'run', id, peer: 'short' },
    { kind: 'run', id, peer: null, extra: 1 },
    { kind: 'run', id: randomUUID(), peer: null },
    { kind: 'run', id: randomUUID(), peer },
    { kind: 'receive', peer, code },
    { kind: 'receive', peer, count: 0, code },
    { kind: 'receive', peer, count: 6, code },
    { kind: 'receive', peer, count: 1.5, code },
    { kind: 'receive', peer, count: 2, code: 'ABCDEF012345' },
    { kind: 'receive', peer: 'short', count: 2, code },
    { kind: 'stop', run: 'x' },
    { kind: 'stop', run: randomUUID() },
    { kind: 'clear', id: randomUUID() },
    { kind: 'send', peer },
  ])
    assert.throws(() => batches.request(body), JSON.stringify(body));
  // Load or a missing sync folder refuses a paired run before anything is encoded.
  h.opts.senderBusy = true;
  assert.throws(
    () => batches.request({ kind: 'run', id, peer }),
    (error: Error) => !error.message.includes(h.folder),
  );
  h.opts.senderBusy = false;
  h.opts.senderFolder = '';
  assert.throws(() => batches.request({ kind: 'run', id, peer }));
  h.opts.senderFolder = h.folder;
  assert.equal(h.sender.busy(), false);
  assert.equal(batches.state().active, null);
  assert.equal(h.senderMedia.calls.encode, 0);
  assert.deepEqual(batches.state().record!.items, [
    { bytes: one.length, sha256: sha(one) },
    { bytes: two.length, sha256: sha(two) },
  ]);

  // A running batch owns the machine: no second batch, no single trial, no edits.
  h.senderMedia.hold = true;
  batches.request({ kind: 'run', id, peer: null });
  assert.equal(h.sender.busy(), true);
  await until('the held local encode', () => h.senderMedia.held.length === 1);
  const active = batches.state().active!;
  assert.deepEqual(
    { role: active.role, index: active.index, count: active.count, code: active.code },
    { role: 'local', index: 0, count: 2, code: undefined },
  );
  assert.throws(() => batches.request({ kind: 'run', id, peer: null }));
  assert.throws(() => batches.request({ kind: 'run', id, peer }));
  assert.throws(() => batches.request({ kind: 'receive', peer, count: 2, code }));
  assert.throws(() => batches.request({ kind: 'clear', id }));
  assert.throws(() => batches.create([three]));
  assert.throws(() => batches.request({ kind: 'stop', run: randomUUID() }));
  assert.throws(() => h.sender.request({ kind: 'send', peer }));
  assert.throws(() => h.sender.request({ kind: 'send', peer }, three));
  assert.throws(() => h.sender.request({ kind: 'receive', peer, code }));
  assert.equal(h.sender.state(), null);
  assert.deepEqual(plain(batches.state().active), plain(active));
  assert.equal(h.senderMedia.calls.encode, 1);

  batches.request({ kind: 'stop', run: active.run });
  // The held encoder answers after the stop: its output is not recorded.
  h.senderMedia.held[0]!.finish();
  await until('the local run to stop', () => !h.sender.busy());
  assert.equal(batches.state().active, null);
  assert.deepEqual(
    batches.state().record!.items.map((item) => !!item.result),
    [false, false],
  );
  assert.equal(batches.output(id, 0), undefined);
  assert.throws(() => batches.request({ kind: 'stop', run: active.run }));

  // A running single trial blocks a batch in the same way, and is itself unchanged.
  h.sender.request({ kind: 'send', peer });
  assert.equal(h.sender.busy(), true);
  assert.throws(() => batches.request({ kind: 'run', id, peer: null }));
  assert.throws(() => batches.request({ kind: 'run', id, peer }));
  assert.throws(() => batches.request({ kind: 'receive', peer, count: 2, code }));
  assert.equal(batches.state().active, null);
  const single = h.sender.state()!;
  assert.equal(single.role, 'sender');
  h.sender.request({ kind: 'stop', run: single.run });
  h.senderMedia.drop();
  await until('the single trial to stop', () => !h.sender.busy());
  h.sender.request({ kind: 'dismiss', run: single.run });
  assert.equal(h.sender.state(), null);
  h.senderMedia.hold = false;

  // A worker waiting on one code takes no second one, and cancel() ends the wait.
  const receive = { kind: 'receive', peer: h.first.deviceId, count: 2, code };
  h.opts.workerBusy = true;
  assert.throws(() => h.worker.batches.request(receive));
  h.opts.workerBusy = false;
  h.worker.batches.request(receive);
  assert.equal(h.worker.busy(), true);
  assert.equal(h.worker.batches.state().active?.role, 'worker');
  assert.throws(() => h.worker.batches.request(receive));
  assert.throws(() => h.worker.request({ kind: 'receive', peer: h.first.deviceId, code }));
  assert.throws(() => h.worker.request({ kind: 'send', peer: h.first.deviceId }));
  h.worker.cancel();
  await until('the worker to stop waiting', () => !h.worker.busy());
  assert.equal(h.worker.batches.state().active, null);
  assert.equal(h.workerMedia.calls.encode, 0);

  // Clearing forgets the batch. Its id is stale from then on.
  batches.request({ kind: 'clear', id });
  assert.equal(batches.state().record, null);
  assert.equal(batches.state().active, null);
  assert.equal(batches.output(id, 0), undefined);
  assert.throws(() => batches.request({ kind: 'run', id, peer: null }));
  assert.throws(() => batches.request({ kind: 'clear', id }));
  h.quiet();
});

test('close awaits a running batch and keeps it staged, and reset leaves no packets behind', async (t) => {
  const h = setup(t);
  const staged = h.stage(one, two);
  h.senderMedia.hold = true;
  h.sender.batches.request({ kind: 'run', id: staged.id, peer: null });
  await until('the held local encode', () => h.senderMedia.held.length === 1);
  const closing = h.sender.close();
  h.senderMedia.held[0]!.finish();
  await closing;
  assert.equal(h.sender.busy(), false);
  assert.equal(h.sender.batches.state().active, null);
  assert.throws(() => h.sender.batches.request({ kind: 'run', id: staged.id, peer: null }));
  assert.throws(() => h.sender.batches.create([three]));

  // The interrupted clip was never recorded, so the reopened batch is as staged.
  await h.reopen();
  const reopened = h.sender.batches.state();
  assert.equal(reopened.active, null);
  assert.deepEqual(plain(reopened.record), plain(staged));
  assert.equal(h.sender.batches.output(staged.id, 0), undefined);

  // reset() during a paired run stops both the run and its packets.
  const offered = await h.offer(staged.id);
  h.workerMedia.hold = true;
  h.join(2, offered.code!);
  await until('the worker encode', () => h.workerMedia.held.length === 1);
  assert.ok(h.files().length > 0);
  h.sender.reset();
  await until('the sender to stop', () => !h.sender.busy());
  assert.equal(h.sender.batches.state().active, null);
  h.workerMedia.held[0]!.finish();
  await h.idle();
  assert.equal(h.worker.batches.state().active, null);
  assert.equal(h.sender.batches.output(staged.id, 0), undefined);
  h.sender.reset();
  h.worker.reset();
  assert.deepEqual(h.files(), []);
  assert.deepEqual(logged, []);
});

test('a slow paired comparison releases the worker and keeps every subsequent input local', async (t) => {
  const h = setup(t);
  const record = h.stage(one, two, three);
  h.workerMedia.hold = true;
  h.sender.batches.request({ kind: 'run', id: record.id, peer: h.second.deviceId, adaptive: true });
  await until('one code', () => !!h.sender.batches.state().active?.code);
  h.join(3, h.sender.batches.state().active!.code!);
  await until('first remote encode', () => h.workerMedia.held.length === 1);
  // Deliberately make the paired result slower than the fake local encoder.
  await new Promise((resolve) => setTimeout(resolve, 100));
  h.workerMedia.hold = false;
  h.workerMedia.held[0].finish();
  await h.idle();
  const done = h.sender.batches.state().record!;
  assert.deepEqual(
    done.items.map((i) => i.result?.peer),
    [h.second.deviceId, null, null],
  );
  assert.deepEqual(h.workerMedia.inputs, [sha(one)]);
  assert.deepEqual(h.senderMedia.inputs, [one, two, three].map(sha));
  assert.deepEqual(h.sender.batches.output(record.id, 0), remote(one));
  assert.deepEqual(h.sender.batches.output(record.id, 2), local(three));
  assert.match(h.worker.batches.state().message, /locally/);
  h.quiet();
});

test('expiry during work cancels the remaining clips and releases the queue', async (t) => {
  const h = setup(t);
  const record = h.stage(one, two);
  h.senderMedia.hold = true;
  h.sender.batches.request({ kind: 'run', id: record.id, peer: null });
  await until('first encode', () => h.senderMedia.held.length === 1);
  h.opts.at = record.expiresAt;
  assert.equal(h.sender.batches.state().record, null);
  h.senderMedia.held[0].finish();
  await h.idle();
  assert.equal(h.sender.batches.output(record.id, 0), undefined);
  assert.deepEqual(h.senderMedia.inputs, [sha(one)]);
  assert.notEqual(h.stage(three).id, record.id);
});

test('a replacement grant covers only the remaining slots after a pairing interruption', async (t) => {
  const h = setup(t);
  const batch = h.stage(one, two);
  const first = await h.offer(batch.id);
  h.workerMedia.hold = true;
  h.join(2, first.code!);
  await until('first encode', () => h.workerMedia.held.length === 1);
  h.workerMedia.held[0].finish();
  await until('second encode', () => h.workerMedia.held.length === 2);
  h.worker.cancel();
  h.workerMedia.held[1].finish();
  await h.idle();
  await h.reopen();
  const saved = h.sender.batches.state().record!.items[0];
  const next = await h.offer(batch.id);
  assert.notEqual(next.code, first.code);
  assert.equal(next.count, 1);
  h.workerMedia.hold = false;
  h.join(1, next.code!);
  await h.idle();
  assert.deepEqual(h.sender.batches.state().record!.items[0], saved);
  assert.deepEqual(h.workerMedia.inputs, [sha(one), sha(two), sha(two)]);
  assert.deepEqual(h.senderMedia.inputs, [sha(two)]);
  assert.deepEqual(h.sender.batches.output(batch.id, 1), remote(two));
});

test('a failed checkpoint never acknowledges a result or advances the worker', async (t) => {
  const h = setup(t);
  const record = h.stage(one, two);
  const db = new DatabaseSync(h.database);
  try {
    db.exec(
      "CREATE TRIGGER simulate_full BEFORE UPDATE ON hive_render_batch_item BEGIN SELECT RAISE(ABORT,'simulated write failure'); END",
    );
  } finally {
    db.close();
  }
  const grant = await h.offer(record.id);
  h.join(2, grant.code!);
  await h.idle();
  assert.deepEqual(h.workerMedia.inputs, [sha(one)]);
  assert.doesNotMatch(h.worker.batches.state().message, /sender verified/);
  assert.deepEqual(h.sender.batches.state().record, record);
  assert.equal(h.sender.batches.output(record.id, 0), undefined);
  h.quiet();
});

test('a transient load spike between clips waits for recovery without dropping the grant', async (t) => {
  const h = setup(t);
  const record = h.stage(one, two);
  h.workerMedia.hold = true;
  const grant = await h.offer(record.id);
  h.join(2, grant.code!);
  await until('first encode', () => h.workerMedia.held.length === 1);
  h.opts.workerBusy = true;
  h.workerMedia.held[0].finish();
  await until('wait for recovery', () => h.worker.batches.state().message.includes('load to drop'));
  assert.deepEqual(h.workerMedia.inputs, [sha(one)]);
  h.workerMedia.hold = false;
  h.opts.workerBusy = false;
  await h.idle();
  assert.deepEqual(h.workerMedia.inputs, [sha(one), sha(two)]);
  assert.deepEqual(h.sender.batches.output(record.id, 1), remote(two));
});
