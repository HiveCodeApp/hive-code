import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { discoverModels } from '../packages/providers/src/models.ts';
import type { startProcess } from '../packages/providers/src/process.ts';

function fixture(responses: unknown[]) {
  const sent: unknown[] = [];
  let destroyed = 0;
  let directory = '';
  let config: string | undefined;
  let spawned!: () => void;
  const started = new Promise<void>((resolve) => {
    spawned = resolve;
  });
  const start: typeof startProcess = (name, _args, options) => {
    directory = options.cwd;
    config = options.env[name === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'];
    spawned();
    return {
      pid: undefined,
      exited: new Promise(() => {}),
      send(value) {
        sent.push(JSON.parse(JSON.stringify(value)));
        const response = responses.shift();
        if (response !== undefined) queueMicrotask(() => options.onLine(JSON.stringify(response)));
        return true;
      },
      endInput() {},
      stderrTail: () => 'sensitive diagnostics',
      async destroy() {
        destroyed++;
      },
    };
  };
  return {
    sent,
    started,
    start,
    get config() {
      return config;
    },
    cleaned() {
      assert.equal(destroyed, 1);
      assert.ok(directory);
      assert.equal(existsSync(directory), false);
    },
  };
}

test('Codex discovery follows cursors, maps model IDs, skips hidden and unsafe entries, and sends no prompt', async () => {
  const cli = fixture([
    { id: 1, result: {} },
    undefined,
    {
      id: 2,
      result: {
        data: [
          { id: 'internal', model: 'example-v2', displayName: 'Example', isDefault: true, extra: 'private' },
          { model: 'internal', hidden: true },
          { model: '--flag' },
          { model: 'unsafe', displayName: 'line\nbreak' },
          { model: 'spoof', displayName: 'spoof\u202e' },
        ],
        nextCursor: 'next',
      },
    },
    { id: 3, result: { data: [{ model: 'example-v2' }, { model: 'example-mini' }], nextCursor: null } },
  ]);
  const home = join(tmpdir(), 'example-codex-home');
  const models = await discoverModels('codex', { CODEX_HOME: home }, new AbortController().signal, cli.start);
  assert.equal(cli.config, home);
  assert.deepEqual(models, [
    { id: 'example-v2', name: 'Example', recommended: true },
    { id: 'example-mini', name: 'example-mini', recommended: false },
  ]);
  assert.deepEqual(
    cli.sent.map((m) => (m as { method: string }).method),
    ['initialize', 'initialized', 'model/list', 'model/list'],
  );
  assert.deepEqual(cli.sent[3], {
    id: 3,
    method: 'model/list',
    params: { cursor: 'next', limit: 100, includeHidden: false },
  });
  cli.cleaned();
});

test('Claude discovery returns the default and aliases without leaking initialization data', async () => {
  const cli = fixture([
    {
      type: 'control_response',
      response: {
        request_id: 'hive-init',
        subtype: 'success',
        response: {
          account: 'private',
          models: [
            { value: 'default', displayName: 'Recommended' },
            { value: 'opus', displayName: 'Opus' },
          ],
        },
      },
    },
  ]);
  const home = join(tmpdir(), 'example-claude-home');
  const models = await discoverModels(
    'claude',
    { CLAUDE_CONFIG_DIR: home },
    new AbortController().signal,
    cli.start,
  );
  assert.equal(cli.config, home);
  assert.deepEqual(models, [
    { id: '', name: 'Recommended', recommended: true },
    { id: 'opus', name: 'Opus', recommended: false },
  ]);
  assert.deepEqual(cli.sent, [
    { type: 'control_request', request_id: 'hive-init', request: { subtype: 'initialize', hooks: null } },
  ]);
  cli.cleaned();
});

test('Claude discovery names the model its default runs and drops the default row', async () => {
  const list = async (models: unknown[]) => {
    const cli = fixture([
      {
        type: 'control_response',
        response: { request_id: 'hive-init', subtype: 'success', response: { models } },
      },
    ]);
    const home = join(tmpdir(), 'example-claude-home');
    const found = await discoverModels(
      'claude',
      { CLAUDE_CONFIG_DIR: home },
      new AbortController().signal,
      cli.start,
    );
    cli.cleaned();
    return found;
  };
  assert.deepEqual(
    await list([
      { value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.5 · For complex work' },
      { value: 'claude-opus-5', displayName: 'Opus 5', description: 'For complex work' },
      { value: 'opus', displayName: 'Opus 5.5', description: 'For complex work' },
      { value: 'fable', displayName: 'Fable 5.2', description: 'For your toughest challenges' },
    ]),
    [
      { id: 'claude-opus-5', name: 'Opus 5', recommended: false },
      { id: 'opus', name: 'Opus 5.5', recommended: true },
      { id: 'fable', name: 'Fable 5.2', recommended: false },
    ],
  );
  // "Opus 5" is not the model in "Opus 5.5", and a default that names no listed model stays.
  assert.deepEqual(
    await list([
      { value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.5 · For complex work' },
      { value: 'claude-opus-5', displayName: 'Opus 5' },
    ]),
    [
      { id: '', name: 'Default (recommended)', recommended: true },
      { id: 'claude-opus-5', name: 'Opus 5', recommended: false },
    ],
  );
});

test('discovery rejects repeated cursors and hides provider error details', async () => {
  for (const last of [
    { id: 3, result: { data: [], nextCursor: 'same' } },
    { id: 3, error: { message: 'private' } },
  ]) {
    const cli = fixture([
      { id: 1, result: {} },
      undefined,
      { id: 2, result: { data: [], nextCursor: 'same' } },
      last,
    ]);
    await assert.rejects(
      discoverModels(
        'codex',
        { CODEX_HOME: join(tmpdir(), 'test-codex-home') },
        new AbortController().signal,
        cli.start,
      ),
      { message: 'Could not load models from the CLI.' },
    );
    cli.cleaned();
  }
});

test('discovery cancels before or during initialization and cleans up the disposable workspace', async () => {
  const cli = fixture([]);
  const ctl = new AbortController();
  const result = discoverModels(
    'codex',
    { CODEX_HOME: join(tmpdir(), 'test-codex-home') },
    ctl.signal,
    cli.start,
  );
  await cli.started;
  ctl.abort();
  await assert.rejects(result, { name: 'AbortError' });
  cli.cleaned();
  await assert.rejects(
    discoverModels('codex', { CODEX_HOME: join(tmpdir(), 'test-codex-home') }, ctl.signal, cli.start),
    { name: 'AbortError' },
  );
  assert.equal(cli.sent.length, 1);
  cli.cleaned();
});
