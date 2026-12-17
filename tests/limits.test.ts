import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Profiles } from '../apps/server/src/profiles.ts';
import { readClaudeLimits, readCodexLimits } from '../packages/providers/src/limits.ts';
import type { startProcess } from '../packages/providers/src/process.ts';

const email = 'work@example.invalid';
const home = { CODEX_HOME: join(tmpdir(), 'hive-fake-account') };
const claudeHome = { CLAUDE_CONFIG_DIR: home.CODEX_HOME };
const chatgpt = { type: 'chatgpt', email: email.toUpperCase(), planType: 'team' };
const limits = {
  rateLimits: {
    primary: { usedPercent: 38, windowDurationMins: 300, resetsAt: 1_900_000_000 },
    credits: { balance: 'private' },
  },
};
function cli(account: unknown = chatgpt, result: unknown = limits, expected: 'codex' | 'claude' = 'codex') {
  const sent: unknown[] = [];
  let directory = '';
  let profile: string | undefined;
  let closed = 0;
  let launched!: () => void;
  const started = new Promise<void>((resolve) => {
    launched = resolve;
  });
  const start: typeof startProcess = (provider, args, input) => {
    assert.equal(provider, expected);
    if (provider === 'codex') assert.deepEqual(args, ['app-server']);
    else {
      assert.ok(args.includes('--no-session-persistence'));
      assert.ok(args.includes('--strict-mcp-config'));
      assert.equal(args[args.indexOf('--tools') + 1], '');
    }
    directory = input.cwd;
    profile = provider === 'codex' ? input.env.CODEX_HOME : input.env.CLAUDE_CONFIG_DIR;
    launched();
    return {
      pid: undefined,
      exited: new Promise(() => {}),
      send(message) {
        sent.push(message);
        if (provider === 'claude') {
          const { request_id } = message as { request_id: string };
          const response = request_id === 'hive-init' ? { account } : result;
          const reply = { type: 'control_response', response: { request_id, subtype: 'success', response } };
          queueMicrotask(() => input.onLine(JSON.stringify(reply)));
          return true;
        }
        const id = (message as { id?: number }).id;
        if (id) {
          const reply = id === 1 ? {} : id === 2 ? { account } : result;
          queueMicrotask(() => input.onLine(JSON.stringify({ id, result: reply })));
        }
        return true;
      },
      endInput() {},
      stderrTail: () => 'private error',
      async destroy() {
        closed++;
      },
    };
  };
  return {
    sent,
    start,
    started,
    cleaned() {
      assert.equal(closed, 1);
      assert.equal(profile, home.CODEX_HOME);
      assert.ok(directory);
      assert.notEqual(directory, profile);
      assert.ok(!existsSync(directory));
    },
  };
}

test('Codex limits checks the identity in the isolated process and never opens a turn', async () => {
  const mock = cli();
  const windows = await readCodexLimits(home, email, new AbortController().signal, mock.start);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].usedPercent, 38);
  assert.equal(windows[0].resetsAt, 1_900_000_000_000);
  assert.doesNotMatch(JSON.stringify(windows), /private|example.invalid/i);
  assert.deepEqual(mock.sent.slice(1), [
    { method: 'initialized' },
    { id: 2, method: 'account/read', params: { refreshToken: false } },
    { id: 3, method: 'account/rateLimits/read' },
  ]);
  mock.cleaned();
});

test('Codex limits refuses mismatched and unsupported accounts before requesting quotas', async () => {
  for (const identity of [
    { ...chatgpt, email: 'other@example.invalid' },
    { ...chatgpt, type: 'apiKey' },
    null,
  ]) {
    const mock = cli(identity);
    await assert.rejects(readCodexLimits(home, email, new AbortController().signal, mock.start), {
      kind: 'protocol',
    });
    assert.equal(mock.sent.length, 3);
    mock.cleaned();
  }
});

test('Codex limits rejects unknown data, handles abort and releases its process', async () => {
  const malformed = cli(chatgpt, { rateLimits: { unknown: 'private' } });
  await assert.rejects(readCodexLimits(home, email, new AbortController().signal, malformed.start), {
    message: 'Could not read ChatGPT limits.',
  });
  malformed.cleaned();
  const controller = new AbortController();
  const mock = cli();
  const inFlight = readCodexLimits(home, email, controller.signal, mock.start);
  await mock.started;
  controller.abort();
  await assert.rejects(inFlight, { name: 'AbortError' });
  mock.cleaned();
  await assert.rejects(readCodexLimits(home, email, controller.signal, mock.start), { name: 'AbortError' });
  await assert.rejects(readCodexLimits({}, email, new AbortController().signal, mock.start));
  assert.equal(mock.sent.length, 1);
});

test('Claude refresh checks the identity, skips transcripts and only returns quota windows', async () => {
  const mock = cli(
    { email: email.toUpperCase(), apiProvider: 'firstParty' },
    {
      session: { cost: 'private' },
      rate_limits: {
        five_hour: { utilization: 1, utilization_precise: 0.8, resets_at: '2030-03-17T17:46:40Z' },
        seven_day: { utilization: 100, utilization_precise: 99.9 },
        seven_day_sonnet: { utilization: 0 },
        model_scoped: [
          { display_name: 'Fable', utilization: 28 },
          { display_name: 'private', utilization: 19 },
          { display_name: 'Opus', utilization: 110 },
        ],
        extra_usage: { used_credits: 125 },
      },
    },
    'claude',
  );
  const windows = await readClaudeLimits(claudeHome, email, new AbortController().signal, mock.start);
  assert.deepEqual(windows, [
    { label: '5h', usedPercent: 0.8, resetsAt: Date.parse('2030-03-17T17:46:40Z') },
    { label: '7d', usedPercent: 100 },
    { label: '7d Sonnet', usedPercent: 0 },
    { label: '7d Fable', usedPercent: 28 },
  ]);
  assert.deepEqual(mock.sent, [
    { type: 'control_request', request_id: 'hive-init', request: { subtype: 'initialize', hooks: null } },
    {
      type: 'control_request',
      request_id: 'hive-usage',
      request: { subtype: 'get_usage', skip_behaviors: true },
    },
  ]);
  mock.cleaned();
});

test('Claude refresh accepts structured weekly and session rows without duplicating named windows', async () => {
  const mock = cli(
    { email },
    {
      rate_limits: {
        limits: [
          { kind: 'session', percent: 23 },
          { kind: 'weekly_all', percent: 15 },
          { kind: 'weekly_scoped', scope: { model: { display_name: 'Opus' } }, percent: 42 },
        ],
        seven_day: { utilization: 15, utilization_precise: 15.3 },
      },
    },
    'claude',
  );
  assert.deepEqual(await readClaudeLimits(claudeHome, email, new AbortController().signal, mock.start), [
    { label: '5h', usedPercent: 23 },
    { label: '7d', usedPercent: 15.3 },
    { label: '7d Opus', usedPercent: 42 },
  ]);
  mock.cleaned();
});

test('Claude rejects unavailable limits, mismatched profiles and other backends', async () => {
  for (const account of [
    null,
    { email: 'other@example.invalid' },
    { email, apiProvider: 'bedrock' },
    { email },
  ]) {
    const mock = cli(account, { rate_limits: null }, 'claude');
    await assert.rejects(readClaudeLimits(claudeHome, email, new AbortController().signal, mock.start), {
      message: 'Could not read Claude limits.',
    });
    assert.equal(mock.sent.length, account?.email === email && !account.apiProvider ? 2 : 1);
    mock.cleaned();
  }
});

test('pending Hive accounts cannot request a limit refresh', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hive-limits-test-'));
  const profiles = new Profiles(root, ['codex', 'claude'], () => {}, new AbortController().signal, undefined);
  try {
    for (const provider of ['codex', 'claude']) {
      const id = await profiles.request({ kind: 'add', provider, label: 'Pending' }, () => false);
      await assert.rejects(
        profiles.request({ kind: 'limits', id }, () => false),
        /No verified account connected/,
      );
    }
  } finally {
    profiles.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('the accounts service reads plan limits on start and keeps them for every window', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-limits-poll-'));
  const abort = new AbortController();
  const read: string[] = [];
  let notices = 0;
  const reader = (provider: string) => async (_env: NodeJS.ProcessEnv, expected: string) => {
    read.push(provider + ' ' + expected);
    return [{ label: '5h', usedPercent: provider === 'claude' ? 12 : 40, resetsAt: 4_000_000_000_000 }];
  };
  const profiles = new Profiles(root, ['codex', 'claude'], () => notices++, abort.signal, undefined, {
    inspect: async () => ({ email: 'owner@example.invalid', plan: 'Max' }),
    models: async () => [],
    effort: async () => undefined,
    limits: {
      claude: reader('claude') as typeof readClaudeLimits,
      codex: reader('codex') as typeof readCodexLimits,
    },
  });
  ctx.after(() => {
    abort.abort();
    profiles.close();
    rmSync(root, { recursive: true, force: true });
  });
  const request = (body: unknown) => profiles.request(body, () => false);
  const ids: Record<string, string> = {};
  for (const provider of ['claude', 'codex']) {
    const id = await request({ kind: 'add', provider, label: provider });
    await request({ kind: 'verify', id });
    await request({ kind: 'confirm', id });
    ids[provider] = id as string;
  }
  // A pending profile is never asked.
  await request({ kind: 'add', provider: 'claude', label: 'Pending' });
  assert.deepEqual(profiles.usageLimits(), {});

  notices = 0;
  await profiles.start();
  await new Promise((resolve) => setImmediate(resolve));
  await profiles.pollLimits();
  assert.deepEqual(read.sort(), [
    'claude owner@example.invalid',
    'claude owner@example.invalid',
    'codex owner@example.invalid',
    'codex owner@example.invalid',
  ]);
  assert.ok(notices >= 2);
  const saved = profiles.usageLimits();
  assert.equal(saved[ids.claude][0].usedPercent, 12);
  assert.equal(saved[ids.codex][0].usedPercent, 40);
  assert.ok(saved[ids.claude][0].updatedAt > 0);

  // A removed profile drops out of the shared readings.
  await request({ kind: 'remove', id: ids.codex });
  assert.deepEqual(Object.keys(profiles.usageLimits()), [ids.claude]);

  // A newly connected account is read as soon as it connects, not at the next poll.
  read.length = 0;
  const added = (await request({ kind: 'add', provider: 'codex', label: 'Second' })) as string;
  await request({ kind: 'verify', id: added });
  assert.deepEqual(read, []);
  await request({ kind: 'confirm', id: added });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(read, ['codex owner@example.invalid']);
  assert.equal(profiles.usageLimits()[added][0].usedPercent, 40);
  // Other account changes do not read an already connected account again.
  await request({ kind: 'rename', id: added, label: 'Renamed' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(read.length, 1);
});
