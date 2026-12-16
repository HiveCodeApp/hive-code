import { randomUUID } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';

/** Replace one owner-only settings or recovery file before publishing its new state in memory. */
export function savePrivateJson(file: string, value: unknown) {
  const temporary = file + '.' + randomUUID() + '.next';
  try {
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx', flush: true });
    renameSync(temporary, file);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // Preserve the original save error even when cleanup also fails.
    }
    throw error;
  }
}
