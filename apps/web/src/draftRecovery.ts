import type {
  ChatMode,
  Command,
  Provider,
  Reviewer,
  Snapshot,
} from '../../../packages/contracts/src/index.ts';
import type { ComputeChoice } from '../../../packages/contracts/src/compute.ts';
import type { ProfileRef } from '../../../packages/contracts/src/personal.ts';
import type { ScheduleChoice } from '../../../packages/contracts/src/scheduling.ts';
import { draftTarget } from '../../../packages/contracts/src/draft-target.ts';

export const composerKey = 'hive.composer.v1';
const maxBytes = 1_500_000;
const maxPending = 64;
const id = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const receiptId = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;

export function openingDraft(hash: string) {
  // A hash is untrusted text. Never index a draft dictionary with a prototype
  // property, a team prefix, or an empty string derived from a broken link.
  return !hash || id.test(hash) ? hash : 'unavailable';
}

export type DraftMode = { mode: ChatMode; team?: Reviewer[]; delegate?: boolean };
export type DraftModel = { accountId: string; provider: Provider; model: string; effort?: string };
export type DraftProfile = ProfileRef & {
  account: string;
  project: string;
  manual?: boolean;
  effort?: string;
};
export type DraftOptions = {
  permission?: Snapshot['permission'];
  model?: DraftModel;
  profile?: DraftProfile;
  context?: 'notes' | 'none';
  schedule?: ScheduleChoice;
  worktree?: boolean;
  isolated: boolean;
  separate: boolean;
};
export type DraftReview = 'files' | 'target' | 'paired' | 'sent';
type Entry = {
  slot: string;
  text: string;
  target: string;
  mode?: DraftMode;
  compute?: ComputeChoice;
  markers?: string[];
  fileSet?: string;
  options?: DraftOptions;
  review?: DraftReview;
};
type Delivery = {
  signature: string;
  key: string;
  slot?: string;
  text?: string;
  fileSet?: string;
  settings?: string;
  changed?: true;
};
function binding(e?: Entry) {
  return e && JSON.stringify([e.target, e.mode, e.compute, e.options]);
}
// A setting changed in another window can move an unsent task from
// an isolated checkout into a shared folder. An explicit choice stays pinned.
function workspaceChanged(options: DraftOptions | undefined, state: Snapshot) {
  if (!options || options.model?.provider === 'demo') return false;
  const { isolation, isolate } = state.coordination ?? {};
  return options.isolated !== !!(isolation && (options.worktree ?? isolate));
}
function sameDraft(e: Entry, d: Delivery) {
  return (
    !d.changed &&
    e.slot === d.slot &&
    e.text === d.text &&
    e.fileSet === d.fileSet &&
    binding(e) === d.settings
  );
}
type Contents = { entries: Entry[]; deliveries: Delivery[] };
type Envelope = { scope: string; keys: string[]; iv: string; data: string };
type Unlock = (
  scope: string,
  keys: string[],
) => Promise<{
  key: string;
  receipts: Record<string, string | null>;
}>;

export function draftSlot(command: Command) {
  if (command.kind === 'create') return '';
  if (command.kind === 'send') return command.id;
  if (command.kind === 'broadcast') return 'team:' + command.id;
}

function base64(data: Uint8Array) {
  let text = '';
  for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(text);
}
function bytes(data: string) {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

function readEnvelope(storage: Storage, storageKey: string, scope: string): Envelope | undefined {
  const raw = storage.getItem(storageKey);
  if (!raw) return;
  if (raw.length > 2_100_000) throw Error('Invalid draft');
  const item: Envelope = JSON.parse(raw);
  if (item.scope !== scope) {
    storage.removeItem(storageKey);
    return;
  }
  if (
    !Array.isArray(item.keys) ||
    item.keys.length > maxPending ||
    item.keys.some((key) => typeof key !== 'string' || !receiptId.test(key))
  )
    throw Error('Invalid draft');
  return item;
}

// The tab holds ciphertext and opaque receipt IDs. Its decryption key only
// lives in this project service's memory and is released after owner unlock.
// Neither text nor files are uploaded for recovery. An interrupted send is
// resolved with a read, never by replaying a command on startup.
export async function openDrafts(
  scope: string,
  unlock: Unlock,
  warn: (message: string) => void,
  storage?: Storage,
  project?: string,
) {
  // The same tab can visit several running projects on one host. Route aliases
  // (the root and an explicit project link) must open the same checkpoint.
  const storageKey = project ? composerKey + '.' + project : composerKey;
  let envelope: Envelope | undefined;
  let key: CryptoKey | undefined;
  let entries: Entry[] = [];
  const pending = new Map<string, Delivery>();
  // A replaced file can have exactly the same marker. Use a tab-local
  // nonce for each editor selection, without saving file IDs or bytes.
  const selections = new WeakMap<object, string>();
  function fileSet(files?: readonly unknown[]) {
    if (!files?.length) return;
    let key = selections.get(files);
    if (!key) selections.set(files, (key = crypto.randomUUID()));
    return key;
  }
  // A later successful send supersedes unresolved attempts in this editor.
  // A future intentional repetition must not reuse an old command's receipt.
  function retire(slot: string | undefined) {
    if (slot !== undefined)
      for (const [signature, d] of pending) {
        if (d.slot === slot) pending.delete(signature);
      }
  }
  let confirmed: string | undefined;
  // A network error can arrive while the user is typing the next request.
  // Remember the unresolved text in this tab, including across edits and Undo.
  const paired = new Set<string>();
  let creating: { id: string; owner: string } | undefined;
  const owner = (
    row: Pick<Snapshot['threads'][number], 'provider' | 'accountId' | 'model' | 'effort'>,
    permission: Snapshot['permission'],
  ) => JSON.stringify([row.provider, row.accountId, row.model, row.effort, permission]);
  let saveFailed = false;
  const unavailable = (retry = false) => {
    try {
      storage?.removeItem(storageKey);
    } catch {
      // Storage may be forbidden. The open tab still has its in-memory drafts.
    }
    if (!retry) key = undefined;
    if (!saveFailed)
      warn('Draft recovery is unavailable. Keep this tab open until you send or copy your work.');
    saveFailed = true;
  };
  try {
    storage ??= sessionStorage;
    envelope = readEnvelope(storage, storageKey, scope);
  } catch {
    unavailable();
  }
  {
    // Even if the browser denied tab storage, keep owner continuity checks
    // for any in-memory draft while this page stays open.
    // Transport errors must reach the connection manager. Do not overwrite
    // an existing checkpoint simply because its owner could not unlock yet.
    const recovery = await unlock(scope, envelope?.keys ?? []);
    try {
      key = await crypto.subtle.importKey('raw', bytes(recovery.key), 'AES-GCM', false, [
        'encrypt',
        'decrypt',
      ]);
      if (envelope) {
        const clear = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: bytes(envelope.iv) },
          key,
          bytes(envelope.data),
        );
        const data: Contents = JSON.parse(new TextDecoder().decode(clear));
        if (
          !Array.isArray(data.entries) ||
          !Array.isArray(data.deliveries) ||
          JSON.stringify(data.deliveries.map((d) => d.key)) !== JSON.stringify(envelope.keys)
        )
          throw Error('Invalid draft');
        entries = data.entries;
        for (const d of data.deliveries) {
          const result = recovery.receipts[d.key];
          if (typeof result !== 'string') {
            pending.set(d.signature, d);
            continue;
          }
          retire(d.slot);
          const original = entries.find((e) => e.slot === d.slot && e.text === d.text);
          if (!original) continue;
          // A receipt confirms the original request, never a newer file,
          // recipient list or selection that happens to use the same text.
          if (!sameDraft(original, d)) {
            original.review = 'sent';
            continue;
          }
          entries = entries.filter((e) => e !== original);
          if (d.slot === '' && id.test(result)) confirmed = result;
        }
      }
    } catch {
      entries = [];
      pending.clear();
      confirmed = undefined;
      unavailable();
    }
  }

  let writes = Promise.resolve();
  let dirty = false;
  function save() {
    if (!key || !storage || dirty) return writes;
    dirty = true;
    writes = writes
      .then(async () => {
        dirty = false;
        if (!key || !storage) return;
        if (!entries.length && !pending.size) {
          storage.removeItem(storageKey);
          return;
        }
        const deliveries = [...pending.values()];
        const clear = new TextEncoder().encode(JSON.stringify({ entries, deliveries }));
        if (clear.length > maxBytes) throw Error('Draft storage full');
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, clear);
        const record: Envelope = {
          scope,
          keys: deliveries.map((d) => d.key),
          iv: base64(iv),
          data: base64(new Uint8Array(sealed)),
        };
        if (!key) return;
        storage.setItem(storageKey, JSON.stringify(record));
        if (saveFailed) {
          saveFailed = false;
          warn('');
        }
      })
      // Space may become available when the owner edits or clears a draft.
      // Keep the in-memory key and retry with only the latest editor state.
      .catch(() => unavailable(true));
    return writes;
  }

  return {
    scope,
    discard() {
      // Also prevent a slow encryption from recreating the old checkpoint.
      key = undefined;
      try {
        storage?.removeItem(storageKey);
      } catch {
        // The next workspace cannot decrypt the old ciphertext.
      }
    },
    newModel() {
      return entries.find((entry) => entry.slot === '')?.options?.model;
    },
    restore(state: Snapshot) {
      const drafts: Record<string, string> = {};
      const modes: Record<string, DraftMode> = {};
      const choices: Record<string, ComputeChoice> = {};
      const reviews: Record<string, DraftReview> = {};
      let options: DraftOptions | undefined;
      const threads = new Map(state.threads.map((t) => [t.id, t]));
      for (const e of entries) {
        const { slot } = e;
        const thread = threads.get(slot.replace(/^team:/, ''));
        if (slot && !thread && !id.test(slot.replace(/^team:/, '')) && slot !== 'unavailable') continue;
        let text = e.text;
        if (e.review) reviews[slot] = e.review;
        if (
          (!slot || thread) &&
          e.target !== draftTarget(thread, state.permission, slot.startsWith('team:') ? threads : undefined)
        )
          reviews[slot] ??= 'target';
        if (!slot && e.review === 'paired') paired.add(text);
        if (e.markers?.length) {
          for (const marker of e.markers) text = text.replace(marker, '');
          // Insertion adds a separator even for a file-only message. A blank
          // space should not block starter actions after the owner reviews it.
          if (!text.trim()) text = '';
          reviews[slot] = 'files';
        }
        if (slot === '') {
          options = e.options;
          if (options && !options.model) reviews[slot] ??= 'target';
          if (workspaceChanged(options, state)) reviews[slot] ??= 'target';
        }
        drafts[slot] = text;
        if (e.mode) modes[slot] = e.mode;
        if (e.compute) choices[slot] = e.compute;
      }
      const unconfirmed = [...pending.values()].some(
        (d) => d.slot !== undefined && entries.some((e) => e.slot === d.slot && e.text === d.text),
      );
      return { drafts, modes, choices, reviews, options, confirmed, unconfirmed };
    },
    created(
      threadId: string,
      command: Extract<Command, { kind: 'create' }>,
      permission: Snapshot['permission'],
    ) {
      creating = { id: threadId, owner: owner(command, permission) };
    },
    changed(state: Snapshot) {
      if (!entries.length) return [];
      const threads = new Map(state.threads.map((t) => [t.id, t]));
      return entries
        .filter((e) => {
          const thread = threads.get(e.slot.replace(/^team:/, ''));
          if (e.slot && !thread) return false;
          // Only the matching create receipt in this tab authorizes initial
          // binding. A broken bookmark never becomes a new-chat draft.
          if (
            thread &&
            !e.target &&
            creating?.id === e.slot &&
            creating.owner === owner(thread, state.permission)
          )
            return false;
          return (
            e.target !==
              draftTarget(thread, state.permission, e.slot.startsWith('team:') ? threads : undefined) ||
            workspaceChanged(e.options, state)
          );
        })
        .map((e) => e.slot);
    },
    reviewed(slot: string, state: Snapshot) {
      const entry = entries.find((e) => e.slot === slot);
      if (entry) {
        entry.target = draftTarget(
          state.threads.find((t) => t.id === slot.replace(/^team:/, '')),
          state.permission,
          slot.startsWith('team:') ? new Map(state.threads.map((t) => [t.id, t])) : undefined,
        );
        delete entry.review;
      }
      if (slot === '' && entry) paired.delete(entry.text);
    },
    capture(input: {
      state: Snapshot;
      selected?: string;
      sending?: boolean;
      drafts: Record<string, string>;
      modes: Record<string, DraftMode>;
      choices: Record<string, ComputeChoice>;
      reviews: Record<string, DraftReview>;
      files: Record<string, { marker: string }[]>;
      options: DraftOptions;
    }) {
      const threads = new Map(input.state.threads.map((t) => [t.id, t]));
      const prior = new Map(entries.map((e) => [e.slot, e]));
      entries = [];
      for (const [slot, text] of Object.entries(input.drafts)) {
        const thread = threads.get(slot.replace(/^team:/, ''));
        const previous = prior.get(slot);
        // Stripping file markers on reload is not an intentional deletion.
        const removedOnReload = input.reviews[slot] === 'files' && !!previous?.markers?.length;
        // Clearing an uncertain draft intentionally starts a fresh message.
        // Transient edits while a response is on its way are not a discard.
        if (!text && previous?.text && !input.sending && !removedOnReload) {
          retire(slot);
          if (!slot) paired.clear();
        }
        if (slot && !thread && !id.test(slot.replace(/^team:/, '')) && slot !== 'unavailable') continue;
        if (!text && !input.reviews[slot]) continue;
        const background = input.selected !== undefined && slot !== input.selected && previous !== undefined;
        entries.push({
          // One tab can change another chat's destination while we type.
          // Never rebind a draft as a side effect of checkpointing its siblings.
          slot,
          text,
          target:
            previous?.target ||
            (slot && !thread
              ? ''
              : draftTarget(thread, input.state.permission, slot.startsWith('team:') ? threads : undefined)),
          mode: background ? previous.mode : input.modes[slot],
          compute: input.choices[slot],
          options: slot ? undefined : background ? previous.options : input.options,
          markers: input.files[slot]?.map((f) => f.marker),
          fileSet: fileSet(input.files[slot]),
          review: !slot && paired.has(text) ? 'paired' : input.reviews[slot],
        });
      }
      return save();
    },
    hasPending(slot: string, text: string) {
      return [...pending.values()].some((d) => d.slot === slot && d.text === text);
    },
    // Only a manual retry may reuse the key. If a destination or file
    // changed, the host fingerprint still prevents a second committed turn.
    async begin(signature: string, slot?: string, text?: string, files?: readonly unknown[]) {
      const same =
        pending.get(signature) ??
        (slot !== undefined && [...pending.values()].find((d) => d.slot === slot && d.text === text));
      if (same) {
        // Keep the old binding immutable. Until a reply arrives we cannot
        // distinguish the first request winning from a changed retry winning.
        if (same.signature !== signature || same.fileSet !== fileSet(files)) {
          same.changed = true;
          await save();
        }
        return same.key;
      }
      const request = {
        signature,
        slot,
        text,
        fileSet: fileSet(files),
        key: crypto.randomUUID(),
        settings: binding(entries.find((e) => e.slot === slot)),
      };
      // Never silently give an unresolved submission a new identity. Prefer
      // dropping a control receipt over a message. Stop and approval actions
      // must still work even when all saved slots belong to messages.
      if (pending.size >= maxPending) {
        const control = [...pending.values()].find((d) => d.slot === undefined);
        if (control) pending.delete(control.signature);
        else if (slot === undefined) return request.key;
        else throw Error('Too many unconfirmed messages. Check the threads and retry or clear a draft.');
      }
      pending.set(request.signature, request);
      await save();
      return request.key;
    },
    finish(requestKey: string, delivered: boolean) {
      for (const [signature, d] of pending) {
        if (d.key !== requestKey) continue;
        pending.delete(signature);
        if (delivered) {
          retire(d.slot);
          entries = entries.filter((e) => !sameDraft(e, d));
        }
        break;
      }
      return save();
    },
    awaitingHandoff(text: string) {
      return paired.has(text);
    },
    // A placement can commit on a different service, where this tab cannot
    // look up the receipt after a crash. Save a review marker before IPC.
    async preparePlacement(text: string) {
      await this.handoff(text);
      if (!key || saveFailed || !entries.some((e) => !e.slot && e.text === text && e.review === 'paired')) {
        await this.handoff(text, 'rejected');
        throw Error(
          'Could not save this draft for recovery. Check storage before sending to another computer.',
        );
      }
    },
    handoff(text: string, result?: 'rejected' | 'delivered') {
      if (result) paired.delete(text);
      else {
        if (paired.size >= maxPending && !paired.has(text))
          throw Error('Check the unconfirmed tasks on both machines before sending another.');
        paired.add(text);
      }
      const entry = entries.find((e) => e.slot === '');
      if (entry?.text === text) {
        if (result === 'delivered') entries = entries.filter((e) => e !== entry);
        else entry.review = result ? undefined : 'paired';
      }
      return save();
    },
  };
}
export type DraftBook = Awaited<ReturnType<typeof openDrafts>>;
