export const notesLimit = 1200;
export type ProjectContext = { enabled: boolean; notes: string; version: number };
export type ContextPreview = ProjectContext & { overview: string; scratch: boolean };

// Keep the preview and the provider input identical. The task comes last so
// instructions for the current request remain separate from background data.
export function contextPrefix(overview: string, notes: string) {
  if (!overview && !notes.trim()) return '';
  return [
    'Project context. Before editing, check relevant guides and existing work to avoid duplication.',
    overview,
    notes.trim() && 'Saved project notes:\n' + notes.trim(),
    '\nCurrent request:\n',
  ]
    .filter(Boolean)
    .join('\n');
}
