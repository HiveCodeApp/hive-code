import type { CopiedThread } from './library.ts';
import type { Thread } from './index.ts';

export type SavedProject = { id: string; name: string; repo?: string; current: boolean };
export type ProjectChoices = {
  saved: SavedProject[];
  recent: { repo: string; chats: number }[];
  scratch: boolean;
};
export type LocalFolder = { id: string; label: string };
export type ProjectSuggestion = { label: string; request: ProjectRequest };
/** A sidebar summary from another project. */
export type ProjectThread = Pick<
  Thread,
  | 'id'
  | 'title'
  | 'chatMode'
  | 'provider'
  | 'status'
  | 'settled'
  | 'pinned'
  | 'snoozedUntil'
  | 'created'
  | 'activityAt'
> & {
  project: string;
  /** It or one of its agents needs the owner, for an approval or a key. */
  waiting?: true;
  /** Set when another computer owns it. `project` is then its ID on that computer. */
  copy?: CopiedThread & { projectName: string; repo?: string };
};
export type ProjectThreads = {
  /** Every saved project, then scratch, whose ID is `scratch`. */
  projects: { id: string; name: string; current: boolean }[];
  /** Leads from the other projects and copies from other computers, newest first. The open project's are in its snapshot. */
  threads: ProjectThread[];
};
export const scratchProject = 'scratch';
export type ProjectRequest =
  | { kind: 'local'; id: string }
  | { kind: 'create'; name: string }
  | { kind: 'folder' }
  // `thread` opens that thread once the project is open.
  | { kind: 'scratch'; thread?: string }
  | { kind: 'saved'; id: string; thread?: string }
  | { kind: 'repository'; repo: string };

export function folderName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(value) &&
    !/[ .]$/.test(value) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(value)
  );
}

// Only GitHub repository roots. Never forward arbitrary URLs, credentials or Git arguments.
export function githubRepository(input: unknown) {
  if (typeof input !== 'string' || input.length > 256) return;
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:)?([a-z0-9][\w-]{0,38})\/([\w.-]{1,104})\/?$/i.exec(
      input.trim(),
    );
  if (!match) return;
  const name = match[2].replace(/\.git$/i, '');
  if (
    !name ||
    name.length > 100 ||
    name.endsWith('.') ||
    /\.git$/i.test(name) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
  )
    return;
  return match[1] + '/' + name;
}
