import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isPhonePage,
  makeForward,
  maxForwards,
  phoneUrl,
  pushRequest,
  readForwards,
} from '../apps/mobile/forward.ts';

test('machine shortcuts use a short label and an explicit decimal port', () => {
  assert.deepEqual(makeForward('  Studio  ', '1024'), { label: 'Studio', port: 1024 });
  assert.deepEqual(makeForward('München', '65535'), { label: 'München', port: 65535 });
  for (const port of [
    '',
    '1023',
    '65536',
    '04317',
    '4317 ',
    '4317\n',
    '4e3',
    '0x1000',
    '4321.5',
    '10.0.0.1:4317',
    '4317/',
  ]) {
    assert.equal(makeForward('Home', port), undefined);
  }
  for (const label of ['', '   ', 'A\nB', 'Desk\u202e', 'a'.repeat(41)]) {
    assert.equal(makeForward(label, '4317'), undefined);
  }
  for (const port of [NaN, Infinity, 0, 1023, 4317.2, 65536]) {
    assert.throws(() => phoneUrl(port), RangeError);
    assert.equal(isPhonePage(port, undefined), false);
  }
});

test('saved shortcuts are bounded, deduplicated by origin and contain only label and port', () => {
  for (const data of [null, 'broken', '{}', '[null,0,{"port":"4317","label":"Name"}]']) {
    assert.deepEqual(readForwards(data), []);
  }
  const stored = [
    { label: ' First ', port: 4317, url: 'https://example.com/', extra: 'ignored' },
    { label: 'Alias', port: 4317 },
    { label: 'Invalid', port: 80 },
    ...Array.from({ length: 9 }, (_, i) => ({ label: 'Lab', port: 5000 + i })),
  ];
  const saved = readForwards(JSON.stringify(stored));
  assert.equal(saved.length, maxForwards);
  assert.deepEqual(saved[0], { label: 'First', port: 4317 });
  assert.deepEqual(saved[1], { label: 'Lab', port: 5000 });
});

const page = 'http://127.0.0.1:4317/phone';
const request = 'f3787d4b-2621-4bf7-85d0-976cdd89cdad';
const message = { kind: 'hive-phone-push', request };

test('only the active literal loopback phone URL can navigate or request notifications', () => {
  assert.equal(phoneUrl(4317), page);
  assert.equal(isPhonePage(4317, page), true);
  assert.equal(pushRequest(4317, page, JSON.stringify(message)), request);
  for (const url of [
    undefined,
    'about:blank',
    'file:///phone',
    'javascript:void(0)',
    'data:text/html,phone',
    'http://127.0.0.1:4317/',
    'http://127.0.0.1:4317/phone.html',
    'http://127.0.0.1:4317/api/phone/request',
    'http://localhost:4317/phone',
    'http://127.0.0.1:4318/phone',
    page.replace('/phone', '@evil.example/phone'),
    'https://127.0.0.1:4317/phone',
    'http://127.0.0.1.evil.example:4317/phone',
    page + '/',
    page + '?x=1',
    page + '#anchor',
    page + '/..',
  ]) {
    assert.equal(isPhonePage(4317, url), false);
    assert.equal(pushRequest(4317, url, JSON.stringify(message)), undefined);
  }
});

test('the push bridge accepts only the request envelope and a UUID', () => {
  for (const data of [
    message,
    null,
    'null',
    'not JSON',
    '[]',
    JSON.stringify([message]),
    JSON.stringify({ request }),
    JSON.stringify({ ...message, kind: 'open' }),
    JSON.stringify({ ...message, token: 'extra' }),
    JSON.stringify({ ...message, request: 1 }),
    JSON.stringify({ ...message, request: 'bad' }),
    JSON.stringify({ ...message, request: request + '"' }),
    ' '.repeat(200) + JSON.stringify(message),
  ]) {
    assert.equal(pushRequest(4317, page, data), undefined);
  }
});

test('Android sourceOrigin requires the exact active phone page and matching port', () => {
  const origin = 'http://127.0.0.1:4317';
  const data = JSON.stringify(message);
  assert.equal(pushRequest(4317, origin, data), undefined);
  assert.equal(pushRequest(4317, origin, data, page), request);
  assert.equal(pushRequest(4317, origin, data, origin + '/'), undefined);
  assert.equal(pushRequest(4317, origin, data, phoneUrl(4318)), undefined);
  assert.equal(pushRequest(4317, origin + '/', data, page), undefined);
  assert.equal(pushRequest(4317, 'http://127.0.0.1:4318', data, page), undefined);
});
