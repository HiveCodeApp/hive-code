import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { carryChat, CarryRefused } from '../../server/src/library-carry.ts';
import { readAll, type LibrarySide } from '../../server/src/library-side.ts';
import { computerId, type Computer, type ComputerReply } from '../../../packages/contracts/src/computers.ts';
import { hostProjectId } from '../../../packages/contracts/src/host-projects.ts';
import {
  heldChat,
  preparedChat,
  type HeldChat,
  type MoveStepRequest,
} from '../../../packages/contracts/src/move-steps.ts';
import { moveRequest, type ChatMove, type MoveRequest } from '../../../packages/contracts/src/moves.ts';

// Carries a chat from one computer to another. The desktop is the only one that can
// reach both, and it can be closed or lose either of them at any moment. Until the old
// computer lets go, a move that stops is undone. After that it is saved here and
// finished as soon as both answer.

/** The computer refused, in its own words. */
class Refused extends Error {}
/** The computer can't be reached now. */
class Away extends Error {
  constructor(readonly computer: string) {
    super('Computer away');
  }
}

/** Stops waiting when the signal ends, also for something that can't be stopped itself. */
function within<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const end = () => reject(signal.reason);
    if (signal.aborted) end();
    signal.addEventListener('abort', end, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', end));
  });
}

const saved = z.strictObject({
  version: z.literal(1),
  moves: z
    .array(
      z.strictObject({
        thread: z.uuid(),
        title: z.string(),
        from: computerId,
        to: computerId,
        toHost: z.uuid(),
        project: hostProjectId,
        epoch: z.int().nonnegative(),
        /** The old computer has let go, so only the last step is left. */
        released: z.boolean(),
        /** The hold that the old computer has to end. Absent when it went on from a copy. */
        lease: z.uuid().optional(),
        /** The new computer lost what it had prepared, so the old one gets its chat back. */
        back: z.literal(true).optional(),
      }),
    )
    .max(1000),
});
type Crossing = z.infer<typeof saved>['moves'][number];

export type MovesOptions = {
  /** Where an unfinished move is saved. */
  file: string;
  computers: () => Computer[];
  side: (computer: string) => LibrarySide | undefined;
  /** POST /api/move on a computer. Undefined when it can't be reached. */
  step: (
    computer: string,
    request: MoveStepRequest,
    signal: AbortSignal,
  ) => Promise<{ status: number; body: unknown } | undefined>;
  /** Finds or clones the chat's project on a computer and opens it. Rejects with `MoveProblem`. */
  project: (computer: string, project: HeldChat['project'], signal: AbortSignal) => Promise<string>;
  notify: () => void;
  /** The chat goes on at its new place. */
  done: (move: { thread: string; from: string; to: string; project: string }) => void;
  retryMs?: number;
  renewMs?: number;
};
/** A reason for the owner. */
export class MoveProblem extends Error {}

export function openMoves(options: MovesOptions) {
  const { file, computers, notify, retryMs = 3000, renewMs = 60000 } = options;
  const stop = new AbortController();
  const moves = new Map<string, ChatMove>();
  const running = new Set<Promise<void>>();
  let crossing: Crossing[] = [];
  if (existsSync(file)) crossing = saved.parse(JSON.parse(readFileSync(file, 'utf8'))).moves;

  function save() {
    writeFileSync(file + '.next', JSON.stringify({ version: 1, moves: crossing }), { mode: 0o600 });
    renameSync(file + '.next', file);
  }
  const nameOf = (id: string) => computers().find((c) => c.id === id)?.name ?? 'the other computer';
  const reachable = (id: string) => computers().some((c) => c.id === id && c.phase === 'connected');
  function show(move: ChatMove, step: ChatMove['step'], detail?: string) {
    if (moves.get(move.thread) === move && move.step === step && move.detail === detail) return;
    move.step = step;
    move.detail = detail;
    moves.set(move.thread, move);
    notify();
  }
  async function ask<T>(
    computer: string,
    schema: z.ZodType<T>,
    request: MoveStepRequest,
    ms = 60000,
    signal = stop.signal,
  ) {
    signal.throwIfAborted();
    const reply = reachable(computer)
      ? await within(
          signal,
          options.step(computer, request, AbortSignal.any([signal, AbortSignal.timeout(ms)])),
        ).catch(() => undefined)
      : undefined;
    signal.throwIfAborted();
    if (!reply || reply.status === 401 || reply.status >= 500) throw new Away(computer);
    if (reply.status !== 200)
      throw new Refused(typeof reply.body === 'string' ? reply.body : 'Hive there refused this move.');
    return schema.parse(reply.body);
  }
  const yes = z.literal(true);
  /** Tells a computer that a move ended. It also notices by itself after a while. */
  const tell = (computer: string, request: MoveStepRequest) =>
    ask(computer, yes, request, 60000, new AbortController().signal).catch(() => {});

  function reasonFor(error: unknown) {
    if (error instanceof Away)
      return `${nameOf(error.computer)} can’t be reached. The chat stayed where it was.`;
    if (error instanceof Refused || error instanceof MoveProblem || error instanceof CarryRefused)
      return error.message;
    return 'The connection was lost. The chat stayed where it was.';
  }

  /** The part that can only go forward. Keeps going until both computers have answered. */
  async function cross(move: ChatMove, item: Crossing): Promise<void> {
    for (;;) {
      try {
        show(move, 'starting');
        const { thread, epoch } = item;
        if (!item.released) {
          const { lease = '' } = item;
          await ask(item.from, yes, { kind: 'release', thread, to: item.toHost, epoch, lease });
          item.released = true;
          save();
        }
        if (!item.back && !(await ask(item.to, z.boolean(), { kind: 'take', thread, epoch }))) {
          if (!item.lease) throw new Refused(`${nameOf(item.to)} lost what it had copied. Try again.`);
          item.back = true;
          save();
        }
        if (item.back) {
          await ask(item.from, yes, { kind: 'return', thread, epoch });
          throw new Refused(
            `${nameOf(item.to)} lost what it had copied, so the chat stayed on ${nameOf(item.from)}.`,
          );
        }
        crossing = crossing.filter((other) => other !== item);
        save();
        moves.delete(thread);
        notify();
        options.done({ thread, from: item.from, to: item.to, project: item.project });
        return;
      } catch (error) {
        if (stop.signal.aborted) return;
        if (error instanceof Refused) {
          // Nothing changed hands, or the chat has gone on somewhere else since.
          crossing = crossing.filter((other) => other !== item);
          save();
          // After `take` this does nothing.
          void tell(item.to, { kind: 'drop', thread: item.thread });
          return show(move, 'failed', error.message);
        }
        const where =
          error instanceof Away ? error.computer : item.released && !item.back ? item.to : item.from;
        show(move, 'waiting', `Continues when ${nameOf(where)} is connected.`);
        await delay(retryMs, undefined, { signal: stop.signal }).catch(() => {});
        if (stop.signal.aborted) return;
      }
    }
  }

  async function run(move: ChatMove, fromCopy: boolean, copied?: HeldChat['project']) {
    const { thread, from, to } = move;
    const ended = new AbortController();
    const signal = AbortSignal.any([stop.signal, ended.signal]);
    let holding = false;
    let prepared = false;
    try {
      const host = (id: string) => computers().find((c) => c.id === id)?.host;
      const fromHost = host(from);
      const toHost = host(to);
      if (!fromHost || !toHost) throw new Away(fromHost ? to : from);
      let held: HeldChat | undefined;
      if (!fromCopy) {
        show(move, 'stopping');
        holding = true;
        held = await ask(from, heldChat, { kind: 'hold', thread }, 10 * 60000);
        move.title = held.title;
        const { lease } = held;
        void (async () => {
          while (!signal.aborted) {
            await delay(renewMs, undefined, { signal }).catch(() => {});
            if (signal.aborted) return;
            await ask(from, yes, { kind: 'renew', thread, lease }, 30000, signal).catch((error: unknown) => {
              // The chat went on there, so what was copied is old. After `release` the crossing decides.
              if (error instanceof Refused && !crossing.some((c) => c.thread === thread)) ended.abort(error);
            });
          }
        })();
      }
      show(move, 'copying');
      const project = await within(signal, options.project(to, held?.project ?? copied!, signal));
      const [source, target] = [options.side(from), options.side(to)];
      if (!target) throw new Away(to);
      let hash = '';
      if (held) {
        if (!source) throw new Away(from);
        hash = await carryChat({
          from: source,
          to: target,
          host: fromHost,
          thread,
          checkpoint: held.checkpoint,
          signal,
        });
      }
      prepared = true;
      const { epoch } = await ask(
        to,
        preparedChat,
        {
          kind: 'prepare',
          thread,
          from: fromHost,
          ...(held && {
            held: { epoch: held.epoch, hash, ...(held.checkpoint && { checkpoint: held.checkpoint }) },
            keys: held.keys.slice(0, 1000),
          }),
          project,
          fromName: nameOf(from),
          toName: nameOf(to),
        },
        15 * 60000,
        signal,
      );
      const item: Crossing = {
        thread,
        title: move.title,
        from,
        to,
        toHost,
        project,
        epoch,
        released: fromCopy,
        ...(held && { lease: held.lease }),
      };
      crossing.push(item);
      save();
      await cross(move, item);
    } catch (error) {
      const reason = ended.signal.aborted ? ended.signal.reason : error;
      ended.abort();
      const told = Promise.all([
        prepared && tell(to, { kind: 'drop', thread }),
        holding && tell(from, { kind: 'let-go', thread }),
      ]);
      if (!stop.signal.aborted) show(move, 'failed', reasonFor(reason));
      // The app is closing. Both computers end it by themselves if they can't hear this in time.
      else await Promise.race([told, delay(2000)]);
    } finally {
      ended.abort();
    }
  }
  function track(job: Promise<void>) {
    running.add(job);
    void job.finally(() => running.delete(job));
  }

  for (const item of crossing) {
    const { thread, title, from, to } = item;
    const move: ChatMove = { thread, title, from, to, step: 'starting' };
    moves.set(thread, move);
    track(cross(move, item));
  }

  async function request(input: MoveRequest): Promise<ComputerReply> {
    const refuse = (reason: string): ComputerReply => ({ ok: false, reason });
    const current = moves.get(input.thread);
    if (input.kind === 'forget-move') {
      if (current?.step === 'failed') {
        moves.delete(input.thread);
        notify();
      }
      return { ok: true };
    }
    const { thread, from, to, fromCopy } = moveRequest.parse(input);
    if (current && current.step !== 'failed') return refuse('This chat is already moving.');
    if (from === to) return refuse('This chat is already there.');
    const source = computers().find((c) => c.id === from);
    if (!source || !computers().some((c) => c.id === to))
      return refuse('This computer is no longer in your list.');
    if (!reachable(to)) return refuse(nameOf(to) + ' isn’t connected.');
    const move: ChatMove = { thread, title: '', from, to, step: 'stopping' };
    if (reachable(from)) {
      // It came back while the owner was deciding, so nothing has to be left behind.
      show(move, 'stopping');
      track(run(move, false));
      return { ok: true };
    }
    const reply = source.host
      ? await options
          .side(to)
          ?.request(
            'GET',
            `/api/library/copy/${source.host}/${thread}`,
            undefined,
            AbortSignal.timeout(30000),
          )
          .catch(() => undefined)
      : undefined;
    const copy =
      reply?.status === 200
        ? z
            .object({
              at: z.number(),
              project: heldChat.shape.project,
              family: z.array(z.object({ title: z.string() })).min(1),
            })
            .safeParse(JSON.parse((await readAll(reply.body, 80 * 1024 * 1024)).toString('utf8')))
        : undefined;
    if (!copy?.success)
      return refuse(`${source.name} can’t be reached, and ${nameOf(to)} has no copy of this chat.`);
    if (!fromCopy) return { ok: false, reason: source.name + ' can’t be reached.', copy: copy.data.at };
    move.title = copy.data.family[0].title;
    show(move, 'copying');
    track(run(move, true, copy.data.project));
    return { ok: true };
  }
  return {
    request,
    list: () => [...moves.values()].map((move) => ({ ...move })),
    /** A move that can only go forward is saved, so closing the app doesn't lose it. */
    async close() {
      stop.abort();
      await Promise.allSettled(running);
    },
  };
}
export type Moves = ReturnType<typeof openMoves>;
