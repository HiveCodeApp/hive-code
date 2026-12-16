import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { microphonePermission } from '../apps/desktop/src/microphone.ts';

test('desktop remembers only explicit microphone grants across launches until forgotten', (ctx) => {
  const profile = mkdtempSync(join(tmpdir(), 'hive-mic-'));
  ctx.after(() => rmSync(profile, { recursive: true, force: true }));
  const unexpected = () => assert.fail('Unexpected permission prompt');
  assert.equal(
    microphonePermission(profile).request(() => false),
    false,
  );
  const first = microphonePermission(profile);
  assert.equal(
    first.request(() => true),
    true,
  );
  assert.equal(first.request(unexpected), true);
  const reopened = microphonePermission(profile);
  assert.equal(reopened.request(unexpected), true);
  reopened.forget();
  assert.equal(
    reopened.request(() => false),
    false,
  );
  assert.equal(
    microphonePermission(profile).request(() => false),
    false,
  );
});
