import { setTimeout as wait } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { authenticatedChannel, type ChannelOptions, type ChannelProfile } from './render-handshake.ts';
import { openReviewMailbox, ReviewMailboxError, type ReviewMailbox } from './review-mailbox.ts';
import { TASK_MAX_BODY } from './task-channel.ts';
import type { TaskCleanup } from './task-cleanup.ts';
import { taskProofSchema, verifyTaskResult, type TaskProof, type TaskResult } from './task-proof.ts';

export type TaskReceiptOptions = ChannelOptions & {
  proof: TaskProof;
  /** The worker's previously staged reply. */
  workerResult?: TaskResult;
  /** The original coordinator must durably save the verified reply before returning. */
  save?: (result: TaskResult) => void;
  /** Recheck trust, folder and local permission to retrieve this attempt. */
  valid: () => boolean;
  folder: string;
  privatePaths: string[];
  cleanup: TaskCleanup;
  signal: AbortSignal;
  intervalMs?: number;
};

const HELLO = 0,
  REQUEST = 1,
  RESULT = 61,
  ACK = 62,
  STOP = 63;
const failure = 'Task reply retrieval failed.';
const profile: ChannelProfile = {
  purpose: 'project-task-receipt',
  helloDomain: 'hive/task-receipt/hello/v1\n',
  controlDomain: 'hive/task-receipt/control/v1\n',
  transferTag: 'hive-task-receipt-v1',
  controlTag: 'hive-task-receipt-control-v1',
  step: (index) => [REQUEST, RESULT, ACK, STOP].includes(index),
  maxBody: TASK_MAX_BODY,
  errors: { options: failure, handshake: failure, ready: failure, message: failure },
};

/**
 * Retrieve one staged answer under a fresh code supplied by the worker. Only the
 * original coordinator can request it. This exchange grants no execution rights
 * and makes no change to the original lease.
 */
export async function reconcileTask(options: TaskReceiptOptions): Promise<void> {
  try {
    await exchange(options);
  } catch {
    // No packet, folder, callback error or abort reason belongs in the UI.
    throw Error(failure);
  }
}

async function exchange(opts: TaskReceiptOptions) {
  const { sender, identity, peer, hub, joined, valid, save, folder, privatePaths, cleanup, signal } = opts;
  const { now = Date.now, intervalMs = 600 } = opts;
  const started = now(),
    deadline = started + 180_000;
  const proof = taskProofSchema.parse(opts.proof);
  const peerHub = sender ? proof.workerHub : proof.coordinatorHub;
  if (
    identity.deviceId !== (sender ? proof.coordinator : proof.worker) ||
    peer.deviceId !== (sender ? proof.worker : proof.coordinator) ||
    hub !== (sender ? proof.coordinatorHub : proof.workerHub) ||
    (sender && typeof save !== 'function') ||
    !Number.isSafeInteger(deadline) ||
    started < 0
  )
    throw Error();
  const staged = sender ? undefined : verifyTaskResult(proof, opts.workerResult);
  const channel = authenticatedChannel(
    {
      ...opts,
      joined: (id) => id === peerHub && joined(id) === true,
    },
    profile,
  );
  const { transfer } = channel;
  const lane = sender ? 'out' : 'back',
    incoming = sender ? 'back' : 'out';
  const own = new Map<number, string>();
  let box: ReviewMailbox | undefined;
  let connected = false;

  function check(stopping = false) {
    const time = now();
    if (
      !Number.isSafeInteger(time) ||
      time < started ||
      time >= deadline ||
      (!stopping && signal.aborted) ||
      joined(peerHub) !== true ||
      valid() !== true
    )
      throw Error();
  }

  // An offline folder or a file still settling during sync can recover. Never
  // restart a handshake, repeat a save or extend the deadline to accommodate it.
  async function poll<T>(step: (mailbox: ReviewMailbox) => T | null): Promise<T> {
    for (;;) {
      check();
      try {
        box ??= openReviewMailbox(folder, privatePaths);
        if (connected) {
          const stop = box.get(transfer, incoming, STOP);
          if (stop !== null) {
            if (channel.open(incoming, STOP, stop) === 'stop') connected = false;
            throw Error();
          }
        }
        const value = step(box);
        if (value !== null) return value;
      } catch (e) {
        if (!(e instanceof ReviewMailboxError) || e.code === 'conflict') throw e;
      }
      await wait(Math.min(intervalMs, deadline - now()), undefined, { signal });
    }
  }

  function put(mailbox: ReviewMailbox, index: number, packet: string) {
    check(index === STOP);
    cleanup.remember(folder, transfer, lane, index, packet, index >= ACK ? now() + 90_000 : deadline);
    own.set(index, packet);
    check(index === STOP);
    mailbox.put(transfer, lane, index, packet);
  }
  function publish(index: number, value?: unknown) {
    check();
    const packet = index === HELLO ? channel.hello() : channel.seal(lane, index, value);
    return poll((mailbox) => put(mailbox, index, packet));
  }
  const receive = (index: number) => poll((mailbox) => mailbox.get(transfer, incoming, index));
  const read = async (index: number) => channel.open(incoming, index, await receive(index));

  try {
    if (sender) await publish(HELLO);
    const hello = await receive(HELLO);
    check();
    channel.accept(hello);
    if (!sender) await publish(HELLO);
    connected = true;
    if (sender) {
      await publish(REQUEST, proof);
      const result = verifyTaskResult(proof, await read(RESULT));
      const { digest } = result;
      check();
      save!(result);
      await publish(ACK, digest);
    } else {
      if (!staged || !isDeepStrictEqual(await read(REQUEST), proof)) throw Error();
      await publish(RESULT, staged);
      if ((await read(ACK)) !== staged.digest) throw Error();
    }
    check();
  } catch (e) {
    if (connected && box) {
      try {
        put(box, STOP, channel.seal(lane, STOP, 'stop'));
      } catch {
        // Best effort only while still trusted and within the original deadline.
      }
    }
    throw e;
  } finally {
    for (const [index, packet] of own) {
      if (index >= ACK) continue;
      try {
        if (box?.remove(transfer, lane, index, packet)) cleanup.forget(folder, transfer, lane, index);
      } catch {
        // The digest stays recorded for a later sweep if the folder went away.
      }
    }
  }
}
