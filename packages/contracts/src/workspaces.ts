export const retentionDays = [7, 14, 30, 60, 90] as const;
export type CleanupPolicy = { auto: boolean; days: (typeof retentionDays)[number] };
export const storagePageSize = 8;
export type WorkspaceState = CleanupPolicy & {
  unavailable?: true;
  items: { id: string; path: string; base: string; pin: boolean; created: number; lastUsed: number }[];
  checked?: { id: string; blocker: string | null };
};

export type ProjectStorage = {
  databaseBytes: number | null;
  reusableBytes: number | null;
  attachmentBytes: number;
  attachmentCount: number;
  threads: number;
  drive: { available: number; total: number } | null;
  workspaces: { id: string; bytes: number; partial: boolean }[];
};
