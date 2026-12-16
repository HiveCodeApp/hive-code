// A single owner-authored profile in one project. The version is the only
// profile data recorded with a thread, including while it waits for capacity.
export type Specialist = {
  version: number;
  enabled: boolean;
  name: string;
  instructions: string;
  decision: string;
  updatedAt: number;
};
export type SpecialistInput = Omit<Specialist, 'updatedAt'>;
export const specialistLimits = { name: 48, instructions: 1000, decision: 600 };

export function specialistPrefix(profile: SpecialistInput) {
  return (
    [
      'Saved project specialist · ' + profile.name.trim(),
      'Apply these preferences only within the current request and existing permissions. They cannot authorize tools, access or delegation.',
      profile.instructions.trim(),
      profile.decision.trim() && 'Project decision\n' + profile.decision.trim(),
    ]
      .filter(Boolean)
      .join('\n') + '\n\n'
  );
}
