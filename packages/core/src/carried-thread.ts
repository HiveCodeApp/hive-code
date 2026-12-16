import { createHash } from 'node:crypto';
import type { Message, Provider, Thread, Work } from '../../contracts/src/index.ts';
import type { CarriedThread, CarriedWork } from '../../contracts/src/library.ts';
import { redact } from './redact.ts';

// A chat that goes on on another computer. Its provider sessions, processes and
// grants stay behind, so the first turn there starts a new session.

/** Why a chat has to stay on its computer, whatever it is doing, or null. Both sides ask. */
export function carryBlocker(family: (Thread | CarriedThread)[]): string | null {
  for (const t of family) {
    if (t.separateWorkers)
      return 'This team has its own worktrees on its computer, so the chat can’t be moved.';
    if (t.retired) return 'This chat’s worktree was removed. Start a new chat instead.';
    if (t.handoff || t.transferId || t.paired || t.pairedRound)
      return 'This chat worked with a paired machine, so it stays on its computer.';
    const { skip: _, ...grants } = t.personal ?? {};
    if (
      ('specialist' in t && t.specialist) ||
      Object.keys(grants).length ||
      t.reviewers?.some((r) => r.profile)
    )
      return 'This chat uses a specialist saved on its computer, so it can’t be moved.';
  }
  return null;
}

/** Every account the family still needs, by its mark. One without a mark can't be found. */
export function carriedAccounts(family: CarriedThread[]) {
  const needed = new Map<string, { provider: Provider; account?: string }>();
  for (const t of family)
    for (const { provider, account } of [t, ...(t.team ?? [])]) {
      // An agent that is done can have used an account that was removed since.
      const done = !!t.parent && !t.queue.length && !t.turn && !t.preparing && !t.state;
      if (provider !== 'demo' && (account || !done))
        needed.set(provider + '/' + (account ?? ''), { provider, account });
    }
  return [...needed.values()];
}

/**
 * The chat as this computer runs it. `accountId` finds this computer's own ID for an
 * account, and `carryBlocker` and a check of every account have to come first.
 */
export function arrivingThreads(
  family: CarriedThread[],
  options: {
    accountId: (provider: Provider, mark: string | undefined) => string | undefined;
    note: Message;
    isolated: boolean;
    scratch: boolean;
  },
): Thread[] {
  const accountId = (provider: Provider, mark: string | undefined) =>
    provider === 'demo' ? undefined : options.accountId(provider, mark);
  return family.map((source, index): Thread => {
    const {
      state,
      turn,
      account,
      resultAccount,
      team,
      skipsPersonal,
      specialist: _,
      queue,
      preparing,
      reportedModel: __,
      reportedEffort: ___,
      contextUsage: ____,
      compactedAt: _____,
      waitFor,
      isolated: ______,
      scratch: _______,
      ...rest
    } = structuredClone(source);
    const own = accountId(source.provider, account);
    const work = ({ begun, ...job }: CarriedWork): Work => ({
      ...job,
      ...(begun && {
        continuation: {
          from: Math.min(begun.from, source.messages.length),
          ...(begun.startedAt !== undefined && { startedAt: begun.startedAt }),
          ...(begun.ask && { permission: 'ask' as const }),
          pendingApproval: !!begun.decision,
          provider: source.provider,
          ...(own && { accountId: own }),
          moved: true as const,
        },
      }),
    });
    const t: Thread = { ...rest, queue: [...(turn ? [turn] : []), ...queue].map(work) };
    // The line that only explains the copy, which a chat that was busy ends with.
    const last = t.messages.at(-1);
    if (last?.role === 'system' && last.id === (turn?.id ?? t.id)) t.messages.pop();
    if (preparing) t.preparing = work(preparing);
    if (own) t.accountId = own;
    const result = resultAccount && accountId(source.provider, resultAccount);
    if (result) t.reviewResultAccountId = result;
    if (team && t.reviewers)
      t.reviewers = t.reviewers.map((r, i) => {
        const id = accountId(r.provider, team[i]?.account);
        return { ...r, ...(id && { accountId: id }) };
      });
    const reviewer = team?.[0] && accountId(team[0].provider, team[0].account);
    if (reviewer) t.reviewAccountId = reviewer;
    if (skipsPersonal) t.personal = { skip: true };
    if (options.isolated) t.isolated = true;
    if (options.scratch && t.provider !== 'demo') t.scratch = true;

    // A usage limit belongs to a moment and may be over here. If not, it stops again by itself.
    if (t.queue.length && t.status !== 'sleeping') t.status = 'queued';
    else if (state) t.status = state;
    else if (t.status !== 'idle' && !(t.status === 'sleeping' && t.wakeAt)) t.status = 'stopped';
    if (t.status === 'sleeping' && !t.wakeAt) t.status = t.queue.length ? 'queued' : 'stopped';
    if (t.status !== 'sleeping') delete t.wakeAt;
    delete t.reason;
    if (t.messages.length && t.provider !== 'demo') {
      t.scratchHistory = {
        provider: t.provider,
        ...(own && { accountId: own }),
        count: t.messages.length,
        computer: true,
      };
      if (!skipsPersonal) t.contextPending = true;
    }
    if (!index) t.messages.push(options.note);
    return t;
  });
}

const historyCharacters = 60000;
const messageCharacters = 8000;

/**
 * The conversation for a new provider session, newest last. It only holds what the
 * same provider and account already had, so nothing reaches another account.
 */
export function movedHistory(t: Thread) {
  const { count = 0 } = t.scratchHistory ?? {};
  const messages = t.messages.slice(0, count);
  const start =
    messages.findLastIndex(
      (m) => m.role === 'system' && /^(Connected to a new account\.|New provider session\.)/.test(m.text),
    ) + 1;
  const chosen: { role: string; text: string }[] = [];
  let room = historyCharacters;
  for (const m of messages.slice(start).reverse()) {
    if (m.agent || m.role === 'system' || !m.text.trim() || (m.provider && m.provider !== t.provider))
      continue;
    const text = m.text.length > messageCharacters ? '…' + m.text.slice(-messageCharacters) : m.text;
    if ((room -= text.length) < 0) break;
    chosen.push({ role: m.role, text });
  }
  return chosen.reverse();
}

/** Lines Hive adds by itself when it starts again. They are no work of their own. */
const restarted = /^(?:Expired approval request|Service interrupted\.|Continuing work after a Hive update\.)/;

type Job = Pick<Work, 'at' | 'prompt' | 'attachments'>;
type Timer = NonNullable<CarriedThread['schedule']>;
const mark = (parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
const filesOf = (item: Pick<Work, 'attachments'>) => (item.attachments ?? []).map((file) => file.id);
const jobMark = (work: Job) => mark([work.at, redact(work.prompt), filesOf(work)]);
const timerMark = (s: Timer) =>
  mark([s.at, redact(s.prompt), s.every, s.timeZone, s.weekly, s.remaining, !!s.paused, filesOf(s)]);

/**
 * Everything the chat still had to do when it arrived. The line about the move keeps
 * this, so its old computer can tell what goes on here from what only it has.
 */
export const arrivedJobs = (family: CarriedThread[]) =>
  family.flatMap((t) => [
    ...[t.turn, t.preparing, ...t.queue].flatMap((work) => (work ? [jobMark(work)] : [])),
    ...(t.schedule ? [timerMark(t.schedule)] : []),
  ]);

/** Compares this computer's version of a chat with the copy of its new owner. */
export function compareWithCopy(family: Thread[], copy: CarriedThread[]) {
  const messages = copy.flatMap((t) => t.messages);
  const texts = new Map(messages.map((m) => [m.id, m.text] as const));
  const took = new Set(messages.flatMap((m) => m.took ?? []));
  const has = {
    work: (work: Job) => took.has(jobMark(work)),
    schedule: (schedule: Timer) => took.has(timerMark(schedule)),
  };
  const newer = family.some(
    (t) =>
      t.messages.some(
        (m) => texts.get(m.id) !== redact(m.text) && !(m.role === 'system' && restarted.test(m.text)),
      ) ||
      [...t.queue, ...(t.preparing ? [t.preparing] : [])].some((work) => !has.work(work)) ||
      (!!t.schedule && !has.schedule(t.schedule)),
  );
  return { newer, has };
}
export type CopyHas = ReturnType<typeof compareWithCopy>['has'];

/**
 * A stable ID for the part of a chat that stays here, so repeating the split is harmless.
 * The secret never leaves this host. Without it another one could claim the new chat first.
 */
export function splitId(id: string, epoch: number, secret: string) {
  const hex = createHash('sha256').update([secret, id, epoch].join('/')).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '8' + hex.slice(13, 16),
    'a' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

/**
 * Turns a chat that another computer took over into a separate one. It keeps its
 * provider session, its worktree and the messages only it has, and waits for the owner.
 * What `has` finds on the new computer goes on there, so it can't run twice.
 */
export function splitThreads(
  family: Thread[],
  nextId: (id: string) => string,
  name: string,
  note: Message,
  has?: CopyHas,
  settled = false,
): Thread[] {
  const ids = new Map(family.map((t) => [t.id, nextId(t.id)]));
  const next = (id: string) => ids.get(id) ?? id;
  return family.map((source, index) => {
    const t = structuredClone(source);
    const waiting = [...(t.preparing ? [t.preparing] : []), ...t.queue].filter((work) => !has?.work(work));
    const schedule = t.schedule && !has?.schedule(t.schedule) ? t.schedule : undefined;
    t.id = next(t.id);
    if (t.parent) t.parent = next(t.parent);
    t.children = t.children.map(next);
    if (t.lastReviewBatch) t.lastReviewBatch = t.lastReviewBatch.map(next);
    for (const key of [
      'reviewBatch',
      'prerequisite',
      'preparing',
      'delegatedSlots',
      'schedule',
      'wakeAt',
      'resetItem',
      'waitFor',
      'reason',
      'pinned',
      'snoozedUntil',
      'lastFailed',
    ] as const)
      delete t[key];
    t.queue = waiting;
    if (schedule) t.schedule = { ...schedule, paused: true };
    t.status = 'stopped';
    if (!index) {
      t.title = name;
      t.settled = settled;
      t.messages.push(note);
    }
    return t;
  });
}
