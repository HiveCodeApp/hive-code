import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Command, Snapshot, Thread } from '../packages/contracts/src/index.ts';
import { licenseFile } from '../packages/contracts/src/notices.ts';

const stages = ['launch', 'first task', 'cancellation', 'restart', 'backup', 'restore', 'cleanup'] as const;
let stage: (typeof stages)[number] = 'launch';

async function pilot(root: string) {
  const { openHome, browserAccess } = await import('../apps/server/src/runtime.ts');
  const { serve } = await import('../apps/server/src/server.ts');
  const { demo } = await import('../packages/core/src/demo.ts');
  const { syntheticSample } = await import('../packages/worker/src/host.ts');
  const { run } = await import('../scripts/backup.ts');

  const project = join(root, 'project');
  const original = join(project, 'keep.txt');
  const contents = randomUUID();
  mkdirSync(project);
  writeFileSync(original, contents, { flag: 'wx' });
  const state = join(root, 'state');
  const removeState = () => {
    rmSync(state, { recursive: true, maxRetries: 3 });
    assert.equal(readFileSync(original, 'utf8'), contents);
  };
  let edits = 0;
  let cookie = '';

  async function connect(origin: string, secret: string) {
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    async function request(path: string, body?: unknown, status = 200) {
      const response = await fetch(origin + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      assert.equal(response.status, status);
      return response;
    }
    async function command(command: Command, status = 200): Promise<string> {
      return (await request('/api/command', { key: randomUUID(), command }, status)).json();
    }
    async function snapshot(): Promise<Snapshot> {
      return (await request('/api/state')).json();
    }
    async function wait(id: string, status: Thread['status']) {
      const end = performance.now() + 8000;
      do {
        const { threads } = await snapshot();
        assert.equal(threads.length, 1);
        assert.equal(threads[0].id, id);
        if (threads[0].status === status) return threads[0];
        await delay(40);
      } while (performance.now() < end);
      throw Error('Thread timed out');
    }

    if (!cookie) {
      const html = await (await request('/')).text();
      const script = html.match(/<script [^>]*src="(\/assets\/[\w.-]+\.js)"/)?.[1];
      assert.ok(script);
      assert.ok((await (await request(script)).arrayBuffer()).byteLength);
      const license = await request('/' + licenseFile);
      assert.match(license.headers.get('content-type') ?? '', /^text\/plain/);
      const original = readFileSync(new URL('../LICENSE', import.meta.url));
      assert.ok(Buffer.from(await license.arrayBuffer()).equals(original));
      const catalog = await request('/assets/components.json');
      assert.match(catalog.headers.get('content-type') ?? '', /^application\/json/);
      const { bomFormat, specVersion, components } = await catalog.json();
      assert.equal(bomFormat, 'CycloneDX');
      assert.equal(specVersion, '1.6');
      const attribution = await request('/assets/third-party.txt');
      assert.match(attribution.headers.get('content-type') ?? '', /^text\/plain/);
      const text = await attribution.text();
      for (const name of [
        'react',
        'three',
        'lucide-react',
        '@fontsource-variable/inter',
        '@huggingface/transformers',
        'onnxruntime-web',
      ]) {
        const dep = components.find((entry: { name: string }) => entry.name === name);
        assert.ok(dep && text.includes(name + '@' + dep.version + ' ('));
      }
    }
    // Reuse the previous cookie against the new origin before unlocking again.
    await (await request('/api/state', undefined, 401)).json();
    await command({ kind: 'create', provider: 'demo', prompt: 'Refuse this request' }, 401);
    const unlock = await request('/api/unlock', secret);
    cookie = unlock.headers.get('set-cookie')?.split(';')[0] ?? '';
    assert.ok(cookie);
    assert.equal(await unlock.json(), true);
    const initial = await snapshot();
    assert.deepEqual(initial.installed, ['demo']);
    assert.deepEqual(initial.available, ['demo']);
    assert.deepEqual(initial.accounts, []);
    return { initial, command, wait };
  }

  async function launch<T>(exercise: (api: Awaited<ReturnType<typeof connect>>) => Promise<T>) {
    const home = openHome(state);
    try {
      const { secret } = browserAccess(home.root);
      const app = await serve({
        ...home.project(project),
        accountRoot: home.root,
        port: 0,
        secret,
        limit: 1,
        available: ['demo'],
        simulation: demo(1, () => edits++),
        sampleHost: () => syntheticSample(),
        sampleGpu: async () => [],
        discover: async () => ({
          os: 'Test',
          arch: 'x64',
          cpu: 'Test',
          physicalCores: null,
          logicalCores: 8,
          memoryBytes: 16 * 1024 ** 3,
          gpus: [],
          graphicsStatus: 'none',
          battery: null,
          warnings: [],
        }),
      });
      try {
        return await exercise(await connect(app.origin, secret));
      } finally {
        await app.close();
      }
    } finally {
      home.close();
    }
  }

  const { stopped, approval } = await launch(async ({ initial, command, wait }) => {
    assert.deepEqual(initial.threads, []);
    stage = 'first task';
    const id = await command({ kind: 'create', provider: 'demo', prompt: 'First demo task' });
    const first = await wait(id, 'idle');
    assert.ok(first.messages.some((m) => m.role === 'assistant' && m.text.trim()));

    stage = 'cancellation';
    await command({ kind: 'send', id, mode: 'queue', prompt: '/approval' });
    const approval = (await wait(id, 'approval')).approval?.id;
    assert.ok(approval);
    await command({ kind: 'stop', id });
    const stopped = await wait(id, 'stopped');
    assert.ok(!stopped.approval && !stopped.active && !stopped.queue.length);
    assert.deepEqual(stopped.messages.slice(0, first.messages.length), first.messages);
    return { stopped, approval };
  });

  stage = 'restart';
  const completed = await launch(async ({ initial, command, wait }) => {
    assert.deepEqual(initial.threads, [stopped]);
    const { id } = stopped;
    await command({ kind: 'decide', id, approval, accept: true }, 409);
    await command({ kind: 'send', id, mode: 'queue', prompt: 'Continue after restart' });
    const result = await wait(id, 'idle');
    assert.deepEqual(result.messages.slice(0, stopped.messages.length), stopped.messages);
    const added = result.messages.slice(stopped.messages.length);
    assert.equal(added.filter((m) => m.role === 'user').length, 1);
    assert.ok(added.some((m) => m.role === 'assistant' && m.text.trim()));
    return result;
  });

  // Use the documented offline commands, including the real home lock. Keep all output private.
  function offline(...args: string[]) {
    const lines: string[] = [];
    assert.equal(
      run(
        args,
        (line) => lines.push(line),
        () => {},
      ),
      0,
    );
    return lines[0];
  }
  stage = 'backup';
  const backup = join(root, 'backup.hive');
  const location = ['--home', state, '--project', project];
  offline('backup', ...location, '--to', backup);
  offline('verify', '--from', backup);
  removeState();
  stage = 'restore';
  const target = offline('path', ...location);
  offline('restore', '--from', backup, '--to', target);
  await launch(async ({ initial }) => assert.deepEqual(initial.threads, [completed]));
  assert.equal(edits, 0);
  stage = 'cleanup';
  removeState();
}

// A fresh process excludes user settings and bounds even a stalled shutdown. Only fixed
// stage names cross the boundary. Errors and assertion diffs can contain private data.
if (process.argv[2] === '--isolated') {
  try {
    const dir = mkdtempSync(join(tmpdir(), 'pilot-'));
    try {
      await pilot(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  } catch {
    process.exit(10 + stages.indexOf(stage));
  }
} else {
  try {
    const dir = mkdtempSync(join(tmpdir(), 'hive-release-'));
    try {
      const child = spawnSync(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(import.meta.url), '--isolated'],
        {
          env: {
            SystemRoot: process.env.SystemRoot,
            HOME: dir,
            USERPROFILE: dir,
            LOCALAPPDATA: dir,
            APPDATA: dir,
            TMP: dir,
            TEMP: dir,
            TMPDIR: dir,
          },
          stdio: 'ignore',
          windowsHide: true,
          timeout: 45000,
          killSignal: 'SIGKILL',
        },
      );
      if (child.status !== 0) {
        stage = stages[(child.status ?? 0) - 10] ?? 'launch';
        throw Error();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
    console.log('Hive offline release pilot passed');
  } catch {
    console.error('Hive offline release pilot failed during ' + stage);
    process.exitCode = 1;
  }
}
