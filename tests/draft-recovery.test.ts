import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { accountTarget } from '../packages/contracts/src/draft-target.ts';
import { test } from 'node:test';
import {
  composerKey,
  draftSlot,
  openDrafts,
  openingDraft,
  type DraftBook,
} from '../apps/web/src/draftRecovery.ts';
import type { Snapshot, Thread } from '../packages/contracts/src/index.ts';

type Capture = Parameters<DraftBook['capture']>[0];

function chat(): Thread {
  return {
    id: randomUUID(),
    title: 'Fixture',
    provider: 'demo',
    children: [],
    created: 1,
    updated: 1,
    status: 'idle',
    messages: [],
    queue: [],
  };
}

function tab() {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    clear: () => values.clear(),
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value),
    removeItem: (name) => values.delete(name),
  };
  const scope = randomUUID();
  const key = randomBytes(32).toString('base64');
  const receipts = new Map<string, string>();
  const reads: string[][] = [];
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);
  const open = (project?: string) =>
    openDrafts(
      scope,
      async (project, keys) => {
        assert.ok(project === scope);
        reads.push(keys);
        return { key, receipts: Object.fromEntries(keys.map((k) => [k, receipts.get(k) ?? null])) };
      },
      warn,
      storage,
      project,
    );
  const state = {
    workspaceScope: scope,
    permission: 'ask',
    coordination: { isolation: true, isolate: false, awareness: true },
    threads: [chat(), chat()],
  } as Snapshot;
  const input = (drafts: Record<string, string>): Capture => ({
    state,
    drafts,
    modes: {},
    choices: {},
    reviews: {},
    files: {},
    options: { isolated: false, separate: false, model: { provider: 'demo', accountId: '', model: '' } },
  });
  // Independently inspect the checkpoint to catch accidentally encrypted file
  // data as well as plaintext in the browser's storage.
  async function inspect() {
    const value = storage.getItem(composerKey);
    assert.ok(value && !value.includes(key));
    const { iv, data } = JSON.parse(value);
    const decode = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
    const material = await crypto.subtle.importKey('raw', decode(key), 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv) }, material, decode(data));
    return { value, text: new TextDecoder().decode(plain) };
  }
  return { scope, storage, receipts, reads, warnings, warn, open, state, input, inspect };
}

test('an interrupted placement keeps the review marker in its source project without a local receipt', async () => {
  const t = tab();
  const id = 'a'.repeat(64);
  const book = await t.open(id);
  const text = 'Review this example';
  await book.capture(t.input({ '': text }));
  await book.preparePlacement(text);
  const other = await t.open('scratch');
  assert.deepEqual(other.restore(t.state).drafts, {});
  const restored = await t.open(id);
  assert.deepEqual(t.reads.at(-1), []);
  assert.equal(restored.restore(t.state).reviews[''], 'paired');
  assert.ok(restored.awaitingHandoff(text));
  await restored.capture(t.input({ '': 'A newer unsent draft' }));
  await restored.handoff(text, 'delivered');
  assert.equal((await t.open(id)).restore(t.state).drafts[''], 'A newer unsent draft');
});

test('placement stops before IPC if the source cannot checkpoint the review marker', async () => {
  const t = tab();
  const book = await t.open();
  const text = 'Example';
  await book.capture(t.input({ '': text }));
  t.storage.setItem = () => {
    throw Error('Storage full');
  };
  await assert.rejects(book.preparePlacement(text), /Check storage/);
  assert.equal(book.awaitingHandoff(text), false);
  assert.equal(book.restore(t.state).drafts[''], text);
});

test('one tab can revisit several projects without sharing drafts, receipts or discard', async () => {
  const t = tab();
  // Even if a service supplied the same encryption key, the tab should never
  // send a sibling project's receipt IDs to its recovery endpoint.
  const a = await t.open('a'.repeat(64));
  await a.capture(t.input({ '': 'First project' }));
  const first = await a.begin('first', '', 'First project');
  const b = await t.open('scratch');
  assert.deepEqual(t.reads.at(-1), []);
  assert.deepEqual(b.restore(t.state).drafts, {});
  await b.capture(t.input({ '': 'Other project' }));
  const second = await b.begin('second', '', 'Other project');
  const restored = await t.open('a'.repeat(64));
  assert.deepEqual(t.reads.at(-1), [first]);
  assert.equal(restored.restore(t.state).drafts[''], 'First project');
  const saving = restored.capture(t.input({ '': 'Last edit' }));
  restored.discard();
  await saving;
  assert.deepEqual((await t.open('a'.repeat(64))).restore(t.state).drafts, {});
  assert.equal((await t.open('scratch')).restore(t.state).drafts[''], 'Other project');
  assert.deepEqual(t.reads.at(-1), [second]);
  assert.equal(t.storage.length, 1);
});

test('only plain chat links and locally generated team slots can index drafts', () => {
  const id = randomUUID();
  assert.equal(openingDraft(''), '');
  assert.equal(openingDraft(id), id);
  for (const bad of ['__proto__', 'constructor', 'team:' + id, 'toString', 'bad link'])
    assert.equal(openingDraft(bad), 'unavailable');
  assert.equal(draftSlot({ kind: 'create', provider: 'demo', prompt: 'A' }), '');
  assert.equal(draftSlot({ kind: 'send', mode: 'queue', id, prompt: 'B' }), id);
  assert.equal(draftSlot({ kind: 'broadcast', id, targets: [randomUUID()], prompt: 'C' }), 'team:' + id);
  assert.equal(draftSlot({ kind: 'stop', id }), undefined);
});

test('restore the calendar, explicit workspace, model and team drafts without storing attachments', async () => {
  const t = tab();
  const [lead] = t.state.threads;
  const board = 'team:' + lead.id;
  const scheduled = 'Revisit the queue every week';
  const marker = '[File 1]';
  const file = { name: 'fixture-private.txt', data: 'Private attachment contents' };
  const attachment = { id: randomUUID(), marker, file };
  const input = t.input({
    '': scheduled,
    [lead.id]: 'Check ' + marker + ' and leave [Image 7] alone',
    [board]: 'Report in the lead chat',
  });
  input.options.worktree = false;
  input.options.model = { provider: 'demo', accountId: '', model: '' };
  input.options.schedule = {
    interval: 'calendarWeek',
    at: Date.now() + 86400000,
    timeZone: 'Europe/Berlin',
    runs: 4,
  };
  input.modes[lead.id] = { mode: 'swarm', team: [{ provider: 'demo', focus: 'Check gates' }] };
  input.choices[lead.id] = 'gpu';
  input.files[lead.id] = [attachment];
  const book = await t.open();
  await book.capture(input);
  const { value, text } = await t.inspect();
  for (const privateText of [scheduled, input.drafts[lead.id], input.drafts[board], 'Check gates']) {
    assert.ok(!value.includes(privateText));
    assert.ok(text.includes(privateText));
  }
  for (const field of [file.name, file.data, attachment.id]) assert.ok(!text.includes(field));
  const saved = (await t.open()).restore(t.state);
  assert.deepEqual(saved.options, input.options);
  assert.deepEqual(saved.modes, input.modes);
  assert.deepEqual(saved.choices, input.choices);
  assert.equal(saved.drafts[''], scheduled);
  assert.equal(saved.drafts[board], input.drafts[board]);
  assert.ok(saved.drafts[lead.id].includes('[Image 7]') && !saved.drafts[lead.id].includes(marker));
  assert.deepEqual(saved.reviews, { [lead.id]: 'files' });
  assert.equal(t.warnings.length, 0);
});

test('a committed create clears its own text only, including when the reply arrived during editing', async () => {
  for (const replyLost of [true, false]) {
    const t = tab();
    const book = await t.open();
    const original = 'First message';
    const newer = 'Another message typed during delivery';
    await book.capture(t.input({ '': original }));
    const key = await book.begin('first', '', original);
    const input = t.input({ '': newer });
    input.options.context = 'none';
    await book.capture(input);
    t.receipts.set(key, randomUUID());
    if (!replyLost) await book.finish(key, true);
    const saved = (await t.open()).restore(t.state);
    assert.equal(saved.drafts[''], newer);
    assert.equal(saved.options?.context, 'none');
    assert.equal(saved.confirmed, undefined);
    assert.equal(saved.unconfirmed, false);
  }
});

test('removing file markers on reload cannot hide a pending receipt', async () => {
  const t = tab();
  const book = await t.open();
  const original = 'Check [Image 1]';
  const input = t.input({ '': original });
  input.files[''] = [{ marker: '[Image 1]' }];
  await book.capture(input);
  await book.begin('create', '', 'Check [Image 1]', input.files['']);
  const saved = (await t.open()).restore(t.state);
  assert.equal(saved.drafts[''], 'Check ');
  assert.equal(saved.reviews[''], 'files');
  assert.ok(saved.unconfirmed);
});

test('a file-only reload restores an empty editor without forgetting pending delivery', async () => {
  const t = tab();
  const book = await t.open();
  const text = '[File 1] ';
  const original = t.input({ '': text });
  original.files[''] = [{ marker: '[File 1]' }];
  await book.capture(original);
  const key = await book.begin('file', '', text, original.files['']);
  const reopened = await t.open();
  const restored = reopened.restore(t.state);
  assert.equal(restored.drafts[''], '');
  assert.equal(restored.reviews[''], 'files');
  assert.ok(restored.unconfirmed);
  const next = t.input(restored.drafts);
  next.reviews = restored.reviews;
  await reopened.capture(next);
  const again = await t.open();
  assert.equal(again.restore(t.state).reviews[''], 'files');
  assert.equal(await again.begin('reattached', '', text, [{ marker: '[File 1]' }]), key);
});

test('a receipt cannot drop a later attachment using the same marker and draft text', async () => {
  for (const lost of [true, false]) {
    const t = tab();
    const book = await t.open();
    const input = t.input({ '': 'Review [File 1] next' });
    input.files[''] = [{ marker: '[File 1]' }];
    await book.capture(input);
    const key = await book.begin('send', '', input.drafts[''], input.files['']);
    input.files[''] = [{ marker: '[File 1]' }];
    await book.capture(input);
    t.receipts.set(key, randomUUID());
    if (!lost) await book.finish(key, true);
    const saved = (await t.open()).restore(t.state);
    assert.equal(saved.drafts[''], 'Review  next');
    assert.equal(saved.reviews[''], 'files');
    assert.equal(saved.confirmed, undefined);
  }
});

test('a changed retry never rebinds an older receipt to new files or settings', async () => {
  for (const field of ['model', 'team', 'file']) {
    const t = tab();
    const input = t.input({ '': 'Again' });
    if (field === 'file') input.files[''] = [{ marker: '[File 1]' }];
    const book = await t.open();
    await book.capture(input);
    const key = await book.begin('first', '', 'Again', input.files['']);
    t.receipts.set(key, randomUUID());
    if (field === 'model') input.options.model!.model = 'new-model';
    if (field === 'team') input.modes[''] = { mode: 'review' };
    if (field === 'file') input.files[''] = [{ marker: '[File 1]' }];
    await book.capture(input);
    if (field !== 'team') assert.equal(await book.begin('modified', '', 'Again', input.files['']), key);
    const saved = (await t.open()).restore(t.state);
    assert.equal(saved.drafts[''], 'Again');
    assert.equal(saved.confirmed, undefined);
    assert.equal(saved.reviews[''], field === 'file' ? 'files' : 'sent');
  }
});

test('an explicit clear after uncertainty retires the retry key but a mid-send edit does not', async () => {
  for (const sending of [true, false]) {
    const t = tab();
    const book = await t.open();
    await book.capture(t.input({ '': 'Continue' }));
    const key = await book.begin('create', '', 'Continue');
    await book.capture({ ...t.input({ '': '' }), sending });
    await book.capture(t.input({ '': 'Continue' }));
    const next = await book.begin('create', '', 'Continue');
    assert.equal(next === key, sending);
  }
});

test('a successful intervening message retires stale retries only in its own editor', async () => {
  for (const lost of [true, false]) {
    const t = tab();
    const book = await t.open();
    const slot = t.state.threads[0].id;
    await book.capture(t.input({ '': 'A', [slot]: 'Another' }));
    const one = await book.begin('first', '', 'A');
    const other = await book.begin('other', slot, 'Another');
    await book.capture(t.input({ '': 'B', [slot]: 'Another' }));
    const two = await book.begin('second', '', 'B');
    t.receipts.set(two, randomUUID());
    if (!lost) await book.finish(two, true);
    const reopened = await t.open();
    assert.equal(reopened.hasPending('', 'A'), false);
    assert.equal(await reopened.begin('other', slot, 'Another'), other);
    assert.notEqual(await reopened.begin('first', '', 'A'), one);
  }
});

test('an unconfirmed submission keeps its key for explicit retry until a late receipt resolves it', async () => {
  const t = tab();
  const original = 'Send once';
  const book = await t.open();
  const other = t.state.threads[0].id;
  await book.capture(t.input({ '': original, [other]: original }));
  const key = await book.begin('create', '', original);
  const pending = await t.open();
  assert.equal(pending.restore(t.state).unconfirmed, true);
  assert.ok(pending.hasPending('', original));
  assert.ok(!pending.hasPending(other, original));
  assert.ok(!pending.hasPending('', 'Edited text'));
  assert.ok((await pending.begin('create', '', original)) === key);
  assert.ok(t.reads.at(-1)?.length === 1 && t.reads.at(-1)?.[0] === key);
  const id = randomUUID();
  t.receipts.set(key, id);
  const resolved = await t.open();
  assert.ok(!resolved.hasPending('', original));
  const saved = resolved.restore(t.state);
  assert.equal(saved.unconfirmed, false);
  assert.equal(saved.confirmed, id);
  assert.deepEqual(saved.drafts, { [other]: original });
});

test('an unrelated edit cannot authorize an external permission or destination change', async () => {
  for (const change of ['permission', 'mode', 'assignment']) {
    const t = tab();
    const [a, b] = t.state.threads;
    const book = await t.open();
    const input = t.input({ [a.id]: 'Keep this destination', [b.id]: 'Other work' });
    await book.capture(input);
    const state = { ...t.state, threads: [{ ...a }, b] };
    if (change === 'permission') state.permission = 'auto';
    if (change === 'mode') state.threads[0].chatMode = 'persistent';
    if (change === 'assignment') state.threads[0].accountId = randomUUID();
    const edited = { ...input, state, drafts: { ...input.drafts, [b.id]: 'Changed' } };
    await book.capture(edited);
    assert.ok(book.changed(state).includes(a.id));
    const reopened = await t.open();
    const saved = reopened.restore(state);
    assert.equal(saved.drafts[a.id], input.drafts[a.id]);
    assert.equal(saved.drafts[b.id], 'Changed');
    assert.equal(saved.reviews[a.id], 'target', change);
    reopened.reviewed(a.id, state);
    assert.ok(!reopened.changed(state).includes(a.id));
    await reopened.capture(edited);
    assert.equal((await t.open()).restore(state).reviews[a.id], undefined);
  }
});

test('a changed worktree default cannot move an open task silently into the project folder', async () => {
  for (const worktree of [undefined, true, false]) {
    const t = tab();
    const book = await t.open();
    const input = t.input({ '': 'Check project changes' });
    input.state.coordination = { isolation: true, isolate: true, awareness: false };
    input.options.model = { provider: 'codex', accountId: randomUUID(), model: '' };
    input.options.worktree = worktree;
    input.options.isolated = worktree ?? true;
    await book.capture(input);
    const next = structuredClone(input.state);
    next.coordination!.isolate = false;
    assert.equal(book.changed(next).includes(''), worktree === undefined);
    assert.equal((await t.open()).restore(next).reviews[''], worktree === undefined ? 'target' : undefined);
    next.coordination!.isolation = false;
    assert.equal(book.changed(next).includes(''), worktree !== false);
    book.reviewed('', next);
    await book.capture({ ...input, state: next, options: { ...input.options, isolated: false } });
    assert.deepEqual(book.changed(next), []);
    next.coordination!.isolation = true;
    assert.equal(book.changed(next).includes(''), worktree === true);
  }
});

test('uncertain remote work requires review, and a late success leaves newer edits intact', async () => {
  const t = tab();
  const original = 'Only send to the selected worker';
  const input = t.input({ '': original });
  const book = await t.open();
  await book.capture(input);
  await book.handoff(original);
  const paused = (await t.open()).restore(t.state);
  assert.equal(paused.reviews[''], 'paired');
  assert.equal(paused.drafts[''], original);
  await book.handoff(original, 'rejected');
  const rejected = (await t.open()).restore(t.state);
  assert.equal(rejected.reviews[''], undefined);
  assert.equal(rejected.drafts[''], original);
  await book.handoff(original);
  await book.handoff(original, 'delivered');
  assert.equal(t.storage.getItem(composerKey), null);
  await book.capture(input);
  await book.handoff(original);
  const next = 'A different request';
  await book.capture(t.input({ '': next }));
  await book.handoff(original, 'delivered');
  const newer = (await t.open()).restore(t.state);
  assert.equal(newer.drafts[''], next);
  assert.equal(newer.reviews[''], undefined);
});

test('a full receipt list protects previous messages and leaves stop controls available', async () => {
  const t = tab();
  const book = await t.open();
  await book.capture(t.input({ '': 'Current' }));
  const key = await book.begin('first', '', 'Current');
  await book.begin('control');
  for (let i = 1; i < 64; i++) await book.begin('attempt-' + i, '', 'Earlier ' + i);
  await assert.rejects(book.begin('one more', '', 'Extra'), /unconfirmed/);
  assert.ok(await book.begin('stop'));
  const restored = await t.open();
  assert.equal(t.reads.at(-1)?.length, 64);
  assert.equal(await restored.begin('first', '', 'Current'), key);
  await restored.capture(t.input({ '': '' }));
  assert.ok(await restored.begin('one more', '', 'Extra'));
});

test('invalid receipt IDs never reach recovery, including arrays coerced to strings', async () => {
  const uuid = randomUUID();
  for (const keys of [
    [null],
    [42],
    [[uuid]],
    ['__proto__'],
    [uuid.slice(0, 14) + 'c' + uuid.slice(15)],
    [uuid.slice(0, 19) + 'f' + uuid.slice(20)],
    Array.from({ length: 65 }, () => randomUUID()),
  ]) {
    const t = tab();
    t.storage.setItem(composerKey, JSON.stringify({ scope: t.scope, keys, iv: '', data: '' }));
    assert.deepEqual((await t.open()).restore(t.state).drafts, {});
    assert.ok(t.reads.every((ids) => ids.length === 0));
    assert.equal(t.storage.getItem(composerKey), null);
  }
});

test('a failed unlock preserves ciphertext, a different project and damaged data restore nothing', async () => {
  for (const change of ['scope', 'data', 'json']) {
    const t = tab();
    await (await t.open()).capture(t.input({ '': 'Do not replace on network trouble' }));
    const raw = t.storage.getItem(composerKey)!;
    const unavailable = async () => {
      throw Error('Offline');
    };
    await assert.rejects(openDrafts(t.scope, unavailable, t.warn, t.storage), /Offline/);
    assert.ok(t.storage.getItem(composerKey) === raw);
    const item = JSON.parse(raw);
    if (change === 'scope') item.scope = randomUUID();
    if (change === 'data') item.data = (item.data.startsWith('A') ? 'B' : 'A') + item.data.slice(1);
    t.storage.setItem(composerKey, change === 'json' ? '{' : JSON.stringify(item));
    assert.deepEqual((await t.open()).restore(t.state).drafts, {});
    assert.equal(t.storage.getItem(composerKey), null);
  }
});

test('disabled or full tab storage warns but keeps receipt protection in memory', async () => {
  for (const mode of ['blocked', 'full']) {
    const t = tab();
    if (mode === 'blocked') {
      const blocked = () => {
        throw new DOMException('Unavailable', 'SecurityError');
      };
      t.storage.getItem = blocked;
      t.storage.removeItem = blocked;
    }
    t.storage.setItem = () => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    };
    const book = await t.open();
    const text = 'Unsaved edits';
    await book.capture(t.input({ '': text }));
    const key = await book.begin('attempt', '', text);
    assert.ok(book.hasPending('', text));
    assert.ok((await book.begin('attempt', '', text)) === key);
    assert.ok(t.warnings.length > 0);
    assert.ok(!t.warnings.join(' ').includes(text));
    await book.finish(key, false);
    assert.ok(!book.hasPending('', text));
  }
});

test('a draft started before its chat arrives stays private and tied to the new chat owner', async () => {
  for (const switched of [true, false]) {
    const t = tab();
    const next = {
      ...t.state.threads[0],
      id: randomUUID(),
      provider: 'codex' as const,
      accountId: randomUUID(),
      model: 'chosen',
      effort: 'high',
    };
    const book = await t.open();
    book.created(
      next.id,
      {
        kind: 'create',
        provider: next.provider,
        accountId: next.accountId,
        model: next.model,
        effort: next.effort,
        prompt: 'First turn',
      },
      t.state.permission,
    );
    const input = t.input({ [next.id]: 'Follow up before the response' });
    await book.capture(input);
    const { value } = await t.inspect();
    assert.ok(!value.includes('Follow up'));
    assert.deepEqual(book.changed(t.state), []);
    const snapshot = { ...t.state, threads: [switched ? { ...next, accountId: randomUUID() } : next] };
    assert.deepEqual(book.changed(snapshot), switched ? [next.id] : []);
    // Reload before receipt and snapshot could be matched requires review.
    const restored = (await t.open()).restore(snapshot);
    assert.deepEqual(restored.drafts, input.drafts);
    assert.equal(restored.reviews[next.id], 'target');
    await book.capture({ ...input, state: snapshot, reviews: switched ? { [next.id]: 'target' } : {} });
    assert.equal((await t.open()).restore(snapshot).reviews[next.id], switched ? 'target' : undefined);
  }
});

test('a broken bookmark preserves only text and never silently becomes a new chat', async () => {
  const t = tab();
  const book = await t.open();
  const orphan = randomUUID();
  const drafts = {
    [orphan]: 'Keep me here',
    ['team:' + orphan]: 'To the old team',
    unavailable: 'From a broken link',
    '': 'New draft',
  };
  await book.capture(t.input(drafts));
  const restored = (await t.open()).restore(t.state);
  assert.deepEqual(restored.drafts, drafts);
  const appeared = { ...t.state, threads: [...t.state.threads, { ...t.state.threads[0], id: orphan }] };
  assert.deepEqual(book.changed(appeared), [orphan, 'team:' + orphan]);
  assert.equal((await t.open()).restore(appeared).reviews[orphan], 'target');
});

test('undo and independent lost transfers cannot remove a pending handoff warning', async () => {
  const t = tab();
  const book = await t.open();
  for (const text of ['Prompt one', 'Prompt two']) {
    await book.capture(t.input({ '': text }));
    await book.handoff(text);
    await book.capture({ ...t.input({ '': '' }), sending: true });
    assert.equal(book.awaitingHandoff(text), true);
  }
  await book.handoff('Prompt two', 'rejected');
  assert.equal(book.awaitingHandoff('Prompt two'), false);
  assert.equal(book.awaitingHandoff('Prompt one'), true);
  await book.capture(t.input({ '': 'Prompt one' }));
  assert.equal((await t.open()).restore(t.state).reviews[''], 'paired');
  book.reviewed('', t.state);
  assert.equal(book.awaitingHandoff('Prompt one'), false);
});

test('a full tab can resume checkpoints after making room without losing pending delivery keys', async () => {
  const t = tab();
  const storage = t.storage;
  const book = await t.open();
  const original = storage.setItem;
  await book.capture(t.input({ '': 'First draft' }));
  storage.setItem = () => {
    throw new DOMException('Full', 'QuotaExceededError');
  };
  const text = 'Latest local edit';
  await book.capture(t.input({ '': text }));
  const key = await book.begin('try', '', text);
  assert.equal(t.warnings.length, 1);
  assert.ok(t.warnings[0].includes('Keep this tab open'));
  assert.equal(storage.getItem(composerKey), null);
  storage.setItem = original;
  await book.capture(t.input({ '': text }));
  assert.equal(t.warnings.at(-1), '');
  const reopened = await t.open();
  assert.equal(reopened.restore(t.state).drafts[''], text);
  assert.ok((await reopened.begin('try', '', text)) === key);
});

test('team drafts follow the current worker accounts, independent of the saved roster or parent draft', async () => {
  const t = tab();
  const [lead, child] = t.state.threads;
  child.provider = 'codex';
  child.accountId = randomUUID();
  child.parent = lead.id;
  child.status = 'queued';
  lead.reviewBatch = [child.id];
  lead.reviewers = [{ provider: 'codex', accountId: child.accountId, focus: 'Check the queue' }];
  const slot = 'team:' + lead.id;
  const draft = t.input({ [slot]: 'Review the order', [lead.id]: 'Lead follow-up' });
  const book = await t.open();
  await book.capture(draft);
  child.status = 'running';
  child.reportedModel = 'Current model label';
  assert.deepEqual(book.changed(t.state), []);
  child.accountId = randomUUID();
  assert.deepEqual(book.changed(t.state), [slot]);
  assert.deepEqual((await t.open()).restore(t.state).reviews, { [slot]: 'target' });
  book.reviewed(slot, t.state);
  await book.capture(draft);
  assert.deepEqual(book.changed(t.state), []);
  assert.deepEqual((await t.open()).restore(t.state).reviews, {});
  lead.reviewBatch = [randomUUID()];
  assert.deepEqual(book.changed(t.state), [slot]);
});

test('appending a team instruction invalidates a pending account switch even with an unchanged queue id', () => {
  const child = chat();
  child.parent = randomUUID();
  child.status = 'queued';
  child.queue.push({ id: randomUUID(), at: 2, prompt: 'Original assignment', kind: 'chat' });
  const target = accountTarget(child);
  child.queue[0].prompt += '\n\nTeam message: Updated private instructions';
  child.messages.push({ id: randomUUID(), at: 3, role: 'system', text: 'Team message queued.' });
  const changed = accountTarget(child);
  assert.notEqual(target, changed);
  assert.doesNotMatch(changed, /Original assignment|private instructions|Team message/);
});
