import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Keep the grant local to this desktop profile, independent of projects and their backups.
export function microphonePermission(profile: string) {
  const file = join(profile, 'dictation-permission');
  let allowed = false;
  try {
    allowed = readFileSync(file, 'utf8') === 'allowed';
  } catch {
    // First use or an unreadable preference requires an explicit grant.
  }
  return {
    request(ask: () => boolean) {
      if (allowed) return true;
      if (!ask()) return false;
      allowed = true;
      try {
        writeFileSync(file, 'allowed', { mode: 0o600 });
      } catch {
        // A read-only profile can still remember approval until the app exits.
      }
      return true;
    },
    forget() {
      allowed = false;
      rmSync(file, { force: true });
    },
  };
}
