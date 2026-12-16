// The signed description of a release. This file has no dependencies, so the job
// that holds the signing key can run it without installing any packages.
import { createPublicKey, verify } from 'node:crypto';

// Only the release workflow holds the private half of this key.
export const signer = 'MCowBQYDK2VwAyEAcPW/U/TgLy75RKc+rTGgWexW2H8ciHEPZnEuMAnewlg=';

// Preview builds use a separate key, so their build machine cannot sign a public release.
export const previewSigner = 'MCowBQYDK2VwAyEAY4PewLra32CcWFzAXsTzUfXITBjzNTJIgOyFQUIxjgQ=';

export type Manifest = { version: string; build: number; electron: string; patch: string; bytes: number };

export const manifestBytes = (m: Manifest) =>
  Buffer.from(['hive-code-update-1', m.version, m.build, m.electron, m.patch, m.bytes].join('\n'));

const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === 'string' && pattern.test(value);
const runtimePattern = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const versionPattern = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-preview\.\d{1,5})?$/;

export function readManifest(text: string, key = signer): Manifest {
  if (text.length > 4000) throw Error('Unexpected update manifest');
  const data = JSON.parse(text) as Record<string, unknown> | null;
  const { version, build, electron, patch, bytes, signature } = data ?? {};
  if (
    !matches(version, versionPattern) ||
    !matches(electron, runtimePattern) ||
    !matches(patch, /^[0-9a-f]{64}$/) ||
    !matches(signature, /^[A-Za-z0-9+/]{86}==$/) ||
    !positive(build) ||
    !positive(bytes) ||
    bytes > 256 * 1024 * 1024
  )
    throw Error('Unexpected update manifest');
  const manifest = { version, build, electron, patch, bytes };
  const publicKey = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });
  if (!verify(null, manifestBytes(manifest), publicKey, Buffer.from(signature, 'base64')))
    throw Error('Update is not signed by the Hive build');
  return manifest;
}
