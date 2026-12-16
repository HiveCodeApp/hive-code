import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A fingerprint of the contracts. The desktop app and a server must carry the
 * same one, because a page always comes from the app and its data from the server.
 */
export function apiVersion(checkout: string) {
  const folder = join(checkout, 'packages/contracts/src');
  const hash = createHash('sha256');
  for (const name of readdirSync(folder).sort())
    // Windows checkouts can have other line endings.
    if (name.endsWith('.ts'))
      hash.update(name + '\0' + readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n') + '\0');
  return hash.digest('hex').slice(0, 16);
}

/** esbuild `define` values for every bundle that contains a Hive service. */
export const hostDefines = (checkout: string, build = Number(process.env.HIVE_BUILD || 0)) => ({
  __HIVE_API__: JSON.stringify(apiVersion(checkout)),
  __HIVE_HOST_BUILD__: String(build),
});
