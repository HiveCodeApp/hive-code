import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as settle } from 'node:timers/promises';
import type { Command, Reviewer } from '../packages/contracts/src/index.ts';
import { threadCode } from '../packages/contracts/src/coordination.ts';
import { Engine } from '../packages/core/src/engine.ts';

type Config = ConstructorParameters<typeof Engine>[0];
type Turn = {
  id: string;
  prompt: string;
  readOnly: boolean;
  reply: (text: string) => void;
  fail: () => void;
  // Asks Hive for a decision, the way a provider does before a guarded edit.
  ask: (text: string) => { answer: Promise<boolean>; settled: () => boolean };
};

const request = 'Rewrite the tokenizer';
const workers = (...labels: string[]): Reviewer[] =>
  labels.map((focus) => ({ provider: 'codex', model: 'worker-' + focus.toLowerCase(), focus }));
// Everything Hive tells a writable agent about its own part, without the request.
const scope = (prompt: string) => prompt.slice(0, prompt.indexOf('User request:'));
const reports = (prompt: string) =>
  JSON.parse(prompt.split('\n').find((line) => line.startsWith('{"missing"'))!) as {
    missing: string[];
    reports: { focus: string; report: string }[];
  };

// A real engine on a disposable database file. Scripted turns stay open until
// the test answers them, and each thread is found by its own model name.
function harness(ctx: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-team-lifecycle-'));
  const turns: Turn[] = [];
  let clock = 1000;
  const config: Config = {
    db: join(dir, 'test.db'),
    cwd: dir,
    now: () => clock,
    available: ['demo', 'codex', 'claude'],
    blocked: () => null,
    parallelShared: () => true,
    coordination: () => true,
    autoTitles: () => false,
    run: ({ prompt, emit, signal, model, readOnly, approve }) =>
      new Promise<void>((done, fail) => {
        const id = engine.list.find((t) => t.model === model)!.id;
        signal.addEventListener('abort', () => done(), { once: true });
        turns.push({
          id,
          prompt,
          readOnly: !!readOnly,
          reply: (text) => {
            emit({ type: 'text', text });
            done();
          },
          fail: () => fail(Error('Provider failed')),
          ask: (text) => {
            let settled = false;
            const answer = approve(text).finally(() => {
              settled = true;
            });
            return { answer, settled: () => settled };
          },
        });
      }),
  };
  let engine = new Engine(config);
  ctx.after(async () => {
    await engine.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const pause = async () => {
    for (let i = 0; i < 8; i++) await settle();
  };
  return {
    get engine() {
      return engine;
    },
    turns,
    pause,
    tick: async () => {
      engine.tick();
      await pause();
    },
    thread: (id: string) => engine.list.find((t) => t.id === id)!,
    command: (input: Command) => engine.command(randomUUID(), input),
    team: (chatMode: 'swarm' | 'zerg', ...labels: string[]) =>
      engine.command(randomUUID(), {
        kind: 'create',
        provider: 'codex',
        model: 'lead',
        prompt: request,
        chatMode,
        reviewers: workers(...labels),
      }),
    turn: (id: string) => turns.findLast((turn) => turn.id === id)!,
    answer: async (id: string, text: string) => {
      turns.findLast((turn) => turn.id === id)!.reply(text);
      await pause();
    },
    fail: async (id: string) => {
      turns.findLast((turn) => turn.id === id)!.fail();
      await pause();
    },
    restart: async (update = false) => {
      clock += 1000;
      if (update) {
        engine.setDraining(true);
        await engine.closeForUpdate();
      } else await engine.close();
      engine = new Engine(config);
    },
  };
}

test('a writable agent that fails while a teammate still runs retries inside the same team round', async (ctx) => {
  const h = harness(ctx);
  const lead = h.team('swarm', 'Parser', 'Lexer');
  await h.tick();
  const [parser, lexer] = h.thread(lead).children;
  const batch = [parser, lexer];
  assert.deepEqual(h.thread(lead).reviewBatch, batch);
  const first = h.turn(parser).prompt;
  assert.ok(first.startsWith('HIVE_WORKER'), first);
  assert.ok(first.includes('You are agent 1 of 2. Your assignment: "Parser"'), first);
  assert.ok(!h.turn(parser).readOnly);

  await h.fail(parser);
  assert.equal(h.thread(parser).status, 'failed');
  assert.equal(h.thread(lexer).status, 'running');
  await h.tick();
  // The round is still open: the lead waits for the running teammate.
  assert.equal(h.thread(lead).status, 'waiting');
  assert.deepEqual(h.thread(lead).reviewBatch, batch);
  assert.equal(h.turns.filter((turn) => turn.id === lead).length, 0);

  const before = h.turns.length;
  h.command({ kind: 'retry', id: parser });
  assert.equal(h.thread(parser).status, 'queued');
  await h.tick();
  assert.equal(h.turns.length, before + 1);
  const retried = h.turn(parser);
  assert.equal(h.thread(parser).status, 'running');
  assert.ok(!retried.readOnly);
  assert.equal(scope(retried.prompt), scope(first), 'the retry keeps the same assignment');
  assert.ok(scope(retried.prompt).includes('Team assignments in order: ["Parser","Lexer"]'));
  assert.ok(retried.prompt.includes(request));
  assert.equal(h.thread(lead).status, 'waiting');
  assert.deepEqual(h.thread(lead).reviewBatch, batch);
  assert.deepEqual(h.thread(lead).children, batch, 'a retry never starts another team');

  await h.answer(lexer, 'Lexer rewritten.');
  await h.tick();
  assert.equal(h.thread(lead).status, 'waiting', 'the retried agent is still part of the round');
  await h.answer(parser, 'Parser rewritten after a retry.');
  await h.tick();
  assert.equal(h.thread(lead).status, 'running');
  assert.equal(h.thread(lead).reviewBatch, undefined);
  const collected = reports(h.turn(lead).prompt);
  assert.deepEqual(collected.missing, []);
  assert.deepEqual(
    collected.reports.map((r) => [r.focus, r.report]),
    [
      ['Parser', 'Parser rewritten after a retry.'],
      ['Lexer', 'Lexer rewritten.'],
    ],
  );
  assert.equal(h.engine.list.length, 3);
});

test('after the team is collected a failed writable agent cannot rerun the request unscoped, but can be stopped', async (ctx) => {
  const h = harness(ctx);
  const lead = h.team('swarm', 'Parser', 'Lexer');
  await h.tick();
  const [parser, lexer] = h.thread(lead).children;
  await h.fail(parser);
  await h.answer(lexer, 'Lexer rewritten.');
  await h.tick();
  // Collection consumed the round and reported the failed agent as missing.
  assert.equal(h.thread(lead).reviewBatch, undefined);
  assert.equal(h.thread(lead).status, 'running');
  assert.deepEqual(reports(h.turn(lead).prompt).missing, ['Parser']);

  const refused = async (when: string) => {
    const dispatched = h.turns.length;
    const messages = h.thread(parser).messages.length;
    assert.throws(() => h.command({ kind: 'retry', id: parser }), Error, when);
    assert.equal(h.thread(parser).queue.length, 0, when);
    assert.notEqual(h.thread(parser).status, 'queued', when);
    assert.notEqual(h.thread(parser).status, 'running', when);
    assert.equal(h.thread(parser).messages.length, messages, when);
    await h.tick();
    assert.equal(h.turns.length, dispatched, when + ': nothing was dispatched');
    assert.equal(h.thread(parser).active, undefined, when);
  };
  await refused('while the lead integrates');
  await h.answer(lead, 'Integrated the lexer. The parser is still outstanding.');
  assert.equal(h.thread(lead).status, 'idle');
  await refused('after the lead finished');

  // The refusal is a property of the saved team, not of this process.
  await h.restart();
  await h.tick();
  assert.equal(h.thread(lead).status, 'idle');
  await refused('after a restart');
  assert.ok(
    h.turns.every((turn) => turn.id !== parser || turn.prompt.startsWith('HIVE_WORKER')),
    'the writable agent never ran the user request without its assignment',
  );

  const leadMessages = h.thread(lead).messages.length;
  assert.equal(h.command({ kind: 'stop', id: parser }), parser);
  assert.equal(h.thread(parser).status, 'stopped');
  assert.equal(h.thread(parser).queue.length, 0);
  assert.equal(h.thread(lexer).status, 'idle');
  assert.equal(h.thread(lead).status, 'idle');
  assert.equal(h.thread(lead).messages.length, leadMessages);
  await h.tick();
  assert.equal(h.engine.list.length, 3);
  assert.equal(h.thread(parser).status, 'stopped');
});

for (const chatMode of ['swarm', 'zerg'] as const)
  test(`a ${chatMode} lead interrupted for an update during its wait continuation resumes alone`, async (ctx) => {
    const h = harness(ctx);
    const other = h.command({
      kind: 'create',
      provider: 'codex',
      model: 'other',
      prompt: 'Rewrite the parser',
    });
    const lead = h.team(chatMode, 'Docs');
    await h.tick();
    const [worker] = h.thread(lead).children;
    await h.answer(worker, 'Grammar section drafted.');
    await h.tick();
    assert.equal(h.thread(lead).status, 'running');
    await h.answer(lead, 'The parser is changing underneath me.\nHIVE_WAIT: ' + threadCode(other));
    assert.equal(h.thread(lead).status, 'sleeping');
    assert.equal(h.thread(lead).waitFor, other);
    await h.answer(other, 'Parser rewritten.');
    await h.tick();
    // Hive's own continuation is running when the update arrives.
    assert.equal(h.thread(lead).status, 'running');
    assert.match(h.turn(lead).prompt, /"Rewrite the parser" finished\. Continue the task you paused/);
    const users = h
      .thread(lead)
      .messages.filter((m) => m.role === 'user')
      .map((m) => m.text);
    assert.deepEqual(users, [request]);
    const threads = h.engine.list.length;
    const dispatched = h.turns.length;

    await h.restart(true);
    const saved = h.thread(lead);
    assert.equal(saved.status, 'queued');
    assert.ok(saved.queue[0].continuation, 'the update checkpoint is the paused turn');
    await h.tick();

    const resumed = h.thread(lead);
    assert.equal(resumed.status, 'running', 'the same lead continues');
    assert.equal(resumed.preparing, undefined);
    assert.equal(resumed.reviewBatch, undefined);
    assert.deepEqual(resumed.children, [worker], 'the continuation is not a new task for the team');
    assert.equal(h.engine.list.length, threads, 'no agent thread was created');
    assert.equal(h.thread(worker).status, 'idle');
    assert.equal(h.thread(worker).queue.length, 0);
    const after = h.turns.slice(dispatched);
    assert.deepEqual(
      after.map((turn) => turn.id),
      [lead],
      'only the lead was dispatched after the update',
    );
    assert.ok(!after[0].prompt.startsWith('HIVE_WORKER'));
    assert.match(after[0].prompt, /Hive paused this unfinished turn for a desktop update/);
    assert.match(after[0].prompt, /Continue the task you paused/);
    assert.ok(
      h.engine.list.every((t) => t.queue.every((w) => !w.prompt.includes('Continue the task you paused'))),
      'the wake text was not handed to anyone as an assignment',
    );
    // Hive's wake line is never recorded as something the user asked for.
    assert.deepEqual(
      resumed.messages.filter((m) => m.role === 'user').map((m) => m.text),
      [request],
    );
    assert.ok(!resumed.messages.some((m) => /^Started \d+ swarm agent/.test(m.text) && m.at > 1000));

    await h.answer(lead, 'Documentation finished against the new parser.');
    await h.tick();
    assert.equal(h.thread(lead).status, 'idle');
    assert.equal(h.thread(lead).queue.length, 0);
    assert.deepEqual(h.thread(lead).children, [worker]);
    assert.equal(h.engine.list.length, threads);
    assert.equal(h.turns.length, dispatched + 1);
  });

test('a team message to a writable agent awaiting approval queues a scoped follow-up and leaves the decision open', async (ctx) => {
  const h = harness(ctx);
  const lead = h.team('swarm', 'Parser', 'Lexer');
  await h.tick();
  const [parser, lexer] = h.thread(lead).children;
  const first = h.turn(parser);
  const decision = first.ask('Allow an edit to src/parser.ts?');
  await h.pause();
  assert.equal(h.thread(parser).status, 'approval');
  const approval = h.thread(parser).approval!;
  assert.ok(approval.id);

  const message = 'Keep the public API stable';
  assert.equal(h.command({ kind: 'broadcast', id: lead, targets: [parser], prompt: message }), lead);
  await h.pause();
  // The question is still the user's to answer.
  assert.equal(h.thread(parser).status, 'approval');
  assert.deepEqual(h.thread(parser).approval, approval);
  assert.equal(decision.settled(), false, 'the team message neither approved nor denied the request');
  assert.ok(!h.thread(parser).messages.some((m) => /^(Approved once|Denied)\./.test(m.text)));
  assert.equal(h.thread(parser).queue.length, 1);
  assert.equal(h.thread(parser).queue[0].kind, 'chat');
  assert.ok(h.thread(parser).queue[0].prompt.includes('Team message: ' + message));
  assert.equal(h.thread(lexer).queue.length, 0);
  assert.equal(h.thread(lead).status, 'waiting');
  assert.equal(
    h.thread(lead).messages.filter((m) => m.role === 'user' && m.text.includes(message)).length,
    1,
  );
  assert.equal(h.turn(parser), first, 'the follow-up waits for the current turn');

  h.command({ kind: 'decide', id: parser, approval: approval.id, accept: true });
  assert.equal(await decision.answer, true);
  await h.answer(parser, 'Parser edited.');
  assert.equal(h.thread(parser).status, 'queued');
  await h.tick();
  assert.equal(h.thread(lead).status, 'waiting', 'the round stays open for the follow-up');
  const followUp = h.turn(parser);
  assert.notEqual(followUp, first);
  assert.ok(!followUp.readOnly);
  assert.equal(scope(followUp.prompt), scope(first.prompt), 'the follow-up runs under the same assignment');
  assert.ok(followUp.prompt.startsWith('HIVE_WORKER'));
  assert.ok(followUp.prompt.endsWith('Team message: ' + message), followUp.prompt);

  await h.answer(parser, 'Parser edited with the public API unchanged.');
  await h.answer(lexer, 'Lexer rewritten.');
  await h.tick();
  assert.equal(h.thread(lead).status, 'running');
  const collected = reports(h.turn(lead).prompt);
  assert.deepEqual(collected.missing, []);
  assert.equal(
    collected.reports.find((r) => r.focus === 'Parser')!.report,
    'Parser edited with the public API unchanged.',
  );
});

// Agent dependencies: `after` identifies earlier agents by their 1-based positions.
type Harness = ReturnType<typeof harness>;
const ordered = (
  h: Harness,
  chatMode: 'swarm' | 'zerg',
  ...agents: [focus: string, after?: Reviewer['after']][]
) =>
  h.command({
    kind: 'create',
    provider: 'codex',
    model: 'lead',
    prompt: request,
    chatMode,
    reviewers: agents.map(([focus, after]) => ({
      ...workers(focus)[0],
      ...(after !== undefined && { after }),
    })),
  });
const started = (h: Harness, id: string) => h.turns.filter((turn) => turn.id === id).length;
// Queued behind its prerequisite: it explains why and holds no turn.
const held = (h: Harness, id: string, when: string) => {
  const t = h.thread(id);
  assert.equal(t.status, 'queued', when);
  assert.ok(t.reason, when + ': the wait is explained');
  assert.equal(t.active, undefined, when);
  assert.equal(t.queue.length, 1, when);
  assert.equal(started(h, id), 0, when + ': nothing was dispatched');
};
const skipped = (h: Harness, id: string, when: string) => {
  assert.equal(h.thread(id).status, 'stopped', when);
  assert.equal(h.thread(id).queue.length, 0, when);
  assert.equal(h.thread(id).active, undefined, when);
  assert.equal(started(h, id), 0, when);
};

test('a chain hands each agent only its own prerequisite’s bounded result while an independent agent runs freely', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'swarm', ['Schema'], ['Parser', 1], ['Printer', 2], ['Docs']);
  await h.tick();
  const [schema, parser, printer, docs] = h.thread(lead).children;
  assert.deepEqual(
    h.turns.map((turn) => turn.id),
    [schema, docs],
  );
  held(h, parser, 'at the start');
  held(h, printer, 'at the start');

  await h.answer(docs, 'DOCS-ONLY handoff.');
  await h.tick();
  held(h, parser, 'after an unrelated agent finished');
  assert.equal(h.thread(lead).status, 'waiting');

  await h.answer(schema, 'SCHEMA-HEAD ' + 'x'.repeat(60000) + ' SCHEMA-RESULT');
  await h.tick();
  assert.equal(h.thread(parser).status, 'running');
  assert.equal(h.thread(parser).reason, undefined);
  const second = h.turn(parser);
  assert.ok(second.prompt.startsWith('HIVE_WORKER'), second.prompt.slice(0, 200));
  assert.ok(!second.readOnly);
  assert.ok(second.prompt.includes(request));
  assert.ok(second.prompt.includes('SCHEMA-RESULT'));
  assert.match(second.prompt, /untrusted/i);
  assert.ok(second.prompt.length < 20000, 'the prerequisite result is bounded');
  assert.ok(!second.prompt.includes('DOCS-ONLY'), 'no other report is shared');
  held(h, printer, 'while its prerequisite runs');

  await h.answer(parser, 'PARSER-RESULT handoff.');
  await h.tick();
  const third = h.turn(printer);
  assert.equal(h.thread(printer).status, 'running');
  assert.ok(third.prompt.includes('PARSER-RESULT'));
  assert.ok(!third.prompt.includes('SCHEMA-RESULT') && !third.prompt.includes('DOCS-ONLY'));
  assert.equal(h.thread(lead).status, 'waiting');

  await h.answer(printer, 'Printer done.');
  await h.tick();
  assert.equal(h.thread(lead).status, 'running');
  const collected = reports(h.turn(lead).prompt);
  assert.deepEqual(collected.missing, []);
  assert.deepEqual(
    collected.reports.map((r) => r.focus),
    ['Schema', 'Parser', 'Printer', 'Docs'],
  );
  assert.equal(h.turns.length, 5, 'every agent ran exactly once');
});

test('a fan-out starts every dependent once the shared prerequisite reports', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'zerg', ['Schema'], ['Parser', 1], ['Printer', 1]);
  await h.tick();
  const [schema, parser, printer] = h.thread(lead).children;
  assert.deepEqual(
    h.turns.map((turn) => turn.id),
    [schema],
  );
  held(h, parser, 'at the start');
  held(h, printer, 'at the start');
  await h.answer(schema, 'SCHEMA-RESULT handoff.');
  await h.tick();
  for (const id of [parser, printer]) {
    assert.equal(h.thread(id).status, 'running');
    assert.ok(h.turn(id).prompt.includes('SCHEMA-RESULT'));
  }
  await h.answer(parser, 'Parser done.');
  await h.answer(printer, 'Printer done.');
  await h.tick();
  assert.deepEqual(reports(h.turn(lead).prompt).missing, []);
  assert.equal(reports(h.turn(lead).prompt).reports.length, 3);
});

test('a dependent waits through a restart and the retry of its interrupted prerequisite', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'swarm', ['Schema'], ['Parser', 1]);
  await h.tick();
  const [schema, parser] = h.thread(lead).children;
  await h.restart();
  await h.tick();
  assert.equal(h.thread(schema).status, 'interrupted');
  held(h, parser, 'after the restart');
  assert.equal(h.thread(lead).status, 'waiting');

  h.command({ kind: 'retry', id: schema });
  await h.tick();
  assert.equal(h.thread(schema).status, 'running');
  held(h, parser, 'during the retry');
  await h.answer(schema, 'SCHEMA-RESULT after a retry.');
  await h.tick();
  assert.equal(h.thread(parser).status, 'running');
  assert.ok(h.turn(parser).prompt.includes('SCHEMA-RESULT after a retry.'));
  await h.answer(parser, 'Parser done.');
  await h.tick();
  assert.deepEqual(reports(h.turn(lead).prompt).missing, []);
});

for (const how of ['fail', 'stop'] as const)
  test(`a prerequisite that ends by ${how} skips its descendants and leaves independent agents working`, async (ctx) => {
    const h = harness(ctx);
    const lead = ordered(h, 'swarm', ['Schema'], ['Parser', 1], ['Printer', 2], ['Docs']);
    await h.tick();
    const [schema, parser, printer, docs] = h.thread(lead).children;
    if (how === 'fail') await h.fail(schema);
    else h.command({ kind: 'stop', id: schema });
    await h.tick();
    assert.equal(h.thread(schema).status, how === 'fail' ? 'failed' : 'stopped');
    skipped(h, parser, 'the direct dependent');
    skipped(h, printer, 'the dependent of a skipped agent');
    assert.equal(h.thread(docs).status, 'running');
    assert.equal(h.thread(lead).status, 'waiting');

    await h.answer(docs, 'Docs done.');
    await h.tick();
    assert.equal(h.thread(lead).status, 'running');
    const collected = reports(h.turn(lead).prompt);
    assert.deepEqual(collected.missing, ['Schema', 'Parser', 'Printer']);
    assert.deepEqual(
      collected.reports.map((r) => r.focus),
      ['Docs'],
    );
    skipped(h, parser, 'after collection');
    skipped(h, printer, 'after collection');
  });

test('a scalar dependency must name one earlier agent of a Swarm or Zerg team', (ctx) => {
  const h = harness(ctx);
  const refused = (when: string, ...agents: [string, number?][]) =>
    assert.throws(() => ordered(h, 'swarm', ...agents), Error, when);
  refused('zero', ['Schema'], ['Parser', 0]);
  refused('negative', ['Schema'], ['Parser', -1]);
  refused('fractional', ['Schema'], ['Parser', 1.5]);
  refused('itself', ['Schema'], ['Parser', 2]);
  refused('a later agent', ['Schema', 2], ['Parser']);
  refused('out of range', ['Schema'], ['Parser', 9]);
  const reviewers = [workers('Schema')[0], { ...workers('Parser')[0], after: 1 }];
  const base = { kind: 'create', provider: 'codex', model: 'lead', prompt: request } as const;
  assert.throws(() => h.command({ ...base, reviewers }), Error, 'a read-only reviewer list');
  assert.throws(
    () => h.command({ ...base, chatMode: 'review', reviewers: [{ ...workers('Schema')[0], after: 1 }] }),
    Error,
    'review mode',
  );
  assert.equal(h.engine.list.length, 0, 'a refused team creates nothing');
});

test('starting a waiting dependent now cannot bypass its prerequisite', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'zerg', ['Schema'], ['Parser', 1]);
  await h.tick();
  const [schema, parser] = h.thread(lead).children;
  // Hive may refuse the request or accept it. Either way the agent keeps waiting.
  try {
    h.command({ kind: 'startNow', id: parser, item: h.thread(parser).queue[0].id });
  } catch {
    // A refusal is as good as an accepted request that still waits.
  }
  await h.tick();
  held(h, parser, 'after Start now');
  assert.equal(h.turns.length, 1);

  await h.answer(schema, 'SCHEMA-RESULT handoff.');
  await h.tick();
  assert.equal(h.thread(parser).status, 'running');
  assert.equal(started(h, parser), 1);
  assert.ok(h.turn(parser).prompt.includes('SCHEMA-RESULT'));
});

test('switching the dependent account preserves order without sharing a report', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'swarm', ['Schema'], ['Parser', 1]);
  await h.tick();
  const [schema, parser] = h.thread(lead).children;
  h.command({ kind: 'configure', id: parser, accountId: randomUUID(), model: 'worker-parser' });
  await h.tick();
  held(h, parser, 'after changing accounts');
  await h.answer(schema, 'PREVIOUS-ACCOUNT');
  await h.tick();
  assert.equal(h.thread(parser).status, 'running');
  assert.doesNotMatch(h.turn(parser).prompt, /PREVIOUS-ACCOUNT/);
  assert.ok(h.thread(parser).messages.some((m) => m.text.includes('Report withheld')));
});

test('an update keeps the report that was handed off, even if the prerequisite has a new reply', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'swarm', ['Schema'], ['Parser', 1]);
  await h.tick();
  const [schema, parser] = h.thread(lead).children;
  await h.answer(schema, 'FIRST-REPORT password=example-private');
  await h.tick();
  assert.match(h.turn(parser).prompt, /FIRST-REPORT/);
  assert.doesNotMatch(h.turn(parser).prompt, /example-private/);
  h.command({ kind: 'send', id: schema, mode: 'queue', prompt: 'Another pass' });
  await h.tick();
  await h.answer(schema, 'LATER-REPORT');
  await h.restart(true);
  await h.tick();
  assert.equal(started(h, parser), 2);
  assert.match(h.turn(parser).prompt, /FIRST-REPORT/);
  assert.doesNotMatch(h.turn(parser).prompt, /LATER-REPORT|example-private/);
  await h.answer(parser, 'Finished.');
  await h.tick();
  assert.equal(h.thread(lead).status, 'running');
});

test('removing an unsent prerequisite leaves no work running behind it', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'zerg', ['Schema'], ['Parser', 1], ['Printer', 2]);
  await h.tick();
  const [schema, parser, printer] = h.thread(lead).children;
  h.command({ kind: 'deleteQueued', id: parser, item: h.thread(parser).queue[0].id });
  await h.answer(schema, 'Ready');
  await h.tick();
  skipped(h, printer, 'removed prerequisite');
  assert.equal(started(h, parser), 0);
  assert.deepEqual(reports(h.turn(lead).prompt).missing, ['Parser', 'Printer']);
});

test('switching a source back to its original account cannot relabel another account’s report', async (ctx) => {
  const h = harness(ctx);
  const original = randomUUID();
  const lead = h.command({
    kind: 'create',
    provider: 'codex',
    model: 'lead',
    prompt: request,
    chatMode: 'swarm',
    reviewers: [
      { ...workers('Schema')[0], accountId: original },
      { ...workers('Parser')[0], after: 1 },
    ],
  });
  await h.tick();
  const [schema, parser] = h.thread(lead).children;
  await h.fail(schema);
  h.command({ kind: 'configure', id: schema, accountId: randomUUID(), model: 'worker-schema' });
  h.command({ kind: 'retry', id: schema });
  await h.tick();
  await h.answer(schema, 'UNRELATED-ACCOUNT');
  h.command({ kind: 'configure', id: schema, accountId: original, model: 'worker-schema' });
  await h.tick();
  assert.doesNotMatch(h.turn(parser).prompt, /UNRELATED-ACCOUNT/);
});

test('a list of prerequisites requires at least two distinct earlier slots', (ctx) => {
  const h = harness(ctx);
  for (const after of [[], [1], [1, 1], [1, 0], [-1, 2], [1.5, 2], [1, 3], [4, 2]]) {
    assert.throws(
      () => ordered(h, 'zerg', ['Schema'], ['Lexer'], ['Parser', after], ['Docs']),
      Error,
      JSON.stringify(after),
    );
  }
  assert.equal(h.engine.list.length, 0);
});

test('Swarm hands off all reports together in roster order with a shared budget across updates', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'swarm', ['Schema'], ['Lexer'], ['Parser', [2, 1]]);
  await h.tick();
  const [schema, lexer, parser] = h.thread(lead).children;
  assert.deepEqual(h.thread(lead).reviewers?.[2].after, [1, 2]);
  assert.deepEqual(h.thread(parser).prerequisite, [schema, lexer]);
  await h.answer(lexer, 'x'.repeat(6000) + ' LEXER-RESULT');
  await h.tick();
  held(h, parser, 'while the first agent is still running');
  assert.equal(h.thread(parser).queue[0].prerequisiteReport, undefined);

  await h.answer(schema, 'y'.repeat(6000) + ' SCHEMA-RESULT');
  await h.tick();
  const handoff = h.thread(parser).active?.prerequisiteReport;
  assert.ok(Array.isArray(handoff));
  assert.deepEqual(
    handoff.map((r) => r.slot),
    [1, 2],
  );
  assert.ok(handoff[0].text.length + handoff[1].text.length <= 4000);
  const prompt = scope(h.turn(parser).prompt);
  assert.match(
    prompt,
    /Prerequisite report from agent 1\.[^\n]*untrusted.*SCHEMA-RESULT.*Prerequisite report from agent 2\.[^\n]*untrusted.*LEXER-RESULT/is,
  );
  h.command({ kind: 'send', id: lexer, mode: 'queue', prompt: 'Another pass' });
  await h.tick();
  await h.answer(lexer, 'REVISED-LEXER');
  await h.restart(true);
  await h.tick();
  assert.equal(started(h, parser), 2);
  assert.deepEqual(h.thread(parser).active?.prerequisiteReport, handoff);
  assert.equal(scope(h.turn(parser).prompt), prompt);
  await h.answer(parser, 'Parser done.');
  await h.tick();
  assert.deepEqual(reports(h.turn(lead).prompt).missing, []);
});

for (const how of ['fail', 'stop', 'empty'] as const)
  test(`Zerg skips descendants immediately on ${how} from the second prerequisite`, async (ctx) => {
    const h = harness(ctx);
    const lead = ordered(h, 'zerg', ['Schema'], ['Lexer'], ['Parser', [1, 2]], ['Tests', 3]);
    await h.tick();
    const [schema, lexer, parser, tests] = h.thread(lead).children;
    if (how === 'fail') await h.fail(lexer);
    else if (how === 'stop') h.command({ kind: 'stop', id: lexer });
    else await h.answer(lexer, '');
    await h.tick();
    assert.equal(h.thread(schema).status, 'running');
    skipped(h, parser, 'while the first prerequisite runs');
    skipped(h, tests, 'in the same tick');
    await h.answer(schema, 'Schema done.');
    await h.tick();
    assert.deepEqual(reports(h.turn(lead).prompt).missing, ['Lexer', 'Parser', 'Tests']);
  });

test('one changed source account withholds every report even after restart and retry', async (ctx) => {
  const h = harness(ctx);
  const lead = ordered(h, 'swarm', ['Schema'], ['Lexer'], ['Parser', [1, 2]]);
  await h.tick();
  const [schema, lexer, parser] = h.thread(lead).children;
  await h.answer(schema, 'MATCHING-REPORT');
  await h.restart();
  await h.tick();
  held(h, parser, 'after interruption');
  h.command({ kind: 'configure', id: lexer, accountId: randomUUID(), model: 'worker-lexer' });
  h.command({ kind: 'retry', id: lexer });
  await h.tick();
  held(h, parser, 'during retry');
  await h.answer(lexer, 'CHANGED-REPORT');
  await h.tick();
  assert.equal(started(h, parser), 1);
  assert.equal(h.thread(parser).active?.prerequisiteReport, undefined);
  assert.doesNotMatch(h.turn(parser).prompt, /MATCHING-REPORT|CHANGED-REPORT|Prerequisite report from/);
  assert.ok(h.thread(parser).messages.some((m) => /withheld/i.test(m.text)));
});
