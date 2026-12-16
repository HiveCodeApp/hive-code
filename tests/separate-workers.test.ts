import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { workspaceService } from '../apps/server/src/workspace-service.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

function git(cwd: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync(
    'git',
    ['-c', 'user.name=Hive', '-c', 'user.email=pilot@example.invalid', '-c', 'core.autocrlf=false', ...args],
    {
      cwd,
      windowsHide: true,
      timeout: 10000,
      encoding: 'utf8',
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
    },
  ).trim();
}

async function until(description: string, ready: () => boolean) {
  const deadline = performance.now() + 15000;
  while (!ready()) {
    if (performance.now() > deadline) assert.fail('Timed out waiting for ' + description);
    await delay(10);
  }
}

for (const { chatMode, delegate, overlap } of [
  { chatMode: 'swarm', delegate: false, overlap: false },
  { chatMode: 'zerg', delegate: true, overlap: true },
] as const) {
  test(`${chatMode} keeps concurrent edits separate through synthesis and review`, async (t) => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-workers-')));
    const state = join(dir, 'state');
    const project = join(dir, 'project');
    let close = async () => {};
    t.after(async () => {
      try {
        await close();
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      }
    });
    mkdirSync(state, { mode: 0o700 });
    mkdirSync(project);
    git(project, 'init', '-q', '-b', 'main');
    for (const file of ['feature.txt', 'notes.txt']) writeFileSync(join(project, file), 'initial\n');
    git(project, 'add', '.');
    git(project, 'commit', '-qm', 'baseline');
    const base = git(project, 'rev-parse', 'HEAD');
    const checkProject = () => {
      assert.equal(git(project, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
      assert.equal(git(project, 'rev-parse', 'HEAD'), base);
      assert.equal(git(project, 'status', '--porcelain'), '');
    };

    const files = ['feature.txt', overlap ? 'feature.txt' : 'notes.txt'];
    const reviewers = [
      { provider: 'codex', model: 'writer', focus: 'Implement the feature' },
      { provider: 'claude', model: 'editor', focus: 'Document the feature' },
    ] as const;
    const calls: AdapterInput[] = [];
    const leadCalls = () => calls.filter((input) => input.model === 'lead');
    function start() {
      const engine: Engine = new Engine({
        db: join(state, 'project.sqlite'),
        cwd: project,
        available: ['codex', 'claude'],
        autoTitles: () => false,
        parallelShared: () => false,
        blocked: () => null,
        workspace: (id, signal, fromLead) => service.acquire(id, signal, fromLead),
        run: async (input) => {
          calls.push(input);
          const { model, cwd, prompt, emit, approve } = input;
          if (model === 'lead') {
            const marker = /HIVE_DELEGATE [a-f0-9-]{36} /.exec(prompt);
            const text = marker
              ? marker[0] + JSON.stringify(reviewers.map(({ focus }, i) => ({ slot: i + 1, brief: focus })))
              : 'Both drafts are available for review.';
            input.onFinalText?.(text);
            emit({ type: 'text', text });
            return;
          }
          const index = reviewers.findIndex((worker) => worker.model === model);
          writeFileSync(join(cwd, files[index]), model + '\n');
          if (await approve('Finish this draft?')) emit({ type: 'text', text: model + ' draft ready' });
        },
      });
      const service = workspaceService(state, project, engine);
      close = async () => {
        await engine.close();
        await service.close();
      };
      return { engine, service };
    }
    let { engine, service } = start();
    const thread = (id: string) => engine.list.find((item) => item.id === id)!;
    const lead = engine.command(randomUUID(), {
      kind: 'create',
      provider: 'claude',
      model: 'lead',
      chatMode,
      isolated: true,
      separateWorkers: true,
      delegate,
      prompt: 'Implement and document a feature.',
      reviewers: [...reviewers],
    });
    engine.tick();
    if (delegate) {
      await until('delegation', () => thread(lead).status === 'waiting');
      engine.tick();
    }
    const ids = thread(lead).children;
    assert.equal(ids.length, 2);
    await until('two concurrent edits', () => ids.every((id) => !!thread(id).approval));
    const paths = ids.map((id) => service.view(id)!.path);
    assert.equal(new Set([...paths, project]).size, 3);
    const checkDrafts = () => {
      for (const [i, id] of ids.entries()) {
        assert.deepEqual(service.view(id), { path: paths[i], base });
        assert.equal(readFileSync(join(paths[i], files[i]), 'utf8'), reviewers[i].model + '\n');
        assert.equal(git(paths[i], 'diff', '--name-only'), files[i]);
      }
    };
    checkDrafts();
    checkProject();
    for (const [i, id] of ids.entries()) {
      const call = calls.find((input) => input.model === reviewers[i].model)!;
      assert.equal(call.cwd, paths[i]);
      assert.equal(call.provider, reviewers[i].provider);
      assert.ok(!call.readOnly);
      assert.doesNotMatch(call.prompt, /You share a checkout/);
      assert.throws(() => engine.retireWorkspace(id));
    }
    assert.throws(() => engine.retireWorkspace(lead));
    const preview = () => service.integration({ kind: 'preview', ids }, 'pilot');
    await assert.rejects(preview(), /unavailable/);

    for (const id of ids) {
      engine.tick();
      assert.equal(thread(lead).status, 'waiting');
      assert.equal(leadCalls().length, delegate ? 1 : 0);
      engine.command(randomUUID(), {
        kind: 'decide',
        id,
        approval: thread(id).approval!.id,
        accept: true,
      });
      await until('worker report', () => thread(id).status === 'idle');
    }

    // Restart between the last report and collection. The same owned checkouts
    // must remain available to the review service without rerunning any edits.
    await close();
    ({ engine, service } = start());
    for (const id of [lead, ...ids]) assert.equal(thread(id).separateWorkers, true);
    engine.tick();
    await until('synthesis', () => thread(lead).status === 'idle');
    assert.equal(calls.length, delegate ? 4 : 3);
    const synthesis = leadCalls().at(-1)!;
    assert.equal(synthesis.readOnly, true);
    assert.deepEqual(service.view(lead), { path: synthesis.cwd, base });
    assert.ok(![project, ...paths].includes(synthesis.cwd));
    if (delegate) assert.equal(leadCalls()[0].cwd, synthesis.cwd);
    assert.equal(git(synthesis.cwd, 'status', '--porcelain'), '');
    assert.match(synthesis.prompt, /writer draft ready/);
    assert.match(synthesis.prompt, /editor draft ready/);
    assert.doesNotMatch(synthesis.prompt, /Inspect the shared checkout/);

    const comparison = await service.compare(ids[0]);
    const peer = comparison.comparisons.find((entry) => entry.id === ids[1])!;
    assert.equal(peer.unavailable, false);
    assert.deepEqual(peer.paths, overlap ? ['feature.txt'] : []);
    const review = await preview();
    assert.ok('conflicts' in review);
    assert.deepEqual(review.conflicts, peer.paths);
    const create = (token: string) => service.integration({ kind: 'create', token }, 'pilot');
    if (overlap) {
      assert.equal(review.token, undefined);
      await assert.rejects(create(randomUUID()), /Preview expired/);
      assert.equal(git(project, 'branch', '--list', 'hive/review-*'), '');
    } else {
      assert.ok(review.token);
      const result = await create(review.token);
      assert.ok('branch' in result);
      for (const [i, file] of files.entries()) {
        assert.equal(git(project, 'show', result.branch + ':' + file), reviewers[i].model);
      }
    }
    checkDrafts();
    checkProject();
  });
}
