import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { customManifestSchema, parseManifest, type Manifest } from './manifest.ts';

const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

// Hash the parsed package, not its indentation. Zod's strict objects reconstruct
// all keys, including nested ones, in schema order on every supported platform.
export function digestManifest(manifest: Manifest) {
  return hash(JSON.stringify(parseManifest(manifest)));
}

function decode(text: string, bytes: number) {
  const value = Buffer.from(text, 'base64url');
  if (value.length !== bytes || value.toString('base64url') !== text) throw Error('Invalid package proof.');
  return value;
}

export function fingerprint(publisher: string) {
  return hash(decode(publisher, 32));
}

function payload(manifest: Manifest, publisher: string) {
  const { proof: _, ...data } = manifest;
  return Buffer.from('hive/extension/v1\n' + publisher + '\n' + JSON.stringify(data), 'utf8');
}

export function signManifest(value: Manifest, key: KeyObject): Manifest {
  const manifest = customManifestSchema.parse(value);
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519' || manifest.proof)
    throw Error('Expected an unsigned package and an Ed25519 signing key.');
  const publisher = createPublicKey(key).export({ format: 'jwk' }).x!;
  const signature = sign(null, payload(manifest, publisher), key).toString('base64url');
  return parseManifest({ ...manifest, proof: { publisher, signature } });
}

/** An unsigned local file is allowed and always labelled unsigned. A valid
 * signature proves key continuity, not a publisher's real-world identity. */
export function verifyManifest(value: Manifest) {
  try {
    const manifest = parseManifest(value);
    if (!manifest.proof) return true;
    const { publisher, signature } = manifest.proof;
    decode(publisher, 32);
    const key = createPublicKey({ format: 'jwk', key: { crv: 'Ed25519', kty: 'OKP', x: publisher } });
    return verify(null, payload(manifest, publisher), key, decode(signature, 64));
  } catch {
    return false;
  }
}
