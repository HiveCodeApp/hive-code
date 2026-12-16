import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Engine } from '../packages/core/src/engine.ts';
import { redact } from '../packages/core/src/redact.ts';
import type { Adapter } from '../packages/core/src/demo.ts';
import type { Command } from '../packages/contracts/src/index.ts';

const value = () => randomUUID().replaceAll('-', '');
const field = 'password';
const privatePart = 'PRIVATE' + ' KEY-----';
const begin = '-----BEGIN RSA ' + privatePart;
const end = '-----END RSA ' + privatePart;

test('mask copied credentials without hiding the rest of the command or changing safe text', () => {
  const example = value();
  for (const [input, masked] of [
    ['OPENAI_API_KEY=' + example + ' cmd && echo done', 'OPENAI_API_KEY=[redacted] cmd && echo done'],
    [
      '{"password": "' + example + ' \\"words\\" here", "path":"src"}',
      '{"password": "[redacted]", "path":"src"}',
    ],
    ["secret='" + example + " spaces';pwd", "secret='[redacted]';pwd"],
    ['git push ?access_token=' + example + '&branch=main', 'git push ?access_token=[redacted]&branch=main'],
    ['command --password=' + example + '||echo fail', 'command --password=[redacted]||echo fail'],
    ['Bearer ' + example + ' ; echo done', 'Bearer [redacted] ; echo done'],
    [
      'header "Authorization: Bearer ' + example + '" --other',
      'header "Authorization: Bearer [redacted]" --other',
    ],
    ['jwt eyJ' + example + '.' + example + '.' + example + '!', 'jwt [redacted]!'],
    ['start\n' + begin + '\n' + example + '\n' + end + '\nend', 'start\n[redacted]\nend'],
    ['work on token counts and a public key', 'work on token counts and a public key'],
    ['if (token === expected) return true;', 'if (token === expected) return true;'],
    ['token => next(token)', 'token => next(token)'],
    ['Search for `' + begin + '`\nThen run tests', 'Search for `' + begin + '`\nThen run tests'],
    ['postgres://user:' + example + '@example.invalid/db', 'postgres://[redacted]@example.invalid/db'],
    ['AWS_SECRET_ACCESS_KEY=' + example, 'AWS_SECRET_ACCESS_KEY=[redacted]'],
    ['password:\n  ' + example + '\nend', 'password:\n  [redacted]\nend'],
    ['run task-manager --filter sdk', 'run task-manager --filter sdk'],
  ]) {
    assert.equal(redact(input), masked);
    assert.equal(redact(masked), masked);
  }
});

function fixture(ctx: { after(cb: () => Promise<void>): void }, run: Adapter) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-display-'));
  const options = {
    db: join(cwd, 'state.db'),
    cwd,
    run,
    available: ['codex' as const, 'claude' as const],
    blocked: () => null,
    autoTitles: () => false,
  };
  let e = new Engine(options);
  ctx.after(async () => {
    await e.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  return {
    get engine() {
      return e;
    },
    command(c: Command) {
      return e.command(randomUUID(), c);
    },
    async restart(change?: (database: string) => void) {
      await e.close();
      change?.(options.db);
      e = new Engine(options);
    },
  };
}

async function until(ok: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (ok()) return;
    await sleep(5);
  }
  assert.fail('Timed out');
}

test('streamed secrets stay masked before debounce, in approvals, on late updates and on reopen', async (ctx) => {
  const sample = value();
  const piece = sample.slice(0, 7);
  let decision: boolean | undefined;
  const fragments: string[] = [];
  const h = fixture(ctx, async ({ emit, approve }) => {
    const push = (text: string) => {
      emit({ type: 'text', text });
      fragments.push(h.engine.list[0].messages.filter((m) => m.role === 'assistant').at(-1)?.text ?? '');
    };
    push('Connect using postgres://example:' + piece);
    push(sample.slice(7) + '@example.invalid/db\n');
    push('Answer\n' + 'gh' + 'p_' + piece);
    emit({ type: 'status', text: 'waiting', agent: { id: 'a', role: 'assistant', item: 'r' } });
    push(sample.slice(7) + '\nauthori');
    push('zation: Bea');
    push('rer ' + sample);
    push('\n{"pass');
    push('word":"' + piece);
    push(sample.slice(7) + ' end"}\n' + begin.slice(0, -4));
    push(begin.slice(-4) + '\n' + sample + '\n');
    push(end + '\nreport is complete');
    emit({ type: 'status', text: 'tool ' + field + '=' + sample, commandId: 'abc' });
    emit({
      type: 'status',
      text: '{"token":"' + sample + '"}',
      agent: { id: 'a', role: 'assistant', item: 'r' },
    });
    decision = await approve('Run ' + field + '="' + sample + ' in quotes" && show next?');
    emit({ type: 'text', text: 'Another ordinary line', newBlock: true });
  });
  const id = h.command({
    kind: 'create',
    provider: 'codex',
    prompt: 'describe this',
    accountId: randomUUID(),
  });
  h.engine.tick();
  const row = h.engine.list[0];
  await until(() => !!row.approval);
  await sleep(130);
  assert.ok(fragments.length >= 8);
  assert.ok(!fragments.some((f) => f.includes(piece)));
  assert.ok(!JSON.stringify(h.engine.snapshotThreads(0)).includes(piece));
  assert.ok(row.approval!.text.endsWith('&& show next?'));
  h.command({ kind: 'decide', id, approval: row.approval!.id, accept: false });
  await until(() => row.status === 'idle');
  assert.equal(decision, false);
  await h.restart();
  const history = h.engine.list[0].messages;
  assert.ok(!JSON.stringify(history).includes(piece));
  assert.ok(history.some((m) => m.text.endsWith('report is complete')));
  assert.ok(history.some((m) => m.text === 'Another ordinary line'));
});

test('a decision, a steer and a command cannot split a secret into an unmasked reply', async (ctx) => {
  const privateText = value();
  const h = fixture(ctx, async ({ emit, approve, onSteer }) => {
    onSteer(async () => {});
    emit({ type: 'text', text: 'password=first' });
    await approve('Simulated tool');
    emit({ type: 'text', text: privateText + '\npassword:\n' });
    emit({ type: 'status', text: 'A command finished' });
    emit({ type: 'text', text: '  ' + privateText + '\n' + begin + '\n' });
    emit({ type: 'status', text: 'Progress' });
    emit({ type: 'text', text: '\n\n' + privateText + '\n' + end + '\nSafe line', newBlock: true });
    emit({ type: 'text', text: '\n\nSummary', newBlock: true });
  });
  const id = h.command({ kind: 'create', provider: 'codex', accountId: randomUUID(), prompt: 'verify' });
  h.engine.tick();
  const t = h.engine.list[0];
  await until(() => !!t.approval);
  h.command({ kind: 'send', mode: 'steer', id, prompt: 'new direction' });
  h.command({ kind: 'decide', id, approval: t.approval!.id, accept: true });
  await until(() => t.status === 'idle');
  await h.restart();
  const history = h.engine.list[0].messages;
  assert.ok(!JSON.stringify(history).includes(privateText));
  assert.ok(history.some((m) => m.text.includes('Safe line')));
  assert.equal(history.findLast((m) => m.role === 'assistant')?.text, 'Summary');
});

test('private assignments are refused and older labels and internal reports do not surface in snapshots', async (ctx) => {
  const h = fixture(ctx, async () => {});
  const secret = 'password=' + value();
  const accountId = randomUUID();
  const input = {
    kind: 'create',
    provider: 'codex',
    accountId,
    prompt: 'exercise',
    chatMode: 'swarm',
    reviewers: [{ provider: 'codex', accountId, focus: secret }],
  } as const;
  assert.throws(() => h.command({ ...input, reviewers: [...input.reviewers] }), /credentials/);
  h.command({ ...input, reviewers: [{ ...input.reviewers[0], focus: 'Check documentation' }] });
  const t = h.engine.list[0];
  t.reviewers![0].focus = secret;
  t.focus = secret;
  t.queue[0].teamReports = secret;
  t.queue[0].prerequisiteReport = { slot: 1, text: secret };
  for (const include of [undefined, new Set<string>()]) {
    const visible = h.engine.snapshotThreads(undefined, include);
    assert.ok(!JSON.stringify(visible).includes(secret));
    assert.equal(visible[0].queue[0].teamReports, '');
    assert.equal(visible[0].queue[0].prerequisiteReport, undefined);
  }
  assert.equal(t.reviewers![0].focus, secret);
  assert.equal(t.queue[0].teamReports, secret);
});

test('editing another agent never writes a masked legacy assignment back to the team', async (ctx) => {
  const h = fixture(ctx, async () => {});
  const reviewer = { provider: 'codex' as const, accountId: randomUUID() };
  const id = h.command({
    kind: 'create',
    ...reviewer,
    prompt: 'Check the project',
    chatMode: 'swarm',
    reviewers: [
      { ...reviewer, focus: 'Check UI' },
      { ...reviewer, focus: 'Check documentation' },
    ],
  });
  h.command({ kind: 'stop', id });
  const t = h.engine.list[0];
  const original = 'Review Bearer ' + value();
  t.reviewers![0].focus = original; // Saved before assignment filtering.
  const projected = h.engine.snapshotThreads()[0].reviewers![0].focus;
  assert.equal(projected, 'Review Bearer [redacted]');
  const changeTeam = (focus: string) =>
    h.command({
      kind: 'send',
      id,
      mode: 'queue',
      chatMode: 'swarm',
      delegate: true,
      prompt: 'Repeat the review',
      reviewers: [
        { ...reviewer, focus: 'Check code instead' },
        { provider: 'claude', accountId: randomUUID(), focus },
      ],
    });
  for (const focus of [projected, projected + ' again']) {
    assert.throws(() => changeTeam(focus), /hidden assignment/);
    assert.equal(t.reviewers![0].focus, original);
    assert.equal(t.delegate, undefined);
    assert.equal(t.queue.length, 0);
  }
  changeTeam('Review the UI');
  assert.equal(t.reviewers![1].focus, 'Review the UI');
  assert.equal(t.delegate, true);
});

test('older transcripts are masked on display without rewriting existing records', async (ctx) => {
  const sample = value();
  const h = fixture(ctx, async ({ emit }) => emit({ type: 'text', text: 'ok' }));
  const id = h.command({ kind: 'create', provider: 'codex', accountId: randomUUID(), prompt: 'verify' });
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  await h.restart((file) => {
    const db = new DatabaseSync(file);
    try {
      const saved = JSON.parse(String(db.prepare('SELECT data FROM threads WHERE id=?').get(id)!.data));
      saved.messages.at(-1).text = JSON.stringify({ secret: sample });
      saved.title = 'password=' + sample;
      db.prepare('UPDATE threads SET data=? WHERE id=?').run(JSON.stringify(saved), id);
    } finally {
      db.close();
    }
  });
  assert.ok(h.engine.list[0].messages.at(-1)!.text.includes(sample));
  assert.ok(!JSON.stringify(h.engine.snapshotThreads()).includes(sample));
  assert.ok(!JSON.stringify(h.engine.snapshotThreads(undefined, new Set())).includes(sample));
  assert.ok(h.engine.list[0].messages.at(-1)!.text.includes(sample));
});

test('owner snapshots mask raw queued, active and retry work without changing requests', async (ctx) => {
  const sample = value();
  const prompt = 'Test ' + field + '="' + sample + ' extra"';
  const seen: string[] = [];
  const h = fixture(ctx, async ({ prompt, emit }) => {
    seen.push(prompt);
    emit({ type: 'text', text: 'failed with ' + field + '=' + sample });
    throw Error('operation refused');
  });
  const id = h.command({ kind: 'create', provider: 'codex', accountId: randomUUID(), prompt });
  const verify = () => {
    for (const snapshot of [
      h.engine.snapshotThreads(),
      h.engine.snapshotThreads(h.engine.revision, new Set()),
    ])
      assert.ok(!JSON.stringify(snapshot).includes(sample));
  };
  verify();
  h.engine.tick();
  verify();
  await until(() => h.engine.list[0].status === 'failed');
  verify();
  await h.restart();
  h.command({ kind: 'retry', id });
  verify();
  h.engine.tick();
  await until(() => seen.length === 2);
  assert.ok(seen.every((p) => p.endsWith(prompt)));
  verify();
});
