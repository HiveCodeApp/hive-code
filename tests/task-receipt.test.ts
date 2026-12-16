import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { generateDeviceIdentity } from '../packages/worker/src/pairing.ts';
import { authenticatedChannel } from '../packages/worker/src/render-handshake.ts';
import { openReviewMailbox, type ReviewLane } from '../packages/worker/src/review-mailbox.ts';
import { taskChannel, TASK_MAX_BODY } from '../packages/worker/src/task-channel.ts';
import { taskCleanup } from '../packages/worker/src/task-cleanup.ts';
import { makeTaskProof, taskResult, type TaskResult } from '../packages/worker/src/task-proof.ts';
import { reconcileTask, type TaskReceiptOptions } from '../packages/worker/src/task-receipt.ts';

const failure = { message: 'Task reply retrieval failed.' };

function setup(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-receipt-')));
  const folder = mkdtempSync(join(root, 'mail-'));
  const privatePaths = [mkdtempSync(join(root, 'state-'))];
  const db = new DatabaseSync(':memory:');
  const box = openReviewMailbox(folder, privatePaths);
  const cleanup = taskCleanup(db);
  const cancel = new AbortController();
  const timeout = AbortSignal.timeout(5000);
  t.after(() => {
    cancel.abort();
    db.close();
    rmSync(root, { recursive: true, force: true });
    assert.equal(timeout.aborted, false, 'exchange hung until the safety timeout');
  });
  const a = generateDeviceIdentity(),
    b = generateDeviceIdentity();
  const proof = makeTaskProof(
    { transfer: 'a'.repeat(32), worker: b.deviceId, leaseId: 'b'.repeat(64), generation: 3, fence: 7 },
    {
      coordinator: a.deviceId,
      coordinatorHub: randomUUID(),
      workerHub: randomUUID(),
      revision: 'c'.repeat(40),
      provider: 'demo',
      prompt: 'Original private task.',
      compute: 'auto',
    },
  );
  const result = taskResult(proof, 'gpu', 'Saved reply 🧪\n');
  const saved: TaskResult[] = [];
  let time = 1_000_000;
  const common = {
    cleanup,
    folder,
    privatePaths,
    proof,
    code: randomBytes(6).toString('hex'),
    signal: AbortSignal.any([cancel.signal, timeout]),
    now: () => time,
    intervalMs: 1,
    valid: () => true,
  };
  const sender: TaskReceiptOptions = {
    ...common,
    identity: a,
    hub: proof.coordinatorHub,
    peer: b,
    sender: true,
    joined: (id) => id === proof.workerHub,
    save: (reply) => saved.push(reply),
  };
  const worker: TaskReceiptOptions = {
    ...common,
    identity: b,
    hub: proof.workerHub,
    peer: a,
    sender: false,
    joined: (id) => id === proof.coordinatorHub,
    workerResult: result,
  };
  const sweep = () => cleanup.sweep(folder, privatePaths, time);
  const advance = (ms: number) => {
    time += ms;
  };
  return { sender, worker, folder, box, cleanup, proof, result, saved, cancel, sweep, advance };
}

// A peer able to sign intentionally incorrect messages under the receipt protocol.
function wire(opts: TaskReceiptOptions) {
  const channel = authenticatedChannel(opts, {
    purpose: 'project-task-receipt',
    helloDomain: 'hive/task-receipt/hello/v1\n',
    controlDomain: 'hive/task-receipt/control/v1\n',
    transferTag: 'hive-task-receipt-v1',
    controlTag: 'hive-task-receipt-control-v1',
    maxBody: TASK_MAX_BODY,
    step: () => true,
    errors: { options: 'options', handshake: 'handshake', ready: 'ready', message: 'message' },
  });
  const box = openReviewMailbox(opts.folder, opts.privatePaths);
  const put = (lane: ReviewLane, index: number, packet: string) =>
    box.put(channel.transfer, lane, index, packet);
  async function receive(lane: ReviewLane, index: number) {
    for (let i = 0; i < 500; i++) {
      const packet = box.get(channel.transfer, lane, index);
      if (packet) return packet;
      await wait(2);
    }
    assert.fail('Missing receipt packet');
  }
  return { ...channel, put, receive };
}

test('a fresh exchange survives an offline folder, saves once before the receipt and retires exact packets', async (t) => {
  const h = setup(t);
  const id = wire(h.sender).transfer;
  assert.notEqual(id, h.proof.transfer);
  assert.notEqual(id, taskChannel(h.sender).transfer);
  const slots: string[] = [];
  h.sender.cleanup = h.worker.cleanup = {
    ...h.cleanup,
    remember(...args) {
      const [, transfer, lane, index, packet] = args;
      assert.equal(transfer, id);
      assert.equal(h.box.get(id, lane, index), null);
      assert.ok(!packet.includes(h.result.text) && !packet.includes(h.proof.requestHash));
      if (index === 62) assert.deepEqual(h.saved, [h.result]);
      slots.push(lane + index);
      h.cleanup.remember(...args);
    },
  };
  const away = h.folder + '-offline';
  renameSync(h.folder, away);
  const done = Promise.all([reconcileTask(h.worker), reconcileTask(h.sender)]);
  await wait(3);
  renameSync(away, h.folder);
  await done;
  assert.deepEqual(slots, ['out0', 'back0', 'out1', 'back61', 'out62']);
  assert.deepEqual(h.saved, [h.result]);
  assert.ok(h.box.get(id, 'out', 62));
  assert.equal(readdirSync(h.folder).length, 1);
  h.advance(89_999);
  assert.equal(h.sweep(), 0);
  h.advance(1);
  assert.equal(h.sweep(), 1);
  assert.deepEqual(readdirSync(h.folder), []);
});

test('both roles require original identities and hubs, a valid code and local inputs before publishing', async (t) => {
  const h = setup(t);
  const other = generateDeviceIdentity();
  for (const side of [h.sender, h.worker]) {
    for (const override of [
      { identity: other },
      { peer: other },
      { hub: randomUUID() },
      { code: 'ABCDEF012345' },
      { joined: () => false },
      { valid: () => false },
    ])
      await assert.rejects(reconcileTask({ ...side, ...override }), failure);
  }
  await assert.rejects(reconcileTask({ ...h.sender, save: undefined }), failure);
  for (const workerResult of [
    undefined,
    { ...h.result, text: 'Changed since staging' },
    taskResult({ ...h.proof, fence: 8 }, 'gpu', h.result.text),
  ])
    await assert.rejects(reconcileTask({ ...h.worker, workerResult }), failure);
  h.cleanup.remember = () => {
    throw Error('private database path');
  };
  await assert.rejects(reconcileTask(h.sender), failure);
  assert.deepEqual(readdirSync(h.folder), []);
});

test('a task grant hello and a receipt hello from another joined hub are rejected', async (t) => {
  for (const purpose of ['grant', 'wrong sender hub', 'wrong worker hub']) {
    const h = setup(t);
    const sender = wire({ ...h.sender, hub: randomUUID() });
    if (purpose === 'wrong worker hub') {
      const worker = wire({ ...h.worker, hub: randomUUID() });
      const done = assert.rejects(reconcileTask({ ...h.sender, joined: () => true }), failure);
      worker.accept(await worker.receive('out', 0));
      worker.put('back', 0, worker.hello());
      await done;
      assert.equal(h.box.get(worker.transfer, 'out', 1), null);
    } else {
      sender.put('out', 0, purpose === 'grant' ? taskChannel(h.sender).hello() : sender.hello());
      await assert.rejects(reconcileTask({ ...h.worker, joined: () => true }), failure);
      assert.equal(h.box.get(sender.transfer, 'back', 0), null);
    }
    assert.deepEqual(h.saved, []);
  }
});

test('the worker refuses another fence even with the original request hash and leaves a signed stop', async (t) => {
  const h = setup(t);
  const sender = wire(h.sender);
  const done = assert.rejects(reconcileTask(h.worker), failure);
  sender.put('out', 0, sender.hello());
  sender.accept(await sender.receive('back', 0));
  sender.put('out', 1, sender.seal('out', 1, { ...h.proof, fence: 8 }));
  await done;
  assert.equal(h.box.get(sender.transfer, 'back', 61), null);
  assert.equal(sender.open('back', 63, await sender.receive('back', 63)), 'stop');
  h.advance(89_999);
  assert.equal(h.sweep(), 0);
  h.advance(1);
  assert.equal(h.sweep(), 1);
});

test('the coordinator rechecks access and its original deadline before saving any signed delivery', async (t) => {
  for (const fault of ['digest', 'proof', 'revoked', 'left hub', 'aborted', 'expired']) {
    const h = setup(t);
    const worker = wire(h.worker);
    let valid = true,
      joined = true;
    const done = assert.rejects(
      reconcileTask({ ...h.sender, valid: () => valid, joined: () => joined }),
      failure,
    );
    worker.accept(await worker.receive('out', 0));
    if (fault === 'expired') h.advance(179_999);
    worker.put('back', 0, worker.hello());
    assert.deepEqual(worker.open('out', 1, await worker.receive('out', 1)), h.proof);
    let result = h.result;
    if (fault === 'digest') result = { ...result, digest: '0'.repeat(64) };
    if (fault === 'proof') result = taskResult({ ...h.proof, generation: 9 }, 'gpu', result.text);
    if (fault === 'revoked') valid = false;
    if (fault === 'left hub') joined = false;
    if (fault === 'aborted') h.cancel.abort(Error('private abort reason'));
    if (fault === 'expired') h.advance(1);
    worker.put('back', 61, worker.seal('back', 61, result));
    await done;
    assert.deepEqual(h.saved, [], fault);
    assert.equal(h.box.get(worker.transfer, 'out', 62), null);
  }
});

test('the worker needs the staged digest in the final authenticated receipt', async (t) => {
  const h = setup(t);
  const sender = wire(h.sender);
  const done = assert.rejects(reconcileTask(h.worker), failure);
  sender.put('out', 0, sender.hello());
  sender.accept(await sender.receive('back', 0));
  sender.put('out', 1, sender.seal('out', 1, h.proof));
  assert.deepEqual(sender.open('back', 61, await sender.receive('back', 61)), h.result);
  sender.put('out', 62, sender.seal('out', 62, h.proof.requestHash));
  await done;
  assert.equal(sender.open('back', 63, await sender.receive('back', 63)), 'stop');
});

test('a failed save sends no receipt and cleanup preserves a replaced packet', async (t) => {
  const h = setup(t);
  const id = wire(h.sender).transfer;
  let calls = 0;
  h.sender.save = () => {
    calls++;
    const original = h.box.get(id, 'out', 1)!;
    h.box.remove(id, 'out', 1, original);
    h.box.put(id, 'out', 1, 'unrelated replacement');
    throw Error('private save error');
  };
  await Promise.all([
    assert.rejects(reconcileTask(h.sender), failure),
    assert.rejects(reconcileTask(h.worker), failure),
  ]);
  assert.equal(calls, 1);
  assert.equal(h.box.get(id, 'out', 62), null);
  assert.ok(h.box.get(id, 'out', 63));
  h.advance(180_000);
  assert.equal(h.sweep(), 1);
  assert.equal(h.box.get(id, 'out', 1), 'unrelated replacement');
});
