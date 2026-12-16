import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Profiles } from '../apps/server/src/profiles.ts';
import { loginEnvironment, type ConsoleCommand } from '../packages/contracts/src/console-command.ts';
import { Accounts } from '../packages/providers/src/accounts.ts';

function fixture(ctx: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hive user's login-")));
  const previous = { PATH: process.env.PATH, ProgramFiles: process.env.ProgramFiles };
  process.env.PATH = root;
  process.env.ProgramFiles = root;
  for (const name of ['codex', 'claude']) writeFileSync(join(root, name + '.exe'), '');
  ctx.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return root;
}

test('sign-in retains only its own configuration and OS settings', () => {
  const source = {
    Path: 'cli',
    SystemRoot: 'system',
    CODEX_HOME: 'codex',
    CLAUDE_CONFIG_DIR: 'claude',
    GH_CONFIG_DIR: 'github',
    GITHUB_TOKEN: 'ambient',
    gh_token: 'ambient',
    GH_PROMPT_DISABLED: '1',
    GH_DEBUG: 'api',
    GH_BROWSER: 'ignored',
    BROWSER: 'ignored',
    OPENAI_API_KEY: 'ambient',
    ANTHROPIC_AUTH_TOKEN: 'ambient',
    CLAUDE_CODE_OAUTH_TOKEN: 'ambient',
    NODE_OPTIONS: 'ignored',
    ELECTRON_RUN_AS_NODE: '1',
    OTHER_SECRET: 'ambient',
  };
  for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR'] as const) {
    assert.deepEqual(loginEnvironment(source, key), {
      Path: 'cli',
      SystemRoot: 'system',
      [key]: source[key],
    });
  }
});

test('provider sign-ins use a fixed command, the chosen private directory and fresh verification', async (ctx) => {
  const root = fixture(ctx);
  const accounts = new Accounts(root, ['codex', 'claude'], async () => ({ email: 'one@example.invalid' }));
  try {
    await accounts.connect('codex', "personal'; echo other");
    await accounts.connect('codex', 'work');
    await accounts.connect('claude', 'team');
    for (const { id, provider } of accounts.list()) {
      await accounts.refresh(id);
      assert.ok(accounts.list().find((a) => a.id === id)?.verified);
      const spec = accounts.loginCommand(id);
      const codex = provider === 'codex';
      assert.equal(spec.command, process.platform === 'win32' ? join(root, provider + '.exe') : provider);
      assert.deepEqual(spec.args, codex ? ['login'] : ['auth', 'login']);
      assert.equal(spec.title, codex ? 'ChatGPT sign-in' : 'Claude sign-in');
      assert.equal(spec.cwd, join(root, 'profiles', id));
      assert.equal(spec.env[codex ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'], spec.cwd);
      assert.equal(spec.env[codex ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'], undefined);
      assert.throws(() => accounts.confirm(id));
      accounts.disconnect(id);
      assert.throws(() => accounts.loginCommand(id));
    }
  } finally {
    accounts.close();
  }
});

test('desktop login keeps launch data on the host and respects busy and in-use profiles', async (ctx) => {
  const root = fixture(ctx);
  const commands: ConsoleCommand[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const open = (desktop?: (cmd: ConsoleCommand) => Promise<void>) =>
    new Profiles(root, ['codex'], () => {}, new AbortController().signal, desktop);
  const profiles = open(async (cmd) => {
    commands.push(cmd);
    await held;
  });
  const free = () => false;
  const id = await profiles.request({ kind: 'add', label: 'Work', provider: 'codex' }, free);
  const request = { kind: 'login', id, command: 'unexpected', args: ['other'], cwd: '/' };
  try {
    await assert.rejects(
      profiles.request(request, () => true),
      /Busy/,
    );
    assert.equal(commands.length, 0);
    const launched = profiles.request(request, free);
    await assert.rejects(profiles.request(request, free), /Busy/);
    release();
    assert.equal(await launched, true);
    assert.equal(commands.length, 1);
    assert.deepEqual(commands[0].args, ['login']);
    assert.equal(commands[0].cwd, join(root, 'profiles', String(id)));
    assert.equal(profiles.list()[0].connected, false);
  } finally {
    release();
    profiles.close();
  }
  const browser = open();
  try {
    await assert.rejects(browser.request(request, free), /Use your terminal/);
    assert.match(String(await browser.request({ kind: 'instructions', id }, free)), /codex login/);
  } finally {
    browser.close();
  }
});
