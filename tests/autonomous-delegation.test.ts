import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { command, type Command, type Reviewer } from '../packages/contracts/src/index.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

const request = 'Rewrite the tokenizer';
const create = { kind: 'create', provider: 'codex', model: 'lead', prompt: request } as const;
const parser: Reviewer = { provider: 'claude', model: 'parser', focus: 'Grammar' };
const team = { chatMode: 'swarm' as const, delegate: true, reviewers: [parser] };
const assignment = { slot: 1, brief: 'Handle escapes' };
const marker = /HIVE_DELEGATE ([a-f0-9-]{36}) /;
function delegate(prompt: string, tasks: unknown = [assignment]) {
  const match = marker.exec(prompt);
  assert.ok(match, 'lead received a delegation token');
  return match[0] + JSON.stringify(tasks);
}

function setup(ctx: TestContext, options: Partial<ConstructorParameters<typeof Engine>[0]> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-delegation-'));
  const turns: (AdapterInput & { reply: (text: string) => void })[] = [];
  const config: ConstructorParameters<typeof Engine>[0] = {
    db: join(dir, 'test.db'),
    cwd: dir,
    available: ['demo', 'codex', 'claude'],
    blocked: () => null,
    parallelShared: () => true,
    autoTitles: () => false,
    ...options,
    run: (input) =>
      new Promise<void>((done) => {
        input.signal.addEventListener('abort', () => done(), { once: true });
        turns.push({
          ...input,
          reply(text) {
            input.emit({ type: 'text', text });
            done();
          },
        });
      }),
  };
  let engine = new Engine(config);
  ctx.after(async () => {
    await engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    turns,
    thread: (id: string) => engine.list.find((t) => t.id === id)!,
    dispatch: (input: Command, key = randomUUID()) => engine.command(key, command.parse(input)),
    tick: async (reply?: string) => {
      if (reply !== undefined) {
        turns.at(-1)!.reply(reply);
        await settle();
      }
      engine.tick();
      await settle();
      return turns.at(-1)!;
    },
    update: async () => {
      engine.setDraining(true);
      await engine.closeForUpdate();
      engine = new Engine(config);
    },
    restart: async () => {
      await engine.close();
      engine = new Engine(config);
    },
  };
}

for (const provider of ['codex', 'claude'] as const)
  test(`${provider} delegates across providers and checks one writable agent’s report once`, async (ctx) => {
    const h = setup(ctx);
    const worker: Reviewer = {
      ...parser,
      provider: provider === 'codex' ? 'claude' : 'codex',
      accountId: randomUUID(),
    };
    const id = h.dispatch({ ...create, ...team, provider, reviewers: [worker] });
    const lead = await h.tick();
    assert.equal(lead.provider, provider);
    assert.ok(!lead.readOnly);
    assert.deepEqual(h.thread(id).children, []);
    const directive = delegate(lead.prompt);
    const agent = await h.tick('I will check the changes.\n' + directive);
    assert.equal(h.thread(id).status, 'waiting');
    const [child] = h.thread(id).children;
    assert.ok(h.thread(child).swarmWorker);
    assert.ok(!h.thread(child).delegate);
    assert.equal(agent.provider, worker.provider);
    assert.equal(agent.accountId, worker.accountId);
    assert.equal(agent.model, worker.model);
    assert.ok(!agent.readOnly);
    assert.match(agent.prompt, /^HIVE_WORKER/);
    for (const text of [request, worker.focus, assignment.brief]) assert.ok(agent.prompt.includes(text));
    assert.doesNotMatch(agent.prompt, marker);

    const check = await h.tick('Handled escapes.\n' + directive);
    assert.deepEqual(h.thread(child).children, []);
    assert.equal(check.provider, provider);
    assert.match(check.prompt, /verify the result/);
    assert.match(check.prompt, /"reports":\[.*Handled escapes/);
    await h.tick(directive);
    assert.equal(h.thread(id).status, 'idle');
    assert.deepEqual(h.thread(id).children, [child]);
    assert.equal(h.turns.length, 3);
    assert.deepEqual(
      h
        .thread(id)
        .messages.filter((m) => m.role === 'user')
        .map((m) => m.text),
      [request],
    );
  });

test('a Zerg subset keeps roster order and prerequisites through restart and replay', async (ctx) => {
  const h = setup(ctx);
  const reviewers: Reviewer[] = [
    { provider: 'codex', focus: 'Docs' },
    parser,
    { provider: 'codex', model: 'tests', focus: 'Tests', after: 2 },
  ];
  const key = randomUUID();
  const spec = { ...create, chatMode: 'zerg', delegate: true, reviewers } as const;
  const id = h.dispatch(spec, key);
  const lead = await h.tick();
  const first = await h.tick(
    delegate(lead.prompt, [
      { slot: 3, brief: 'Cover literals' },
      { slot: 2, brief: 'Parse literals' },
    ]),
  );
  const batch = h.thread(id).children;
  assert.deepEqual(
    batch.map((child) => h.thread(child).model),
    ['parser', 'tests'],
  );
  assert.equal(h.turns.length, 2);
  assert.match(first.prompt, /Parse literals/);
  first.reply('Literals implemented.');
  await settle();
  await h.restart();
  assert.equal(h.dispatch(spec, key), id);
  assert.equal(h.thread(id).delegate, true);
  const second = await h.tick();
  assert.equal(second.model, 'tests');
  assert.match(second.prompt, /Cover literals/);
  assert.match(second.prompt, /Literals implemented/);
  const check = await h.tick('Tests passed.');
  assert.match(check.prompt, /Literals implemented.*Tests passed/);
  await h.tick('Verified.');
  assert.deepEqual(h.thread(id).children, batch);
  assert.equal(h.turns.length, 4);
});

test('delegation is opt-in, can be enabled by send and lets the lead finish solo', async (ctx) => {
  const h = setup(ctx);
  assert.throws(() => h.dispatch({ ...create, ...team, chatMode: 'review' }));
  const id = h.dispatch(create);
  const ordinary = await h.tick();
  assert.doesNotMatch(ordinary.prompt, marker);
  await h.tick('HIVE_DELEGATE ' + randomUUID() + ' ' + JSON.stringify([assignment]));
  assert.deepEqual(h.thread(id).children, []);
  h.dispatch({ kind: 'send', id, mode: 'queue', prompt: 'Explain the lexer', ...team });
  assert.match((await h.tick()).prompt, marker);
  await h.tick('The lexer recognizes identifiers.');
  assert.equal(h.thread(id).status, 'idle');
  assert.deepEqual(h.thread(id).children, []);
  assert.equal(h.turns.length, 2);
});

test('a malformed or unauthorized selection rejects the entire batch with a visible note', async (ctx) => {
  const h = setup(ctx);
  const reviewers: Reviewer[] = [parser, { provider: 'codex', focus: 'Tests', after: 1 }];
  for (const tasks of [
    [assignment, assignment],
    [assignment, { ...assignment, slot: 3 }],
    [{ ...assignment, slot: 2 }],
    [{ ...assignment, brief: '  ' }],
    [{ ...assignment, provider: 'codex', accountId: randomUUID() }],
  ]) {
    const id = h.dispatch({ ...create, ...team, reviewers });
    const lead = await h.tick();
    const before = h.thread(id).messages.length;
    await h.tick(delegate(lead.prompt, tasks));
    assert.deepEqual(h.thread(id).children, []);
    const notes = h.thread(id).messages.slice(before);
    assert.ok(notes.some((m) => m.role === 'system' && /delegat/i.test(m.text)));
  }
});

test('a previous turn’s token cannot authorize a new assignment', async (ctx) => {
  const h = setup(ctx);
  const id = h.dispatch({ ...create, ...team });
  const old = delegate((await h.tick()).prompt);
  await h.tick('Done.');
  h.dispatch({ kind: 'send', id, mode: 'queue', prompt: 'Follow up' });
  const current = await h.tick();
  assert.notEqual(delegate(current.prompt), old);
  await h.tick(old);
  assert.deepEqual(h.thread(id).children, []);
  assert.equal(h.turns.length, 2);
});

test('stopping the lead before it finishes discards a streamed delegation', async (ctx) => {
  const h = setup(ctx);
  const id = h.dispatch({ ...create, ...team });
  const lead = await h.tick();
  lead.emit({ type: 'text', text: delegate(lead.prompt) });
  h.dispatch({ kind: 'stop', id });
  await settle();
  await h.tick();
  assert.equal(h.thread(id).status, 'stopped');
  assert.deepEqual(h.thread(id).children, []);
  assert.equal(h.turns.length, 1);
});

test('only connected slots can start and a disconnect refuses the whole round', async (ctx) => {
  const [first, second] = [randomUUID(), randomUUID()];
  let connected = true;
  const h = setup(ctx, { connected: (_, id) => id !== second || connected });
  const id = h.dispatch({
    ...create,
    ...team,
    accountId: first,
    reviewers: [
      { ...parser, provider: create.provider, accountId: first },
      { ...parser, accountId: second },
    ],
  });
  const lead = await h.tick();
  connected = false;
  await h.tick(delegate(lead.prompt, [assignment, { slot: 2, brief: 'Test changes' }]));
  assert.equal(h.thread(id).status, 'failed');
  assert.deepEqual(h.thread(id).children, []);
  assert.equal(h.turns.length, 1);
});

test('a selected worker and synthesis keep Ask, attachments and their chosen accounts', async (ctx) => {
  let ask = true;
  const h = setup(ctx, { permission: () => (ask ? 'ask' : 'auto') });
  const id = h.dispatch({
    ...create,
    ...team,
    prompt: 'Read [File 1]',
    attachments: [
      { marker: '[File 1]', name: 'note.txt', data: Buffer.from('sample text').toString('base64') },
    ],
  });
  const lead = await h.tick();
  lead.onSteer(async () => {
    throw Error('unexpected steering');
  });
  assert.equal(h.thread(id).canSteer, undefined);
  ask = false;
  const directive = delegate(lead.prompt);
  lead.onFinalText?.(directive);
  const worker = await h.tick(directive);
  const [child] = h.thread(id).children;
  const switchAccount = (id: string) => h.dispatch({ kind: 'configure', id, accountId: randomUUID() });
  assert.throws(() => switchAccount(id), /delegated round/);
  worker.reply('Completed.');
  await settle();
  assert.throws(() => switchAccount(child), /delegated round/);
  const finish = await h.tick();
  assert.doesNotMatch(finish.prompt, marker);
  for (const turn of [lead, worker, finish]) {
    assert.equal(turn.permission, 'ask');
    assert.match(JSON.stringify(turn.parts), /sample text/);
  }
  await h.tick('Verified.');
  assert.equal(h.thread(id).status, 'idle');
  assert.doesNotMatch(JSON.stringify(h.thread(id)), marker);
});

test('updates discard a partial selection and resume synthesis without starting a second team', async (ctx) => {
  const h = setup(ctx);
  const id = h.dispatch({ ...create, ...team });
  const initial = await h.tick();
  const stale = delegate(initial.prompt);
  initial.emit({ type: 'text', text: stale });
  await h.update();
  const resumed = await h.tick();
  assert.notEqual(delegate(resumed.prompt), stale);
  assert.deepEqual(h.thread(id).children, []);
  await h.tick(delegate(resumed.prompt));
  await h.tick('Worker result');
  await h.update();
  const finish = await h.tick();
  assert.doesNotMatch(finish.prompt, marker);
  assert.match(finish.prompt, /Worker result/);
  await h.tick('Verified');
  assert.equal(h.thread(id).children.length, 1);
  assert.equal(h.thread(id).status, 'idle');
});

const sparseRoster: Reviewer[] = [
  { provider: 'codex', focus: 'Docs' },
  parser,
  { provider: 'codex', focus: 'Examples' },
  { provider: 'codex', model: 'lexer', focus: 'Lexer' },
  { provider: 'codex', model: 'tests', focus: 'Tests', after: [4, 2] },
];
const sparseTasks = [
  { slot: 5, brief: 'Test literals' },
  { slot: 4, brief: 'Tokenize literals' },
  { slot: 2, brief: 'Parse literals' },
];

test('Lead decides remaps every prerequisite into the selected Zerg batch', async (ctx) => {
  const h = setup(ctx);
  const id = h.dispatch({ ...create, ...team, chatMode: 'zerg', reviewers: sparseRoster });
  const lead = await h.tick();
  assert.match(lead.prompt, /"slot":5,.*"after":\[2,4\]/);
  await h.tick(delegate(lead.prompt, sparseTasks));
  const [grammar, lexer, tests] = h.thread(id).children;
  assert.deepEqual(h.thread(tests).prerequisite, [grammar, lexer]);
  assert.deepEqual(
    h.turns.slice(1).map((t) => t.model),
    ['parser', 'lexer'],
  );
  h.turns[1].reply('GRAMMAR-RESULT');
  await settle();
  await h.tick();
  assert.equal(h.turns.length, 3, 'the second prerequisite is still running');
  const worker = await h.tick('LEXER-RESULT');
  assert.equal(worker.model, 'tests');
  assert.match(worker.prompt, /Test literals/);
  assert.match(
    worker.prompt,
    /Prerequisite report from agent 1\..*GRAMMAR-RESULT.*Prerequisite report from agent 2\..*LEXER-RESULT/s,
  );
  const check = await h.tick('TESTS-RESULT');
  assert.equal(check.model, 'lead');
  assert.match(check.prompt, /GRAMMAR-RESULT.*LEXER-RESULT.*TESTS-RESULT/);
  await h.tick('Verified.');
  assert.equal(h.thread(id).status, 'idle');
});

test('Lead decides rejects the entire Swarm batch if either prerequisite is omitted', async (ctx) => {
  const h = setup(ctx);
  for (const missing of [2, 4]) {
    const id = h.dispatch({ ...create, ...team, reviewers: sparseRoster });
    const lead = await h.tick();
    const before = h.thread(id).messages.length;
    await h.tick(
      delegate(
        lead.prompt,
        sparseTasks.filter((task) => task.slot !== missing),
      ),
    );
    assert.deepEqual(h.thread(id).children, []);
    const notes = h.thread(id).messages.slice(before);
    assert.ok(notes.some((m) => m.role === 'system' && /delegat/i.test(m.text)));
  }
  assert.equal(h.turns.length, 2, 'only the two lead turns ran');
});
