import { createHash } from 'node:crypto';

/** What the app carries for a server. `service-package.ts` checks the same file there before it starts anything. */
export type ServerManifest = {
  format: 1;
  /** The API fingerprint and build that the service will report as `HostInfo`. */
  api: string;
  build: number;
  version: string;
  /** SHA-256 of every file next to the manifest, by its path with `/`. */
  files: Record<string, string>;
};

export const manifestFile = 'manifest.json';
export const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

/** A folder with one installed version. Anything else in the program folder is never started. */
export const releaseFolder = /^\d+\.\d+\.\d+[\w.-]*-[0-9a-f]{12}$/;
export const releaseName = (manifest: ServerManifest, bytes: Buffer) =>
  manifest.version + '-' + sha256(bytes).slice(0, 12);

// Plain relative names only, and short enough for one field of a tar header.
const safePath = (path: string) =>
  path.length <= 100 && path !== manifestFile && /^(?:[A-Za-z0-9][\w.-]*\/)*[A-Za-z0-9][\w.-]*$/.test(path);

export function parseManifest(bytes: Buffer): ServerManifest {
  let value: ServerManifest | undefined;
  try {
    if (bytes.length <= 256 * 1024) value = JSON.parse(bytes.toString('utf8'));
  } catch {
    // Same refusal as any other damage.
  }
  if (
    value?.format !== 1 ||
    !/^[\w.-]{1,64}$/.test(value.api) ||
    !Number.isSafeInteger(value.build) ||
    value.build < 0 ||
    !/^\d+\.\d+\.\d+[\w.-]{0,40}$/.test(value.version) ||
    typeof value.files !== 'object' ||
    !value.files ||
    !Object.entries(value.files).every(
      ([path, hash]) => safePath(path) && typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash),
    ) ||
    !['hive.mjs', 'service.mjs', 'web/index.html'].every((path) => Object.hasOwn(value.files, path))
  )
    throw Error('Invalid server package.');
  return value;
}
