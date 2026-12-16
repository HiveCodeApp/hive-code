// Describe and sign an update for installed copies of Hive:
//   node scripts/sign-update.ts <version> <build> <electron version> <patch.zip> > update.json
// A version like 1.2.0-preview.1234 is checked against the preview key.
// SIGNING_KEY holds the Ed25519 private key. Keep this free of npm packages.
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { manifestBytes, previewSigner, readManifest, signer } from '../apps/desktop/src/manifest.ts';

const [version, build, electron, file] = process.argv.slice(2);
const key = process.env.SIGNING_KEY;
if (!file || !key) throw Error('Expected a version, build, Electron version, patch and signing key.');
const patch = readFileSync(file);
const manifest = {
  version,
  build: Number(build),
  electron,
  patch: createHash('sha256').update(patch).digest('hex'),
  bytes: patch.length,
};
const privateKey = createPrivateKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'pkcs8' });
const signature = sign(null, manifestBytes(manifest), privateKey).toString('base64');
const text = JSON.stringify({ ...manifest, signature }, null, 2);
// Check with the public key inside the app before anything is published.
readManifest(text, version.includes('-preview.') ? previewSigner : signer);
console.log(text);
