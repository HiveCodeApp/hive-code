import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, validateShortcut } from '../apps/web/src/shortcuts.ts';
import { createShortcutMatcher, isShortcut, ariaShortcut } from '../packages/contracts/src/shortcut-keys.ts';

test('shortcut assignments protect typing and reject ambiguous prefixes in either direction', () => {
  const bindings = { ...defaults, search: ['Ctrl+J', 'S'] };
  for (const keys of [['Ctrl+J'], ['Ctrl+J', 'S'], ['Ctrl+J', 'S', 'T']]) {
    assert.match(validateShortcut('focus', keys, bindings)!, /Find a thread/);
  }
  assert.equal(validateShortcut('focus', ['Ctrl+J', 'M'], bindings), undefined);
  assert.equal(validateShortcut('focus', [], bindings), undefined);
  assert.ok(validateShortcut('sendVoice', ['Enter'], bindings));
  assert.ok(validateShortcut('sendVoice', ['Y'], bindings));
  assert.ok(validateShortcut('send', ['Ctrl+C'], bindings));
  assert.ok(validateShortcut('send', ['Shift+Enter'], bindings));
  assert.ok(!isShortcut(['Ctrl+J', 'S', 'T', 'U']));
  assert.ok(!isShortcut(['Ctrl+J', null]));
  assert.equal(ariaShortcut(['Ctrl+Shift+D']), 'Control+Shift+D');
  assert.equal(ariaShortcut(['Ctrl+J', 'S']), undefined);
});

test('matching supports shared first strokes, resets, and retries a mismatched stroke', () => {
  const matcher = createShortcutMatcher<'focus' | 'send' | 'search'>();
  const bindings = { focus: ['Ctrl+J', 'G', 'M'], search: ['Ctrl+J', 'S'], send: ['Enter'] };
  const match = (key: string) => matcher.match(key, bindings);
  assert.equal(match('Ctrl+J'), 'pending');
  assert.equal(match('G'), 'pending');
  assert.equal(match('M'), 'focus');
  assert.equal(match('M'), undefined);
  assert.equal(match('Ctrl+J'), 'pending');
  matcher.reset();
  assert.equal(match('S'), undefined);
  assert.equal(match('Ctrl+J'), 'pending');
  assert.equal(match('Ctrl+J'), 'pending');
  assert.equal(match('S'), 'search');
  assert.equal(match('Enter'), 'send');
});
