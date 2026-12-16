import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import type { TrialState, TrialTiming } from '../../../packages/contracts/src/render-trial.ts';
import type { DeviceIdentity } from '../../../packages/worker/src/pairing.ts';
import type { openTrustStore } from '../../../packages/worker/src/trust-store.ts';
import { sampleFrames, compareFrames } from '../../../packages/worker/src/render-quality.ts';
import { LeaseBook } from '../../../packages/worker/src/leases.ts';
import { renderHandshake } from '../../../packages/worker/src/render-handshake.ts';
import { describeClip, publishClip, receiveClip } from '../../../packages/worker/src/render-transfer.ts';
import {
  generateClip,
  encodeClip,
  verifyClip,
  VideoError,
} from '../../../packages/worker/src/render-video.ts';
import { openReviewMailbox, ReviewMailboxError } from '../../../packages/worker/src/review-mailbox.ts';
import { RENDER_CODECS } from '../../../packages/worker/src/render-history.ts';

const id = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('send'), peer: id }),
  z.strictObject({ kind: z.literal('receive'), peer: id, code: z.string().regex(/^[a-f0-9]{12}$/) }),
  z.strictObject({ kind: z.enum(['stop', 'dismiss']), run: z.uuid() }),
]);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const size = z
  .number()
  .int()
  .positive()
  .max(10 * 1024 * 1024);
const frames = z.number().int().positive().max(300);
const duration = z.number().nonnegative().max(180000);
const offer = z.strictObject({
  bytes: size,
  sha256: digest,
  frames,
  lease: z.string().min(1).max(128),
  fence: z.number().int().positive(),
});
const result = z.strictObject({
  ...offer.shape,
  source: digest,
  codec: z.enum(RENDER_CODECS),
  encodeMs: duration,
  verifyMs: duration,
  wallMs: duration,
  predictedEncodeMs: z.number().int().positive().max(400000).optional(),
  wireBytes: z
    .number()
    .int()
    .positive()
    .max(24 * 1024 * 1024),
});
const video = { generateClip, encodeClip, verifyClip, sampleFrames };
export type TrialOptions = {
  identity: DeviceIdentity;
  hub: string;
  trust: ReturnType<typeof openTrustStore>;
  joined: (id: string) => boolean;
  folder: () => string;
  privatePaths: string[];
  blocked: () => boolean;
  codec: () => string;
  predict?: (codec: string, frames: number) => number | undefined;
  notify: () => void;
  now?: () => number;
  media?: typeof video;
  intervalMs?: number;
};
type Start = Extract<z.infer<typeof action>, { peer: string }>;
type BatchGrant = {
  code: string;
  count: number;
  index: number;
  adaptive?: boolean;
  finishLocally?: boolean;
  commit?: (output: Buffer, state: TrialState) => void;
};
const ttl = 180_000;
const safe = (fn: () => void) => {
  try {
    fn();
  } catch {
    /* Never broaden cleanup after a folder change. */
  }
};

// One single-use grant per host. Only a successful verification makes an artifact downloadable.
export function openRenderTrial(opts: TrialOptions) {
  const { now = Date.now, media = video } = opts;
  let status: TrialState | null = null;
  let job: AbortController | undefined;
  let pending: Promise<void> | undefined;
  let closed = false;
  let local: Buffer | undefined, remote: Buffer | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const receipts = new Map<() => void, ReturnType<typeof setTimeout>>();
  function linger(remove: () => void) {
    if (receipts.size >= 8) {
      const [old, timer] = receipts.entries().next().value!;
      clearTimeout(timer);
      receipts.delete(old);
      safe(old);
    }
    receipts.set(
      remove,
      setTimeout(() => {
        receipts.delete(remove);
        safe(remove);
      }, 90_000).unref(),
    );
  }
  const notify = () => {
    if (!closed) opts.notify();
  };
  function clear() {
    clearTimeout(expiry);
    status = null;
    local = remote = undefined;
  }
  function cancel() {
    job?.abort();
  }
  function reset() {
    cancel();
    clear();
    for (const [remove, timer] of receipts) {
      clearTimeout(timer);
      safe(remove);
    }
    receipts.clear();
  }
  function start(req: Start, source?: Buffer, batch?: BatchGrant) {
    const peer = opts.trust.get(req.peer);
    const folder = opts.folder();
    if (!peer || peer.status !== 'trusted' || !folder || opts.blocked()) throw Error('Not ready');
    const box = openReviewMailbox(folder, opts.privatePaths);
    const sender = req.kind === 'send';
    const code = batch?.code ?? (sender ? randomBytes(6).toString('hex') : req.code);
    const lane = sender ? 'out' : 'back',
      incoming = sender ? 'back' : 'out';
    const controls = new Map<number, string>();
    let channel: ReturnType<typeof renderHandshake> | undefined;
    let connected = false;
    let thumbnails: Buffer | undefined;
    let sent: ReturnType<typeof publishClip> | undefined;
    let deadline = now() + ttl,
      repairAt = 0;
    const controller = new AbortController();
    const { signal } = controller;
    const state: TrialState = {
      phase: sender ? 'baseline' : 'waiting',
      role: sender ? 'sender' : 'worker',
      peer: req.peer,
      run: randomUUID(),
      message: sender ? 'Measuring the local encode…' : 'Waiting for the sender…',
    };
    clear();
    status = state;
    job = controller;
    function readSlot(index: number) {
      try {
        return box.get(channel!.transfer, incoming, index);
      } catch (error) {
        if (error instanceof ReviewMailboxError) return null;
        throw error;
      }
    }
    function check() {
      signal.throwIfAborted();
      if (now() >= deadline || opts.folder() !== folder || !opts.trust.isTrusted(req.peer)) throw Error();
      if (connected) {
        const stop = readSlot(63);
        if (stop && channel!.open(incoming, 63, stop) === 'stop') throw Error();
      }
    }
    function phase(value: TrialState['phase'], message: string) {
      state.phase = value;
      state.message = message;
      delete state.progress;
      notify();
    }
    function put(index: number, body: unknown) {
      const packet = index === 0 ? channel!.hello() : channel!.seal(lane, index, body);
      box.put(channel!.transfer, lane, index, packet);
      controls.set(index, packet);
      if (index === 1) repairAt = now() + 30_000;
    }
    async function read<T>(get: () => T | null): Promise<T> {
      for (;;) {
        check();
        const value = get();
        if (value !== null) return value;
        if (sent && now() >= repairAt) {
          repairAt = now() + 30_000;
          sent.repair();
        }
        await wait(opts.intervalMs ?? 500, undefined, { signal });
      }
    }
    async function control(index: number) {
      const packet = await read(() => readSlot(index));
      return channel!.open(incoming, index, packet);
    }
    function transfer(direction: 'out' | 'back') {
      return {
        box,
        transfer: channel!.transfer,
        lane: direction,
        privateKey: channel!.privateKey,
        peerKey: channel!.peerKey(),
      };
    }
    function receive(meta: { bytes: number; sha256: string }) {
      const files = receiveClip(transfer(incoming), meta);
      return read(() => {
        const data = files.read();
        const progress = files.progress();
        if (state.progress !== progress) {
          state.progress = progress;
          notify();
        }
        return data;
      });
    }
    async function encode(input: Buffer, expected?: number) {
      check();
      if (opts.blocked()) throw Error();
      const codec = opts.codec();
      const start = performance.now();
      const encoded = await media.encodeClip(signal, input, codec);
      check();
      if (expected !== undefined && encoded.frames !== expected) throw Error();
      const checked = await media.verifyClip(signal, encoded.data, encoded.frames);
      check();
      if (checked.frames !== encoded.frames) throw Error();
      if (sender) {
        thumbnails = await media.sampleFrames(signal, encoded.data, encoded.frames);
        check();
      }
      const timing: TrialTiming = {
        codec,
        predictedEncodeMs: opts.predict?.(codec, checked.frames),
        frames: checked.frames,
        ...describeClip(encoded.data),
        encodeMs: encoded.ms,
        verifyMs: checked.ms,
        wallMs: performance.now() - start,
      };
      return { data: encoded.data, timing };
    }
    async function coordinate(input: Buffer) {
      const book = new LeaseBook({ clock: now, claimTtlMs: ttl, heartbeatTtlMs: ttl });
      try {
        book.setWorker(req.peer, { classes: { render: 1 } });
        const reserved = book.request({
          requestId: state.run,
          jobId: channel!.transfer,
          workerId: req.peer,
          jobClass: 'render',
          generation: book.generation(),
        });
        if (!reserved.ok) throw Error();
        const lease = reserved.lease.leaseId;
        // The authenticated worker hello is its one-time acceptance of this exact transfer.
        const claim = book.claim(lease, req.peer, channel!.peerKey());
        if (!claim.ok || !claim.lease.fence) throw Error();
        const fence = claim.lease.fence;
        phase('upload', 'Sending the encrypted clip…');
        const begin = performance.now();
        const meta = describeClip(input);
        sent = publishClip(transfer(lane), input);
        put(1, { ...meta, frames: state.local!.frames, lease, fence });
        const ack = await control(61);
        if (ack !== meta.sha256 || !book.heartbeat(lease, fence).ok) throw Error();
        state.uploadMs = performance.now() - begin;
        phase('encoding', 'The other machine is encoding the clip…');
        const reply = result.parse(await control(1));
        if (
          reply.lease !== lease ||
          reply.fence !== fence ||
          reply.source !== meta.sha256 ||
          reply.frames !== state.local!.frames
        )
          throw Error();
        const receiving = performance.now();
        phase('returning', 'Receiving the encrypted result…');
        const output = await receive(reply);
        state.returnMs = performance.now() - receiving;
        phase('verifying', 'Checking the returned video…');
        const checked = await media.verifyClip(signal, output, state.local!.frames);
        check();
        const images = await media.sampleFrames(signal, output, state.local!.frames);
        check();
        state.maxFrameDifference = compareFrames(thumbnails!, images, state.local!.frames);
        if (checked.frames !== reply.frames || !book.complete(lease, fence, 'succeeded', reply.sha256).ok)
          throw Error();
        const wallMs = performance.now() - begin;
        // An authenticated final receipt also releases an adaptive batch's
        // worker when transfer and verification erase its measured advantage.
        if (batch?.adaptive && batch.index + 1 < batch.count && wallMs >= state.local!.wallMs)
          batch.finishLocally = true;

        state.remote = {
          codec: reply.codec,
          predictedEncodeMs: reply.predictedEncodeMs,
          frames: reply.frames,
          bytes: reply.bytes,
          sha256: reply.sha256,
          encodeMs: reply.encodeMs,
          verifyMs: reply.verifyMs,
          wallMs,
        };
        state.checkMs = checked.ms;
        state.wireBytes = sent.wireBytes + reply.wireBytes;
        // A worker may advance only once the sender owns a durable result.
        if (batch) {
          if (!batch.commit) throw Error();
          batch.commit(output, state);
        }
        put(62, batch?.finishLocally ? 'last:' + reply.sha256 : reply.sha256);
        remote = output;
      } finally {
        book.close();
      }
    }
    async function work() {
      const task = offer.parse(await control(1));
      state.inputBytes = task.bytes;
      state.inputHash = task.sha256;
      phase('upload', 'Receiving the encrypted clip…');
      const input = await receive(task);
      check();
      put(61, task.sha256);
      phase('encoding', 'Encoding and checking the clip…');
      const output = await encode(input, task.frames);
      phase('returning', 'Waiting for the sender to verify the result…');
      sent = publishClip(transfer(lane), output.data);
      put(1, {
        ...output.timing,
        lease: task.lease,
        fence: task.fence,
        source: task.sha256,
        wireBytes: sent.wireBytes,
      });
      const receipt = await control(62);
      if (batch && receipt === 'last:' + output.timing.sha256) batch.finishLocally = true;
      else if (receipt !== output.timing.sha256) throw Error();
      state.remote = output.timing;
    }
    async function run() {
      let monitor: ReturnType<typeof setInterval> | undefined;
      let success = false;
      try {
        monitor = setInterval(() => {
          try {
            check();
          } catch {
            controller.abort();
          }
        }, 500);
        let input = source;
        if (sender) {
          input ??= await media.generateClip(signal);
          if (!input) throw Error();
          state.inputBytes = input.length;
          state.inputHash = describeClip(input).sha256;
          const baseline = await encode(input);
          check();
          frames.parse(baseline.timing.frames);
          local = baseline.data;
          state.local = baseline.timing;
          state.code = code;
          if (batch && batch.index > 0) delete state.code;
          phase(
            'waiting',
            batch && batch.index > 0
              ? 'Waiting for the worker…'
              : 'Enter this code on the worker within 3 minutes.',
          );
        }
        deadline = now() + ttl;
        channel = renderHandshake({
          identity: opts.identity,
          hub: opts.hub,
          joined: opts.joined,
          peer: peer!,
          sender,
          batch: batch && { count: batch.count, index: batch.index },
          code,
          now,
        });
        if (sender) put(0, null);
        channel.accept(await read(() => readSlot(0)));
        if (!sender) put(0, null);
        connected = true;
        delete state.code;
        deadline = now() + ttl;
        check();
        if (sender) await coordinate(input!);
        else await work();
        success = true;
        phase('done', sender ? 'Returned video verified.' : 'The sender verified the result.');
      } catch (error) {
        if (connected) safe(() => put(63, 'stop'));
        phase(
          'stopped',
          now() >= deadline
            ? 'Trial expired. Start again with a new code.'
            : signal.aborted
              ? 'Trial stopped.'
              : error instanceof VideoError && error.code === 'missing'
                ? 'Install FFmpeg on this computer, restart Hive and try again.'
                : error instanceof VideoError && error.code === 'frames'
                  ? 'Choose a video up to 10 seconds long.'
                  : state.phase === 'baseline'
                    ? 'Local check failed. Use a short MP4 and check FFmpeg.'
                    : 'Couldn’t verify this trial. Check the code, sync folder, machine load and FFmpeg.',
        );
      } finally {
        clearInterval(monitor);
        delete state.code;
        if (sent) safe(sent.cleanup);
        for (const [index, packet] of controls) {
          const transferId = channel!.transfer;
          const remove = () => {
            box.remove(transferId, lane, index, packet);
          };
          if (!closed && index === (success ? 62 : 63)) linger(remove);
          else safe(remove);
        }
        job = undefined;
        if (status === state)
          expiry = setTimeout(() => {
            clear();
            notify();
          }, 900_000).unref();
        notify();
      }
    }
    pending = run();
    notify();
  }
  return {
    busy: () => !!job,
    state: () => structuredClone(status),
    output(run: string, which: 'local' | 'remote') {
      if (status?.run !== run) return;
      return which === 'local' ? local : remote;
    },
    request(body: unknown, source?: Buffer) {
      const req = action.parse(body);
      if (closed) throw Error();
      if (!('peer' in req)) {
        if (req.run !== status?.run) throw Error();
        if (req.kind === 'stop') cancel();
        else {
          if (job) throw Error();
          clear();
          notify();
        }
      } else {
        if (job || status || (source && (req.kind !== 'send' || !size.safeParse(source.length).success)))
          throw Error();
        start(req, source);
      }
    },
    // Internal only. The batch coordinator supplies the same one-time grant on
    // both hosts. No browser command can choose the next slot independently.
    async batchItem(req: Start, source: Buffer | undefined, grant: BatchGrant) {
      if (closed || job || status || (req.kind === 'send' && !source)) throw Error();
      start(req, source, grant);
      await pending;
      const completed = this.state();
      clear();
      return { completed, finishLocally: !!grant.finishLocally };
    },
    reset,
    cancel,
    async close() {
      closed = true;
      reset();
      await pending;
    },
  };
}
