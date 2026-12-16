import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { frameBytes } from '../packages/worker/src/render-quality.ts';
import { openDeviceLink } from '../apps/server/src/device-link.ts';

const gib = 1024 ** 3;
const ttl = 180_000;
const frames = 48;
const clipMarker = 'marker-private-clip';
const outputMarker = 'marker-private-output';
// Two transfer chunks, so progress and chunk cleanup are both exercised.
const clip = Buffer.alloc(300 * 1024, clipMarker + ' ');
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const encoded = (input: Buffer, codec: string) => Buffer.from(`${outputMarker}:${codec}:${sha(input)}`);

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
    /** The verify call, counted from 1, that reports a different frame count. */
    badVerifyAt: 0,
    held,
    inputs: [] as string[],
    verified: [] as string[],
    codecs: [] as string[],
    drop() {
      for (const item of held.splice(0)) item.drop();
    },
    async generateClip(_signal: AbortSignal) {
      media.calls.generate++;
      return Buffer.from(clip);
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
    differentFrames: false,
    async sampleFrames() {
      return Buffer.alloc(frameBytes * frames, media.differentFrames && media.calls.verify > 1 ? 45 : 0);
    },
    async verifyClip(_signal: AbortSignal, data: Buffer, expected: number) {
      media.verified.push(sha(data));
      return { frames: ++media.calls.verify === media.badVerifyAt ? expected + 1 : expected, ms: 3 };
    },
  };
  return media;
}

function setup(t: TestContext, reciprocal = true) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-trial-')));
  const dir = (id: string) => {
    const path = join(root, id);
    mkdirSync(path);
    return path;
  };
  const a = dir('a'),
    b = dir('b'),
    folder = dir('mail'),
    project = dir('project');
  const first = openDeviceLink(a),
    second = openDeviceLink(b);
  const pair = (host: typeof first, device: typeof second) => {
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
  pair(first, second);
  if (reciprocal) pair(second, first);
  const opts = { at: Date.now(), senderFolder: folder, senderBusy: false, workerBusy: false };
  const notes: number[] = [];
  const notify = (...args: unknown[]) => void notes.push(args.length);
  const senderMedia = fakeMedia(),
    workerMedia = fakeMedia();
  const now = () => opts.at;
  const sender = first.trials(
    () => opts.senderFolder,
    project,
    () => opts.senderBusy,
    () => 'libx264',
    notify,
    { media: senderMedia, intervalMs: 5, now },
  );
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
      senderMedia.drop();
      workerMedia.drop();
      await sender.close();
      await worker.close();
    } finally {
      try {
        first.close();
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
  const published = (slot: string) => files().some((name) => name.endsWith(`-${slot}.packet`));
  const offer = async (source?: Buffer) => {
    sender.request({ kind: 'send', peer: second.deviceId }, source);
    await until('the code', () => sender.state()?.phase === 'waiting' && !!sender.state()?.code);
    return sender.state()!;
  };
  const join_ = (code: string) => worker.request({ kind: 'receive', peer: first.deviceId, code });
  /** Runs until the worker's encoder holds the clip and the sender knows it arrived. */
  const encoding = async (source?: Buffer) => {
    workerMedia.hold = true;
    const state = await offer(source);
    join_(state.code!);
    await until(
      'the worker encode',
      () => workerMedia.held.length === 1 && sender.state()?.phase === 'encoding',
    );
    return state.run;
  };
  const idle = () => until('both sides to finish', () => !sender.busy() && !worker.busy());
  const quiet = () => {
    assert.deepEqual(logged, []);
    assert.ok(notes.length > 0);
    assert.ok(notes.every((count) => count === 0));
    const text = JSON.stringify([sender.state(), worker.state()]);
    assert.doesNotMatch(text, /marker-private|privateKey|hive-trial-/);
    assert.ok(!text.includes(folder) && !text.includes(JSON.stringify(folder).slice(1, -1)));
  };
  return {
    opts,
    folder,
    first,
    second,
    sender,
    worker,
    senderMedia,
    workerMedia,
    files,
    published,
    offer,
    join: join_,
    encoding,
    idle,
    quiet,
  };
}

test('an encrypted clip crosses two trust stores and only a verified result becomes downloadable', async (t) => {
  const h = setup(t);
  h.sender.request({ kind: 'send', peer: h.second.deviceId });
  assert.equal(h.sender.busy(), true);
  assert.equal(h.sender.state()?.role, 'sender');
  assert.throws(() => h.sender.request({ kind: 'send', peer: h.second.deviceId }));
  await until('the code', () => h.sender.state()?.phase === 'waiting' && !!h.sender.state()?.code);
  const offered = h.sender.state()!;
  assert.match(offered.code!, /^[a-f0-9]{12}$/);
  assert.equal(offered.local?.codec, 'libx264');
  assert.equal(h.sender.output(offered.run, 'remote'), undefined);

  h.workerMedia.hold = true;
  h.join(offered.code!);
  assert.equal(h.worker.state()?.role, 'worker');
  await until(
    'the worker encode',
    () => h.workerMedia.held.length === 1 && h.sender.state()?.phase === 'encoding',
  );
  // Mid-run: the clip is in the folder only as ciphertext, and nothing has come back.
  assert.ok(h.files().length >= 4);
  for (const name of h.files()) {
    const data = readFileSync(join(h.folder, name));
    for (const secret of [clipMarker, outputMarker, 'privateKey', offered.code!])
      assert.equal(data.includes(secret), false);
  }
  assert.equal(h.published('back-01'), false);
  assert.equal(h.sender.state()?.code, undefined);
  assert.equal(h.sender.output(offered.run, 'remote'), undefined);
  h.workerMedia.held[0]!.finish();
  await until('completion', () => h.sender.state()?.phase === 'done' && h.worker.state()?.phase === 'done');
  await h.idle();

  const local = encoded(clip, 'libx264'),
    remote = encoded(clip, 'h264_nvenc');
  const s = h.sender.state()!,
    w = h.worker.state()!;
  assert.equal(s.run, offered.run);
  assert.equal(s.inputBytes, clip.length);
  assert.equal(s.inputHash, sha(clip));
  assert.equal(w.inputHash, sha(clip));
  assert.deepEqual(h.workerMedia.inputs, [sha(clip)]);
  assert.deepEqual(h.workerMedia.codecs, ['h264_nvenc']);
  assert.deepEqual(
    { codec: s.local?.codec, frames: s.local?.frames, bytes: s.local?.bytes, sha256: s.local?.sha256 },
    { codec: 'libx264', frames, bytes: local.length, sha256: sha(local) },
  );
  assert.deepEqual(
    { codec: s.remote?.codec, frames: s.remote?.frames, bytes: s.remote?.bytes, sha256: s.remote?.sha256 },
    { codec: 'h264_nvenc', frames, bytes: remote.length, sha256: sha(remote) },
  );
  assert.equal(s.remote?.encodeMs, 7);
  assert.equal(s.remote?.verifyMs, 3);
  assert.equal(s.checkMs, 3);
  assert.ok(s.wireBytes! > clip.length);
  assert.equal(w.remote?.sha256, sha(remote));
  // The sender checked the returned bytes itself before publishing them.
  assert.deepEqual(h.senderMedia.verified, [sha(local), sha(remote)]);
  assert.deepEqual(h.sender.output(s.run, 'local'), local);
  assert.deepEqual(h.sender.output(s.run, 'remote'), remote);
  assert.equal(h.sender.output(randomUUID(), 'remote'), undefined);
  assert.equal(h.worker.output(w.run, 'local'), undefined);
  assert.equal(h.worker.output(w.run, 'remote'), undefined);
  h.quiet();

  // Only the sender's receipt lingers for the worker; a reset removes it too.
  assert.equal(h.files().length, 1);
  assert.match(h.files()[0]!, /-out-62\.packet$/);
  assert.throws(() => h.sender.request({ kind: 'stop', run: randomUUID() }));
  assert.throws(() => h.sender.request({ kind: 'send', peer: h.second.deviceId }));
  h.sender.request({ kind: 'dismiss', run: s.run });
  assert.equal(h.sender.state(), null);
  assert.equal(h.sender.output(s.run, 'remote'), undefined);
  h.sender.reset();
  h.worker.reset();
  assert.deepEqual(h.files(), []);
});

test('stopping during the remote encode keeps the local output and fences the late result', async (t) => {
  const h = setup(t);
  const source = Buffer.from(`uploaded ${clipMarker}`);
  const run = await h.encoding(source);
  assert.equal(h.senderMedia.calls.generate, 0);
  assert.equal(h.sender.state()?.inputHash, sha(source));
  assert.throws(() => h.sender.request({ kind: 'stop', run: randomUUID() }));
  assert.throws(() => h.sender.request({ kind: 'dismiss', run }));
  assert.equal(h.sender.state()?.phase, 'encoding');

  h.sender.request({ kind: 'stop', run });
  await until('the sender to stop', () => h.sender.state()?.phase === 'stopped' && !h.sender.busy());
  assert.equal(h.sender.state()?.message, 'Trial stopped.');
  assert.equal(h.published('out-63'), true);
  // The encoder answers after the stop. Its result must never be published or accepted.
  h.workerMedia.held[0]!.finish();
  await h.idle();
  assert.equal(h.worker.state()?.phase, 'stopped');
  assert.equal(h.worker.state()?.remote, undefined);
  assert.equal(h.published('back-01'), false);
  assert.equal(h.published('back-02'), false);
  assert.equal(h.senderMedia.calls.verify, 1);
  assert.equal(h.sender.state()?.remote, undefined);
  assert.equal(h.sender.output(run, 'remote'), undefined);
  assert.deepEqual(h.sender.output(run, 'local'), encoded(source, 'libx264'));
  h.quiet();

  h.sender.request({ kind: 'dismiss', run });
  assert.equal(h.sender.state(), null);
  assert.equal(h.sender.output(run, 'local'), undefined);
  h.sender.reset();
  h.worker.reset();
  assert.deepEqual(h.files(), []);
});

test('a returned video that fails the local check is never published and the local output survives', async (t) => {
  const h = setup(t);
  h.senderMedia.badVerifyAt = 2;
  const state = await h.offer();
  h.join(state.code!);
  await until(
    'both sides to stop',
    () => h.sender.state()?.phase === 'stopped' && h.worker.state()?.phase === 'stopped',
  );
  await h.idle();
  const s = h.sender.state()!;
  assert.match(s.message, /^Couldn’t verify this trial/);
  assert.deepEqual(h.senderMedia.verified, [sha(encoded(clip, 'libx264')), sha(encoded(clip, 'h264_nvenc'))]);
  assert.equal(s.remote, undefined);
  assert.equal(s.checkMs, undefined);
  assert.equal(h.sender.output(s.run, 'remote'), undefined);
  assert.deepEqual(h.sender.output(s.run, 'local'), encoded(clip, 'libx264'));
  assert.equal(h.worker.state()?.remote, undefined);
  assert.equal(h.published('out-62'), false);
  h.quiet();
  h.sender.reset();
  h.worker.reset();
  assert.deepEqual(h.files(), []);
});

test('a forged result packet stops both sides and cleanup leaves foreign bytes alone', async (t) => {
  const h = setup(t);
  const run = await h.encoding();
  const hello = h.files().find((name) => name.endsWith('-out-00.packet'))!;
  const planted = hello.replace('-out-00.', '-back-01.');
  writeFileSync(join(h.folder, planted), 'forged result');
  await until('the sender to stop', () => h.sender.state()?.phase === 'stopped' && !h.sender.busy());
  assert.match(h.sender.state()!.message, /^Couldn’t verify this trial/);
  h.workerMedia.held[0]!.finish();
  await h.idle();
  assert.equal(h.worker.state()?.phase, 'stopped');
  assert.equal(h.sender.output(run, 'remote'), undefined);
  assert.deepEqual(h.sender.output(run, 'local'), encoded(clip, 'libx264'));
  h.quiet();
  h.sender.reset();
  h.worker.reset();
  assert.deepEqual(h.files(), [planted]);
  assert.equal(readFileSync(join(h.folder, planted), 'utf8'), 'forged result');
});

test('revocation on either side or a changed sync folder halts the trial before a result is accepted', async (t) => {
  for (const mode of ['sender', 'worker', 'folder']) {
    const h = setup(t);
    const run = await h.encoding();
    if (mode === 'sender') h.first.request({ kind: 'revoke', id: h.second.deviceId });
    else if (mode === 'worker') h.second.request({ kind: 'revoke', id: h.first.deviceId });
    else h.opts.senderFolder = '';
    // The sender stops by itself. A revoking worker stops when its encoder returns.
    if (mode !== 'worker')
      await until(`the sender to stop (${mode})`, () => h.sender.state()?.phase === 'stopped');
    h.workerMedia.held[0]!.finish();
    await h.idle();
    assert.equal(h.sender.state()?.phase, 'stopped', mode);
    assert.equal(h.worker.state()?.phase, 'stopped', mode);
    assert.equal(h.published('back-01'), false, mode);
    assert.equal(h.sender.state()?.remote, undefined, mode);
    assert.equal(h.sender.output(run, 'remote'), undefined, mode);
    assert.deepEqual(h.sender.output(run, 'local'), encoded(clip, 'libx264'), mode);
    h.quiet();
    if (mode !== 'folder') {
      // A revoked peer cannot be offered or accept another trial.
      h.sender.request({ kind: 'dismiss', run });
      const stale = h.worker.state()!.run;
      h.worker.request({ kind: 'dismiss', run: stale });
      const refused = mode === 'sender' ? h.sender : h.worker;
      const peer = mode === 'sender' ? h.second.deviceId : h.first.deviceId;
      assert.throws(() =>
        refused.request(
          mode === 'sender' ? { kind: 'send', peer } : { kind: 'receive', peer, code: 'abcdef012345' },
        ),
      );
      assert.equal(refused.state(), null);
    }
  }
});

test('an unused or mistyped code expires and leaves nothing in the folder', async (t) => {
  const h = setup(t);
  const state = await h.offer();
  h.join(state.code === '000000000000' ? '111111111111' : '000000000000');
  assert.equal(h.worker.state()?.phase, 'waiting');
  // Several real polls pass, yet the wrong code never connects.
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(h.sender.state()?.phase, 'waiting');
  assert.equal(h.worker.state()?.phase, 'waiting');
  assert.equal(h.workerMedia.calls.encode, 0);
  h.opts.at += ttl + 1;
  await until(
    'both sides to expire',
    () => h.sender.state()?.phase === 'stopped' && h.worker.state()?.phase === 'stopped',
  );
  await h.idle();
  for (const side of [h.sender, h.worker]) {
    assert.match(side.state()!.message, /^Trial expired/);
    assert.equal(side.state()!.code, undefined);
  }
  assert.deepEqual(h.files(), []);
  assert.deepEqual(h.sender.output(state.run, 'local'), encoded(clip, 'libx264'));
  h.quiet();
  // The expired code is single-use: the worker cannot pick it up afterwards.
  h.worker.request({ kind: 'dismiss', run: h.worker.state()!.run });
  h.join(state.code!);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(h.sender.state()?.phase, 'stopped');
  assert.equal(h.workerMedia.calls.encode, 0);
});

test('a worker that goes silent times the sender out and its late result is fenced', async (t) => {
  const h = setup(t);
  const run = await h.encoding();
  h.opts.at += ttl + 1;
  await until('the sender to expire', () => h.sender.state()?.phase === 'stopped' && !h.sender.busy());
  assert.match(h.sender.state()!.message, /^Trial expired/);
  assert.equal(h.sender.state()?.remote, undefined);
  h.workerMedia.held[0]!.finish();
  await h.idle();
  assert.equal(h.worker.state()?.phase, 'stopped');
  assert.equal(h.published('back-01'), false);
  assert.equal(h.sender.output(run, 'remote'), undefined);
  assert.deepEqual(h.sender.output(run, 'local'), encoded(clip, 'libx264'));
  h.quiet();
  h.sender.reset();
  h.worker.reset();
  assert.deepEqual(h.files(), []);
});

test('closing mid-encode aborts the run, awaits it and removes every packet', async (t) => {
  const h = setup(t);
  await h.encoding();
  const closing = h.worker.close();
  h.workerMedia.held[0]!.finish();
  await closing;
  assert.equal(h.worker.busy(), false);
  assert.throws(() => h.worker.request({ kind: 'receive', peer: h.first.deviceId, code: 'abcdef012345' }));
  // A closed service keeps no receipt behind, so the sender is closed here as well.
  assert.equal(h.sender.busy(), true);
  await h.sender.close();
  assert.equal(h.sender.busy(), false);
  assert.equal(h.sender.state(), null);
  assert.deepEqual(h.files(), []);
  assert.deepEqual(logged, []);
});

test('load, missing trust, bad input and a failing local encode are refused without leaving files', async (t) => {
  const oneWay = setup(t, false);
  const waiting = await oneWay.offer();
  // The worker never approved the sender, so the code alone grants nothing.
  assert.throws(() => oneWay.join(waiting.code!));
  assert.equal(oneWay.worker.state(), null);
  assert.equal(oneWay.workerMedia.calls.encode, 0);

  const h = setup(t);
  const send = { kind: 'send', peer: h.second.deviceId };
  h.opts.senderBusy = true;
  assert.throws(
    () => h.sender.request(send),
    (error: Error) => !error.message.includes(h.folder),
  );
  h.opts.senderBusy = false;
  h.opts.senderFolder = '';
  assert.throws(() => h.sender.request(send));
  h.opts.senderFolder = h.folder;
  for (const body of [
    { ...send, text: 'x' },
    { kind: 'send', peer: 'short' },
    { kind: 'stop', run: 'x' },
    null,
  ])
    assert.throws(() => h.sender.request(body));
  assert.throws(() => h.sender.request(send, Buffer.alloc(0)));
  assert.throws(() => h.sender.request(send, Buffer.alloc(10 * 1024 * 1024 + 1)));
  assert.throws(() =>
    h.worker.request({ kind: 'receive', peer: h.first.deviceId, code: 'abcdef012345' }, clip),
  );
  assert.throws(() => h.worker.request({ kind: 'receive', peer: h.first.deviceId, code: 'ABCDEF012345' }));
  assert.equal(h.sender.state(), null);
  assert.equal(h.worker.state(), null);
  assert.equal(h.senderMedia.calls.encode, 0);

  const state = await h.offer();
  h.opts.workerBusy = true;
  assert.throws(() => h.join(state.code!));
  assert.equal(h.worker.state(), null);
  h.sender.request({ kind: 'stop', run: state.run });
  await until('the offer to stop', () => !h.sender.busy());
  h.sender.request({ kind: 'dismiss', run: state.run });
  assert.deepEqual(h.files(), []);

  h.senderMedia.failEncode = true;
  h.sender.request(send);
  await until('the local check to fail', () => !h.sender.busy());
  const failed = h.sender.state()!;
  assert.equal(failed.phase, 'stopped');
  assert.match(failed.message, /^Local check failed/);
  assert.equal(failed.code, undefined);
  assert.equal(failed.local, undefined);
  assert.equal(h.sender.output(failed.run, 'local'), undefined);
  assert.deepEqual(h.files(), []);
  assert.doesNotMatch(JSON.stringify(failed), /fake encoder failed|marker-private/);
  assert.deepEqual(logged, []);
});

test('a different picture with identical frame count and valid transfer hash is rejected', async (t) => {
  const h = setup(t);
  h.senderMedia.differentFrames = true;
  const offered = await h.offer();
  h.join(offered.code!);
  await until('mismatch refusal', () => h.sender.state()?.phase === 'stopped');
  assert.equal(h.sender.output(offered.run, 'remote'), undefined);
  assert.ok(h.sender.output(offered.run, 'local'));
});
