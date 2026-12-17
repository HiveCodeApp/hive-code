import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { savePrivateJson } from './private-json.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { carryChat, CarryRefused } from '../../server/src/library-carry.ts';
import { copyHash } from '../../server/src/library-copies.ts';
import { threadCopy } from '../../../packages/contracts/src/library.ts';
import { readAll, type LibrarySide } from '../../server/src/library-side.ts';
import { computerId, type Computer, type ComputerReply } from '../../../packages/contracts/src/computers.ts';
import { hostProjectId } from '../../../packages/contracts/src/host-projects.ts';
import {
  heldChat,
  preparedChat,
  type HeldChat,
  type MoveStepRequest,
} from '../../../packages/contracts/src/move-steps.ts';
import {
  moveRequest,
  type ChatMove,
  type MoveHandoff,
  type MoveRequest,
} from '../../../packages/contracts/src/moves.ts';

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
        /** Older saved moves only identified the destination host. */
        fromHost: z.uuid().optional(),
        to: computerId,
        toHost: z.uuid(),
        project: hostProjectId,
        transfer: z.uuid().optional(),
        epoch: z.int().nonnegative(),
        /** The old computer has let go, so only the last step is left. */
        released: z.boolean(),
        /** The hold that the old computer has to end. Absent when it went on from a copy. */
        lease: z.uuid().optional(),
        /** The new computer lost what it had prepared, so the old one gets its chat back. */
        back: z.literal(true).optional(),
      }),
    )
    .max(1000)
    .refine((items) => new Set(items.map((item) => item.thread)).size === items.length),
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
  try {
    crossing = saved.parse(JSON.parse(readFileSync(file, 'utf8'))).moves;
  } catch (error) {
    // Unknown ownership cannot be recovered by starting an empty journal.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new MoveProblem(
        'Hive couldn’t read pending chat moves. Keep moves.json and check its version, permissions and backup before restarting.',
      );
  }

  function save(next: Crossing[]) {
    try {
      savePrivateJson(file, saved.parse({ version: 1, moves: next }));
    } catch {
      throw new MoveProblem('Hive couldn’t save the move. Check free space and write access.');
    }
    // Never let a later save bring back a move whose first write failed.
    crossing = next;
  }
  function replace(item: Crossing, next: Crossing) {
    save(crossing.map((current) => (current === item ? next : current)));
    return next;
  }
  const nameOf = (id: string) => computers().find((c) => c.id === id)?.name ?? 'the other computer';
  const hostOf = (id: string) => computers().find((c) => c.id === id)?.host;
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
        const { thread, epoch, transfer, project } = item;
        if (hostOf(item.to) !== item.toHost) throw new Away(item.to);
        if (!item.released) {
          if (item.fromHost && hostOf(item.from) !== item.fromHost) throw new Away(item.from);
          const { lease = '' } = item;
          await ask(item.from, yes, { kind: 'release', thread, to: item.toHost, epoch, lease });
          item = replace(item, { ...item, released: true });
          if (hostOf(item.to) !== item.toHost) throw new Away(item.to);
        }
        if (
          !item.back &&
          !(await ask(item.to, z.boolean(), { kind: 'take', thread, epoch, transfer, project }))
        ) {
          if (!item.lease) throw new Refused(`${nameOf(item.to)} lost what it had copied. Try again.`);
          item = replace(item, { ...item, back: true });
        }
        if (item.back) {
          if (item.fromHost && hostOf(item.from) !== item.fromHost) throw new Away(item.from);
          await ask(item.from, yes, { kind: 'return', thread, epoch, to: item.toHost });
          throw new Refused(
            `${nameOf(item.to)} lost what it had copied, so the chat stayed on ${nameOf(item.from)}.`,
          );
        }
        save(crossing.filter((other) => other !== item));
        moves.delete(thread);
        notify();
        options.done({ thread, from: item.from, to: item.to, project: item.project });
        return;
      } catch (error) {
        if (stop.signal.aborted) return;
        if (error instanceof Refused) {
          // Nothing changed hands, or the chat has gone on somewhere else since.
          try {
            save(crossing.filter((other) => other !== item));
            void tell(item.to, { kind: 'drop', thread: item.thread, transfer: item.transfer });
            return show(move, 'failed', error.message);
          } catch (failure) {
            error = failure;
          }
        }
        const where =
          error instanceof Away ? error.computer : item.released && !item.back ? item.to : item.from;
        show(
          move,
          'waiting',
          error instanceof MoveProblem ? error.message : `Continues when ${nameOf(where)} is connected.`,
        );
        await delay(retryMs, undefined, { signal: stop.signal }).catch(() => {});
        if (stop.signal.aborted) return;
      }
    }
  }

  async function run(
    move: ChatMove,
    copied?: { project: HeldChat['project']; hash: string; from: string; to: string },
    handoff?: MoveHandoff,
  ) {
    const { thread, from, to } = move;
    const ended = new AbortController();
    const signal = AbortSignal.any([stop.signal, ended.signal]);
    const transfer = randomUUID();
    let held: HeldChat | undefined;
    let prepared = false;
    try {
      const fromHost = hostOf(from);
      const toHost = hostOf(to);
      if (!fromHost || !toHost) throw new Away(fromHost ? to : from);
      if (copied && (copied.from !== fromHost || copied.to !== toHost))
        throw new Refused('The computer changed. Review the copy again.');
      if (!copied) {
        show(move, 'stopping');
        held = await ask(from, heldChat, { kind: 'hold', thread }, 10 * 60000);
        if (held.host !== fromHost || hostOf(to) !== toHost)
          throw new Refused('A computer changed. Review the move again.');
        move.title = held.title;
        const { lease } = held;
        void (async () => {
          while (!signal.aborted) {
            await delay(renewMs, undefined, { signal }).catch(() => {});
            if (signal.aborted || hostOf(from) !== fromHost) return;
            await ask(from, yes, { kind: 'renew', thread, lease }, 30000, signal).catch((error: unknown) => {
              // The chat went on there, so what was copied is old. After `release` the crossing decides.
              if (error instanceof Refused && !crossing.some((c) => c.thread === thread)) ended.abort(error);
            });
          }
        })();
      }
      show(move, 'copying');
      const project = await within(signal, options.project(to, held?.project ?? copied!.project, signal));
      if (hostOf(from) !== fromHost || hostOf(to) !== toHost)
        throw new Refused('A computer changed. Review the move again.');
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
      if (hostOf(from) !== fromHost || hostOf(to) !== toHost)
        throw new Refused('A computer changed. Review the move again.');
      prepared = true;
      const { epoch } = await ask(
        to,
        preparedChat,
        {
          kind: 'prepare',
          thread,
          transfer,
          from: fromHost,
          ...(copied && { confirmedHash: copied.hash }),
          ...(held && {
            held: { epoch: held.epoch, hash, ...(held.checkpoint && { checkpoint: held.checkpoint }) },
            keys: held.keys.slice(0, 1000),
          }),
          project,
          fromName: nameOf(from),
          toName: nameOf(to),
          ...(handoff && { handoff }),
        },
        15 * 60000,
        signal,
      );
      const item: Crossing = {
        thread,
        title: move.title,
        from,
        fromHost,
        to,
        toHost,
        project,
        epoch,
        transfer,
        released: !!copied,
        ...(held && { lease: held.lease }),
      };
      save([...crossing, item]);
      await cross(move, item);
    } catch (error) {
      const reason = ended.signal.aborted ? ended.signal.reason : error;
      ended.abort();
      const told = Promise.all([
        prepared && tell(to, { kind: 'drop', thread, transfer }),
        held && tell(from, { kind: 'let-go', thread, lease: held.lease }),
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
    const { thread, from, to, fromCopy, handoff } = moveRequest.parse(input);
    if (current && current.step !== 'failed') return refuse('This chat is already moving.');
    if (from === to) return refuse('This chat is already there.');
    const source = computers().find((c) => c.id === from);
    if (!source || !computers().some((c) => c.id === to))
      return refuse('This computer is no longer in your list.');
    if (!reachable(to)) return refuse(nameOf(to) + ' isn’t connected.');
    const move: ChatMove = { thread, title: '', from, to, step: 'stopping' };
    if (reachable(from)) {
      if (fromCopy) return refuse('This computer is back. Review the current chat before moving it.');
      show(move, 'stopping');
      track(run(move, undefined, handoff));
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
        ? threadCopy.safeParse(JSON.parse((await readAll(reply.body, 80 * 1024 * 1024)).toString('utf8')))
        : undefined;
    const target = computers().find((c) => c.id === to);
    if (
      !copy?.success ||
      !target?.host ||
      copy.data.host !== source.host ||
      copy.data.family[0].id !== thread
    )
      return refuse(`${source.name} can’t be reached, and ${nameOf(to)} has no copy of this chat.`);
    const hash = copyHash(copy.data);
    const confirmation = createHash('sha256')
      .update(JSON.stringify([from, source.host, to, target.host, thread, hash]))
      .digest('hex');
    if (!fromCopy)
      return { ok: false, reason: source.name + ' can’t be reached.', copy: copy.data.at, confirmation };
    if (fromCopy !== confirmation)
      return refuse('The saved copy changed. Review the newer copy before continuing.');
    if (moves.get(thread) !== current || reachable(from) || !reachable(to))
      return refuse('This move changed. Review the current chat.');
    move.title = copy.data.family[0].title;
    show(move, 'copying');
    track(run(move, { project: copy.data.project, hash, from: source.host, to: target.host }, handoff));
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
