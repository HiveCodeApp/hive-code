import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openLook } from '../apps/desktop/src/look-store.ts';

test('a failed preference save keeps the live choices and retries on the next page switch', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-look-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'look.json');
  const old = { 'hive.theme': 'dark' };
  writeFileSync(file, JSON.stringify(old));
  const store = openLook(file);
  assert.deepEqual(store.read(true), {});
  assert.deepEqual(store.read(false), old);

  // A directory at the destination reliably prevents replacement, even under privileged CI.
  rmSync(file);
  mkdirSync(file);
  const choice = { 'hive.theme': 'light', 'hive.readAloudVoice': '' };
  assert.deepEqual(store.write({ ...choice, unrelated: 'ignored' }, true), choice);
  assert.deepEqual(store.read(false), choice);
  assert.deepEqual(store.read(true), choice);
  assert.deepEqual(readdirSync(root), ['look.json']);
  rmSync(file, { recursive: true });
  store.write(choice, false);
  assert.deepEqual(openLook(file).read(true), choice);
});
