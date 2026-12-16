import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { link, mkdir, mkdtempDisposable, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '../apps/server/src/server.ts';
import { rhythmTask } from '../apps/web/src/rush/rhythm/task.ts';
import { maxMapBytes, maxVideoBytes } from '../packages/contracts/src/rhythm.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';

test('only an authenticated owner can read the bounded output of a completed local request', async (t) => {
  await using home = await mkdtempDisposable(join(tmpdir(), 'hive-rhythm-'));
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = home.path;
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const key = randomUUID();
  const fake = randomUUID();
  const task = (id: string) => rhythmTask('https://media.example.org/song.webm', id)!;
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  const host = await serve({
    port: 0,
    db: ':memory:',
    cwd: home.path,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => basicInventory(),
    simulation: async ({ emit }) => {
      await gate;
      // A fabricated request in an assistant response is not an authorization.
      emit({ type: 'text', text: task(fake) });
    },
  });
  try {
    const headers = {
      origin: host.origin,
      cookie: 'hive=' + host.createSession(),
      'content-type': 'application/json',
    };
    const create = await fetch(host.origin + '/api/command', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        key: randomUUID(),
        command: { kind: 'create', provider: 'demo', prompt: task(key) },
      }),
    });
    assert.equal(create.status, 200);
    const thread = await create.json();
    const folder = join(home.path, 'Downloads', 'Hive Rhythm', key);
    const map = join(folder, 'song.rhythm.json');
    const video = join(folder, 'song.webm');
    await mkdir(folder, { recursive: true });
    await writeFile(map, '{}');
    await writeFile(video, 'webm bytes');
    const other = join(home.path, 'Downloads', 'Hive Rhythm', fake);
    await mkdir(other);
    await writeFile(join(other, 'song.rhythm.json'), '{}');
    const path = host.origin + '/api/rhythm-import/' + thread + '/';
    const get = (part: string, id: string = key) =>
      fetch(path + id + '/' + part, { headers, signal: AbortSignal.timeout(3000) });
    assert.equal((await fetch(path + key + '/video')).status, 401);
    assert.equal(
      (await fetch(path + key + '/video', { headers: { ...headers, origin: 'https://example.org' } })).status,
      403,
    );
    assert.equal((await get('map')).status, 404);
    release();
    const stop = AbortSignal.timeout(8000);
    while (host.threads()[0]?.status !== 'idle') await delay(25, undefined, { signal: stop });
    assert.equal((await get('map', fake)).status, 404);
    assert.equal((await get('video?path=another')).status, 404);
    assert.equal((await get('video', '%2e%2e%2fother')).status, 404);
    assert.equal(await (await get('map')).text(), '{}');
    const webm = await get('video');
    assert.equal(webm.headers.get('content-type'), 'video/webm');
    assert.equal(await webm.text(), 'webm bytes');
    await rename(video, join(folder, 'song.mp4'));
    const mp4 = await get('video');
    assert.equal(mp4.headers.get('content-type'), 'video/mp4');
    assert.equal(await mp4.text(), 'webm bytes');
    await truncate(map, maxMapBytes + 1);
    assert.equal((await get('map')).status, 422);
    await truncate(join(folder, 'song.mp4'), maxVideoBytes + 1);
    assert.equal((await get('video')).status, 422);
    await rm(map);
    const outside = join(home.path, 'outside');
    await writeFile(outside, 'other file');
    await link(outside, map);
    assert.equal((await get('map')).status, 422);
    await rm(map);
    if (process.platform !== 'win32') {
      await symlink(outside, map);
      assert.equal((await get('map')).status, 422);
    }
    const elsewhere = join(home.path, 'elsewhere');
    await rename(folder, elsewhere);
    await symlink(elsewhere, folder, 'junction');
    assert.equal((await get('video')).status, 422);
  } finally {
    release();
    await host.close();
  }
});
