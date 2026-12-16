import type { ProjectThread } from '../../../packages/contracts/src/projects.ts';
import type { HostProjectRequest } from '../../../packages/contracts/src/host-projects.ts';
import type { Project } from './runtime.ts';

/** A refusal whose message is safe to show the owner. */
export class CatalogError extends Error {}

export type CatalogEntry = {
  /** `scratch`, or the SHA-256 of the folder that also names its database. */
  id: string;
  name: string;
  repo?: string;
  /** Reopen it when the host starts. */
  open: boolean;
  unavailable?: true;
};

/**
 * The projects saved on a host. It decides which folders may be opened and
 * remembers which were running. The service decides when to start and stop them.
 */
export interface ProjectCatalog {
  /** Saved projects, newest first, then scratch. */
  list(): CatalogEntry[];
  /** Finds, clones or creates the folder and saves it. Throws CatalogError for a refusal. */
  resolve(request: Exclude<HostProjectRequest, { kind: 'close' }>): Promise<{ id: string; project: Project }>;
  setOpen(id: string, open: boolean): void;
  /** Leads stored in these closed projects, newest first. Their databases are only read. */
  threads(closed: string[]): ProjectThread[];
  /** Where cloned and created projects go, shortened for display. */
  readonly folder: string;
  close(): void;
}
