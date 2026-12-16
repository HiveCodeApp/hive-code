import { scratchProject } from '../../../packages/contracts/src/projects.ts';
import type { HostCapacity, StartRequest } from '../../../packages/contracts/src/placement.ts';

export type Candidate = {
  id: string;
  name: string;
  /** Absent while it isn't connected. */
  capacity?: HostCapacity;
};
export type Place =
  | {
      id: string;
      /** The project there, or `clone` when only its repository is known. */
      project: string | { clone: string };
      command: StartRequest['command'];
      /** One sentence for the owner. */
      why: string;
    }
  | { refused: string };

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * The same request with the other host's account IDs. Accounts match by
 * provider, email and billing, never by a provider alone: another account can belong
 * to another plan or employer, or cost money for each turn. Undefined when one has no match.
 */
export function translateAccounts<T>(
  value: T,
  from: HostCapacity['accounts'],
  to: HostCapacity['accounts'],
): T | undefined {
  let complete = true;
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== 'object') return node;
    return Object.fromEntries(
      Object.entries(node).map(([key, item]) => {
        if (!/^(?:a|reviewA)ccountId$/.test(key) || typeof item !== 'string') return [key, visit(item)];
        const own = from.find((a) => a.id === item);
        const match =
          own &&
          to.find(
            (a) => a.provider === own.provider && a.billing === own.billing && same(a.email, own.email),
          );
        if (!match) complete = false;
        return [key, match?.id];
      }),
    );
  };
  const result = visit(value) as T;
  return complete ? result : undefined;
}

/**
 * Chooses a computer for a new chat. The preferred one wins whenever it can do
 * the work, so chats don't jump around. Another one is used only when the
 * preferred one can't take the chat, or would keep it waiting while this one is free.
 */
export function placeChat(
  request: Pick<StartRequest, 'computer' | 'project' | 'command'>,
  /** The computer the page is on. Its accounts and project are what the owner sees. */
  here: string,
  preferred: string,
  candidates: Candidate[],
): Place {
  const { command, project } = request;
  if (command.kind !== 'create') return { refused: 'Only new chats can be placed.' };
  const origin = candidates.find((c) => c.id === here);
  const kept = origin?.capacity?.projects.find((p) => p.id === project.id)?.shared === false;
  type Fit = Extract<Place, { id: string }> & { name: string; waits: boolean };
  function fit({ id, name, capacity }: Candidate): Fit | string {
    if (!capacity) return name + ' isn’t connected.';
    let target: Fit['project'] | undefined;
    let moved: typeof command = command;
    if (id === here) target = project.id;
    else {
      if (kept) return 'This project’s chats are kept on ' + (origin?.name ?? 'the other computer') + '.';
      // These belong to one project's settings on one host.
      if (command.profile || command.reviewers?.some((r) => r.profile))
        return 'This specialist is saved only on ' + (origin?.name ?? 'the other computer') + '.';
      target =
        project.id === scratchProject
          ? scratchProject
          : (capacity.projects.find((p) => same(p.repo, project.repo))?.id ??
            (project.repo ? { clone: project.repo } : undefined));
      if (!target) return 'This project isn’t on ' + name + ' and has no GitHub repository to copy from.';
      const translated = translateAccounts(command, origin?.capacity?.accounts ?? [], capacity.accounts);
      if (!translated) return 'Sign in to the same account on ' + name + ' first.';
      moved = translated;
    }
    if (command.compute === 'gpu' && !capacity.gpu) return name + ' has no GPU that Hive can use.';
    const waits = !!capacity.busy || capacity.running >= capacity.limit;
    return { id, name, project: target, command: moved, waits, why: '' };
  }
  const done = ({ name: _, waits: __, ...place }: Fit, why: string): Place => ({ ...place, why });

  if (request.computer !== 'auto') {
    const chosen = candidates.find((c) => c.id === request.computer);
    if (!chosen) return { refused: 'This computer is no longer in your list.' };
    const result = fit(chosen);
    return typeof result === 'string' ? { refused: result } : done(result, 'You chose ' + chosen.name + '.');
  }
  const order = [...candidates].sort(
    (a, b) =>
      Number(b.id === preferred) - Number(a.id === preferred) ||
      Number(b.id === here) - Number(a.id === here),
  );
  const results = order.map(fit);
  const fits = results.filter((r) => typeof r !== 'string');
  if (!fits.length) {
    const own = order.findIndex((c) => c.id === here);
    return { refused: (results[own < 0 ? 0 : own] as string) ?? 'No computer is available.' };
  }
  const first = fits[0];
  const free = fits.find((f) => !f.waits && typeof f.project === 'string');
  const choice = first.waits && free ? free : first;
  if (choice.id === preferred) return done(choice, choice.name + ' is your preferred computer.');
  const missed = results[0];
  return done(
    choice,
    typeof missed === 'string'
      ? missed + ' Started on ' + choice.name + ' instead.'
      : order[0].name + ' is busy, so this started on ' + choice.name + '.',
  );
}
