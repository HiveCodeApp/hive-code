import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate as nextTick } from 'node:timers/promises';
import { command } from '../packages/contracts/src/index.ts';
import { createBackup, restoreBackup } from '../packages/core/src/backup.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { decodeFiles, prepareInput } from '../packages/core/src/attachments.ts';
import type { InputPart } from '../packages/providers/src/types.ts';

const png = {
  marker: '[Image 1]',
  name: 'sample.png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
};
const note = {
  marker: '[File 2]',
  name: 'context.txt',
  data: Buffer.from('Example [Image 1] in document').toString('base64'),
};
const prompt = 'Read [File 2] then see [Image 1] for details.';
const create = { kind: 'create', provider: 'codex', prompt, attachments: [png, note] } as const;

test('attachments follow the actual message order through storage, backup, scheduling and retry', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-files-'));
  const db = join(dir, 'state.db');
  const received: InputPart[][] = [];
  const open = (db: string) =>
    new Engine({
      db,
      cwd: dir,
      available: ['codex'],
      blocked: () => null,
      autoTitles: () => false,
      run: async (input) => {
        received.push(input.parts!);
        if (received.length === 1) throw Error('Retry fixture');
      },
    });
  let engine = open(db);
  ctx.after(async () => {
    await engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const key = randomUUID();
  const op = command.parse({ ...create, at: Date.now() });
  const id = engine.command(key, op);
  assert.equal(engine.command(key, op), id);
  assert.equal(engine.list.length, 1);
  assert.ok(!JSON.stringify(engine.list).includes(png.data));
  assert.equal(engine.list[0].schedule?.attachments?.[0].marker, note.marker);
  const backup = join(dir, 'snapshot.db');
  const restored = join(dir, 'restored.db');
  createBackup(db, backup);
  await engine.close();
  restoreBackup(backup, restored);
  engine = open(restored);
  engine.tick();
  await nextTick();
  assert.equal(engine.list[0].status, 'failed');
  engine.command(randomUUID(), { kind: 'retry', id });
  engine.tick();
  await nextTick();
  assert.equal(engine.list[0].status, 'idle');
  assert.equal(received.length, 2);
  assert.deepEqual(received[0], received[1]);
  assert.deepEqual(received[0], [
    {
      type: 'text',
      text: 'Read [File 2]\nAttached text file "context.txt":\nExample [Image 1] in document\nEnd of [File 2]\n',
    },
    { type: 'text', text: ' then see [Image 1]' },
    { type: 'image', mime: 'image/png', data: png.data },
    { type: 'text', text: ' for details.' },
  ]);
  const follow = command.parse({ kind: 'send', mode: 'queue', id, prompt: png.marker, attachments: [png] });
  engine.command(randomUUID(), follow);
  const item = engine.list[0].queue[0];
  const file = item.attachments![0];
  assert.ok(engine.attachment(file.id));
  engine.command(randomUUID(), { kind: 'deleteQueued', id, item: item.id });
  assert.equal(engine.attachment(file.id), undefined);
  assert.ok(engine.attachment(engine.list[0].messages[0].attachments![1].id));
});

test('files exist for the current turn only and resolve outside prefixed context', () => {
  const binary = { marker: '[File 1]', name: 'notes.pdf', data: Buffer.from('%PDF-1.5').toString('base64') };
  const [file] = decodeFiles(binary.marker, [binary]);
  const input = prepareInput('prefix [File 1]\n[File 1]', binary.marker, [file.ref], () => file.data);
  const part = input.parts[0];
  assert.ok(part.type === 'text');
  assert.match(part.text, /^prefix \[File 1\]\n\[File 1\]\nAttached file/);
  const path = JSON.parse(part.text.split('during this turn at ')[1].trim().slice(0, -1));
  try {
    assert.equal(readFileSync(path, 'utf8'), '%PDF-1.5');
  } finally {
    input.cleanup();
  }
  assert.equal(existsSync(path), false);
  assert.throws(
    () => prepareInput(binary.marker, binary.marker, [file.ref], () => undefined),
    /Missing attachment/,
  );
});

test('a queued steer sends images, text and temporary files once and keeps their chat references', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-steer-files-'));
  const received: InputPart[][] = [];
  const engine = new Engine({
    db: join(dir, 'state.db'),
    cwd: dir,
    available: ['codex'],
    blocked: () => null,
    run: async ({ onSteer, signal }) => {
      onSteer(async (_message, parts) => {
        received.push(parts!);
      });
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    },
  });
  ctx.after(async () => {
    await engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const id = engine.command(randomUUID(), { kind: 'create', provider: 'codex', prompt: 'Start' });
  engine.tick();
  const pdf = { marker: '[File 3]', name: 'guide.pdf', data: Buffer.from('%PDF-1.5').toString('base64') };
  engine.command(randomUUID(), {
    kind: 'send',
    mode: 'queue',
    id,
    prompt: prompt + ' Check ' + pdf.marker,
    attachments: [png, note, pdf],
  });
  const t = engine.list[0];
  const [item] = t.queue;
  const steer = { kind: 'steerQueued', id, item: item.id, turn: t.active!.id } as const;
  const key = randomUUID();
  engine.command(key, steer);
  engine.command(key, steer);
  await nextTick();
  assert.equal(received.length, 1);
  const [text, label, image, document] = received[0];
  assert.ok(text.type === 'text' && text.text.includes('Example [Image 1] in document'));
  assert.deepEqual(label, { type: 'text', text: ' then see [Image 1]' });
  assert.deepEqual(image, { type: 'image', mime: 'image/png', data: png.data });
  assert.ok(document.type === 'text');
  const path = JSON.parse(document.text.split('during this turn at ')[1].trim().slice(0, -1));
  assert.equal(readFileSync(path, 'utf8'), '%PDF-1.5');
  assert.equal(t.queue.length, 0);
  assert.deepEqual(t.messages.find((m) => m.text.startsWith('Steer: '))?.attachments, item.attachments);
  assert.ok(!JSON.stringify(engine.snapshotThreads()).includes(png.data));
  engine.command(randomUUID(), { kind: 'send', id, mode: 'queue', prompt: png.marker, attachments: [png] });
  const unavailable = t.queue[0];
  const file = unavailable.attachments![0];
  const fileId = file.id;
  file.id = randomUUID();
  assert.throws(() => engine.command(randomUUID(), { ...steer, item: unavailable.id }), /still queued/);
  assert.equal(t.queue[0].id, unavailable.id);
  assert.equal(received.length, 1);
  file.id = fileId;
  engine.command(randomUUID(), { kind: 'stop', id });
  await nextTick();
  assert.equal(existsSync(path), false);
  assert.equal(engine.attachment(fileId), undefined);
  for (const file of item.attachments!) assert.ok(engine.attachment(file.id));
});

test('invalid attachment commands fail before mutating the thread', async (ctx) => {
  const engine = new Engine({
    db: ':memory:',
    cwd: process.cwd(),
    available: ['codex'],
    blocked: () => null,
    run: async () => {},
  });
  ctx.after(() => engine.close());
  for (const attachments of [
    [{ ...png, name: '../other' }],
    Array(9).fill(png),
    [{ ...png, marker: '[Image 0]' }],
  ])
    assert.equal(command.safeParse({ ...create, attachments }).success, false);
  for (const replacement of [
    { prompt: 'no references' },
    { prompt: prompt + png.marker },
    { attachments: [png, png] },
    { attachments: [{ ...png, data: '????' }] },
    { attachments: [{ ...png, data: note.data }] },
  ])
    assert.throws(() => engine.command(randomUUID(), command.parse({ ...create, ...replacement })));
  assert.equal(engine.list.length, 0);
});

for (const { delegate, multiple, separate = false, schema } of [
  { delegate: false, multiple: false, schema: 5 },
  { delegate: true, multiple: false, schema: 6 },
  { delegate: false, multiple: true, schema: 7 },
  { delegate: true, multiple: true, schema: 7 },
  { delegate: true, multiple: true, separate: true, schema: 8 },
])
  test(
    'ordered teams retain schema ' + schema + ' through attachments and restore, lead decides ' + delegate,
    async (ctx) => {
      const dir = mkdtempSync(join(tmpdir(), 'hive-ordered-files-'));
      const db = join(dir, 'project.db');
      const backup = join(dir, 'snapshot.db');
      const restored = join(dir, 'restored.db');
      const open = (db: string) =>
        new Engine({
          db,
          cwd: dir,
          available: ['codex'],
          blocked: () => null,
          workspace: async () => dir,
          run: async () => {
            throw Error('Unexpected dispatch');
          },
        });
      let engine = open(db);
      ctx.after(async () => {
        await engine.close();
        rmSync(dir, { recursive: true, force: true });
      });
      const lead = engine.command(
        randomUUID(),
        command.parse({
          ...create,
          chatMode: 'swarm',
          delegate,
          ...(separate ? { isolated: true, separateWorkers: true } : {}),
          reviewers: [
            { provider: 'codex', focus: 'Schema' },
            { provider: 'codex', focus: 'Parser', after: 1 },
            ...(multiple ? [{ provider: 'codex', focus: 'Tests', after: [2, 1] }] : []),
          ],
        }),
      );
      engine.command(randomUUID(), command.parse(create));
      await engine.close();
      assert.equal(createBackup(db, backup).schema, schema);
      restoreBackup(backup, restored);
      engine = open(restored);
      const team = engine.list.find((t) => t.id === lead)!;
      assert.equal(!!team.delegate, delegate);
      assert.equal(!!team.separateWorkers, separate);
      assert.equal(team.reviewers?.[1].after, 1);
      if (multiple) assert.deepEqual(team.reviewers?.[2].after, [1, 2]);
      assert.equal(team.queue[0].attachments?.length, 2);
    },
  );
