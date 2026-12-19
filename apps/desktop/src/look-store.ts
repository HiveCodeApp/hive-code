import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { lookKeys, lookMark } from './look.ts';
import { savePrivateJson } from './private-json.ts';

const lookOf = z.record(z.string(), z.string().max(8000));
function preferences(values: Record<string, string>) {
  return Object.fromEntries(Object.entries(values).filter(([key]) => lookKeys.includes(key)));
}

export function openLook(file: string) {
  let look: Record<string, string> = {};
  let current = false;
  let pending = false;
  try {
    const stored = lookOf.parse(JSON.parse(readFileSync(file, 'utf8')));
    look = preferences(stored);
    current = lookMark in stored;
  } catch {
    // The page still has its own preferences.
  }

  return {
    read(local: boolean) {
      // A file from before Hive followed each change may be older than This PC's storage.
      return local && !current ? {} : look;
    },
    write(values: unknown, local: boolean) {
      const parsed = lookOf.safeParse(values);
      if (!parsed.success) return;
      const next = preferences(parsed.data);
      if (pending || (local && !current) || JSON.stringify(next) !== JSON.stringify(look)) {
        look = next;
        current ||= local;
        try {
          savePrivateJson(file, current ? { ...look, [lookMark]: '1' } : look);
          pending = false;
        } catch {
          // Keep page switches working and retry on the next report, even for the same values.
          pending = true;
        }
      }
      return look;
    },
  };
}
