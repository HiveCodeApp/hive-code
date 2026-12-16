import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { linkSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import type { TrialTiming } from '../packages/contracts/src/render-trial.ts';
import {
  BATCH_LIFETIME_MS,
  BATCH_MAX_BYTES,
  openRenderBatchStore,
  type BatchDetails,
} from '../packages/worker/src/render-batch-store.ts';

const PEER = 'A'.repeat(43);
const START = 1_800_000_000_000;

function withFile(body: (file: string, dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'hive-render-batch-'));
  try {
    body(join(dir, 'render-batch.sqlite'), dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const timing = (bytes: Buffer, codec = 'libx264'): TrialTiming => ({
  codec,
  frames: 90,
  bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
  encodeMs: 812.5,
  verifyMs: 40,
  wallMs: 900,
});
const local = (output: Buffer): BatchDetails => ({ peer: null, local: timing(output) });
const remote = (output: Buffer): BatchDetails => ({
  peer: PEER,
  local: timing(Buffer.from('a local encode that was not kept')),
  remote: timing(output, 'h264_nvenc'),
  wireBytes: 4096,
  maxFrameDifference: 2.5,
});

describe('render batch store', () => {
  test('keeps inputs and chosen outputs across a restart, and erases an input once it is complete', () => {
    withFile((file) => {
      const inputs = [randomBytes(70_000), randomBytes(3)];
      const outputs = [randomBytes(50_000), randomBytes(9)];
      let store = openRenderBatchStore(file, () => START);
      const batch = store.create(inputs);
      assert.match(batch.id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
      assert.equal(batch.createdAt, START);
      assert.equal(batch.expiresAt, START + BATCH_LIFETIME_MS);
      assert.deepEqual(
        batch.items,
        inputs.map((input) => ({ bytes: input.length, sha256: timing(input).sha256 })),
      );
      store.complete(batch.id, 0, outputs[0], remote(outputs[0]));
      store.close();
      store.close();
      assert.throws(() => store.current(), /closed/);

      store = openRenderBatchStore(file, () => START + 1000);
      assert.deepEqual(store.current(), {
        ...batch,
        items: [{ ...batch.items[0], result: remote(outputs[0]) }, batch.items[1]],
      });
      assert.deepEqual(store.output(batch.id, 0), outputs[0]);
      assert.deepEqual(store.input(batch.id, 1), inputs[1]);
      assert.throws(() => store.input(batch.id, 0), /erased/);
      assert.throws(() => store.output(batch.id, 1), /not complete/);
      assert.equal(readFileSync(file).includes(inputs[0].subarray(0, 64)), false);
      assert.equal(readFileSync(file).includes(inputs[1]), true);

      store.complete(batch.id, 1, outputs[1], local(outputs[1]));
      assert.deepEqual(store.output(batch.id, 1), outputs[1]);
      assert.deepEqual(store.current()?.items[1].result, local(outputs[1]));
      store.close();
    });
  });

  test('accepts one to five inputs of 1 byte to 10 MiB and holds one batch at a time', () => {
    withFile((file) => {
      const store = openRenderBatchStore(file);
      const one = Buffer.from('x');
      assert.equal(store.current(), null);
      assert.throws(() => store.create([]), /1 to 5/);
      assert.throws(() => store.create(Array(6).fill(one)), /1 to 5/);
      assert.throws(() => store.create([one, Buffer.alloc(0)]), /10 MiB/);
      assert.throws(() => store.create([Buffer.alloc(BATCH_MAX_BYTES + 1)]), /10 MiB/);
      assert.throws(() => store.create(['x' as unknown as Buffer]), /10 MiB/);
      assert.throws(() => store.create(one as unknown as Buffer[]), /1 to 5/);
      assert.equal(store.current(), null);

      const largest = Buffer.alloc(BATCH_MAX_BYTES, 7);
      const batch = store.create([largest, one, one, one, one]);
      assert.equal(batch.items.length, 5);
      assert.deepEqual(store.input(batch.id, 0), largest);
      assert.throws(() => store.create([one]), /already active/);
      assert.equal(store.current()?.id, batch.id);
      store.clear(batch.id);
      assert.notEqual(store.create([one]).id, batch.id);
      store.close();
    });
  });

  test('refuses an output that does not match its chosen timing, bad metadata and repeats', () => {
    withFile((file) => {
      const store = openRenderBatchStore(file);
      const output = randomBytes(2000);
      const other = randomBytes(2000);
      const batch = store.create([randomBytes(100), randomBytes(100)]);
      const refuse = (details: unknown, bytes = output) =>
        assert.throws(() => store.complete(batch.id, 0, bytes, details as BatchDetails));

      refuse(local(output), other);
      refuse(local(output), output.subarray(1));
      refuse({ peer: null, local: { ...timing(output), bytes: 1999 } });
      // With a peer the stored output is the remote one, so the local digest is not enough.
      refuse({ ...remote(other), local: timing(output) });
      refuse({ ...remote(output), remote: undefined });
      refuse({ ...local(output), remote: timing(output) });
      refuse({ ...local(output), wireBytes: 10 });
      refuse({ ...remote(output), peer: 'short' });
      refuse({ ...remote(output), peer: `${PEER}=` });
      refuse({ ...local(output), path: '/home/user/clip.mp4' });
      refuse({ peer: null, local: { ...timing(output), name: 'clip.mp4' } });
      refuse({ peer: null, local: { ...timing(output), codec: 'hevc_nvenc' } });
      refuse({ peer: null, local: { ...timing(output), sha256: timing(output).sha256.toUpperCase() } });
      refuse({ peer: null, local: { ...timing(output), encodeMs: -1 } });
      refuse({ ...remote(output), maxFrameDifference: 256 });
      refuse({ ...remote(output), wireBytes: 1.5 });
      refuse(undefined);
      refuse(local(Buffer.alloc(0)), Buffer.alloc(0));
      assert.throws(() => store.complete(batch.id, 2, output, local(output)), /Unknown batch item/);
      assert.throws(() => store.complete(batch.id, -1, output, local(output)), /Unknown batch item/);
      assert.throws(() => store.complete(batch.id, 0.5, output, local(output)), /Unknown batch item/);
      const stranger = randomBytes(16).toString('hex');
      assert.throws(() => store.complete(stranger, 0, output, local(output)), /Unknown render batch/);
      assert.deepEqual(store.current(), batch);

      store.complete(batch.id, 0, output, local(output));
      assert.throws(() => store.complete(batch.id, 0, output, local(output)), /already complete/);
      assert.throws(() => store.complete(batch.id, 0, other, local(other)), /already complete/);
      assert.deepEqual(store.output(batch.id, 0), output);
      store.close();
    });
  });

  test('refuses a stale id everywhere and leaves the newer batch alone', () => {
    withFile((file) => {
      const store = openRenderBatchStore(file);
      const output = Buffer.from('out');
      const old = store.create([Buffer.from('old')]);
      store.clear(old.id);
      assert.equal(store.current(), null);
      assert.throws(() => store.clear(old.id), /Unknown render batch/);
      const next = store.create([Buffer.from('new')]);
      assert.throws(() => store.input(old.id, 0), /Unknown render batch/);
      assert.throws(() => store.output(old.id, 0), /Unknown render batch/);
      assert.throws(() => store.complete(old.id, 0, output, local(output)), /Unknown render batch/);
      assert.throws(() => store.clear(old.id), /Unknown render batch/);
      assert.deepEqual(store.input(next.id, 0), Buffer.from('new'));
      store.close();
    });
  });

  test('erases a batch 24 hours after it was created, on access and on reopen', () => {
    withFile((file) => {
      let time = START;
      const input = randomBytes(200_000);
      const output = randomBytes(100_000);
      let store = openRenderBatchStore(file, () => time);
      let batch = store.create([input, input]);
      store.complete(batch.id, 0, output, local(output));
      const full = statSync(file).size;
      time = batch.expiresAt - 1;
      assert.deepEqual(store.output(batch.id, 0), output);
      time = batch.expiresAt;
      // The failed call must not roll the erasure back.
      assert.throws(() => store.output(batch.id, 0), /Unknown render batch/);
      time = START;
      assert.equal(store.current(), null);
      assert.ok(statSync(file).size < full / 10);
      assert.equal(readFileSync(file).includes(input.subarray(0, 64)), false);
      assert.equal(readFileSync(file).includes(output.subarray(0, 64)), false);

      batch = store.create([input]);
      store.close();
      store = openRenderBatchStore(file, () => batch.expiresAt);
      store.close();
      assert.equal(readFileSync(file).includes(input.subarray(0, 64)), false);
      store = openRenderBatchStore(file, () => START);
      assert.equal(store.current(), null);
      store.close();
    });
  });

  test('clear erases the bytes and returns the space', () => {
    withFile((file) => {
      const store = openRenderBatchStore(file);
      const input = randomBytes(300_000);
      const output = randomBytes(300_000);
      const batch = store.create([input, input]);
      store.complete(batch.id, 0, output, remote(output));
      const full = statSync(file).size;
      store.clear(batch.id);
      assert.ok(statSync(file).size < full / 10);
      for (const bytes of [input, output])
        assert.equal(readFileSync(file).includes(bytes.subarray(0, 64)), false);
      store.close();
    });
  });

  test('refuses stored bytes or metadata that were changed behind its back', () => {
    withFile((file) => {
      const store = openRenderBatchStore(file);
      const output = randomBytes(500);
      const batch = store.create([randomBytes(500), randomBytes(500), randomBytes(500)]);
      store.complete(batch.id, 1, output, local(output));
      store.complete(batch.id, 2, output, local(output));
      const db = new DatabaseSync(file);
      db.exec(`UPDATE hive_render_batch_item SET input = zeroblob(500) WHERE idx = 0;
        UPDATE hive_render_batch_item SET output = zeroblob(500) WHERE idx = 1;
        UPDATE hive_render_batch_item SET details = '{"peer":null,"path":"/tmp/a.mp4"}' WHERE idx = 2`);
      db.close();
      assert.throws(() => store.input(batch.id, 0), /damaged/);
      assert.throws(() => store.output(batch.id, 1), /damaged/);
      assert.throws(() => store.output(batch.id, 2));
      assert.throws(() => store.current());
      // A damaged batch can still be erased.
      store.clear(batch.id);
      assert.equal(store.current(), null);
      store.close();
    });
  });

  test('keeps the file private and refuses links', { skip: process.platform === 'win32' }, () => {
    withFile((file, dir) => {
      openRenderBatchStore(file).close();
      assert.equal(statSync(file).mode & 0o777, 0o600);

      const loose = join(dir, 'loose.sqlite');
      writeFileSync(loose, '', { mode: 0o644 });
      openRenderBatchStore(loose).close();
      assert.equal(statSync(loose).mode & 0o777, 0o600);

      const target = join(dir, 'target.sqlite');
      const link = join(dir, 'link.sqlite');
      symlinkSync(target, link);
      assert.throws(() => openRenderBatchStore(link), /Unsafe batch path/);
      assert.throws(() => statSync(target), /ENOENT/);
      writeFileSync(target, '');
      assert.throws(() => openRenderBatchStore(link), /Unsafe batch path/);

      linkSync(file, join(dir, 'hard.sqlite'));
      assert.throws(() => openRenderBatchStore(file), /Unsafe batch path/);
      assert.throws(() => openRenderBatchStore(dir), /Unsafe batch path/);
      assert.throws(() => openRenderBatchStore(':memory:'), /Unsafe batch path/);
    });
  });
});
