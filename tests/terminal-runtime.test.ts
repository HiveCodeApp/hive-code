import { test } from 'node:test';
import assert from 'node:assert/strict';
import { input, projectShell, runConsole } from '../apps/desktop/src/terminal-runtime.ts';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the project command uses no shell source, profile, provider overrides or updater credentials', () => {
  const cwd = "D:\\my & project's directory";
  const env = {
    SystemRoot: 'C:\\Windows',
    Path: 'path',
    OpenAI_API_KEY: 'private',
    Claude_Config_dir: 'private',
    Hive_Project: 'secret',
    GH_TOKEN: 'private',
    ELECTRON_RUN_AS_NODE: '1',
    NODE_OPTIONS: 'x',
  };
  const spec = projectShell(cwd, env);
  assert.equal(spec.cwd, cwd);
  assert.equal(spec.command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.deepEqual(spec.args, ['-NoLogo', '-NoProfile']);
  assert.deepEqual(spec.env, { Path: 'path', SystemRoot: 'C:\\Windows' });
});
test('terminal messages bound input, geometry and acknowledgements', () => {
  assert.deepEqual(input('input', '\x03'), { kind: 'input', value: '\x03' });
  assert.deepEqual(input('resize', 90, 23), { kind: 'resize', cols: 90, rows: 23 });
  assert.deepEqual(input('ack', 42), { kind: 'ack', chars: 42 });
  for (const a of [NaN, -1, 0, 1.5, Infinity, Number.MAX_SAFE_INTEGER, null, {}, '10']) {
    assert.equal(input('resize', a, 20), undefined);
    assert.equal(input('resize', 40, a), undefined);
    assert.equal(input('ack', a), undefined);
  }
  assert.equal(input('input', 'x'.repeat(131073)), undefined);
  assert.equal(input('start', {}), undefined);
});
test('a disposable host handles input, output and explicit or natural exit, then removes its private runtime', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive term-'));
  ctx.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  mkdirSync(join(root, 'console-runtime'));
  writeFileSync(
    join(root, 'console-runtime', 'host.cjs'),
    `
    process.on('message',m=>{
      if(m.kind==='start') process.send({kind:'started'});
      if(m.kind==='input'){process.send({kind:'data',value:m.value});if(m.value==='exit')process.exitCode=0,process.disconnect();}
      if(m.kind==='stop')process.exit(2);
    });
  `,
  );
  for (const action of ['stop', 'exit']) {
    const output: string[] = [];
    const run = runConsole(root, root, projectShell(root, {}), 80, 24, (value) => output.push(value));
    run.send({ kind: 'input', value: action });
    if (action === 'stop') await run.stop();
    assert.equal(await run.exit, action === 'exit');
    assert.deepEqual(output, [action]);
    assert.deepEqual(readdirSync(root), ['console-runtime']);
  }
});
