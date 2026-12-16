import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowsLaunch } from '../packages/providers/src/executable.ts';
const env = { Path: '.;bin;C:\\Program Files\\Tools;C:\\Users\\A\\npm', USERPROFILE: 'C:\\Users\\A' };
test('Windows CLI resolution ignores shell wrappers and relative PATH entries', () => {
  const native = 'C:\\Program Files\\Tools\\codex.exe';
  const available = ['codex.exe', 'bin\\codex.exe', native];
  assert.equal(windowsLaunch('codex', [], env, (p) => available.includes(p))?.command, native);
  assert.equal(
    windowsLaunch('claude', [], env, (p) => p.endsWith('claude.cmd')),
    null,
  );
  assert.equal(
    windowsLaunch('claude', [], env, (p) => p.includes('.local'))?.command,
    'C:\\Users\\A\\.local\\bin\\claude.exe',
  );
});
test('npm entrypoint uses argv and handles spaces in paths', () => {
  const path = 'C:\\Program Files\\Tools\\node_modules\\@openai\\codex\\bin\\codex.js';
  const result = windowsLaunch('codex', ['app-server'], env, (p) => p === path);
  assert.equal(result?.command, process.execPath);
  assert.deepEqual(result?.args, [path, 'app-server']);
  assert.equal(result?.env.ELECTRON_RUN_AS_NODE, '1');
});

test('npm providers run under console Node from an absolute PATH entry, preserving argv and profile', () => {
  const node = 'C:\\Program Files\\nodejs\\node.exe';
  const source = { ...env, Path: env.Path + ';"C:\\Program Files\\nodejs"', CODEX_HOME: 'C:\\profiles\\one' };
  for (const [provider, entry] of [
    ['codex', '@openai\\codex\\bin\\codex.js'],
    ['claude', '@anthropic-ai\\claude-code\\cli.js'],
  ]) {
    const script = 'C:\\Users\\A\\npm\\node_modules\\' + entry;
    const args = ['--version', 'a & b'];
    const available = ['node.exe', 'bin\\node.exe', 'C:\\Program Files\\Tools\\node.cmd', script, node];
    const result = windowsLaunch(provider, args, source, (p) => available.includes(p));
    assert.deepEqual(result, { command: node, args: [script, ...args], env: source });
  }
});
