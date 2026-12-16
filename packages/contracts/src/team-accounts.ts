type Member = { provider: string; accountId?: string };

/**
 * A team uses one account per provider, so one request never spreads over
 * several subscriptions of the same kind. Returns the provider that breaks this.
 * Members without an account cannot conflict.
 */
export function mixedProvider<T extends Member>(members: readonly T[]): T['provider'] | undefined {
  const accounts = new Map<string, string>();
  for (const { provider, accountId } of members) {
    if (!accountId) continue;
    const known = accounts.get(provider);
    if (known && known !== accountId) return provider;
    accounts.set(provider, accountId);
  }
}
