import { z } from 'zod';
import type { Account, AccountUsage, Provider } from './index.ts';

/**
 * Owners can opt new, automatically assigned chats into a fixed subscription
 * order. Explicit choices, existing conversations and paid API accounts stay
 * outside this pool.
 */
export const drainageProviders = ['codex', 'claude'] as const;
export type DrainageProvider = (typeof drainageProviders)[number];

export const subscriptionOrder = z
  .array(z.uuid())
  .min(1)
  .max(64)
  .refine((ids) => new Set(ids).size === ids.length);
export const accountDrainageSettings = z.strictObject({
  enabled: z.boolean(),
  order: z.strictObject({
    codex: subscriptionOrder.optional(),
    claude: subscriptionOrder.optional(),
  }),
});
export type AccountDrainageSettings = z.infer<typeof accountDrainageSettings>;
export const defaultDrainage: AccountDrainageSettings = { enabled: false, order: {} };
export const drainageChange = z.strictObject({
  previous: accountDrainageSettings,
  next: accountDrainageSettings,
});
export type DrainageChange = z.infer<typeof drainageChange>;

/** Connected subscriptions of each provider, first to drain first. */
export type DrainageOrder = Partial<Record<DrainageProvider, string[]>>;

// Saved order first, then accounts connected since, in the order they were added.
export function drainageOrder(settings: AccountDrainageSettings, accounts: Account[]): DrainageOrder {
  const result: DrainageOrder = {};
  for (const provider of drainageProviders) {
    const usable = accounts.filter(
      (a) =>
        a.provider === provider &&
        a.connected &&
        a.verified &&
        !a.mismatch &&
        !a.unconfirmed &&
        a.billing !== 'api',
    );
    const saved = settings.order[provider] ?? [];
    const ids = [
      ...saved.filter((id) => usable.some((a) => a.id === id)),
      ...usable.map((a) => a.id).filter((id) => !saved.includes(id)),
    ];
    if (ids.length) result[provider] = [...new Set(ids)];
  }
  return result;
}

export function sameOrder(left: DrainageOrder, right: DrainageOrder) {
  return drainageProviders.every((p) => JSON.stringify(left[p]) === JSON.stringify(right[p]));
}

const hour = 3_600_000;
const day = 24 * hour;
const paid = /(?:^|[ ._-])(?:overage|paid|credits?)(?:$|[ ._-])/i;

/**
 * Latest end of a recent, exhausted subscription window, or zero when none
 * applies. Paid allowances never count. A full window without a reset keeps
 * the account out of automatic selection for an hour after the reading.
 */
export function exhaustedUntil(
  usage: readonly AccountUsage[],
  provider: Provider,
  accountId: string,
  now: number,
): number {
  let until = 0;
  for (const account of usage) {
    if (account.accountId !== accountId || account.provider !== provider) continue;
    for (const { label, updatedAt, status, usedPercent, resetsAt } of account.windows) {
      if (paid.test(label) || !Number.isSafeInteger(updatedAt) || updatedAt > now || now - updatedAt >= day)
        continue;
      if (usedPercent !== 100 && status !== 'rejected') continue;
      const reset = resetsAt ?? updatedAt + hour;
      if (Number.isSafeInteger(reset) && reset > now) until = Math.max(until, reset);
    }
  }
  return until;
}

export function accountExhausted(...args: Parameters<typeof exhaustedUntil>) {
  return exhaustedUntil(...args) > 0;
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
