import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Profiles } from '../apps/server/src/profiles.ts';

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

test('the host notices a finished sign-in without the settings screen asking', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const root = mkdtempSync(join(tmpdir(), 'hive-sign-in-watch-'));
  const signedIn = new Set<string>();
  const checks = new Map<string, number>();
  let notices = 0;
  const profiles = new Profiles(root, ['claude'], () => notices++, new AbortController().signal, undefined, {
    models: async () => [],
    effort: async () => undefined,
    inspect: async (_provider, path) => {
      const id = path.split(/[\\/]/).pop()!;
      checks.set(id, (checks.get(id) ?? 0) + 1);
      return signedIn.has(id) ? { email: 'owner@example.invalid', plan: 'max' } : undefined;
    },
  });
  ctx.after(() => {
    profiles.close();
    rmSync(root, { recursive: true, force: true });
  });
  const request = (body: unknown) => profiles.request(body, () => false);
  const account = (id: string) => profiles.list().find((a) => a.id === id)!;

  const work = (await request({ kind: 'add', provider: 'claude', label: 'Work' })) as string;
  const idle = (await request({ kind: 'add', provider: 'claude', label: 'Idle' })) as string;
  assert.match(String(await request({ kind: 'instructions', id: work })), /claude auth login/);
  await request({ kind: 'instructions', id: idle });

  // Still signing in: checked, but nothing new to tell the windows.
  const quiet = notices;
  ctx.mock.timers.tick(4000);
  await flush();
  assert.equal(checks.get(work), 1);
  assert.equal(notices, quiet);
  assert.equal(account(work).verified, false);

  // The terminal finishes. The next check shows the account, ready to confirm.
  signedIn.add(work);
  ctx.mock.timers.tick(4000);
  await flush();
  assert.equal(account(work).verified, true);
  assert.equal(account(work).email, 'owner@example.invalid');
  assert.ok(notices > quiet);

  // A verified account is no longer checked. One never finished stops after 20 minutes.
  for (let i = 0; i < 400; i++) {
    ctx.mock.timers.tick(4000);
    await flush();
  }
  assert.equal(checks.get(work), 2);
  const stopped = checks.get(idle)!;
  assert.ok(stopped >= 290 && stopped <= 301, String(stopped));
  ctx.mock.timers.tick(60000);
  await flush();
  assert.equal(checks.get(idle), stopped);

  // Confirming still works from what the host found.
  await request({ kind: 'confirm', id: work });
  assert.equal(account(work).connected, true);
});
