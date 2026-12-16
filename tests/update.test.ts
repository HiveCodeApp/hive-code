import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  download,
  downloadPage,
  InterruptedDownload,
  latest,
  openUrl,
  type Patch,
} from '../apps/desktop/src/feed.ts';
import { manifestBytes, readManifest } from '../apps/desktop/src/manifest.ts';
import { restoreThread, restoreWindow } from '../apps/desktop/src/updateWindow.ts';
import { Updater } from '../apps/desktop/src/updater.ts';
import { serve } from '../apps/server/src/server.ts';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Thread } from '../packages/contracts/src/index.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
const releases = 'https://github.com/HiveCodeApp/hive-code/releases/';
const patch: Patch = {
  version: '0.3.0',
  build: 9,
  digest: 'c'.repeat(64),
  bytes: 50,
  source: { url: releases + 'download/v0.3.0/Hive-patch-win32-x64-45.7.0.zip' },
};
test('desktop update restores scrollback only when the reader left the end of the thread', () => {
  const bounds = { x: 0, y: 0, width: 900, height: 600, maximized: false, dark: true };
  const id = randomUUID();
  for (const scrollTop of [undefined, 0, 420]) {
    const saved = restoreWindow(JSON.stringify({ ...bounds, scrollTop }));
    assert.ok(saved);
    assert.equal(
      restoreThread(id, saved.scrollTop),
      '/#' + id + (scrollTop === undefined ? '' : '@' + scrollTop),
    );
  }
  assert.equal(restoreThread('invalid', 123), '');
  assert.equal(restoreWindow(JSON.stringify({ ...bounds, scrollTop: -1 })), undefined);
});

test('updates come only from a newer release signed for this repository', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const manifest = { version: '0.3.0', build: 9, electron: '45.7.0', patch: 'c'.repeat(64), bytes: 50 };
  const signed = (value: object = manifest, content = manifest) =>
    JSON.stringify({
      ...value,
      signature: sign(null, manifestBytes(content), privateKey).toString('base64'),
    });
  const from =
    (body = signed(), status = 200) =>
    async (url: string, init: RequestInit) => {
      assert.equal(url, releases + 'latest/download/update.json');
      assert.equal(init.credentials, 'omit');
      assert.ok(!init.headers, 'sends no identity to GitHub');
      return new Response(body, { status });
    };
  assert.deepEqual(await latest(8, '45.7.0', from(), key), patch);
  assert.equal(await latest(9, '45.7.0', from(), key), null);
  assert.equal(await latest(10, '45.7.0', from(), key), null);
  assert.deepEqual(await latest(8, '45.8.0', from(), key), { page: downloadPage });
  assert.equal(await latest(8, '45.7.0', from('Not Found', 404), key), null);
  await assert.rejects(latest(8, '45.7.0', from('', 503), key), /Check failed/);

  // Someone who can edit the release files still cannot describe another update.
  for (const body of [
    '',
    'null',
    '{}',
    JSON.stringify(manifest),
    signed({ ...manifest, build: 10 }),
    signed({ ...manifest, version: '0.4.0' }),
    signed({ ...manifest, patch: 'd'.repeat(64) }),
    signed({ ...manifest, bytes: 51 }),
    signed({ ...manifest, electron: '45.8.0' }),
    ' '.repeat(4000) + signed(),
  ])
    await assert.rejects(latest(8, '45.7.0', from(body), key), body.slice(0, 40));
  // Correctly signed, but not a path or size the updater may use.
  for (const change of [{ version: '0.3.0/../x' }, { electron: '45' }, { bytes: 2 ** 40 }, { build: 0 }]) {
    const value = { ...manifest, ...change };
    await assert.rejects(latest(8, '45.7.0', from(signed(value, value)), key), /Unexpected update manifest/);
  }
  assert.throws(() => readManifest(signed()), /not signed/);
});

test('notification is passive, update waits for cleanup, cancellation and failure release the scheduler', async () => {
  let draining = false,
    workspaceBusy = true,
    fail = false;
  const log: string[] = [];
  const host = {
    setDraining(v: boolean) {
      draining = v;
    },
    readyToRestart: () => draining && !workspaceBusy,
  };
  const u = new Updater(
    8,
    () => host,
    async () => {
      log.push('close');
    },
    {
      latest: async () => patch,
      download: async () => '/staging',
      discard: async () => {
        log.push('cleanup');
      },
      prepareInstall: async () => {
        if (fail) throw Error('Disk full');
        return {
          finished: Promise.resolve(0),
          commit: async () => {
            log.push('commit');
          },
          cancel: async () => 2,
        };
      },
    },
  );
  const stage = async () => {
    await u.check();
    assert.equal(u.status().phase, 'available');
    assert.equal(draining, false);
    u.begin(patch.build + 1);
    assert.equal(u.status().phase, 'available');
    u.begin(patch.build);
    await Promise.resolve();
  };
  const window = { x: 0, y: 0, width: 720, height: 540, maximized: false, dark: true };
  await stage();
  assert.equal(u.status().phase, 'waiting');
  await u.install(window);
  assert.deepEqual(log, []);
  await u.cancel();
  assert.equal(draining, false);
  await stage();
  workspaceBusy = false;
  fail = true;
  await u.install(window);
  assert.equal(u.status().phase, 'error');
  assert.equal(draining, false);
  await stage();
  fail = false;
  assert.equal(u.status().phase, 'ready');
  await u.install(window);
  assert.deepEqual(log, ['cleanup', 'cleanup', 'commit', 'close']);
});

test('desktop update can install during an approval and reopens the same project with a fresh decision', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-update-host-'));
  const start = () =>
    serve({
      // Real CPU load would hold the job this test waits for.
      sampleHost: () => syntheticSample(),
      cwd,
      db: join(cwd, 'project.db'),
      port: 0,
      limit: 1,
      available: ['demo'],
      discover: async () => {
        throw Error('No hardware in fixture');
      },
    });
  let host = await start();
  let cookie = 'hive=' + host.createSession();
  ctx.after(async () => {
    await host.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const decision = async () => {
    for (let i = 0; i < 100; i++) {
      const state = await (await fetch(host.origin + '/api/state', { headers: { cookie } })).json();
      const t: Thread | undefined = state.threads[0];
      if (t?.approval) return t;
      await delay(50);
    }
    assert.fail('Expected a decision');
  };
  const result = await fetch(host.origin + '/api/command', {
    method: 'POST',
    headers: { cookie, origin: host.origin, 'content-type': 'application/json' },
    body: JSON.stringify({
      key: randomUUID(),
      command: { kind: 'create', provider: 'demo', prompt: '/approval' },
    }),
  });
  assert.equal(result.status, 200);
  const original = await decision();
  let committed = false;
  const updater = new Updater(
    8,
    () => host,
    async () => {
      assert.ok(committed);
      await host.close('update');
      host = await start();
      cookie = 'hive=' + host.createSession();
    },
    {
      latest: async () => patch,
      download: async () => '/fixture',
      discard: async () => {},
      prepareInstall: async () => ({
        finished: Promise.resolve(0),
        commit: async () => {
          committed = true;
        },
        cancel: async () => 2,
      }),
    },
  );
  await updater.check();
  updater.begin(patch.build);
  await Promise.resolve();
  assert.equal(updater.status().phase, 'ready');
  await updater.cancel();
  assert.equal((await decision()).approval!.id, original.approval!.id);
  updater.begin(patch.build);
  await Promise.resolve();
  await updater.install({ x: 0, y: 0, width: 900, height: 600, maximized: false, dark: true }, original.id);
  assert.equal(updater.status().phase, 'installing');
  const resumed = await decision();
  assert.equal(resumed.id, original.id);
  assert.equal(resumed.active!.startedAt, original.active!.startedAt);
  assert.notEqual(resumed.approval!.id, original.approval!.id);
  assert.equal(resumed.messages.filter((m) => m.role === 'user').length, 1);
  assert.equal(resumed.active?.permission, 'ask');
});

test('interrupted downloads retry the approved patch, stop on cancellation and never retry a bad digest', async () => {
  let draining = false;
  const host = {
    readyToRestart: () => draining,
    setDraining(value: boolean) {
      draining = value;
    },
  };
  const attempts: Patch[] = [];
  let failure: Error | undefined = new InterruptedDownload();
  const updater = new Updater(
    8,
    () => host,
    async () => {},
    {
      latest: async () => patch,
      download: async (approved, _resources, signal, progress) => {
        signal.throwIfAborted();
        attempts.push(approved);
        progress(58);
        if (failure) throw failure;
        return '/staged';
      },
      discard: async () => {},
      prepareInstall: async () => {
        throw Error('Unexpected install');
      },
    },
  );
  await updater.check();
  updater.begin(9);
  await delay(0);
  assert.match(updater.status().detail!, /Retrying/);
  assert.equal(updater.status().progress, 0);
  assert.equal(draining, false);
  await updater.cancel();
  assert.equal(updater.status().phase, 'available');
  updater.begin(9);
  await delay(0);
  failure = undefined;
  for (let i = 0; i < 60 && !draining; i++) await delay(50);
  assert.equal(updater.status().phase, 'ready');
  assert.deepEqual(attempts, [patch, patch, patch]);
  await updater.cancel();
  failure = Error('Bad digest');
  updater.begin(9);
  await delay(0);
  assert.equal(updater.status().phase, 'error');
  assert.equal(draining, false);
  assert.equal(attempts.length, 4);
  failure = new InterruptedDownload();
  await updater.check();
  updater.begin(9);
  for (let i = 0; i < 60 && updater.busy; i++) await delay(50);
  assert.deepEqual(updater.status(), { phase: 'available', build: 8, next: 9, nextVersion: '0.3.0' });
  assert.equal(attempts.length, 6);
  assert.equal(draining, false);
});

test('stalled and truncated transfers release staging files, and only a matching archive passes', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-download-'));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  const expected = { ...patch, bytes: 4, digest: createHash('sha256').update('hive').digest('hex') };
  const transfer = (body: (c: ReadableStreamDefaultController<Uint8Array>) => void, idleMs = 5000) =>
    download(
      expected,
      root,
      new AbortController().signal,
      () => {},
      ({ source }, signal) => {
        assert.deepEqual(source, expected.source);
        return openUrl('', signal, async (_url, init) => {
          // A real connection ends when the request is aborted.
          return new Response(
            new ReadableStream({
              start(c) {
                init.signal!.addEventListener('abort', () => c.error(Error('aborted')), { once: true });
                body(c);
              },
            }),
          );
        });
      },
      idleMs,
    );
  const bytes = (text: string) => new TextEncoder().encode(text);
  const whole = (text: string) => (c: ReadableStreamDefaultController<Uint8Array>) => {
    c.enqueue(bytes(text));
    c.close();
  };
  await assert.rejects(
    transfer((c) => c.enqueue(bytes('hi')), 150),
    InterruptedDownload,
  );
  await assert.rejects(transfer(whole('hi')), InterruptedDownload);
  await assert.rejects(transfer(whole('fake')), /Bad digest/);
  await assert.rejects(transfer(whole('too long')), /Unexpected archive size/);
  const refuse = (status: number) =>
    download(
      expected,
      root,
      new AbortController().signal,
      () => {},
      (_patch, signal) => openUrl('', signal, async () => new Response('', { status })),
    );
  await assert.rejects(refuse(404), /Download refused/);
  await assert.rejects(
    download(
      expected,
      root,
      new AbortController().signal,
      () => {},
      (_patch, signal) =>
        openUrl('', signal, async () => {
          throw TypeError('fetch failed');
        }),
    ),
    InterruptedDownload,
  );
  assert.deepEqual(readdirSync(root), []);
  const dir = await transfer(whole('hive'));
  assert.deepEqual(readdirSync(dir), ['patch.zip']);
});

for (const [stage, expected] of [
  ['before', []],
  ['starting', ['download', 'discard']],
  ['fetch', ['download', 'discard']],
  ['waiting', ['download', 'discard']],
  ['ready', ['download', 'discard']],
  ['preparing', ['download', 'prepare', 'cancel', 'discard']],
  ['committing', ['download', 'prepare', 'commit', 'cancel', 'discard']],
  ['project closed', ['download', 'prepare', 'commit', 'cancel', 'discard']],
] as const) {
  test('storage fault during update (' + stage + ') releases the host without restarting', async () => {
    let draining = false;
    let fault = new AbortController();
    const host = {
      get storageFailureSignal() {
        return fault.signal;
      },
      setDraining(value: boolean) {
        draining = value;
      },
      readyToRestart: () => draining && stage !== 'waiting',
    };
    const actions: string[] = [];
    const updater = new Updater(
      8,
      () => host,
      async () => {
        actions.push('restart');
      },
      {
        latest: async () => patch,
        download: async (_patch, _dir, signal) => {
          actions.push('download');
          if (stage === 'starting') fault.abort();
          // A staged directory can still arrive after abort.
          if (stage === 'fetch')
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          return '/fixture';
        },
        discard: async () => {
          actions.push('discard');
        },
        prepareInstall: async () => {
          actions.push('prepare');
          if (stage === 'preparing') fault.abort();
          return {
            finished: Promise.resolve(0),
            commit: async () => {
              actions.push('commit');
              if (stage === 'committing' || stage === 'project closed') fault.abort();
              // Closing the last failed project makes a future update possible.
              if (stage === 'project closed') fault = new AbortController();
            },
            cancel: async () => {
              actions.push('cancel');
              return 2;
            },
          };
        },
      },
      '0.2.0',
    );
    await updater.check();
    if (stage === 'before') fault.abort();
    updater.begin(patch.build);
    await Promise.resolve();
    if (stage === 'preparing' || stage === 'committing' || stage === 'project closed') {
      await updater.install({ x: 0, y: 0, width: 800, height: 600, maximized: false, dark: true });
    } else {
      if (stage === 'waiting' || stage === 'ready') assert.equal(updater.status().phase, stage);
      fault.abort();
      if (stage === 'fetch') await Promise.all([updater.close(), updater.close()]);
      // Staged patches must also be released without a close or renderer poll.
      await delay(0);
    }
    assert.equal(updater.busy, false);
    assert.equal(draining, false);
    assert.equal(updater.status().phase, 'error');
    assert.equal(updater.status().version, '0.2.0');
    assert.match(updater.status().detail!, /project storage/i);
    await updater.close();
    assert.deepEqual(actions, expected);
  });
}
