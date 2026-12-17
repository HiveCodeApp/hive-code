import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Run the shipping helper's production branch. Only the external processes,
// IPC and clocks are simulated. No Electron, PowerShell or user profile.
const script = fs.readFileSync(new URL('../apps/desktop/src/updateHelper.cjs', import.meta.url), 'utf8');
type Options = { cwd?: string; env: Record<string, string> };

for (const [scenario, code, installed, launches] of [
  ['install', 0, 'new', ['new']],
  ['failed smoke', 5, 'original', ['original (rollback)']],
  ['cancel', 2, 'original', []],
  ['bad archive', 4, 'original', []],
  ['parent still running', 3, 'original', []],
  ['backup failed', 5, 'original', ['original (rollback)']],
  ['locked install', 5, 'original', ['original (rollback)']],
  ['locked restore', 4, 'new', []],
  ['window timeout', 4, 'new', ['new']],
  ['window exited', 4, 'new', ['new']],
] as const) {
  test('desktop patch helper honors recovery boundaries on ' + scenario, async (ctx) => {
    const root = fs.mkdtempSync(path.join(tmpdir(), 'hive-helper-'));
    ctx.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
    const exe = path.join(root, 'Hive.exe');
    const resources = path.join(root, 'resources');
    const live = path.join(resources, 'app.asar');
    fs.mkdirSync(resources);
    fs.mkdirSync(path.join(root, 'locales'));
    fs.writeFileSync(exe, 'placeholder');
    fs.writeFileSync(path.join(root, 'locales', 'en-US.pak'), 'locale');
    fs.writeFileSync(live, 'original');
    const stage = fs.mkdtempSync(path.join(resources, '.hive-stage-'));
    const archive = path.join(stage, 'patch.zip');
    fs.writeFileSync(archive, 'new');

    const output: string[] = [];
    const opened: string[] = [];
    const smokes: string[] = [];
    let alive = true;
    let waits = 0;
    let earlyRename = false;
    let installs = 0;
    let restores = 0;
    const supervisor = {
      execPath: exe,
      env: {
        HIVE_PATCH_STAGE: stage,
        HIVE_PATCH_EXE: exe,
        HIVE_PATCH_PID: '42',
        HIVE_PATCH_TEST: 'no',
        HIVE_PATCH_PS: 'extract',
        HIVE_PATCH_WINDOW: '{}',
      },
      exitCode: -1,
      stdin: [scenario === 'cancel' ? 'cancel\n' : 'commit\n'],
      stdout: { write: (line: string) => output.push(line.trim()) },
      kill(pid: number, signal: number) {
        assert.equal(pid, 42);
        assert.equal(signal, 0);
        if (!alive) throw Object.assign(Error('Parent exited'), { code: 'ESRCH' });
      },
    };
    const files = {
      ...fs,
      copyFileSync(from: string, to: string, flags?: number) {
        if (scenario === 'backup failed' && to === path.join(stage, 'previous.bin'))
          throw Object.assign(Error('No disk space'), { code: 'ENOSPC' });
        fs.copyFileSync(from, to, flags);
      },
      renameSync(from: string, to: string) {
        if (alive) earlyRename = true;
        const restore = from === path.join(stage, 'previous.bin');
        if (restore) restores++;
        else installs++;
        if (scenario === (restore ? 'locked restore' : 'locked install'))
          throw Object.assign(Error('File in use'), { code: 'EPERM' });
        fs.renameSync(from, to);
      },
    };
    const processes = {
      spawnSync(file: string, args: string[], { cwd, env }: Options) {
        if (file === 'extract' && cwd === stage) {
          if (scenario === 'bad archive') return { status: 1 };
          fs.copyFileSync(archive, path.join(stage, 'next.bin'));
          return { status: 0 };
        }
        assert.equal(file, exe);
        assert.equal(args[0], '--hive-smoke');
        assert.equal(env.HIVE_SMOKE_ROOT, stage);
        const profile = fs.mkdtempSync(path.join(stage, 'hive-package-'));
        fs.writeFileSync(path.join(profile, 'fixture'), 'temporary');
        smokes.push(fs.readFileSync(live, 'utf8'));
        return { status: scenario === 'failed smoke' || scenario === 'locked restore' ? 1 : 0 };
      },
      spawn(file: string, args: string[], { env }: Options) {
        const splash = file === path.join(stage, 'window', 'Hive.exe');
        if (splash) assert.equal(args[0], '--hive-update-window');
        else {
          opened.push(fs.readFileSync(live, 'utf8') + (env.HIVE_PATCH_ROLLBACK ? ' (rollback)' : ''));
          assert.equal(file, exe);
          assert.equal(args.length, 0);
        }
        const child = Object.assign(new EventEmitter(), {
          connected: true,
          exitCode: null as number | null,
          signalCode: null,
          pid: 43,
          unref() {},
          disconnect() {
            this.connected = false;
            this.exitCode = 0;
          },
        });
        if (!splash && scenario === 'window exited') {
          queueMicrotask(() => {
            child.disconnect();
            child.emit('exit', 1);
          });
        } else if (splash || scenario !== 'window timeout')
          queueMicrotask(() => child.emit('message', 'hive-visible'));
        return child;
      },
    };
    const timers = {
      async setTimeout() {
        if (++waits > 700) throw Error('Unbounded retry');
        if (scenario !== 'parent still running') alive = false;
      },
    };
    const modules = new Map<string, unknown>([
      ['node:fs', files],
      ['node:path', path],
      ['node:child_process', processes],
      ['node:timers/promises', timers],
    ]);
    await runInNewContext(
      script,
      {
        process: supervisor,
        require(name: string) {
          if (!modules.has(name)) throw Error('Unexpected helper dependency ' + name);
          return modules.get(name);
        },
        // A visible message wins in a microtask. A silent window expires on the next turn.
        setTimeout: setImmediate,
        clearTimeout: clearImmediate,
      },
      { filename: 'updateHelper.cjs', timeout: 2000 },
    );

    assert.equal(supervisor.exitCode, code);
    assert.ok(waits <= 700);
    assert.equal(earlyRename, false);
    const notices = scenario === 'cancel' ? ['staged'] : ['staged', 'committed'];
    assert.deepEqual(output, scenario === 'bad archive' ? [] : notices);
    assert.deepEqual(opened, launches);
    const replaced = installed === 'new' || scenario === 'failed smoke';
    assert.deepEqual(smokes, replaced ? ['new'] : []);
    assert.equal(installs > 0, replaced || scenario === 'locked install');
    assert.equal(restores > 0, scenario === 'failed smoke' || scenario === 'locked restore');
    if (scenario === 'locked restore') assert.ok(restores > 1);
    assert.equal(fs.readFileSync(live, 'utf8'), installed);
    if (code !== 0 && installed === 'new') {
      assert.deepEqual(fs.readdirSync(stage), ['previous.bin']);
      assert.equal(fs.readFileSync(path.join(stage, 'previous.bin'), 'utf8'), 'original');
    } else assert.equal(fs.existsSync(stage), false);
  });
}
