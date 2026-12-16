import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateProviders } from '../apps/desktop/src/providerUpdates.ts';
import { windowsLaunch, type Launch } from '../packages/providers/src/executable.ts';

const prefix = 'C:\\Users\\A B\\npm';
const modules = prefix + '\\node_modules';
const codex = modules + '\\@openai\\codex\\bin\\codex.js';
const claude = modules + '\\@anthropic-ai\\claude-code';
const node = 'C:\\Program Files\\nodejs\\node.exe';
const npm = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js';
const env = {
  Path: '.;bin;C:\\Program Files\\nodejs;' + prefix,
  NODE_OPTIONS: 'removed',
  GH_TOKEN: 'removed',
  OPENAI_API_KEY: 'removed',
  HIVE_RESTORE_THREAD: 'removed',
};

test('updates only outdated npm providers in the active prefix and resolves the new Claude binary', async () => {
  const files = new Set([node, npm, codex, claude + '\\cli.js']);
  const exists = (file: string) => files.has(file);
  const installs: string[][] = [];
  let folder = '';
  const summary = await updateProviders(env, {
    exists,
    release: async (pkg) => (pkg === '@openai/codex' ? '0.99.9' : '2.1.100'),
    run: async ({ command, args, env: child }, cwd, signal) => {
      assert.deepEqual(child, { Path: env.Path });
      assert.equal(signal.aborted, false);
      assert.ok(existsSync(cwd));
      folder = cwd;
      if (args[0] === codex) return 'codex-cli 0.100.0';
      if (args[0] === claude + '\\cli.js') return '2.1.99 (Claude Code)';
      if (command === claude + '\\bin\\claude.exe') return '2.1.100 (Claude Code)';
      assert.equal(command, node);
      installs.push(args);
      files.delete(claude + '\\cli.js');
      files.add(claude + '\\bin\\claude.exe');
      return '';
    },
  });
  assert.deepEqual(installs, [
    [
      npm,
      'install',
      '--global',
      '--prefix',
      prefix,
      '--no-audit',
      '--no-fund',
      '@anthropic-ai/claude-code@2.1.100',
    ],
  ]);
  assert.equal(summary, 'Codex 0.100.0 · Claude Code 2.1.100 (updated)');
  assert.equal(existsSync(folder), false);
  assert.equal(windowsLaunch('claude', [], env, exists)?.command, claude + '\\bin\\claude.exe');
});

test('skips missing tools, current releases and unrecognized versions', async () => {
  const files = new Set<string>();
  const calls: string[][] = [];
  let version = '0.9.0';
  const tools = {
    exists: (file: string) => files.has(file),
    release: async () => '0.9.0',
    run: async (spec: Launch) => {
      calls.push(spec.args);
      return 'codex-cli ' + version;
    },
  };
  assert.equal(await updateProviders(env, tools), '');
  assert.deepEqual(calls, []);
  files.add(prefix + '\\codex.exe');
  assert.equal(await updateProviders(env, tools), 'Codex 0.9.0');
  version = '0.9.1-alpha.3';
  assert.equal(await updateProviders(env, tools), 'Codex update unverified');
  assert.deepEqual(calls, [['--version'], ['--version']]);
});

test('isolates failures and never passes update as a prompt to older native Codex', async () => {
  const calls: string[] = [];
  let supported = false;
  let updated = false;
  const tools = {
    exists: (file: string) => [prefix + '\\codex.exe', prefix + '\\claude.exe'].includes(file),
    release: async () => '0.10.0',
    run: async ({ command, args }: Launch) => {
      if (args[0] === '--version')
        return command.endsWith('claude.exe') ? '2.0.0' : updated ? '0.10.0' : '0.9.0';
      if (args[0] === '--help') return supported ? '  update  Update Codex' : 'Commands: exec';
      calls.push(command);
      if (command.endsWith('claude.exe')) throw Error('offline');
      updated = true;
      return '';
    },
  };
  assert.equal(await updateProviders(env, tools), 'Codex update unverified · Claude Code update unverified');
  assert.deepEqual(calls, [prefix + '\\claude.exe']);
  supported = true;
  assert.equal(await updateProviders(env, tools), 'Codex 0.10.0 (updated) · Claude Code update unverified');
  assert.deepEqual(calls.slice(1), [prefix + '\\codex.exe', prefix + '\\claude.exe']);
});

test(
  'Windows runs the resolved npm launcher and verifies the replacement before opening accounts',
  { skip: process.platform !== 'win32' },
  async (ctx) => {
    const root = mkdtempSync(join(tmpdir(), 'hive provider fixture-'));
    ctx.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
    const file = join(root, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    const manager = join(root, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    mkdirSync(dirname(file), { recursive: true });
    mkdirSync(dirname(manager), { recursive: true });
    copyFileSync(process.execPath, join(root, 'node.exe'));
    writeFileSync(file, "console.log('codex-cli 0.9.0')");
    writeFileSync(
      manager,
      [
        "if(process.argv.at(-1) !== '@openai/codex@0.10.0') process.exit(1);",
        "require('node:fs').writeFileSync(" +
          JSON.stringify(file) +
          ', "console.log(\'codex-cli 0.10.0\')");',
      ].join('\n'),
    );
    const result = await updateProviders(
      { PATH: root, USERPROFILE: root, SystemRoot: process.env.SystemRoot },
      {
        exists: (path) => path.startsWith(root + '\\') && existsSync(path),
        release: async () => '0.10.0',
      },
    );
    assert.equal(result, 'Codex 0.10.0 (updated)');
  },
);
