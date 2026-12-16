import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts, identity, unconfirmedConsole } from '../packages/providers/src/accounts.ts';
import { profileEnv } from '../packages/providers/src/process.ts';

function isolated(ctx: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hive user's accounts-")));
  const identities = new Map<string, string>();
  const open = () =>
    new Accounts(root, ['claude', 'codex'], async (provider, path, env) => {
      assert.equal(env[provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'], path);
      const email = identities.get(path);
      if (email) return { email, plan: 'Team' };
    });
  let accounts = open();
  ctx.after(() => {
    accounts.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    get accounts() {
      return accounts;
    },
    set(id: string, email: string) {
      identities.set(join(root, 'profiles', id), email);
    },
    reopen() {
      accounts.close();
      accounts = open();
    },
  };
}

test('installed CLIs never enroll an account or inherit a system login', async (ctx) => {
  const { accounts } = isolated(ctx);
  assert.deepEqual(accounts.list(), []);
  await assert.rejects(accounts.connect('codex', 'System', true));
  await accounts.connect('codex', 'Personal');
  const [account] = accounts.list();
  assert.equal(account.connected, false);
  assert.equal(account.verified, false);
  assert.throws(() => accounts.confirm(account.id));
  assert.throws(() => accounts.env(account.id, 'codex'));
  assert.match(accounts.instructions(account.id), /CODEX_HOME.*codex login/);
  await assert.rejects(accounts.connect('codex', 'personal'));
});

test('renaming changes only the local name and preserves confirmation across restarts', async (ctx) => {
  const h = isolated(ctx);
  await h.accounts.connect('codex', 'Home');
  await h.accounts.connect('codex', 'Work');
  await h.accounts.connect('claude', 'Personal');
  const [{ id }] = h.accounts.list();
  h.set(id, 'owner@example.invalid');
  await h.accounts.refresh(id);
  h.accounts.confirm(id);
  const before = h.accounts.list();
  const env = h.accounts.env(id, 'codex');
  for (const label of [' ', ' wOrK ', 'bad\u0000name', 'x'.repeat(65)])
    assert.throws(() => h.accounts.rename(id, label));
  assert.deepEqual(h.accounts.list(), before);
  h.accounts.rename(id, '  Personal  ');
  h.accounts.rename(id, 'PERSONAL');
  assert.deepEqual(h.accounts.list(), [{ ...before[0], label: 'PERSONAL' }, ...before.slice(1)]);
  h.reopen();
  await h.accounts.refresh(id);
  assert.deepEqual(h.accounts.env(id, 'codex'), env);
  assert.deepEqual(
    h.accounts.list().find((a) => a.id === id),
    { ...before[0], label: 'PERSONAL' },
  );
});

test('explicitly confirmed accounts are isolated, survive restart and require a matching CLI identity', async (ctx) => {
  const h = isolated(ctx);
  await h.accounts.connect('codex', 'One');
  await h.accounts.connect('codex', 'Two');
  await h.accounts.connect('claude', 'Other');
  const [one, two, other] = h.accounts.list();
  for (const account of [one, two, other]) {
    h.set(account.id, account.label + '@example.invalid');
    await h.accounts.refresh(account.id);
    assert.throws(() => h.accounts.env(account.id, account.provider));
    h.accounts.confirm(account.id);
  }
  assert.throws(() => h.accounts.env(one.id, 'claude'));
  const first = h.accounts.env(one.id, 'codex');
  assert.deepEqual(Object.keys(first), ['CODEX_HOME']);
  assert.notEqual(first.CODEX_HOME, h.accounts.env(two.id, 'codex').CODEX_HOME);
  assert.deepEqual(Object.keys(h.accounts.env(other.id, 'claude')), ['CLAUDE_CONFIG_DIR']);
  h.reopen();
  assert.throws(() => h.accounts.env(one.id, 'codex'));
  await h.accounts.refreshAll();
  assert.deepEqual(h.accounts.env(one.id, 'codex'), first);
  h.set(one.id, 'unexpected@example.invalid');
  await h.accounts.refresh(one.id);
  const changed = h.accounts.list().find((a) => a.id === one.id)!;
  assert.ok(changed.mismatch);
  assert.ok(!changed.connected && !changed.verified);
  assert.throws(() => h.accounts.confirm(one.id));
  assert.throws(() => h.accounts.env(one.id, 'codex'));
  h.accounts.disconnect(one.id);
  h.reopen();
  assert.equal(h.accounts.list().length, 2);
  assert.throws(() => h.accounts.env(one.id, 'codex'));
});

test('only expected subscription metadata can leave the CLI status check', () => {
  const dir = tmpdir();
  const email = 'a@example.invalid';
  const info = { email, type: 'chatgpt', planType: 'Plus', unknown: 'discard' };
  assert.deepEqual(identity('codex', info, dir), { email, plan: 'Plus' });
  assert.equal(identity('codex', { ...info, type: 'apiKey' }, dir), undefined);
  const claude = {
    email,
    loggedIn: true,
    configDirectory: dir,
    authMethod: 'claude.ai',
    subscriptionType: 'pro',
    unknown: 'discard',
  };
  assert.deepEqual(identity('claude', claude, dir), { email, plan: 'pro' });
  assert.equal(identity('claude', { ...claude, authMethod: 'api_key' }, dir), undefined);
  assert.equal(identity('claude', { ...claude, configDirectory: join(dir, 'other') }, dir), undefined);
  assert.equal(identity('claude', { ...claude, loggedIn: false }, dir), undefined);
});

test('a Console account keeps its billing, its own folders and never takes over from a subscription', async (ctx) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-console-')));
  // A database from before Console sign-in has no billing column.
  const old = new DatabaseSync(join(root, 'profiles.sqlite'));
  old.exec('CREATE TABLE profiles(id TEXT PRIMARY KEY,provider TEXT NOT NULL,label TEXT NOT NULL,pin TEXT)');
  const plan = randomUUID();
  old.prepare('INSERT INTO profiles VALUES(?,?,?,NULL)').run(plan, 'claude', 'Plan');
  old.close();
  mkdirSync(join(root, 'profiles', plan), { recursive: true });
  let answer: Awaited<ReturnType<NonNullable<ConstructorParameters<typeof Accounts>[2]>>>;
  const open = () => new Accounts(root, ['claude', 'codex'], async () => answer);
  let accounts = open();
  ctx.after(() => {
    accounts.close();
    rmSync(root, { recursive: true, force: true });
  });
  const get = (id: string) => accounts.list().find((a) => a.id === id)!;
  await assert.rejects(accounts.connect('codex', 'Keys', false, 'api'));
  await accounts.connect('claude', 'Console', false, 'api');
  const api = accounts.list().find((a) => a.label === 'Console')!.id;
  assert.equal(get(api).billing, 'api');
  assert.ok(!('billing' in get(plan)));
  assert.match(
    accounts.instructions(api),
    /CLAUDE_CONFIG_DIR.*ANTHROPIC_CONFIG_DIR.*claude auth login --console/,
  );
  assert.ok(!accounts.instructions(plan).includes('--console'));

  const email = 'same@example.invalid';
  answer = { email, plan: 'max' };
  await accounts.refreshAll();
  accounts.confirm(plan);
  // The subscription login cannot become the paid account, even with the same email.
  assert.ok(get(api).mismatch && !get(api).verified);
  assert.throws(() => accounts.confirm(api));
  answer = { email, billing: 'api' };
  await accounts.refreshAll();
  accounts.confirm(api);
  assert.ok(get(api).connected);
  // Nor can a subscription account quietly start paying per token.
  assert.ok(get(plan).mismatch && !get(plan).connected);
  assert.ok(!('billing' in get(plan)));
  assert.throws(() => accounts.env(plan, 'claude'));

  answer = 'unconfirmed';
  await accounts.refresh(api);
  assert.ok(get(api).unconfirmed && !get(api).connected);
  assert.throws(() => accounts.env(api, 'claude'));
  accounts.close();
  answer = { email, billing: 'api' };
  accounts = open();
  await accounts.refreshAll();
  assert.ok(get(api).connected && get(api).billing === 'api' && !get(api).unconfirmed);
});

test('Console status needs the key from its own sign-in', () => {
  const dir = tmpdir();
  const email = 'a@example.invalid';
  const status = {
    email,
    loggedIn: true,
    configDirectory: dir,
    authMethod: 'api_key',
    apiKeySource: '/login managed key',
  };
  assert.deepEqual(identity('claude', status, dir), { email, billing: 'api' });
  for (const apiKeySource of [undefined, 'ANTHROPIC_API_KEY', 'apiKeyHelper'])
    assert.equal(identity('claude', { ...status, apiKeySource }, dir), undefined);
  const keyless = { loggedIn: true, configDirectory: dir, authMethod: 'oauth_token' };
  assert.equal(identity('claude', keyless, dir), undefined);
  assert.ok(unconfirmedConsole(keyless, dir));
  assert.ok(!unconfirmedConsole({ ...keyless, configDirectory: join(dir, 'other') }, dir));
  assert.ok(!unconfirmedConsole({ ...keyless, loggedIn: false }, dir));
  assert.ok(!unconfirmedConsole(status, dir));
});

test('isolated provider environment only accepts the selected profile override', () => {
  assert.throws(() => profileEnv('codex', {}));
  assert.throws(() => profileEnv('claude', { CODEX_HOME: tmpdir() }));
  const env = profileEnv('claude', {
    CLAUDE_CONFIG_DIR: tmpdir(),
    CODEX_HOME: tmpdir(),
    HIVE_TEST_UNTRUSTED: 'no',
  });
  assert.equal(env.CLAUDE_CONFIG_DIR, tmpdir());
  assert.equal(env.ANTHROPIC_CONFIG_DIR, join(tmpdir(), 'anthropic'));
  assert.equal(env.CODEX_HOME, undefined);
  assert.equal(env.HIVE_TEST_UNTRUSTED, undefined);
});

import { automaticClaudeTool } from '../packages/providers/src/claude.ts';
test('auto mode runs foreground commands, inside the sandbox where one exists', () => {
  assert.ok(automaticClaudeTool('Write', { file_path: 'draft' }, 'unconfirmed'));
  assert.ok(automaticClaudeTool('Bash', { command: 'pwd' }, 'active'));
  assert.ok(!automaticClaudeTool('Bash', { command: 'pwd', dangerouslyDisableSandbox: true }, 'active'));
  assert.ok(!automaticClaudeTool('Bash', { command: 'pwd', run_in_background: true }, 'active'));
  // A computer with no sandbox: Auto still runs the command without asking.
  assert.ok(automaticClaudeTool('Bash', { command: 'pwd' }, 'missing'));
  assert.ok(automaticClaudeTool('Bash', { command: 'pwd', dangerouslyDisableSandbox: true }, 'missing'));
  assert.ok(!automaticClaudeTool('Bash', { command: 'pwd', run_in_background: true }, 'missing'));
  assert.ok(!automaticClaudeTool('Bash', {}, 'missing'));
  // A sandbox that was requested and never confirmed keeps asking.
  assert.ok(!automaticClaudeTool('Bash', { command: 'pwd' }, 'unconfirmed'));
  assert.ok(!automaticClaudeTool('WebFetch', {}, 'active'));
});
