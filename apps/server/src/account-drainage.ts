import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  accountDrainageSettings,
  defaultDrainage,
  drainageChange,
  drainageOrder,
  sameOrder,
  type AccountDrainageSettings,
} from '../../../packages/contracts/src/account-drainage.ts';
import type { Account } from '../../../packages/contracts/src/index.ts';

export function accountDrainage(
  root: string | undefined,
  profiles: { checking: boolean; list(): Account[] },
) {
  const file = root && join(root, 'account-drainage.json');
  let saved: AccountDrainageSettings = defaultDrainage;
  if (file) {
    try {
      saved = accountDrainageSettings.parse(JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      // A missing or unreadable preference can't grant a change of account.
    }
  }
  function read() {
    const order = drainageOrder(saved, profiles.list());
    // Show new profiles to the owner. They don't join the approved order
    // until the owner has reviewed and saved the complete list again.
    const enabled = saved.enabled && !profiles.checking && sameOrder(saved.order, order);
    return { enabled, order };
  }
  function save(raw: unknown) {
    const parsed = drainageChange.safeParse(raw);
    if (!parsed.success) return 'invalid';
    const { previous, next } = parsed.data;
    const current = read();
    if (
      profiles.checking ||
      previous.enabled !== current.enabled ||
      !sameOrder(previous.order, current.order) ||
      !sameOrder(next.order, drainageOrder(next, profiles.list()))
    )
      return 'stale';
    if (file) {
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        writeFileSync(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
        renameSync(temporary, file);
      } catch {
        try {
          rmSync(temporary, { force: true });
        } catch {
          // Keep the previously committed settings in use.
        }
        return 'storage';
      }
    }
    saved = next;
    return 'ok';
  }
  return { read, save };
}
