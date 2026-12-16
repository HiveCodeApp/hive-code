import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { expoSender, openPhoneAlerts } from '../apps/server/src/phone-alerts.ts';

const first = 'ExpoPushToken[fixture_phone-one]';
const second = 'ExponentPushToken[fixture_phone-two]';
const off = { enabled: false, subscribed: false };
const allowed = { enabled: true, subscribed: false };
const subscribed = { enabled: true, subscribed: true };

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-alerts-'));
  const file = join(root, 'phone-alerts.sqlite');
  const trusted = new Set(['one', 'two']);
  const sent: string[] = [];
  let now = 100_000;
  const handles: ReturnType<typeof openPhoneAlerts>[] = [];
  function open(
    audience = 'project',
    send: ReturnType<typeof expoSender> = async (token) => {
      sent.push(token);
      return 'ok';
    },
  ) {
    const handle = openPhoneAlerts(
      root,
      audience,
      (id) => trusted.has(id),
      send,
      () => now,
    );
    handles.push(handle);
    return handle;
  }
  t.after(async () => {
    for (const handle of handles) await handle.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return { open, file, trusted, sent, advance: (ms = 30_000) => (now += ms) };
}

test('owner and phone consent must match one paired key and only future decisions can alert', async (t) => {
  const { open, file, sent, advance } = fixture(t);
  const alerts = open();
  alerts.update([]);
  alerts.update(['old']);
  assert.deepEqual(alerts.settings('one'), off);
  assert.throws(() => alerts.enable('unknown', true));
  assert.throws(() => alerts.subscribe('one', first));
  assert.equal(existsSync(file), false);
  alerts.enable('one', true);
  assert.throws(() => alerts.subscribe('two', second));
  alerts.update(['old', 'before-subscription']);
  assert.deepEqual(alerts.settings('one'), allowed);
  alerts.subscribe('one', first);
  alerts.enable('one', true);
  assert.deepEqual(alerts.settings('one'), subscribed);
  alerts.update(['before-subscription', 'old']);
  assert.deepEqual(sent, []);
  alerts.update(['before-subscription', 'new', 'also-new', 'new']);
  await setImmediate();
  alerts.update(['new']);
  advance(29_999);
  alerts.update(['new', 'in-burst']);
  advance(1);
  alerts.update(['in-burst']);
  assert.deepEqual(sent, [first]);
  alerts.update(['next']);
  assert.deepEqual(sent, [first, first]);
  alerts.subscribe('one', null);
  assert.deepEqual(alerts.settings('one'), allowed);
  advance();
  alerts.update(['while-unsubscribed']);
  alerts.subscribe('one', first);
  alerts.update(['while-unsubscribed']);
  alerts.enable('one', false);
  assert.deepEqual(alerts.settings('one'), off);
  alerts.enable('one', true);
  assert.deepEqual(alerts.settings('one'), allowed);
  alerts.update(['after-disable']);
  assert.deepEqual(sent, [first, first]);
  assert.ok(!readFileSync(file).includes(first));
});

test('strict tokens, unique per audience, never replace an existing subscription on failure', (t) => {
  const { open } = fixture(t);
  const alerts = open();
  alerts.enable('one', true);
  alerts.enable('two', true);
  for (const token of [
    '',
    'ExpoPushToken[]',
    'https://example.invalid',
    'ExpoPushToken[a/b]',
    'ExpoPushToken[a b]',
    'ExpoPushToken[💻]',
    first + '\n',
    first + second,
    'ExpoPushToken[' + 'a'.repeat(512) + ']',
  ])
    assert.throws(() => alerts.subscribe('one', token));
  assert.deepEqual(alerts.settings('one'), allowed);
  alerts.subscribe('one', first);
  alerts.subscribe('two', second);
  assert.throws(() => alerts.subscribe('one', second));
  assert.deepEqual(alerts.settings('one'), subscribed);
  assert.deepEqual(alerts.settings('two'), subscribed);
});

test('restart and another handle cannot replay recent decisions or bypass the per-phone cooldown', async (t) => {
  const { open, file, sent, advance } = fixture(t);
  const alerts = open();
  alerts.enable('one', true);
  alerts.subscribe('one', first);
  alerts.update(['at-startup']);
  assert.deepEqual(sent, []);
  const decision = 'a-private-approval-id';
  alerts.update([decision]);
  await alerts.close();
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);
  assert.ok(!readFileSync(file).includes(decision));
  const next = open();
  assert.deepEqual(next.settings('one'), subscribed);
  next.update([]);
  next.update(['too-soon']);
  advance();
  next.update([decision]);
  assert.deepEqual(sent, [first]);
  const peer = open();
  peer.update([]);
  next.update(['fresh']);
  advance();
  peer.update(['fresh']);
  assert.deepEqual(sent, [first, first]);
  const other = open('other');
  assert.deepEqual(other.settings('one'), off);
  other.enable('one', true);
  other.subscribe('one', first);
  other.update([]);
  other.update([decision]);
  assert.deepEqual(sent, [first, first, first]);
  peer.revoke('one');
  assert.deepEqual(next.settings('one'), off);
  assert.deepEqual(other.settings('one'), subscribed);
});

test('revocation, token changes, disabling and shutdown cancel outstanding deliveries', async (t) => {
  const { open, advance, trusted } = fixture(t);
  const signals: AbortSignal[] = [];
  const alerts = open('project', (_token, signal) => {
    signals.push(signal);
    return new Promise(() => {});
  });
  alerts.enable('one', true);
  alerts.subscribe('one', first);
  alerts.update([]);
  for (const cancel of [
    () => alerts.subscribe('one', second),
    () => alerts.subscribe('one', null),
    () => alerts.enable('one', false),
    () => alerts.revoke('one'),
    () => alerts.close(),
  ]) {
    alerts.enable('one', true);
    alerts.subscribe('one', first);
    advance();
    alerts.update(['fresh-' + signals.length]);
    assert.equal(signals.at(-1)?.aborted, false);
    await cancel();
    assert.equal(signals.at(-1)?.aborted, true);
    await setImmediate();
  }
  assert.equal(signals.length, 5);
  const other = open();
  other.update([]);
  trusted.clear();
  advance();
  other.update(['after-trust-was-revoked']);
  trusted.add('one');
  assert.deepEqual(other.settings('one'), off);
});

test('delivery failures stay local and invalid tickets clear only the matching token', async (t) => {
  const { open, advance } = fixture(t);
  let count = 0;
  const alerts = open('project', async () => {
    if (++count === 1) throw Error('Offline');
    return count === 2 ? 'retry' : 'invalid';
  });
  alerts.enable('one', true);
  alerts.subscribe('one', first);
  alerts.update([]);
  for (const decision of ['offline', 'retry', 'invalid']) {
    alerts.update([decision]);
    await setImmediate();
    advance();
    alerts.update([decision]);
    assert.deepEqual(alerts.settings('one'), decision === 'invalid' ? allowed : subscribed);
  }
  alerts.update(['after-invalid']);
  assert.equal(count, 3);
});

test('Expo receives only a short-lived generic alert via the fixed HTTPS endpoint', async () => {
  const signal = new AbortController().signal;
  let reply = JSON.stringify({ data: { status: 'ok' } });
  const send = expoSender(async (url, options) => {
    assert.equal(url, 'https://exp.host/--/api/v2/push/send');
    assert.deepEqual(options, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: first,
        title: 'Hive',
        body: 'A decision is waiting on your computer.',
        ttl: 60,
      }),
      signal,
    });
    return new Response(reply);
  });
  assert.equal(await send(first, signal), 'ok');
  reply = JSON.stringify({ data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }] });
  assert.equal(await send(first, signal), 'invalid');
  reply = JSON.stringify({ data: { status: 'error', details: { error: 'MessageRateExceeded' } } });
  assert.equal(await send(first, signal), 'retry');
  reply = 'x'.repeat(8193);
  assert.equal(await send(first, signal), 'retry');
});

test('a substituted alerts database stays untouched and cannot disrupt the engine', (t) => {
  const { open, file } = fixture(t);
  writeFileSync(file + '.original', 'untouched', { mode: 0o600 });
  linkSync(file + '.original', file);
  const alerts = open();
  assert.throws(() => alerts.enable('one', true));
  alerts.update([]);
  alerts.update(['decision']);
  assert.equal(readFileSync(file, 'utf8'), 'untouched');
});
