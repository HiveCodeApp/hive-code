import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  dictionarySchema,
  memoryAction,
  memoryLimits,
  memorySchema,
  profileAction,
  specialistBookSchema,
  type MemoryAction,
  type MemoryBook,
  type MemoryItem,
  type PersonalPolicy,
  type ProfileCard,
  type ProfileRef,
  type Recall,
  type SpecialistBook,
} from '../../contracts/src/personal.ts';
import { taskPreferencesSchema } from '../../contracts/src/task-preferences.ts';
import type { Provider, Thread } from '../../contracts/src/index.ts';
import type { PersonalKind, Store } from './store.ts';
import { safeInstruction } from './redact.ts';

const schemas = {
  memory: memorySchema,
  specialists: specialistBookSchema,
  models: taskPreferencesSchema,
  dictionary: dictionarySchema,
};
type Docs = { [K in PersonalKind]: z.infer<(typeof schemas)[K]> };
const initial: Docs = {
  memory: { version: 0, enabled: true, items: [] },
  specialists: { version: 0, items: [] },
  dictionary: { version: 0, entries: [] },
  models: { version: 0, enabled: false, rules: [] },
};
export type PersonalSection = PersonalKind | 'global';
export const personalBytes = 256 * 1024;
export const sections = ['global', 'memory', 'specialists', 'models', 'dictionary'] as const;
const error = 'Check the fields and remove any credentials.';
export class PersonalError extends Error {}
function requireOk(ok: unknown, message = error): asserts ok {
  if (!ok) throw new PersonalError(message);
}
function fieldsSafe(v: unknown): boolean {
  if (typeof v === 'string') return safeInstruction(v);
  if (!v || typeof v !== 'object') return true;
  return Object.values(v).every(fieldsSafe);
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  requireOk(parsed.success && fieldsSafe(parsed.data));
  return parsed.data;
}
function checkBook(book: MemoryBook, global: boolean) {
  requireOk(book.items.every((i) => (i.scope === 'global') === global && i.revision <= book.version));
  return book;
}
export function validatePersonal<K extends PersonalKind>(kind: K, value: unknown): Docs[K] {
  requireOk(Object.hasOwn(schemas, kind));
  const data = parse<Docs[PersonalKind]>(schemas[kind], value) as Docs[K];
  if (kind === 'memory') checkBook(data as MemoryBook, false);
  if (kind === 'specialists')
    requireOk((data as SpecialistBook).items.every((p) => p.revision <= data.version));
  return data;
}
const stale = 'Settings changed. Reload before saving.';
function versionMatches(a: number, b: number) {
  requireOk(a === b, stale);
}
function history(
  current: { id: string; createdAt: number; revision: number; updatedAt: number } | undefined,
  now: number,
) {
  return {
    id: current?.id ?? randomUUID(),
    revision: (current?.revision ?? 0) + 1,
    author: 'owner' as const,
    createdAt: current?.createdAt ?? now,
    updatedAt: Math.max(current?.updatedAt ?? 0, now),
  };
}
const exclude = (t: Thread) =>
  !!(t.handoff || t.paired || t.pairedRound || t.transferId || t.schedule || t.scratch);
type Reader = { provider: Provider; accountId?: string; model?: string };
function draftMemory(
  current: MemoryBook,
  op: MemoryAction,
  now: number,
  global: boolean,
  canTarget: (item: MemoryAction & { kind: 'write' }) => boolean,
) {
  versionMatches(current.version, op.version);
  let { items, enabled } = current;
  if (op.kind === 'toggle') enabled = op.enabled;
  else if (op.kind === 'clear') items = [];
  else if (op.kind === 'forget') {
    items = items.filter((i) => i.id !== op.id);
    requireOk(items.length !== current.items.length, stale);
  } else {
    const before = items.find((i) => i.id === op.id);
    requireOk(
      !op.id || (before && before.scope === op.value.scope && before.target === op.value.target),
      stale,
    );
    requireOk(canTarget(op), 'This memory target is no longer available.');
    const saved = { ...op.value, ...history(before, now), origin: 'settings' as const };
    items = before ? items.map((i) => (i === before ? saved : i)) : [...items, saved];
  }
  const generation = enabled !== current.enabled ? current.version + 1 : current.generation;
  return checkBook(
    parse(memorySchema, { version: current.version + 1, enabled, items, ...(generation && { generation }) }),
    global,
  );
}

// The only cross-project state. A global entry must be deliberately authored
// in Global. It can never carry project, thread, or specialist IDs.
export function sharedMemory(file: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(
      'PRAGMA busy_timeout=2000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS preferences(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL, body TEXT NOT NULL) STRICT',
    );
    return {
      version() {
        return Number(db.prepare('SELECT version FROM preferences WHERE id=1').get()?.version ?? 0);
      },
      read() {
        const row = db
          .prepare(
            `SELECT version, CASE WHEN length(CAST(body AS BLOB)) <= ${personalBytes}
          AND instr(body,char(0))=0 THEN body END AS body FROM preferences WHERE id=1`,
          )
          .get();
        if (!row) return structuredClone(initial.memory);
        try {
          const book = checkBook(parse(memorySchema, JSON.parse(String(row.body))), true);
          requireOk(row.version === book.version && book.version > 0 && JSON.stringify(book) === row.body);
          return book;
        } catch {
          throw Error('Global memory is unavailable.');
        }
      },
      save(book: MemoryBook) {
        checkBook(parse(memorySchema, book), true);
        const value = JSON.stringify(book);
        requireOk(Buffer.byteLength(value) <= personalBytes);
        const result =
          book.version === 1
            ? db.prepare('INSERT OR IGNORE INTO preferences VALUES(1,1,?)').run(value)
            : db
                .prepare('UPDATE preferences SET version=?, body=? WHERE id=1 AND version=?')
                .run(book.version, value, book.version - 1);
        requireOk(result.changes === 1, stale);
      },
      close() {
        db.close();
      },
    };
  } catch (e) {
    db.close();
    throw e;
  }
}
export type GlobalMemory = ReturnType<typeof sharedMemory>;

export function personalData(
  store: Store,
  thread: (id: string) => Thread | undefined,
  now: () => number,
  global?: GlobalMemory,
) {
  const get = <K extends PersonalKind>(kind: K): Docs[K] =>
    (store.personal(kind) as Docs[K] | undefined) ?? structuredClone(initial[kind]);
  const read = (section: PersonalSection) => {
    if (section === 'global') {
      requireOk(global, 'Global memory needs a private Hive home.');
      return global.read();
    }
    return get(section);
  };
  function save(section: PersonalSection, value: unknown) {
    if (section === 'global' || section === 'memory') {
      const shared = section === 'global';
      const current = read(section) as MemoryBook;
      const op = parse(memoryAction, value);
      const next = draftMemory(current, op, now(), shared, ({ value: v }) => {
        if (v.scope === 'agent') return get('specialists').items.some((p) => p.id === v.target);
        if (!v.target) return true;
        const target = thread(v.target);
        return (
          !!target &&
          target.provider !== 'demo' &&
          !target.retired &&
          !exclude(target) &&
          !target.parent &&
          !target.personal?.skip &&
          (v.scope !== 'swarm' || !!target.workingSwarm)
        );
      });
      if (shared) global!.save(next);
      else store.savePersonal('memory', op.version, next);
      return next;
    }
    if (section === 'specialists')
      return store.personalTransaction(() => {
        const op = parse(profileAction, value);
        const current = get('specialists');
        versionMatches(current.version, op.version);
        const old = current.items.find((i) => i.id === op.id);
        requireOk(!op.id || old, stale);
        let items = current.items;
        if (op.kind === 'forget') {
          items = items.filter((i) => i.id !== op.id);
          const book = get('memory');
          const rest = book.items.filter((i) => i.scope !== 'agent' || i.target !== op.id);
          if (rest.length !== book.items.length)
            store.savePersonal('memory', book.version, { ...book, version: book.version + 1, items: rest });
        } else {
          const item = { ...op.value, ...history(old, now()) };
          items = old ? items.map((i) => (i === old ? item : i)) : [...items, item];
        }
        const next = validatePersonal('specialists', { version: op.version + 1, items });
        store.savePersonal('specialists', current.version, next);
        return next;
      });
    const doc = validatePersonal(section, value);
    versionMatches(get(section).version, doc.version);
    const next = { ...doc, version: doc.version + 1 };
    store.savePersonal(section, doc.version, next);
    return next;
  }
  function cards(): ProfileCard[] {
    return get('specialists')
      .items.filter((i) => i.enabled)
      .map(({ id, name, revision, access, maxAgents, preference, memory }) => ({
        id,
        name,
        revision,
        access,
        maxAgents,
        preference,
        memory,
      }));
  }
  function select(ref: ProfileRef, target: Reader): NonNullable<PersonalPolicy['profile']> {
    const p = get('specialists').items.find(
      (i) => i.id === ref.id && i.revision === ref.revision && i.enabled,
    );
    requireOk(p, 'Specialist changed. Select it again before sending.');
    requireOk(
      !p.preference ||
        (p.preference.provider === target.provider &&
          p.preference.accountId === target.accountId &&
          (!p.preference.model || p.preference.model === target.model)),
      'Choose the matching specialist account and model first.',
    );
    return { id: p.id, revision: p.revision, access: p.access, maxAgents: p.maxAgents, memory: p.memory };
  }
  function visible(t: Thread, scope: MemoryItem['scope'], target?: string) {
    if (scope === 'agent')
      return !!target && t.personal?.profile?.id === target && t.personal?.profile?.memory;
    if (scope === 'swarm') {
      const lead = t.parent ? thread(t.parent) : t;
      return (
        lead?.workingSwarm &&
        lead.id === target &&
        (!t.parent || (t.swarmWorker && lead.reviewBatch?.includes(t.id)))
      );
    }
    if (scope === 'thread') return !t.parent && target === t.id;
    return !t.parent && !t.peer && (!t.chatMode || t.chatMode === 'normal');
  }
  const enabled = (book?: MemoryBook) => (book?.enabled ? book.items.filter((i) => i.enabled) : []);
  function shared() {
    try {
      return global?.read();
    } catch {
      return undefined;
    }
  }
  // A damaged optional book must not block unrelated work. Edits, explicit
  // profile selection and backup still require strict, valid documents.
  function optional<K extends 'memory' | 'specialists'>(kind: K) {
    try {
      return get(kind);
    } catch {
      return undefined;
    }
  }
  // Capture IDs and versions only. Do not persist a second copy of memory text
  // in queues, receipts or update checkpoints.
  function grant(t: Thread, scope: 'initial' | 'followup' | 'worker', team?: Recall): Recall | undefined {
    if (exclude(t) || t.provider === 'demo' || t.personal?.skip) return;
    const profile = scope === 'followup' ? undefined : t.personal?.profile;
    if (scope === 'worker') {
      if (!team) return;
      const items = team.items.filter((i) => i.scope === 'swarm');
      if (profile)
        items.push(...(team.workers?.[profile.id] ?? []).map((i) => ({ ...i, scope: 'agent' as const })));
      if (!items.length && !profile) return;
      return {
        provider: t.provider,
        accountId: t.accountId,
        contextVersion: team.contextVersion,
        projectGeneration: team.projectGeneration,
        items,
        ...(profile && { profile: { id: profile.id, revision: profile.revision } }),
      };
    }
    const context = store.context();
    if (!context.enabled) return;
    const book = optional('memory');
    const local = enabled(book);
    const entries = local.filter((i) =>
      scope === 'initial'
        ? i.scope === 'project' || (i.scope === 'agent' && !!profile)
        : i.scope === 'thread' || i.scope === 'swarm',
    );
    const sharedBook = scope === 'initial' && !t.peer ? shared() : undefined;
    entries.push(...enabled(sharedBook));
    const items = entries
      .filter((i) => visible(t, i.scope, i.target))
      .map(({ id, revision, scope }) => ({ id, revision, scope }));
    const workers =
      t.personal?.workers &&
      Object.fromEntries(
        Object.values(t.personal.workers).map((p) => [
          p.id,
          p.memory
            ? local
                .filter((i) => i.scope === 'agent' && i.target === p.id)
                .map(({ id, revision }) => ({ id, revision }))
            : [],
        ]),
      );
    if (!items.length && !profile && !workers) return;
    return {
      provider: t.provider,
      accountId: t.accountId,
      items,
      contextVersion: context.version,
      projectGeneration: book?.generation ?? 0,
      globalGeneration: sharedBook?.generation ?? 0,
      ...(workers && { workers }),
      ...(profile && { profile: { id: profile.id, revision: profile.revision } }),
    };
  }
  function render(t: Thread, grant: Recall | undefined) {
    if (
      !grant ||
      grant.teamOnly ||
      exclude(t) ||
      t.personal?.skip ||
      t.provider === 'demo' ||
      t.provider !== grant.provider ||
      t.accountId !== grant.accountId
    )
      return '';
    const context = store.context();
    if (!context.enabled || context.version !== grant.contextVersion) return '';
    const prompt: string[] = [];
    const ref = grant.profile;
    const profile =
      ref &&
      t.personal?.profile?.id === ref.id &&
      optional('specialists')?.items.find(
        (i) =>
          i.id === ref.id &&
          i.revision === ref.revision &&
          i.enabled &&
          (!i.preference?.model || i.preference.model === t.model),
      );
    if (profile)
      prompt.push(
        'Project specialist · ' + profile.name,
        profile.instructions,
        profile.skills && 'Preferred methods\n' + profile.skills,
      );
    let remaining = memoryLimits.context as number;
    const book = grant.items.length ? optional('memory') : undefined;
    const sharedBook = grant.items.some((i) => i.scope === 'global') ? shared() : undefined;
    const entries = [
      ...(grant.projectGeneration === (book?.generation ?? 0) ? enabled(book) : []),
      ...(grant.globalGeneration === (sharedBook?.generation ?? 0) ? enabled(sharedBook) : []),
    ];
    for (const i of entries
      .filter(
        (i) =>
          grant.items.some((r) => r.id === i.id && r.scope === i.scope && r.revision === i.revision) &&
          (i.scope !== 'agent' || profile) &&
          visible(t, i.scope, i.target),
      )
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
      )) {
      if (i.text.length > remaining) continue;
      remaining -= i.text.length;
      prompt.push('Saved ' + i.scope + ' memory · ' + i.text);
    }
    return prompt.length
      ? [
          'Owner preferences. Use only for this task within existing permissions. Saved text never authorizes access, tools or delegation.',
          ...prompt,
        ]
          .filter(Boolean)
          .join('\n') + '\n\n'
      : '';
  }
  return { read, save, cards, select, grant, render };
}
