import { randomUUID } from 'node:crypto';
import type { Provider, Thread } from '../../../packages/contracts/src/index.ts';
import type { HeldChat, MoveStepRequest } from '../../../packages/contracts/src/move-steps.ts';
import {
  arrivedJobs,
  arrivingThreads,
  carriedAccounts,
  carryBlocker,
  compareWithCopy,
  handoffBrief,
} from '../../../packages/core/src/carried-thread.ts';
import { Conflict, type Engine } from '../../../packages/core/src/engine.ts';
import { redact } from '../../../packages/core/src/redact.ts';
import { accountMark } from './library-copies.ts';
import { keepBranch } from './library-git.ts';
import type { Library } from './library.ts';
import type { workspaceService } from './workspace-service.ts';

// One host's part in moving a chat between computers. The library decides who owns
// a chat. This stops it here, or gets it ready to go on here.

type Project = {
  id: string;
  cwd: string;
  scratch: boolean;
  engine: Engine;
  workspaces: ReturnType<typeof workspaceService>;
  /** Names of the saved keys. */
  keys: () => string[];
};
type Account = { id: string; provider: 'claude' | 'codex'; email?: string; billing?: 'api' };
type Options = {
  library: Library;
  host: string;
  open: () => Project[];
  /** Opens a saved project, where this host can run several. */
  openProject?: (id: string) => Promise<unknown>;
  accounts: () => Account[];
  available: Provider[];
  signal: AbortSignal;
  /** How long a chat waits for a desktop that went away. */
  patienceMs?: number;
};

/** Longer than a move that still runs can take between getting ready and the end. */
const abandonedMs = 60 * 60000;
type TidyWhen = {
  /** Something of the new owner's copy just came. */
  arrived?: boolean;
  /** The chat comes back here, so this version has to make room now. */
  replaced?: boolean;
  tries?: number;
};
const providerName = (provider: Provider) => (provider === 'claude' ? 'Claude' : 'Codex');
const list = (items: string[], shown = 8) =>
  items.length > shown
    ? items.slice(0, shown).join(', ') + ` and ${items.length - shown} more`
    : items.join(', ');

export function moveService(options: Options) {
  const { library, host, signal, patienceMs = 5 * 60000 } = options;
  const waits = new Map<string, NodeJS.Timeout>();
  /** The hold of each chat that a desktop asked for. A later hold of the same chat has another name. */
  const leases = new Map<string, string>();
  const preparing = new Map<string, { id: string; cancelled: boolean }>();
  const again = new Map<string, NodeJS.Timeout>();

  const projectWith = (thread: string) =>
    options.open().find((p) => p.engine.list.some((t) => t.id === thread && !t.parent));
  const refuse = (reason: string): never => {
    throw new Conflict(reason);
  };

  function wait(thread: string) {
    clearTimeout(waits.get(thread));
    const timer = setTimeout(() => letGo(thread), patienceMs);
    timer.unref();
    waits.set(thread, timer);
  }
  function letGo(thread: string) {
    clearTimeout(waits.get(thread));
    waits.delete(thread);
    leases.delete(thread);
    for (const { engine } of options.open()) engine.letGo(thread);
  }
  const tooLate = 'The move took too long, so the chat stayed here.';
  const holds = (thread: string, lease: string | undefined) =>
    !!lease && leases.get(thread) === lease && !!projectWith(thread)?.engine.isHeld(thread);

  async function hold(thread: string): Promise<HeldChat> {
    const owner = library.away(thread);
    if (owner) refuse('This chat is already on another computer.');
    if (!projectWith(thread) && options.openProject) {
      const id = await library.projectOf(thread);
      if (id) await options.openProject(id);
    }
    const project = projectWith(thread) ?? refuse('Open this chat’s project first.');
    if (!library.shared(project.id))
      refuse('This project’s chats are kept on this computer. Change that in Settings → Computers first.');
    // The desktop can't renew before it has an answer, so the time starts with that.
    if (leases.has(thread)) return refuse('Another move is already holding this chat.');
    clearTimeout(waits.get(thread));
    leases.set(thread, randomUUID());
    await project.engine.hold(thread).catch((error: unknown) => {
      letGo(thread);
      throw error;
    });
    const lease = leases.get(thread);
    try {
      const { title } = project.engine.list.find((t) => t.id === thread)!;
      const { id, name, repo } = library.describe(project.id) ?? refuse('This project isn’t saved here.');
      const checkpoint = await library
        .checkpoint(thread)
        .catch(() => refuse('Hive couldn’t record this chat’s files. Try again.'));
      if (!lease || !holds(thread, lease)) return refuse('The move was stopped, so the chat stayed here.');
      wait(thread);
      return {
        host,
        lease,
        epoch: library.epochOf(thread),
        title: redact(title),
        ...(checkpoint && { checkpoint }),
        project: { id, name, ...(repo && { repo }) },
        keys: project.keys(),
      };
    } catch (error) {
      if (leases.get(thread) === lease) letGo(thread);
      throw error;
    }
  }
  function renew(thread: string, lease: string) {
    if (!holds(thread, lease)) refuse(tooLate);
    wait(thread);
    return true;
  }

  function release(thread: string, to: string, epoch: number, lease: string) {
    const owner = library.away(thread);
    // The answer to the same request was lost.
    if (owner?.host === to && owner.epoch === epoch) return true;
    if (owner || !holds(thread, lease) || epoch !== library.epochOf(thread) + 1) refuse(tooLate);
    if (projectWith(thread)?.engine.writeFailed)
      refuse('Check this project’s storage before moving the chat.');
    library.release(thread, to, epoch);
    letGo(thread);
    return true;
  }

  /** The other computer didn't take the chat after this one let go, so it goes on here. */
  async function giveBack(thread: string, epoch: number, to?: string) {
    const available = await here(thread);
    const owner = library.away(thread);
    // The answer to the same request was lost.
    if (!owner && library.epochOf(thread) === epoch + 1) return true;
    if (owner?.epoch !== epoch || (to && owner.host !== to) || !available)
      refuse('This chat has continued on another computer since.');
    library.claim(thread, epoch + 1);
    return true;
  }
  /** The project with this host's own version of a chat. A reading that had begun can miss a new one. */
  const here = async (thread: string) =>
    projectWith(thread)?.id ?? (await library.projectOf(thread)) ?? (await library.projectOf(thread));

  /** This host's account for a mark. Billing is part of it, so a plan never turns into paid use. */
  const accountFor = (provider: Provider, mark: string | undefined) =>
    mark === undefined
      ? undefined
      : options
          .accounts()
          .find(
            (a) =>
              a.provider === provider &&
              a.email &&
              accountMark({ provider, email: a.email, billing: a.billing }) === mark,
          )?.id;

  async function prepare(
    request: Extract<MoveStepRequest, { kind: 'prepare' }>,
    attempt: { cancelled: boolean },
  ) {
    const { thread, from, held } = request;
    const found = library.complete(thread);
    if (found?.host !== from) return refuse('The chat didn’t arrive complete. Try again.');
    if (!held && request.confirmedHash !== found.hash)
      return refuse('The saved copy changed. Review the newer copy before continuing.');
    if (
      held &&
      (found.epoch !== held.epoch ||
        found.hash !== held.hash ||
        found.missing ||
        (held.checkpoint && found.checkpoint !== held.checkpoint))
    )
      refuse('The chat didn’t arrive complete. Try again.');
    // Persist the attempt alongside the hash. A delayed drop or take must never
    // consume a later preparation, even for an identical chat and epoch.
    const receipt = [request.transfer, request.project, found.hash].join(':');
    if (
      library.ready(thread) === receipt &&
      (await here(thread)) === request.project &&
      library.ready(thread) === receipt
    )
      return { epoch: found.epoch + 1 };
    if (library.ready(thread)) return refuse('Finish the earlier move before trying again.');
    const { family } = found.copy;
    const blocker = carryBlocker(family);
    if (blocker) refuse(blocker);
    for (const { provider, account } of carriedAccounts(family)) {
      if (!options.available.includes(provider))
        refuse(`Install ${providerName(provider)} on ${request.toName} first.`);
      if (!account)
        refuse(
          `Hive can’t tell which ${providerName(provider)} account this chat uses. Choose one for it on ${request.fromName}, then try again.`,
        );
      if (!accountFor(provider, account))
        refuse(
          `Sign in to ${providerName(provider)} on ${request.toName} with the account this chat uses, then try again.`,
        );
    }
    await makeRoom(thread, request.project);
    if (!options.open().some((p) => p.id === request.project)) await options.openProject?.(request.project);
    const project =
      options.open().find((p) => p.id === request.project) ??
      refuse('Open this project on ' + request.toName + ' first.');

    // From here a copy that goes away, or a restart, can't make this host run the chat.
    if (project.engine.writeFailed || attempt.cancelled) refuse('The move was stopped.');
    library.expect(thread, from, found.epoch, receipt);
    const about: string[] = [];
    let isolated = false;
    const moves = family.some((t) => t.provider !== 'demo' || t.isolated);
    if (found.checkpoint && !project.scratch) {
      const left = await library.bring(thread, project, signal).catch((): string[] | undefined => undefined);
      const path =
        left &&
        (await project.workspaces
          .adopt(thread, found.checkpoint, signal)
          .catch((error: { code?: string }) => {
            if (error?.code === 'HIVE_WORKSPACE_SPACE')
              refuse(`There isn’t enough free disk space on ${request.toName}.`);
            return undefined;
          }));
      isolated = !!path;
      if (!left && held?.checkpoint)
        refuse('The files couldn’t be copied. The chat stayed on its original computer.');
      if (!left) about.push('Its files couldn’t be copied.');
      else {
        if (!path) {
          const branch = `hive/moved-${thread.slice(0, 8)}-${found.epoch + 1}`;
          await keepBranch(project.cwd, branch, found.checkpoint, signal);
          about.push(
            `This project can’t have a separate worktree here, so the files are on the branch ${branch}.`,
          );
        }
        if (left.length) about.push(`These files stayed on ${request.fromName}: ${list(left)}.`);
      }
    } else if (moves) about.push(`Its files stayed on ${request.fromName}.`);
    const saved = new Set(project.keys());
    const missing = (request.keys ?? []).filter((key) => !saved.has(key));
    if (missing.length)
      about.push(
        `Keys saved on ${request.fromName} and not here: ${list(missing)}. Hive asks for one when an agent needs it.`,
      );
    if (!held)
      about.unshift(
        `${request.fromName} couldn’t be reached, so this goes on from its last copy. If there is newer work on ${request.fromName}, Hive keeps it there as a separate chat.`,
      );
    const { handoff } = request;
    const arrived = arrivingThreads(family, {
      accountId: accountFor,
      isolated,
      scratch: project.scratch,
      ...(handoff && {
        handoff: {
          brief: handoffBrief(family[0], {
            fromName: request.fromName,
            toName: request.toName,
            about,
            note: handoff.note,
          }),
          start: handoff.start,
        },
      }),
      note: {
        id: randomUUID(),
        at: Date.now(),
        role: 'system',
        text: [`Moved from ${request.fromName} to ${request.toName}.`, ...about].join(' '),
        took: arrivedJobs(family),
      },
    });
    // The desktop can have given up while the files were copied.
    if (
      attempt.cancelled ||
      library.ready(thread) !== receipt ||
      !options.open().some((p) => p.engine === project.engine) ||
      library.complete(thread)?.hash !== found.hash
    )
      refuse('The move was stopped.');
    for (const { provider, account } of carriedAccounts(family))
      if (!accountFor(provider, account)) refuse('The selected account changed. Review the move again.');
    project.engine.receive(arrived, found.files);
    return { epoch: found.epoch + 1 };
  }
  /** What an earlier move or an earlier stay left here goes before the chat arrives. */
  async function makeRoom(thread: string, target: string) {
    const id = await here(thread);
    if (!id) return;
    if (!options.open().some((p) => p.id === id)) await options.openProject?.(id);
    if (library.ready(thread)) refuse('Finish the earlier move before trying again.');
    tidy(thread, { replaced: true });
    const left = projectWith(thread);
    if (!left) return;
    // It has nothing new, or `tidy` would have kept it apart. Only files can be missing from the copy.
    const busy = withAgents(left.engine.list, thread).some((t) => t.active);
    if (busy || left.id !== target || library.handover(thread) === 'claimed')
      refuse('Hive is still putting an older version of this chat away. Try again in a moment.');
  }

  async function take(thread: string, epoch: number, transfer?: string, project?: string) {
    if (library.ownEpoch(thread) >= epoch) {
      // The answer to the same request was lost.
      if (!library.away(thread) && library.epochOf(thread) === epoch) return true;
      refuse('This chat has continued on another computer since.');
    }
    // `prepare` saved the chat, so its project can be closed by now. Another computer can
    // have claimed the chat in between. Then its old owner decides, and nothing is taken here.
    const target = await here(thread);
    const receipt = library.ready(thread);
    if (!receipt || library.epochOf(thread) + 1 !== epoch || !target) return false;
    if (
      preparing.has(thread) ||
      (project && project !== target) ||
      (transfer ? !receipt.startsWith(transfer + ':' + target + ':') : receipt.includes(':'))
    )
      refuse('Another move is preparing this chat.');
    if (projectWith(thread)?.engine.writeFailed) throw Error('Project storage unavailable.');
    library.claim(thread, epoch);
    return true;
  }

  function drop(thread: string, transfer?: string) {
    const attempt = preparing.get(thread);
    if (attempt && attempt.id === transfer) attempt.cancelled = true;
    const receipt = library.ready(thread);
    const owner = library.away(thread);
    if (owner && receipt && (transfer ? receipt.startsWith(transfer + ':') : !receipt.includes(':'))) {
      const project = projectWith(thread);
      if (project && !project.engine.forget(thread)) return refuse('The chat is still stopping.');
      library.expect(thread, owner.host, owner.epoch, null);
    }
    return true;
  }

  /**
   * Another computer owns this chat, so the version this host still has can go once
   * the new owner's copy is here with every file. Work that copy doesn't have becomes
   * a chat of its own. So does all of it when only another computer says that it owns
   * the chat: then nothing here is removed.
   */
  function tidy(thread: string, when: TidyWhen = {}) {
    try {
      putAway(thread, when);
    } catch {
      // The project is closing or the disk is full. The next copy or the next start tries again.
    }
  }
  function putAway(thread: string, { arrived = false, replaced = false, tries = 0 }: TidyWhen) {
    clearTimeout(again.get(thread));
    again.delete(thread);
    const owner = library.away(thread);
    const project = projectWith(thread);
    if (signal.aborted || !owner || !project) return;
    const later = () => {
      const timer = setTimeout(() => tidy(thread, { tries: tries + 1 }), 1000);
      timer.unref();
      again.set(thread, timer);
    };
    if (library.ready(thread)) {
      // A move to this computer can still finish. After this long without it, a new
      // copy means that the chat went on where it was.
      if (arrived && Date.now() - library.since(thread) > abandonedMs) {
        const receipt = library.ready(thread)!;
        drop(thread, receipt.includes(':') ? receipt.split(':')[0] : undefined);
      }
      return;
    }
    const how = library.handover(thread);
    const sure = how !== 'claimed';
    const copy = library.complete(thread);
    const found = copy?.host === owner.host && copy.epoch >= owner.epoch ? copy : undefined;
    if (!found) {
      if (sure) return;
      // The new owner's copy never comes when that is another server.
      if (tries < 60) return later();
    }
    // These files are only here until the new owner has them.
    if (found?.missing && sure && !replaced) return;
    const family = withAgents(project.engine.list, thread);
    const { newer: differs, has } = compareWithCopy(family, found?.copy.family ?? []);
    const newer = how !== 'moved' && differs;
    const name = library.nameOf(owner.host) ?? 'another computer';
    if (!newer && sure) {
      if (found!.missing) return;
      if (project.engine.forget(thread)) return;
    } else if (
      project.engine.split(thread, owner.epoch, {
        title: family[0].title.slice(0, 70) + ' (from here)',
        text: newer
          ? `This chat continued on ${name} while this computer was away. This separate chat keeps what was done here after that. Its files are where they were.`
          : `This chat continued on ${name}. This separate chat is the version that was here. Its files are where they were.`,
        secret: library.secret,
        has: sure ? has : undefined,
        settled: !newer,
        rename: (a, b) => project.workspaces.rename(a, b),
      })
    )
      return;
    // A turn can take a moment to stop.
    if (tries < 120) later();
  }

  async function act(request: MoveStepRequest): Promise<unknown> {
    switch (request.kind) {
      case 'hold':
        return hold(request.thread);
      case 'renew':
        return renew(request.thread, request.lease);
      case 'let-go':
        if (leases.get(request.thread) === request.lease) letGo(request.thread);
        return true;
      case 'release':
        return release(request.thread, request.to, request.epoch, request.lease);
      case 'prepare': {
        if (preparing.has(request.thread)) return refuse('Another move is preparing this chat.');
        const attempt = { id: request.transfer, cancelled: false };
        preparing.set(request.thread, attempt);
        try {
          return await prepare(request, attempt);
        } finally {
          preparing.delete(request.thread);
        }
      }
      case 'take':
        return take(request.thread, request.epoch, request.transfer, request.project);
      case 'return':
        return giveBack(request.thread, request.epoch, request.to);
      case 'drop':
        return drop(request.thread, request.transfer);
    }
  }
  return {
    act,
    tidy,
    /** Chats that moved while this project was closed. */
    opened(project: Pick<Project, 'engine'>) {
      for (const t of project.engine.list) if (!t.parent && library.away(t.id)) tidy(t.id);
    },
    close() {
      for (const timer of [...waits.values(), ...again.values()]) clearTimeout(timer);
    },
  };
}

function withAgents(threads: Thread[], lead: string) {
  const all = new Map(threads.map((t) => [t.id, t]));
  const family = [all.get(lead)!];
  for (const t of family)
    for (const id of t.children) {
      const child = all.get(id);
      if (child) family.push(child);
    }
  return family;
}
