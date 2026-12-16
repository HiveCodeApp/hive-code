import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import { z } from 'zod';
import type { AccountUsage, HiveUsage } from '../../../packages/contracts/src/index.ts';
import { combineUsage, validUsageModel, windowReading } from '../../../packages/core/src/usage.ts';

const count = z.int().nonnegative();
const counts = {
  input: count,
  output: count,
  cached: count,
  cacheWrite: count.optional(),
  cacheWrite1h: count.optional(),
  turns: count,
};
// Only allow metering fields from other projects into the active service.
const record = z.object({
  accountId: z.uuid(),
  provider: z.enum(['codex', 'claude']),
  days: z
    .array(
      z.object({
        ...counts,
        date: z.iso.date(),
        models: z
          .array(z.object({ ...counts, model: z.string().refine(validUsageModel) }))
          .max(64)
          .optional(),
      }),
    )
    .max(30),
  windows: z
    .array(
      z.object({
        label: z.string(),
        updatedAt: count.max(8640000000000000),
        usedPercent: z.number().optional(),
        status: z.string().optional(),
        resetsAt: count.optional(),
      }),
    )
    .max(16),
});

function readProject(file: string): AccountUsage[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    // A project last opened before usage metering has no such table.
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='project_usage'").get())
      return [];
    return db
      .prepare('SELECT account, provider, data FROM project_usage')
      .all()
      .map((row) => {
        const data = record.parse(JSON.parse(String(row.data)));
        if (row.account !== data.accountId || row.provider !== data.provider)
          throw Error('Invalid usage row');
        return {
          ...data,
          windows: data.windows.flatMap((w) => windowReading(w, w.updatedAt) ?? []),
        };
      });
  } finally {
    db.close();
  }
}

async function otherProjects(root: string, open: string[]): Promise<HiveUsage> {
  const usage: AccountUsage[] = [];
  let partial = false;
  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      // openHome uses a SHA-256 digest of the canonical folder name. Do not
      // open links, backups, account databases or any user-supplied path.
      if (!entry.isFile() || !/^[0-9a-f]{64}\.sqlite$/.test(entry.name)) continue;
      const file = join(root, entry.name);
      if (open.some((current) => !relative(current, file))) continue;
      await setImmediate();
      try {
        usage.push(...readProject(file));
      } catch {
        partial = true;
      }
    }
  } catch {
    partial = true;
  }
  return { usage: combineUsage(usage, Date.now()), partial };
}

// Only this service writes to the home. A closed project's totals can be read
// once, until another project opens or closes.
export function usageReport(root: string | undefined, open: () => string[], active: () => AccountUsage[]) {
  let cached: Promise<HiveUsage> | undefined;
  let key = '';
  return async (): Promise<HiveUsage> => {
    if (!root) return { usage: active(), partial: false };
    const files = open();
    if (key !== files.join('\n')) cached = undefined;
    key = files.join('\n');
    const others = await (cached ??= otherProjects(root, files));
    if (others.partial) cached = undefined;
    return { usage: combineUsage([...active(), ...others.usage], Date.now()), partial: others.partial };
  };
}
