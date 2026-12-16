import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { BatchState, BatchAction } from '../../../packages/contracts/src/render-trial.ts';
import { openRenderBatchStore } from '../../../packages/worker/src/render-batch-store.ts';
import { describeClip } from '../../../packages/worker/src/render-transfer.ts';
import { encodeClip, verifyClip, VideoError } from '../../../packages/worker/src/render-video.ts';
import { openRenderTrial, type TrialOptions } from './render-trial.ts';

const peer = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const action: z.ZodType<BatchAction> = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('run'),
    id: z.uuid(),
    peer: peer.nullable(),
    adaptive: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('receive'),
    peer,
    count: z.number().int().min(1).max(5),
    code: z.string().regex(/^[0-9a-f]{12}$/),
  }),
  z.strictObject({ kind: z.literal('clear'), id: z.uuid() }),
  z.strictObject({ kind: z.literal('stop'), run: z.uuid() }),
]);
type Active = NonNullable<BatchState['active']>;

// Keep the durable queue on the sending machine. Grants, trust decisions and
// running processes never survive a restart. Only verified slots are skipped.
export function openVideoService(root: string, opts: TrialOptions) {
  const single = openRenderTrial(opts);
  const channel = openRenderTrial(opts);
  const { now = Date.now, media = { encodeClip, verifyClip } } = opts;
  let storage: ReturnType<typeof openRenderBatchStore> | undefined;
  let active: Active | null = null;
  let message = '';
  let closed = false;
  let pending: Promise<void> | undefined;
  let controller: AbortController | undefined;
  const path = join(root, 'render-batch.sqlite');
  let record: BatchState['record'] = null;
  let unavailable = false;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function store() {
    if (closed) throw Error();
    return (storage ??= openRenderBatchStore(path, now));
  }
  function cancel() {
    controller?.abort();
    channel.cancel();
    single.cancel();
  }
  // The home lock gives this service sole ownership. Avoid querying SQLite on
  // every dashboard tick and expire queued media even with no browser open.
  function refresh() {
    clearTimeout(expiry);
    const previous = record;
    try {
      record = store().current();
      unavailable = false;
      if (record) {
        expiry = setTimeout(
          () => {
            refresh();
            opts.notify();
          },
          Math.max(1, record.expiresAt - now()),
        ).unref();
      } else if (previous && previous.expiresAt <= now() && active?.role !== 'worker') {
        if (active) cancel();
        message = 'Batch expired. Choose new clips to start again.';
      }
    } catch {
      record = null;
      unavailable = true;
      expiry = setTimeout(() => {
        refresh();
        opts.notify();
      }, 60000).unref();
    }
  }
  if (existsSync(path)) refresh();
  function state(): BatchState {
    if (!closed && record && record.expiresAt <= now()) refresh();
    const progress = channel.state();
    return {
      record: structuredClone(record),
      active: active && { ...active, code: progress?.code, progress: progress?.progress },
      message: unavailable ? 'Batch storage unavailable.' : (progress?.message ?? message),
      unavailable,
    };
  }
  async function run(
    job: Active,
    id: string | null,
    indices: number[],
    code: string,
    adaptive: boolean,
    signal: AbortSignal,
  ) {
    let switched = false;
    try {
      for (const [index, slot] of indices.entries()) {
        signal.throwIfAborted();
        job.index = index;
        // A previous encode can trip the CPU gate. Allow its recovery window
        // to pass without starting new work or losing the peer's grant.
        if (index && opts.blocked()) {
          message = 'Waiting for machine load to drop…';
          opts.notify();
          const deadline = performance.now() + 30000;
          while (opts.blocked() && performance.now() < deadline)
            await wait(opts.intervalMs ?? 500, undefined, { signal });
        }
        if (opts.blocked()) {
          message = 'Paused for machine load. Resume when the computer is idle.';
          return;
        }
        if (job.role === 'local') {
          message = switched
            ? 'This computer was faster. Finishing locally…'
            : 'Encoding and checking locally…';
          opts.notify();
          const codec = opts.codec();
          const source = store().input(id!, slot);
          const start = performance.now();
          const output = await media.encodeClip(signal, source, codec);
          signal.throwIfAborted();
          const checked = await media.verifyClip(signal, output.data, output.frames);
          signal.throwIfAborted();
          if (checked.frames !== output.frames) throw Error();
          store().complete(id!, slot, output.data, {
            peer: null,
            local: {
              codec,
              frames: checked.frames,
              encodeMs: output.ms,
              verifyMs: checked.ms,
              wallMs: performance.now() - start,
              ...describeClip(output.data),
            },
          });
        } else {
          const sending = job.role === 'sender';
          const { completed, finishLocally } = await channel.batchItem(
            sending ? { kind: 'send', peer: job.peer! } : { kind: 'receive', peer: job.peer!, code },
            sending ? store().input(id!, slot) : undefined,
            {
              code,
              index,
              count: job.count,
              adaptive,
              commit: sending
                ? (output, result) => {
                    signal.throwIfAborted();
                    if (!id || !result.local || !result.remote) throw Error();
                    store().complete(id, slot, output, {
                      peer: job.peer,
                      local: result.local,
                      remote: result.remote,
                      wireBytes: result.wireBytes,
                      maxFrameDifference: result.maxFrameDifference,
                    });
                  }
                : undefined,
            },
          );
          signal.throwIfAborted();
          if (completed?.phase !== 'done') {
            message = completed?.message ?? 'Connection lost. Restart with a new code.';
            return;
          }
          if (finishLocally) {
            if (!sending) {
              message = 'The sender is finishing the remaining clips locally.';
              return;
            }
            switched = true;
            job.role = 'local';
            job.peer = null;
          }
        }
        if (id) refresh();
        opts.notify();
      }
      message = switched
        ? 'Finished locally after the paired run took longer.'
        : id
          ? ''
          : 'The sender verified the batch.';
    } catch (error) {
      if (signal.aborted && id && !record) return;
      message = signal.aborted
        ? 'Batch stopped.'
        : error instanceof VideoError && error.code === 'missing'
          ? 'Install FFmpeg and restart Hive.'
          : 'Could not finish clip ' +
            (indices[job.index] + 1) +
            '. Check the MP4, disk space and machine availability.';
    } finally {
      active = null;
      controller = undefined;
      if (!closed) {
        if (id) refresh();
        opts.notify();
      }
    }
  }
  const batches = {
    state,
    create(inputs: Buffer[]) {
      if (closed || active || single.busy() || single.state() || opts.blocked()) throw Error();
      store().create(inputs);
      refresh();
      message = '';
      opts.notify();
    },
    output(id: string, index: number) {
      try {
        return store().output(id, index);
      } catch {
        return undefined;
      }
    },
    request(body: unknown) {
      const req = action.parse(body);
      if (closed) throw Error();
      if (req.kind === 'stop') {
        if (!active || active.run !== req.run) throw Error();
        cancel();
        return;
      }
      if (active) throw Error();
      if (req.kind === 'clear') {
        store().clear(req.id);
        refresh();
        message = '';
        opts.notify();
        return;
      }
      if (
        single.busy() ||
        single.state() ||
        opts.blocked() ||
        (req.peer && (!opts.folder() || !opts.trust.isTrusted(req.peer)))
      )
        throw Error();
      const record = store().current();
      let indices: number[];
      if (req.kind === 'run') {
        if (record?.id !== req.id) throw Error();
        indices = record.items.flatMap((item, i) => (item.result ? [] : [i]));
        if (!indices.length) throw Error();
      } else {
        indices = Array.from({ length: req.count }, (_, i) => i);
      }
      const code = req.kind === 'receive' ? req.code : randomBytes(6).toString('hex');
      controller = new AbortController();
      active = {
        run: randomUUID(),
        role: req.kind === 'receive' ? 'worker' : req.peer ? 'sender' : 'local',
        peer: req.peer,
        count: indices.length,
        index: 0,
      };
      message = '';
      pending = run(
        active,
        req.kind === 'run' ? req.id : null,
        indices,
        code,
        req.kind === 'run' && !!req.adaptive,
        controller.signal,
      );
      opts.notify();
    },
  };
  return {
    batches,
    busy: () => !!active || single.busy(),
    state: single.state,
    output: single.output,
    request(body: unknown, source?: Buffer) {
      if (active) throw Error();
      single.request(body, source);
    },
    cancel,
    reset() {
      cancel();
      single.reset();
      channel.reset();
    },
    async close() {
      closed = true;
      clearTimeout(expiry);
      record = null;
      cancel();
      await Promise.all([pending, single.close(), channel.close()]);
      storage?.close();
    },
  };
}
