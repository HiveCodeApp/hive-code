import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDeviceLink } from '../apps/server/src/device-link.ts';

const gib = 1024 ** 3;
const source = '// TODO: marker-private-Κ\nconsole.log("test")';
function setup(t: TestContext, reciprocal = true) {
  const root = mkdtempSync(join(tmpdir(), 'hive-job-'));
  const dir = (id: string) => {
    const path = join(root, id);
    mkdirSync(path);
    return path;
  };
  const a = dir('a'),
    b = dir('b'),
    folder = dir('mail'),
    project = dir('project');
  const first = openDeviceLink(a),
    second = openDeviceLink(b);
  const pair = (host: typeof first, device: typeof second) => {
    const code = host.request({ kind: 'invite' }).code;
    const reply = device.request({ kind: 'join', name: 'fixture', code });
    host.request({ kind: 'submit', code: reply.code });
    host.request({ kind: 'approve', id: device.deviceId });
    assert.ok(
      host.accept(
        device.report(
          reply.targets[0],
          { os: 'linux', arch: 'x64', logicalCores: 8, memoryBytes: 16 * gib, gpus: [], encoders: [] },
          {
            agents: 0,
            cpuPercent: 8,
            memoryAvailable: 10 * gib,
            diskTotal: 300 * gib,
            diskAvailable: 90 * gib,
          },
        ),
      ),
    );
  };
  pair(first, second);
  if (reciprocal) pair(second, first);
  const opts = { at: Date.now() + 1, busy: false, folder };
  const sender = first.snippets(
    () => opts.folder,
    project,
    () => false,
    () => opts.at,
  );
  const receiver = second.snippets(
    () => folder,
    project,
    () => opts.busy,
    () => opts.at,
  );
  const files = () => readdirSync(folder).map((f) => join(folder, f));
  t.after(() => {
    sender.reset();
    receiver.reset();
    first.close();
    second.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 3 });
  });
  const send = { kind: 'send', peer: second.deviceId, text: source };
  const sendNow = () => {
    const state = sender.request(send);
    assert.ok(state.phase === 'waiting' && state.code);
    return { kind: 'receive', code: state.code, peer: first.deviceId };
  };
  const tick = () => {
    receiver.tick();
    sender.tick();
  };
  const status = () => sender.request({ kind: 'status' });
  return { opts, send, first, second, sender, receiver, status, sendNow, tick, files };
}

test('one encrypted snippet crosses two separate trust stores and returns a locally verified result', (t) => {
  const h = setup(t);
  const receive = h.sendNow();
  assert.throws(() => h.sender.request(h.send));
  h.receiver.request(receive);
  h.tick();
  assert.equal(h.status().phase, 'checking');
  assert.ok(h.files().length >= 3);
  for (const path of h.files())
    assert.doesNotMatch(readFileSync(path, 'utf8'), /marker-private|snippet.txt|TODO|privateKey|console.log/);
  assert.doesNotMatch(JSON.stringify(h.status()), /marker-private|privateKey/);
  for (let i = 0; i < 6; i++) h.tick();
  const result = h.status();
  assert.ok(result.phase === 'done');
  assert.deepEqual(result.findings, [
    { line: 1, message: 'Unfinished work marker' },
    { line: 2, message: 'Debug output left in place' },
  ]);
  assert.equal(h.receiver.request({ kind: 'status' }).phase, 'done');
  assert.equal(h.sender.busy(), false);
  assert.equal(h.receiver.busy(), false);
  assert.equal(h.files().length, 1);
  h.sender.reset();
  assert.deepEqual(h.files(), []);
});

test('one-way reporting cannot authorize review and a timeout clears the offer', (t) => {
  const h = setup(t, false);
  const req = h.sendNow();
  assert.throws(() => h.receiver.request(req));
  h.opts.at += 190000;
  h.tick();
  assert.equal(h.status().phase, 'stopped');
  assert.deepEqual(h.files(), []);
});

test('snippet access is one-shot, bounded, and blocked by load and stale reports', (t) => {
  const h = setup(t);
  for (const text of ['', '\u0000', 'é'.repeat(4200)])
    assert.throws(() => h.sender.request({ ...h.send, text }));
  assert.throws(() => h.sender.request({ ...h.send, path: 'README.md' }));
  assert.deepEqual(h.files(), []);
  h.opts.at += 40_000;
  const req = h.sendNow();
  h.opts.busy = true;
  assert.throws(() => h.receiver.request(req));
  h.opts.busy = false;
  h.receiver.request(req);
  h.tick();
  assert.equal(h.status().phase, 'stopped');
  h.tick();
  assert.equal(h.receiver.request({ kind: 'status' }).phase, 'stopped');
});

test('changed or misplaced packets never publish a result and cleanup preserves unrelated bytes', (t) => {
  const h = setup(t);
  h.receiver.request(h.sendNow());
  h.tick();
  const packet = h.files().find((name) => name.endsWith('out-01.packet'))!;
  const data = readFileSync(packet, 'utf8');
  writeFileSync(packet, data.slice(0, -12) + 'modified');
  h.tick();
  assert.equal(h.receiver.request({ kind: 'status' }).phase, 'stopped');
  assert.equal(h.status().phase, 'stopped');
  h.sender.reset();
  h.receiver.reset();
  assert.deepEqual(h.files(), [packet]);
});

test('revocation, disabling sync or losing capacity halts work before publication', (t) => {
  for (const mode of ['revoke', 'sync', 'load']) {
    const h = setup(t);
    h.receiver.request(h.sendNow());
    h.tick();
    h.tick();
    if (mode === 'revoke') h.first.request({ kind: 'revoke', id: h.second.deviceId });
    else if (mode === 'sync') h.opts.folder = '';
    else h.opts.busy = true;
    h.tick();
    assert.equal(h.status().phase, 'stopped');
    if (mode === 'load') assert.equal(h.receiver.request({ kind: 'status' }).phase, 'stopped');
  }
});

test('a cancellation applies only to the matching run and is authenticated by the other host', (t) => {
  const h = setup(t);
  h.receiver.request(h.sendNow());
  h.tick();
  const state = h.status();
  assert.ok(state.phase === 'checking');
  h.sender.request({ kind: 'stop', run: state.run });
  h.tick();
  assert.equal(h.receiver.request({ kind: 'status' }).phase, 'stopped');
  h.sendNow();
  assert.throws(() => h.sender.request({ kind: 'stop', run: state.run }));
  assert.equal(h.status().phase, 'waiting');
});
