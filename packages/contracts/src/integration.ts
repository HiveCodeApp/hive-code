// A full team can contribute small patches. Keep the combined review bounded
// to the equivalent of eight maximum-size workspaces.
export const maxIntegrationSources = 32;
export const maxIntegrationBytes = 2 * 1024 * 1024;
export const maxIntegrationPaths = 800;

export type IntegrationPreview = {
  token?: string;
  target: string;
  sources: { id: string; base: string; head: string; paths: string[] }[];
  diff: string;
  conflicts: string[];
  blocker?: string;
};
export type IntegrationCreated = { branch: string; commit: string };

// Reorder only explicitly selected workspaces. A prerequisite may already
// be integrated or have no patch. Never widen a user's selection implicitly.
export function integrationOrder<T extends { id: string; workspaceInputs?: readonly string[] }>(
  selected: T[],
): T[] {
  const pending = [...selected];
  const ordered: T[] = [];
  while (pending.length) {
    const at = pending.findIndex(
      (item) => !pending.some((other) => item.workspaceInputs?.includes(other.id)),
    );
    if (at < 0) throw new Error('Invalid integration order.');
    ordered.push(...pending.splice(at, 1));
  }
  return ordered;
}
