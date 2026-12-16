import type { Reviewer } from '../../../packages/contracts/src/index.ts';
import type { ProfileCard } from '../../../packages/contracts/src/personal.ts';

type Selection = Pick<Reviewer, 'provider' | 'accountId'>;

// The lead owns its provider. Otherwise an explicit edit wins, then the first
// account in a restored team, matching the engine's order for older teams.
export function alignTeam(
  reviewers: Reviewer[],
  lead: Selection,
  profiles: ProfileCard[],
  edit?: Selection & { index: number },
): Reviewer[] {
  const ids = new Map([[lead.provider, lead.accountId]]);
  if (edit && edit.provider !== lead.provider) ids.set(edit.provider, edit.accountId);
  for (const r of reviewers) {
    if (!ids.get(r.provider) && r.accountId) ids.set(r.provider, r.accountId);
  }
  return reviewers.map((r, index) => {
    const provider = edit?.index === index ? edit.provider : r.provider;
    const accountId = ids.get(provider);
    if (provider === r.provider && accountId === r.accountId) return r;
    const profile = profiles.find((p) => p.id === r.profile?.id && p.revision === r.profile.revision);
    return {
      ...r,
      provider,
      accountId,
      model: undefined,
      profile: profile && !profile.preference ? r.profile : undefined,
    };
  });
}
