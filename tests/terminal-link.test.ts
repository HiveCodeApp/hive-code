import assert from 'node:assert/strict';
import test from 'node:test';
import { linkShortcut, terminalLink } from '../apps/desktop/src/terminal-link.ts';

test('terminal links accept only explicit HTTP(S) destinations and known actions', () => {
  assert.deepEqual(terminalLink('http://[::1]:8000', 'hive'), {
    url: 'http://[::1]:8000/',
    target: 'hive',
  });
  assert.deepEqual(terminalLink('HTTPS://EXAMPLE.ORG/a?b=c#d', 'external'), {
    url: 'https://example.org/a?b=c#d',
    target: 'external',
  });
  assert.equal(terminalLink('https://example.org/', 'shell'), undefined);
  for (const value of [
    null,
    42,
    '/relative',
    '//example.org',
    'file:///C:/',
    'javascript:alert(1)',
    'https://name@example.org',
    'https://:pass@example.org',
    'http://example.org\n',
    'https://bad host',
    'http://example.org\\path',
    'https:///example.org',
    'mailto:person@example.org',
  ]) {
    for (const target of ['hive', 'external']) assert.equal(terminalLink(value, target), undefined);
  }
});

test('plain click offers a choice and Ctrl or Command shortcuts select a destination', () => {
  for (const shiftKey of [false, true]) {
    assert.equal(linkShortcut({ ctrlKey: false, metaKey: false, shiftKey }), undefined);
    for (const ctrlKey of [false, true]) {
      assert.equal(linkShortcut({ ctrlKey, metaKey: !ctrlKey, shiftKey }), shiftKey ? 'external' : 'hive');
    }
  }
});
