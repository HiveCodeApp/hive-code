import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setImmediate as settle } from 'node:timers/promises';
import { projectFilter } from '../apps/web/src/sidebarProjects.ts';
import { placeThread, threadGroups, sidebarRows } from '../apps/web/src/threadOrder.ts';
import { Engine } from '../packages/core/src/engine.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import type { Command, Thread } from '../packages/contracts/src/index.ts';

test('only requests and final completion move working threads during parallel turns', async (ctx) => {
  let now = 100;
  const jobs = new Map<string, { emit: AdapterInput['emit']; finish: () => void }>();
  const engine = new Engine({
    db: ':memory:',
    cwd: process.cwd(),
    available: ['demo'],
    now: () => now++,
    blocked: () => null,
    run: ({ prompt, signal, emit }) =>
      new Promise<void>((finish) => {
        jobs.set(prompt, { emit, finish });
        signal.addEventListener('abort', () => finish(), { once: true });
      }),
  });
  ctx.after(() => engine.close());
  const send = (command: Command) => engine.command(randomUUID(), command);
  const create = (prompt: string) => send({ kind: 'create', provider: 'demo', prompt });
  const order = () => threadGroups(engine.list).working.map((t) => t.id);
  const a = create('A');
  const b = create('B');
  const c = create('C');
  engine.tick();
  for (const prompt of ['B', 'C', 'A']) {
    jobs.get(prompt)!.emit({ type: 'session', text: prompt });
    assert.deepEqual(order(), [c, b, a]);
  }
  send({ kind: 'send', id: a, mode: 'queue', prompt: 'Follow-up' });
  assert.deepEqual(order(), [a, c, b]);
  const d = create('D');
  jobs.get('A')!.finish();
  await settle();
  assert.deepEqual(order(), [d, a, c, b]);
  engine.tick();
  assert.deepEqual(order(), [d, a, c, b]);
  jobs.get('D')!.finish();
  await settle();
  assert.deepEqual(order(), [a, c, b, d]);
  jobs.get('C')!.finish();
  await settle();
  send({ kind: 'rename', id: d, title: 'New title' });
  assert.deepEqual(order(), [a, b, c, d]);
  send({ kind: 'settle', id: b, settled: true });
  send({ kind: 'settle', id: d, settled: true });
  jobs.get('B')!.finish();
  await settle();
  assert.deepEqual(order(), [a, c]);
  assert.deepEqual(
    threadGroups(engine.list).settled.map((t) => t.id),
    [d, b],
  );
  send({ kind: 'settle', id: d, settled: false });
  assert.deepEqual(order(), [d, a, c]);
  assert.equal(engine.list.find((t) => t.id === d)?.status, 'idle');
  const e = create('E');
  assert.deepEqual(order(), [e, d, a, c]);
});

test('queued, running, approval and review share one stable order, even on timestamp ties', () => {
  const rows = (['running', 'waiting', 'approval', 'queued', 'idle'] as const).map((status, i): Thread => ({
    id: String(i),
    title: status,
    provider: 'demo',
    status,
    created: i,
    updated: i,
    activityAt: i === 4 ? 99 : 10,
    messages: [],
    children: [],
    queue: [],
  }));
  const order = () => threadGroups(rows).working.map((t) => t.id);
  assert.deepEqual(order(), ['3', '2', '1', '0', '4']);
  rows[0].updated = 150;
  rows[3].status = 'running';
  rows.reverse();
  assert.deepEqual(order(), ['3', '2', '1', '0', '4']);
});

test('manual order survives activity and places new rows above the arranged threads', () => {
  const rows = ['a', 'b', 'c'].map((id, i): Thread => ({
    id,
    title: id,
    provider: 'demo',
    status: 'idle',
    created: i,
    updated: i,
    messages: [],
    children: [],
    queue: [],
  }));
  const order = placeThread(rows, {}, 'a', { group: 'working', anchor: 'c' });
  assert.deepEqual(order?.working, ['a', 'c', 'b']);
  rows[1].status = 'running';
  rows[1].activityAt = 200;
  rows.push({ ...rows[0], id: 'new' });
  const ids = (threads: Thread[]) => threads.map((t) => t.id);
  assert.deepEqual(ids(threadGroups(rows, order).working), ['new', 'a', 'c', 'b']);
  assert.deepEqual(
    ids(
      threadGroups(
        rows.filter((row) => row.id !== 'c'),
        order,
      ).working,
    ),
    ['new', 'a', 'b'],
  );
  assert.equal(placeThread(rows, order!, 'c', { group: 'working', anchor: 'a', after: true }), undefined);
  assert.equal(placeThread(rows, order!, 'c', { group: 'working', anchor: 'missing' }), undefined);
  const moved = placeThread(rows, order!, 'b', { group: 'working', anchor: 'a', after: true });
  assert.deepEqual(moved?.working, ['new', 'a', 'b', 'c']);
  const settled = placeThread(rows, moved!, 'c', { group: 'settled' });
  assert.deepEqual(settled?.settled, ['c']);
});

function row(id: string, created: number, fields: Partial<Thread> = {}): Thread {
  return {
    id,
    title: id,
    created,
    updated: created,
    status: 'idle',
    provider: 'demo',
    messages: [],
    children: [],
    queue: [],
    ...fields,
  };
}

test('pinned and unpinned rows reorder separately and snoozed rows follow their wake times', () => {
  const rows = [
    row('a', 1, { pinned: true }),
    row('b', 2, { pinned: true }),
    row('c', 3),
    row('d', 4),
    row('later', 5, { snoozedUntil: 90, pinned: true }),
    row('soon', 6, { snoozedUntil: 60 }),
    row('done', 7, { settled: true }),
  ];
  const order = placeThread(rows, {}, 'a', { group: 'working', anchor: 'b' })!;
  const second = placeThread(rows, order, 'c', { group: 'working' })!;
  assert.deepEqual(
    threadGroups(rows, second).working.map((t) => t.id),
    ['a', 'b', 'c', 'd'],
  );
  assert.deepEqual(
    threadGroups(rows).snoozed.map((t) => t.id),
    ['soon', 'later'],
  );
  assert.equal(placeThread(rows, second, 'c', { group: 'working', anchor: 'a' }), undefined);
  assert.equal(placeThread(rows, second, 'soon', { group: 'working' }), undefined);
  assert.deepEqual(placeThread(rows, second, 'done', { group: 'working' })?.working, [
    'a',
    'b',
    'done',
    'c',
    'd',
  ]);
});

test('project filters combine with search, closed projects wake, and incoming moves appear once', () => {
  const local = [row('Here', 10), row('Moved', 20)];
  const catalog = {
    projects: [
      { id: 'a', name: 'A', current: true },
      { id: 'b', name: 'B', current: false },
    ],
    threads: [
      { ...row('Moved', 20), project: 'b' },
      { ...row('There', 30, { snoozedUntil: 40 }), project: 'b' },
    ],
  };
  const rows = (project = '', query = '', now = 35) => sidebarRows(local, catalog, project, query, now);
  assert.deepEqual(
    rows().map((t) => t.id),
    ['Here', 'Moved', 'There'],
  );
  assert.deepEqual(
    rows('a').map((t) => t.id),
    ['Here', 'Moved'],
  );
  assert.deepEqual(
    rows('b', 'HE').map((t) => t.id),
    ['There'],
  );
  assert.deepEqual(
    threadGroups(rows()).snoozed.map((t) => t.id),
    ['There'],
  );
  assert.deepEqual(
    threadGroups(rows('', '', 40)).working.map((t) => t.id),
    ['There', 'Moved', 'Here'],
  );
  assert.deepEqual(sidebarRows(local, undefined, '', '', 0), local);
});

test('a live chat immediately replaces the previous computer’s catalog copy', () => {
  const chat = row('Moved', 20);
  const catalog = {
    projects: [{ id: 'here', name: 'Here', current: true }],
    threads: [
      {
        ...chat,
        title: 'Old title',
        project: 'there',
        copy: { host: 'other', computer: 'Studio', seen: 10, projectName: 'There' },
      },
    ],
  };
  const rows = (project = '', query = '') => sidebarRows([chat], catalog, project, query, 35);
  assert.deepEqual(rows(), [chat]);
  assert.deepEqual(rows('here'), [chat]);
  assert.deepEqual(rows('there'), []);
  assert.deepEqual(rows('', 'Old title'), []);
});

test('a project filter never hides the project that was just opened', () => {
  const open = (current: string) => ['a', 'b', 'c'].map((id) => ({ id, name: id, current: id === current }));
  assert.equal(projectFilter('a', 'a', open('a')), 'a');
  assert.equal(projectFilter('b', 'a', open('a')), 'b', 'another project can be filtered');
  assert.equal(projectFilter('b', 'a', open('b')), 'b', 'opening one of its threads keeps it');
  assert.equal(projectFilter('a', 'a', open('c')), '');
  assert.equal(projectFilter('gone', 'a', open('a')), '');
  assert.equal(projectFilter('', null, open('a')), '');
});
