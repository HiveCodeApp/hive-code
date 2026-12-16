import type { Account } from '../../../packages/contracts/src/index.ts';

export const accountLabel = (account: Account) =>
  account.billing === 'api' ? account.label + ' · API billing' : account.label;

export const accountPlan = (account: Account) => (account.billing === 'api' ? 'API billing' : account.plan);
