import { z } from 'zod';
import { permissionMode } from '../../../packages/contracts/src/index.ts';
import { scratchProject } from '../../../packages/contracts/src/projects.ts';
import { hostProjectId, projectRequestPath } from '../../../packages/contracts/src/host-projects.ts';
import { draftTarget } from '../../../packages/contracts/src/draft-target.ts';
import { taskIntent } from '../../../packages/contracts/src/compute.ts';
import { assessCompute } from '../../../packages/worker/src/compute-fit.ts';
import {
  placementAccount,
  placementIdentities,
  type HostCapacity,
  type StartRequest,
} from '../../../packages/contracts/src/placement.ts';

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
type Identity = HostCapacity['accounts'][number];
const matches = (a: Identity, b: Identity) =>
  a.provider === b.provider && a.billing === b.billing && same(a.email, b.email);
const sameSelection = (selected: Identity[], expected: Identity[]) =>
  selected.length === expected.length &&
  selected.every((a) => expected.some((b) => a.id === b.id && matches(a, b)));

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
        const own = from.filter((a) => a.id === item);
        const match = own.length === 1 ? to.filter((a) => matches(a, own[0])) : [];
        if (match.length !== 1) complete = false;
        return [key, match[0]?.id];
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
  request: Pick<StartRequest, 'computer' | 'project' | 'command'> & { accounts?: Identity[] },
  /** The computer the page is on. Its accounts and project are what the owner sees. */
  here: string,
  preferred: string,
  candidates: Candidate[],
): Place {
  const { command, project } = request;
  if (command.kind !== 'create') return { refused: 'Only new chats can be placed.' };
  const origin = candidates.find((c) => c.id === here);
  const saved = origin?.capacity?.projects.filter((p) => p.id === project.id);
  if (saved?.length !== 1 || saved[0].repo?.toLowerCase() !== project.repo?.toLowerCase())
    return { refused: 'This project changed. Reopen it before sending.' };
  const selected = placementIdentities(command, origin?.capacity?.accounts ?? []);
  if (!selected || (request.accounts && !sameSelection(selected, request.accounts)))
    return { refused: 'Choose a verified account for each agent before sending.' };
  const kept = saved[0].shared === false;
  const automaticPaid = request.computer === 'auto' && selected.some((a) => a.billing === 'api');
  type Fit = Extract<Place, { id: string }> & { name: string; waits: boolean };
  function fit({ id, name, capacity }: Candidate): Fit | string {
    if (!capacity) return name + ' isn’t connected.';
    let target: Fit['project'] | undefined;
    let moved: typeof command = command;
    if (id === here) target = project.id;
    else {
      if (kept) return 'This project’s chats are kept on ' + (origin?.name ?? 'the other computer') + '.';
      if (automaticPaid) return 'A pay-per-token account stays on this computer in Auto.';
      if (command.drainOrder) return 'Choose a single account before running on another computer.';
      if (command.attachments?.length) return 'Attachments stay on this computer.';
      // These belong to one project's settings on one host.
      if (command.profile || command.reviewers?.some((r) => r.profile))
        return 'This specialist is saved only on ' + (origin?.name ?? 'the other computer') + '.';
      const projects = capacity.projects.filter((p) =>
        project.id === scratchProject ? p.id === scratchProject : same(p.repo, project.repo),
      );
      if (projects.length > 1) return 'More than one project on ' + name + ' uses this repository.';
      if (projects[0]?.shared === false) return 'This project’s chats are kept on ' + name + '.';
      target = projects[0]?.id ?? (project.repo ? { clone: project.repo } : undefined);
      if (!target) return 'This project isn’t on ' + name + ' and has no GitHub repository to copy from.';
      const translated = translateAccounts(command, selected!, capacity.accounts);
      if (!translated) return 'Sign in to the same account on ' + name + ' first.';
      moved = translated;
    }
    if (command.compute === 'gpu' && !capacity.gpu) return name + ' has no GPU that Hive can use.';
    const waits = !!capacity.busy || capacity.running >= capacity.limit;
    return { id, name, project: target, command: moved, waits, why: '' };
  }
  const done = ({ name: _, waits: __, ...place }: Fit, why: string): Place => ({ ...place, why });
  /**
   * Work that wants a GPU goes to a computer whose GPU is free and passed its checks,
   * when the chosen one would run it on its processor. Only an idle computer qualifies,
   * and the chosen one keeps the work when it can use its own GPU.
   */
  function gpuInstead(chosen: Fit): Fit | undefined {
    const intent = taskIntent(command.prompt, command.compute ?? 'auto');
    if (intent.demand === 'cpu') return;
    const report = (id: string) => candidates.find((c) => c.id === id)?.capacity?.compute;
    const own = report(chosen.id);
    if (own && assessCompute(intent, { ...own, local: true }, { ignoreLoad: true }).use === 'gpu') return;
    return fits.find((f) => {
      const other = f.id !== chosen.id && !f.waits && report(f.id);
      return (
        other &&
        !other.gpuBusy &&
        assessCompute(intent, { ...other, local: false }, { automaticPeer: true, requireProof: true }).use ===
          'gpu'
      );
    });
  }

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
  const gpu = gpuInstead(choice);
  if (gpu)
    return done(
      gpu,
      `${choice.name} would run this on its processor, so it started on ${gpu.name}, which has a free GPU that passed its checks.`,
    );
  if (choice.id === preferred) return done(choice, choice.name + ' is your preferred computer.');
  const missed = results[0];
  return done(
    choice,
    typeof missed === 'string'
      ? missed + ' Started on ' + choice.name + ' instead.'
      : order[0].name + ' is busy, so this started on ' + choice.name + '.',
  );
}

const placementSnapshot = z.object({
  workspaceScope: z.uuid(),
  hostProjectId: hostProjectId.optional(),
  permission: permissionMode,
  service: z.object({ writeFailed: z.literal(false).optional() }),
  checkingAccounts: z.literal(false),
  accounts: z.array(
    placementAccount.extend({
      connected: z.boolean(),
      verified: z.boolean(),
      mismatch: z.boolean().optional(),
      unconfirmed: z.boolean().optional(),
    }),
  ),
});

/** Pin the live service and every selected identity before releasing the prompt. */
export function placementScope(
  value: unknown,
  expected: Pick<StartRequest, 'permission' | 'command' | 'accounts'> & {
    catalogProject?: string;
    scope?: string;
  },
) {
  const result = placementSnapshot.safeParse(value);
  if (!result.success) return;
  const state = result.data;
  if (
    state.hostProjectId !== expected.catalogProject ||
    (expected.scope !== undefined && state.workspaceScope !== expected.scope) ||
    state.permission !== expected.permission
  )
    return;
  const selected = placementIdentities(
    expected.command,
    state.accounts.filter((a) => a.connected && a.verified && !a.mismatch && !a.unconfirmed),
  );
  if (!selected || !sameSelection(selected, expected.accounts)) return;
  return state.workspaceScope;
}

type Delivery = { thread: string } | { reason: string; uncertain?: true };

/** A timeout can follow a commit. Only look up the same receipt in the same project. */
export async function deliverPlacedChat(
  request: Pick<StartRequest, 'key' | 'permission' | 'command' | 'scope'>,
  catalogProject: string | undefined,
  post: (path: string, body: unknown) => Promise<{ status: number; body: unknown } | undefined>,
): Promise<Delivery> {
  const { key, command, permission, scope } = request;
  const sent = await post(projectRequestPath(catalogProject, '/api/command'), {
    key,
    command,
    scope,
    target: draftTarget(undefined, permission),
  }).catch(() => undefined);
  const thread = z.uuid().safeParse(sent?.body);
  if (sent?.status === 200 && thread.success) return { thread: thread.data };
  if (sent && [400, 409, 413].includes(sent.status) && sent.body !== 'Request ID already used')
    return { reason: typeof sent.body === 'string' ? sent.body : 'The destination refused this chat.' };
  if (sent?.body !== 'Request ID already used') {
    const lookup = await post(projectRequestPath(catalogProject, '/api/recovery'), {
      scope,
      keys: [key],
    }).catch(() => undefined);
    const receipt = z.object({ receipts: z.record(z.uuid(), z.uuid().nullable()) }).safeParse(lookup?.body);
    if (lookup?.status === 200 && receipt.success && receipt.data.receipts[key])
      return { thread: receipt.data.receipts[key] };
  }
  return {
    reason: 'Could not confirm delivery. Check both computers before sending this again.',
    uncertain: true,
  };
}
