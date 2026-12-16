import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  existsSync,
  writeFileSync,
  symlinkSync,
  unlinkSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openDeviceLink } from '../apps/server/src/device-link.ts';
import { openDeviceSync } from '../apps/server/src/device-sync.ts';
import { coordinator, openMachinePool } from '../apps/server/src/pool.ts';

const sample = () => ({
  capabilities: { os: 'Windows', arch: 'x64', logicalCores: 8, memoryBytes: 8000, gpus: [], encoders: [] },
  activity: { cpuPercent: 15, agents: 2, memoryAvailable: 5000, diskTotal: 80000, diskAvailable: 70000 },
});

function setup(t: TestContext) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'hive-sync-')));
  const a = mkdtempSync(join(base, 'a-')),
    b = mkdtempSync(join(base, 'b-')),
    folder = mkdtempSync(join(base, 'shared-'));
  const receiver = openDeviceLink(a),
    sender = openDeviceLink(b);
  const pool = openMachinePool(a);
  const inbound = openDeviceSync(a, receiver, sample);
  let samples = 0;
  const publish = () =>
    openDeviceSync(b, sender, () => {
      samples++;
      return sample();
    });
  const outbound = publish();
  t.after(() => {
    inbound.close();
    outbound.close();
    pool.close();
    sender.close();
    receiver.close();
    rmSync(base, { recursive: true, force: true });
  });
  const invite = receiver.request({ kind: 'invite' });
  const response = sender.request({ kind: 'join', name: 'Office', code: invite.code });
  receiver.request({ kind: 'submit', code: response.code });
  const target = coordinator(a);
  const path = join(folder, `hive-v1-${target}-${sender.deviceId}.json`);
  const approve = () => receiver.request({ kind: 'approve', id: sender.deviceId });
  return {
    base,
    b,
    folder,
    path,
    receiver,
    sender,
    target,
    pool,
    inbound,
    outbound,
    approve,
    publish,
    samples: () => samples,
  };
}

test('activity exchange requires explicit configuration and approval, then drops repeats and respects revocation', async (t) => {
  const h = setup(t);
  await h.outbound.tick();
  assert.equal(h.samples(), 0);
  assert.ok(!existsSync(h.path));
  h.inbound.configure(h.folder);
  h.outbound.configure(h.folder);
  await Promise.all([h.outbound.tick(), h.outbound.tick()]);
  assert.equal(h.samples(), 1);
  assert.ok(h.outbound.status().lastSync);
  const sent = readFileSync(h.path, 'utf8');
  assert.doesNotMatch(sent, /PRIVATE KEY|token|Office|hive-invite|hive-response/);
  assert.ok(h.sender.owns(JSON.parse(sent), h.target));
  await h.inbound.tick();
  assert.equal(h.inbound.status().lastSync, null);
  h.approve();
  await h.inbound.tick();
  const accepted = h.inbound.status().lastSync;
  assert.ok(accepted);
  assert.equal(h.pool.machines()[0].activity?.agents, 2);
  await h.inbound.tick();
  assert.equal(h.inbound.status().lastSync, accepted);
  assert.equal(h.inbound.status().error, undefined);
  h.receiver.request({ kind: 'revoke', id: h.sender.deviceId });
  await h.outbound.tick();
  assert.notEqual(readFileSync(h.path, 'utf8'), sent);
  await h.inbound.tick();
  assert.deepEqual(h.pool.machines(), []);
  const previous = readFileSync(h.path, 'utf8');
  h.sender.request({ kind: 'leave', id: h.target });
  await h.outbound.tick();
  assert.equal(readFileSync(h.path, 'utf8'), previous);
});

test('an explicit folder persists privately and disabling stops queued work and survives a restart', async (t) => {
  const h = setup(t);
  assert.throws(() => h.outbound.configure('relative/path'));
  assert.throws(() => h.outbound.configure(h.b));
  assert.throws(() => h.outbound.configure(h.base));
  h.outbound.configure(h.folder);
  if (process.platform !== 'win32') assert.equal(statSync(join(h.b, 'device-sync.json')).mode & 0o077, 0);
  h.outbound.close();
  const reopened = h.publish();
  assert.equal(reopened.status().folder, realpathSync.native(h.folder));
  const pending = reopened.tick();
  reopened.configure('');
  await pending;
  assert.ok(!existsSync(h.path));
  reopened.close();
  const disabled = h.publish();
  assert.equal(disabled.status().folder, '');
  await disabled.tick();
  assert.equal(h.samples(), 0);
  disabled.close();
});

test('sync never replaces unrelated or oversized files and rejects tampering without blocking a later good report', async (t) => {
  const h = setup(t);
  h.approve();
  h.outbound.configure(h.folder);
  h.inbound.configure(h.folder);
  const foreign = join(h.folder, 'notes.json');
  writeFileSync(foreign, 'do not touch');
  await h.outbound.tick();
  const original = readFileSync(h.path, 'utf8');
  for (const text of ['{}', 'x'.repeat(65537), original.replace('Windows', 'changed')]) {
    writeFileSync(h.path, text);
    await h.inbound.tick();
    assert.equal(h.pool.machines()[0].activity, null);
    await h.outbound.tick();
    assert.ok(h.outbound.status().error);
    assert.equal(readFileSync(h.path, 'utf8'), text);
  }
  writeFileSync(h.path, original);
  await h.outbound.tick();
  await h.inbound.tick();
  assert.equal(h.outbound.status().error, undefined);
  assert.equal(h.inbound.status().error, undefined);
  assert.equal(h.pool.machines()[0].activity?.agents, 2);
  assert.equal(readFileSync(foreign, 'utf8'), 'do not touch');
});

test(
  'symbolic links cannot redirect the folder or a report',
  { skip: process.platform === 'win32' },
  async (t) => {
    const h = setup(t);
    h.approve();
    const alias = join(h.base, 'alias');
    symlinkSync(h.folder, alias, 'dir');
    assert.throws(() => h.outbound.configure(alias));
    h.outbound.configure(h.folder);
    h.inbound.configure(h.folder);
    await h.outbound.tick();
    const genuine = readFileSync(h.path, 'utf8');
    const file = join(h.base, 'elsewhere');
    writeFileSync(file, genuine);
    unlinkSync(h.path);
    symlinkSync(file, h.path);
    await h.inbound.tick();
    await h.outbound.tick();
    assert.ok(h.outbound.status().error);
    assert.ok(h.inbound.status().error);
    assert.equal(readFileSync(file, 'utf8'), genuine);
    assert.equal(h.pool.machines()[0].activity, null);
  },
);

test('a project overlapping the selected folder blocks both a saved setting and a new opt-in', async (t) => {
  const h = setup(t);
  h.outbound.configure(h.folder);
  h.outbound.close();
  const project = mkdtempSync(join(h.folder, 'project-'));
  const guard = openDeviceSync(h.b, h.sender, sample, project);
  try {
    assert.equal(guard.status().folder, '');
    assert.ok(guard.status().error);
    assert.throws(() => guard.configure(h.folder));
    assert.throws(() => guard.configure(project));
    assert.throws(() => guard.configure(mkdtempSync(join(project, 'child-'))));
    await guard.tick();
    assert.ok(!existsSync(h.path));
    guard.configure('');
  } finally {
    guard.close();
  }
});

test('folder aliases cannot route reports through a junction or symlinked parent', (t) => {
  const h = setup(t);
  const alias = join(h.base, 'alias-parent');
  const child = mkdtempSync(join(h.folder, 'child-'));
  symlinkSync(h.folder, alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => h.outbound.configure(alias));
  assert.throws(() => h.outbound.configure(join(alias, child.slice(h.folder.length + 1))));
  assert.equal(h.outbound.status().folder, '');
});
