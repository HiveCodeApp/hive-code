import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { peerWake } from '../packages/worker/src/peer-wake.ts';

const a = Buffer.alloc(32, 1).toString('base64url');
const b = Buffer.alloc(32, 2).toString('base64url');
const mac = '02:AB:cd:01:23:45';
const ipv4 = (address: string, internal = false) => ({ family: 'IPv4' as const, address, internal });

class Sender {
  bound?: number;
  source?: string;
  broadcast = false;
  packets: { packet: Buffer; port: number; address: string }[] = [];
  closed = 0;
  ready!: () => void;
  fail!: () => void;
  delayed = false;

  on(_event: 'error', failed: () => void) {
    this.fail = failed;
  }
  bind(port: number, address: string, ready: () => void) {
    this.bound = port;
    this.source = address;
    this.ready = ready;
    if (!this.delayed) ready();
  }
  setBroadcast(enabled: boolean) {
    this.broadcast = enabled;
  }
  send(packet: Buffer, port: number, address: string, done: (error: Error | null) => void) {
    this.packets.push({ packet, port, address });
    done(null);
  }
  close() {
    this.closed++;
  }
}

function fixture(t: TestContext, persistent = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = persistent ? mkdtempSync(join(tmpdir(), 'hive-wake-')) : undefined;
  const file = dir ? join(dir, 'device-link.sqlite') : ':memory:';
  const handles: DatabaseSync[] = [];
  t.after(() => {
    for (const db of handles) if (db.isOpen) db.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  const clock = { ms: 0 };
  const sockets: Sender[] = [];
  const trusted = new Set([a, b]);
  const options = {
    now: () => clock.ms,
    interfaces: () => ({ ethernet: [ipv4('192.168.50.4')] }),
    createSocket: () => {
      const socket = new Sender();
      sockets.push(socket);
      return socket;
    },
  };
  function open() {
    const db = new DatabaseSync(file);
    handles.push(db);
    return { db, wake: peerWake(db, (id) => trusted.has(id), options) };
  }
  return { ...open(), clock, sockets, trusted, options, open };
}

test('only an explicit wake sends one standard packet to the fixed limited broadcast', async (t) => {
  const { db, wake, sockets } = fixture(t);
  assert.equal(wake.configured(a), false);
  await assert.rejects(wake.wake(a));
  for (const value of ['02abcd012345', '02-AB-CD-01-23-45', mac]) {
    assert.equal(wake.set(a, value), undefined);
    assert.equal(wake.configured(a), true);
    assert.deepEqual(wake.configuredInPool([{ id: b }]), []);
    assert.deepEqual(wake.configuredInPool([{ id: a }, { id: b }]), [a]);
    assert.deepEqual(
      { ...db.prepare('SELECT * FROM peer_wake').get() },
      {
        machine: a,
        mac: '02abcd012345',
        attempted: null,
      },
    );
  }
  assert.equal(wake.configured(b), false);
  assert.equal(sockets.length, 0);
  assert.equal(await wake.wake(a), undefined);
  assert.equal(sockets.length, 1);
  const [socket] = sockets;
  assert.equal(socket.bound, 0);
  assert.equal(socket.source, '192.168.50.4');
  assert.equal(socket.broadcast, true);
  assert.equal(socket.closed, 1);
  assert.equal(socket.packets.length, 1);
  const [{ packet, port, address }] = socket.packets;
  assert.equal(port, 9);
  assert.equal(address, '255.255.255.255');
  assert.equal(packet.length, 102);
  assert.deepEqual(packet.subarray(0, 6), Buffer.alloc(6, 0xff));
  for (let i = 6; i < 102; i += 6) assert.deepEqual([...packet.subarray(i, i + 6)], [2, 171, 205, 1, 35, 69]);
});

test('only binds a single unambiguous local private IPv4 address', async (t) => {
  const { db, options, sockets, clock } = fixture(t);
  const others = [
    ipv4('127.0.0.1', true),
    ipv4('10.0.0.1', true),
    ipv4('0.0.0.0'),
    ipv4('169.254.1.1'),
    ipv4('100.64.0.1'),
    ipv4('172.15.1.1'),
    ipv4('172.32.1.1'),
    ipv4('192.169.1.1'),
    ipv4('10.example.com'),
    { family: 'IPv6' as const, address: 'fd00::1', internal: false },
  ];
  let queried = 0;
  let local: ReturnType<typeof ipv4>[] = [];
  const wake = peerWake(db, () => true, {
    ...options,
    interfaces: () => {
      queried++;
      return { other: others, ethernet: local };
    },
  });
  wake.set(a, mac);
  assert.equal(wake.configured(a), true);
  assert.equal(queried, 0);
  for (const candidates of [[], ['10.1.0.1', '192.168.1.1'], ['10.1.0.1', '10.1.0.1']]) {
    local = candidates.map((address) => ipv4(address));
    await assert.rejects(wake.wake(a), /exactly one private IPv4/);
    clock.ms += 60_000;
  }
  assert.equal(sockets.length, 0);
  for (const address of ['172.16.0.2', '172.31.1.2', '10.4.3.2', '192.168.1.2']) {
    local = [ipv4(address)];
    await wake.wake(a);
    assert.equal(sockets.at(-1)?.source, address);
    clock.ms += 60_000;
  }
});

test('requires a canonical trusted peer and an explicit, unicast hardware address', async (t) => {
  const { wake, sockets, trusted, db } = fixture(t);
  for (const id of ['local', a.slice(1), a + '=', 'B'.repeat(43), '/'.repeat(43)]) {
    trusted.add(id);
    assert.throws(() => wake.set(id, mac));
    assert.equal(wake.configured(id), false);
    await assert.rejects(wake.wake(id));
  }
  for (const value of [
    '',
    '000000000000',
    'FF:FF:FF:FF:FF:FF',
    '01-00-5E-00-00-01',
    '33:33:00:00:00:01',
    '02:ab-cd:01:23:45',
    '02:ab:cd:01:23',
    '02:gg:cd:01:23:45',
    mac + ':9',
    'example.com',
    null,
    {},
  ])
    assert.throws(() => wake.set(a, value as string), /valid unicast/);
  assert.equal(wake.configured(a), false);
  wake.set(a, mac);
  db.prepare('UPDATE peer_wake SET mac=?').run('ffffffffffff');
  assert.equal(wake.configured(a), false);
  await assert.rejects(wake.wake(a));
  wake.set(a, mac);
  trusted.delete(a);
  assert.equal(wake.configured(a), false);
  assert.throws(() => wake.set(a, mac));
  await assert.rejects(wake.wake(a));
  wake.forget(a);
  wake.forget(a);
  trusted.add(a);
  assert.equal(wake.configured(a), false);
  assert.equal(sockets.length, 0);
});

test('rate limits span handles, restarts, address edits and removal', async (t) => {
  const { wake, db, open, clock, sockets } = fixture(t, true);
  wake.set(a, mac);
  wake.set(b, '001122334455');
  const second = open();
  await wake.wake(a);
  await assert.rejects(second.wake.wake(a));
  clock.ms = 4_999;
  await assert.rejects(second.wake.wake(b));
  clock.ms++;
  await second.wake.wake(b);
  wake.set(a, '001122334466');
  await assert.rejects(wake.wake(a));
  wake.forget(a);
  assert.equal(db.prepare('SELECT mac FROM peer_wake WHERE machine=?').get(a)?.mac, null);
  db.close();
  second.db.close();
  const restarted = open().wake;
  assert.equal(restarted.configured(a), false);
  assert.equal(restarted.configured(b), true);
  restarted.set(a, mac);
  clock.ms = 59_999;
  await assert.rejects(restarted.wake(a));
  clock.ms++;
  await restarted.wake(a);
  assert.equal(sockets.length, 3);
});

test('rechecks trust and settings before sending and blocks overlapping attempts', async (t) => {
  const { db, trusted, options, clock } = fixture(t);
  const socket = new Sender();
  socket.delayed = true;
  const wake = peerWake(db, (id) => trusted.has(id), { ...options, createSocket: () => socket });
  wake.set(a, mac);
  wake.set(b, mac);
  const attempt = wake.wake(a);
  clock.ms += 60_000;
  await assert.rejects(wake.wake(b), /already in progress/);
  trusted.delete(a);
  socket.ready();
  await assert.rejects(attempt);
  const next = wake.wake(b);
  wake.forget(b);
  socket.ready();
  await assert.rejects(next);
  assert.equal(socket.closed, 2);
  assert.equal(socket.packets.length, 0);
});

test('timeouts and all socket failures close once, hide details and consume the cooldown', async (t) => {
  const { db, options, clock } = fixture(t);
  const detail = Error('private interface details ' + mac);
  for (const phase of ['bind', 'broadcast', 'send', 'callback', 'error', 'timeout']) {
    const socket = new Sender();
    const fail = () => {
      throw detail;
    };
    if (phase === 'bind') socket.bind = fail;
    if (phase === 'broadcast') socket.setBroadcast = fail;
    if (phase === 'send') socket.send = fail;
    if (phase === 'callback') socket.send = (_packet, _port, _address, done) => done(detail);
    socket.delayed = phase === 'error' || phase === 'timeout';
    const wake = peerWake(db, () => true, { ...options, createSocket: () => socket });
    wake.set(a, mac);
    const attempt = wake.wake(a);
    if (phase === 'error') socket.fail();
    if (phase === 'timeout') t.mock.timers.tick(2_000);
    await assert.rejects(attempt, { message: 'Could not send the wake packet.' });
    if (socket.delayed) socket.ready();
    socket.fail();
    assert.equal(socket.packets.length, 0);
    assert.equal(socket.closed, 1);
    await assert.rejects(wake.wake(a), /Wait a minute/);
    clock.ms += 60_000;
  }
});
