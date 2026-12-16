import { randomUUID } from 'node:crypto';
import type { Provider, Thread } from '../../../packages/contracts/src/index.ts';
import type { HeldChat, MoveStepRequest } from '../../../packages/contracts/src/move-steps.ts';
import { arrivingThreads, carriedAccounts, carryBlocker } from '../../../packages/core/src/carried-thread.ts';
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
type Account = { id: string; provider: 'claude' | 'codex'; email?: string };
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

const providerName = (provider: Provider) => (provider === 'claude' ? 'Claude' : 'Codex');
const list = (items: string[], shown = 8) =>
  items.length > shown
    ? items.slice(0, shown).join(', ') + ` and ${items.length - shown} more`
    : items.join(', ');

export function moveService(options: Options) {
  const { library, host, signal, patienceMs = 5 * 60000 } = options;
  const waits = new Map<string, NodeJS.Timeout>();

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
    for (const { engine } of options.open()) engine.letGo(thread);
  }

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
    if (!project.engine.isHeld(thread)) await project.engine.hold(thread);
    wait(thread);
    try {
      const { title } = project.engine.list.find((t) => t.id === thread)!;
      const { id, name, repo } = library.describe(project.id) ?? refuse('This project isn’t saved here.');
      const checkpoint = await library
        .checkpoint(thread)
        .catch(() => refuse('Hive couldn’t record this chat’s files. Try again.'));
      return {
        host,
        epoch: library.epochOf(thread),
        title: redact(title),
        ...(checkpoint && { checkpoint }),
        project: { id, name, ...(repo && { repo }) },
        keys: project.keys(),
      };
    } catch (error) {
      letGo(thread);
      throw error;
    }
  }

  function release(thread: string, to: string, epoch: number) {
    const owner = library.away(thread);
    // The answer to the same request was lost.
    if (owner?.host === to && owner.epoch === epoch) return true;
    const project = projectWith(thread);
    if (owner || !project?.engine.isHeld(thread)) refuse('The move took too long, so the chat stayed here.');
    library.release(thread, to, epoch);
    letGo(thread);
    return true;
  }

  /** This host's account for a mark. An unknown one only matches when there is no choice. */
  function accountFor(provider: Provider, mark: string | undefined) {
    const own = options.accounts().filter((a) => a.provider === provider);
    if (mark) return own.find((a) => a.email && accountMark({ provider, email: a.email }) === mark)?.id;
    return own.length === 1 ? own[0].id : undefined;
  }

  async function prepare(request: Extract<MoveStepRequest, { kind: 'prepare' }>) {
    const { thread, from, held } = request;
    const found = library.complete(thread);
    if (found?.host !== from) return refuse('The chat didn’t arrive complete. Try again.');
    if (
      held &&
      (found.epoch !== held.epoch ||
        found.missing ||
        (held.checkpoint && found.checkpoint !== held.checkpoint))
    )
      refuse('The chat didn’t arrive complete. Try again.');
    const { family } = found.copy;
    const blocker = carryBlocker(family);
    if (blocker) refuse(blocker);
    for (const { provider, account } of carriedAccounts(family)) {
      if (!options.available.includes(provider))
        refuse(`Install ${providerName(provider)} on ${request.toName} first.`);
      if (!accountFor(provider, account))
        refuse(
          `Sign in to ${providerName(provider)} on ${request.toName} with the account this chat uses, then try again.`,
        );
    }
    if (!options.open().some((p) => p.id === request.project)) await options.openProject?.(request.project);
    const project =
      options.open().find((p) => p.id === request.project) ??
      refuse('Open this project on ' + request.toName + ' first.');

    // From here a copy that goes away, or a restart, can't make this host run the chat.
    library.expect(thread, from, found.epoch, found.hash);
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
    const arrived = arrivingThreads(family, {
      accountId: accountFor,
      isolated,
      scratch: project.scratch,
      note: {
        id: randomUUID(),
        at: Date.now(),
        role: 'system',
        text: [`Moved from ${request.fromName} to ${request.toName}.`, ...about].join(' '),
      },
    });
    project.engine.receive(arrived, found.files);
    return { epoch: found.epoch + 1 };
  }

  function take(thread: string, epoch: number) {
    // `prepare` saved the chat, so its project can be closed by now.
    if (library.epochOf(thread) > epoch) refuse('This chat has continued on another computer since.');
    library.claim(thread, epoch);
    return true;
  }

  function drop(thread: string) {
    const owner = library.away(thread);
    if (owner && library.ready(thread)) {
      library.expect(thread, owner.host, owner.epoch, null);
      projectWith(thread)?.engine.forget(thread);
    }
    return true;
  }

  /**
   * Another computer owns this chat and its copy is here, so the version this host
   * still has can go. Work the copy doesn't have becomes a chat of its own.
   */
  function tidy(thread: string, tries = 0) {
    const owner = library.away(thread);
    const project = projectWith(thread);
    if (signal.aborted || !owner || !project) return;
    const found = library.complete(thread);
    if (!found || found.host !== owner.host || found.epoch < owner.epoch) return;
    // A move to this computer can still finish. A changed copy means that it was given up.
    if (library.ready(thread) === found.hash) return;
    const there = new Map(found.copy.family.flatMap((t) => t.messages.map((m) => [m.id, m.text] as const)));
    const family = withAgents(project.engine.list, thread);
    const newer = family.some(
      (t) =>
        t.messages.some((m) => m.role !== 'system' && there.get(m.id) !== redact(m.text)) ||
        (t.queue.length > 0 && !found.copy.family.some((c) => c.id === t.id)),
    );
    const name = library.nameOf(owner.host) ?? 'another computer';
    const done = newer
      ? project.engine.split(
          thread,
          owner.epoch,
          family[0].title.slice(0, 70) + ' (from here)',
          `This chat continued on ${name} while this computer was away. This separate chat keeps what was done here after that. Its files are where they were.`,
          (a, b) => project.workspaces.rename(a, b),
        )
      : project.engine.forget(thread);
    // A turn can take a moment to stop.
    if (!done && tries < 30) setTimeout(() => tidy(thread, tries + 1), 1000).unref();
  }

  async function act(request: MoveStepRequest): Promise<unknown> {
    switch (request.kind) {
      case 'hold':
        return hold(request.thread);
      case 'let-go':
        letGo(request.thread);
        return true;
      case 'release':
        return release(request.thread, request.to, request.epoch);
      case 'prepare':
        return prepare(request);
      case 'take':
        return take(request.thread, request.epoch);
      case 'drop':
        return drop(request.thread);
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
      for (const timer of waits.values()) clearTimeout(timer);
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
