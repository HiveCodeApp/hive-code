import { z } from 'zod';
import type { Account, AccountUsage, Provider } from './index.ts';

/**
 * Account drainage: instead of choosing an account for every thread, Hive uses
 * one account of a provider until its usage runs out, then continues on the next
 * account in the owner's order. Turning it off keeps each thread on the account
 * the owner picked.
 */
export const drainageProviders = ['codex', 'claude'] as const;
export type DrainageProvider = (typeof drainageProviders)[number];

export const accountDrainageSettings = z.strictObject({
  enabled: z.boolean(),
  order: z.strictObject({
    codex: z.array(z.uuid()).max(64).optional(),
    claude: z.array(z.uuid()).max(64).optional(),
  }),
});
export type AccountDrainageSettings = z.infer<typeof accountDrainageSettings>;
export const defaultDrainage: AccountDrainageSettings = { enabled: true, order: {} };

/** Connected accounts of each provider, first to drain first. */
export type DrainageOrder = Partial<Record<DrainageProvider, string[]>>;

// Saved order first, then accounts connected since, in the order they were added.
export function drainageOrder(settings: AccountDrainageSettings, accounts: Account[]): DrainageOrder {
  const result: DrainageOrder = {};
  for (const provider of drainageProviders) {
    const usable = accounts.filter((a) => a.provider === provider && a.connected && !a.mismatch);
    const saved = settings.order[provider] ?? [];
    const ids = [
      ...saved.filter((id) => usable.some((a) => a.id === id)),
      ...usable.map((a) => a.id).filter((id) => !saved.includes(id)),
    ];
    if (ids.length) result[provider] = [...new Set(ids)];
  }
  return result;
}

const hour = 3_600_000;
const day = 24 * hour;
const paid = /(?:^|[ ._-])(?:overage|paid|credits?)(?:$|[ ._-])/i;

/**
 * True while a recent reading says a subscription window of this account is
 * used up. Paid allowances never count. A full window with no reported reset
 * counts for an hour after the reading.
 */
export function accountExhausted(
  usage: readonly AccountUsage[],
  provider: Provider,
  accountId: string,
  now: number,
): boolean {
  for (const account of usage) {
    if (account.accountId !== accountId || account.provider !== provider) continue;
    for (const { label, updatedAt, status, usedPercent, resetsAt } of account.windows) {
      if (paid.test(label) || updatedAt > now || now - updatedAt >= day) continue;
      if (usedPercent !== 100 && status !== 'rejected') continue;
      if (resetsAt !== undefined ? resetsAt > now : now - updatedAt < hour) return true;
    }
  }
  return false;
}

/** The first account in the order with usage left, or undefined when all are spent. */
export function drainTarget(
  order: DrainageOrder,
  provider: Provider,
  spent: (accountId: string) => boolean,
): string | undefined {
  if (provider === 'demo') return;
  return order[provider]?.find((id) => !spent(id));
}
