// The owner reports one bit. Keep it in the main process across a renderer
// crash, reload or unlock. Only a restored owner or a project change clears it.
export function desktopLeave() {
  let dirty = false;
  return {
    draftsChanged(owner: boolean, value: unknown) {
      if (owner && typeof value === 'boolean') dirty = value;
    },
    replacedProject() {
      dirty = false;
    },
    canInstall(terminal: boolean) {
      return !dirty && !terminal;
    },
    question(work: boolean, terminal: boolean, folder?: string) {
      const warning = dirty || work || terminal;
      if (!warning && !folder) return;
      const lines: string[] = [];
      if (folder) lines.push(folder);
      if (dirty)
        lines.push(
          'Leaving discards unsent drafts. A message awaiting confirmation may already have been sent.',
        );
      if (work)
        lines.push('Leaving interrupts current runs. Schedules pause until this project opens again.');
      if (terminal) lines.push('Leaving ends the open terminal session.');
      return {
        type: warning ? ('warning' as const) : ('question' as const),
        message: folder ? 'Open this trusted folder as a Hive project?' : 'Leave this project?',
        detail: lines.join('\n\n'),
        buttons: [warning ? 'Stay' : 'Cancel', folder ? 'Open project' : 'Leave project'],
        cancelId: 0,
        defaultId: warning ? 0 : 1,
      };
    },
  };
}
