import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { readManifest, signer } from './manifest.ts';

// Plain downloads need no account and stay clear of GitHub's API rate limits.
const releases = 'https://github.com/HiveCodeApp/hive-code/releases/';
export const downloadPage = releases + 'latest';
const manifestUrl = releases + 'latest/download/update.json';

export type Patch = {
  version: string;
  build: number;
  digest: string;
  bytes: number;
  source: { url: string } | { preview: number };
};
/** A page means this update needs the full download from there. */
export type Offer = Patch | { page: string } | null;
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** A preview sign-in problem that can be shown to the owner as written. */
export class PreviewError extends Error {}

/** The latest public release, if it is newer than this build. */
export async function latest(
  build: number,
  runtime: string,
  request: Fetch = fetch,
  key = signer,
): Promise<Offer> {
  const response = await request(manifestUrl, {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(20000),
  });
  // There is no published release yet.
  if (response.status === 404) return null;
  if (!response.ok) throw Error('Check failed');
  // GitHub's file list can be edited. The signature covers everything used below.
  const manifest = readManifest(await response.text(), key);
  if (manifest.build <= build) return null;
  if (manifest.electron !== runtime) return { page: downloadPage };
  return {
    version: manifest.version,
    build: manifest.build,
    digest: manifest.patch,
    bytes: manifest.bytes,
    source: { url: `${releases}download/v${manifest.version}/Hive-patch-win32-x64-${runtime}.zip` },
  };
}

export class InterruptedDownload extends Error {}
class Refused extends Error {}

export async function* openUrl(url: string, signal: AbortSignal, request: Fetch = fetch) {
  const response = await request(url, { credentials: 'omit', signal });
  if (!response.ok || !response.body) throw new Refused('Download refused');
  yield* response.body as unknown as AsyncIterable<Uint8Array>;
}

export async function download(
  patch: Patch,
  resources: string,
  signal: AbortSignal,
  progress: (n: number) => void,
  open: (patch: Patch, signal: AbortSignal) => AsyncIterable<Uint8Array>,
  idleMs = 15000,
) {
  const dir = await mkdtemp(join(resources, '.hive-stage-'));
  const stalled = new AbortController();
  const stop = AbortSignal.any([signal, stalled.signal, AbortSignal.timeout(300000)]);
  // A connection can stay open indefinitely without delivering another byte.
  const idle = setTimeout(() => stalled.abort(), idleMs);
  try {
    let bytes = 0;
    const hash = createHash('sha256');
    const sink = createWriteStream(join(dir, 'patch.zip'), { flags: 'wx' });
    // Opening can fail before the pipeline below listens for errors.
    let refused: Error | undefined;
    sink.on('error', (error) => (refused = error));
    let unexpected: Error | undefined;
    try {
      await pipeline(
        open(patch, stop),
        async function* (chunks: AsyncIterable<Uint8Array>) {
          for await (const data of chunks) {
            idle.refresh();
            bytes += data.length;
            if (bytes > patch.bytes) throw (unexpected = Error('Unexpected archive size'));
            hash.update(data);
            progress(Math.floor((100 * bytes) / patch.bytes));
            yield data;
          }
        },
        sink,
        { signal: stop },
      );
    } catch (cause) {
      if (cause instanceof Refused) throw cause;
      // A full disk or a wrong file will not improve on a retry. A lost connection can.
      const error = unexpected ?? refused;
      if (error && (error as NodeJS.ErrnoException).code !== 'ABORT_ERR') throw error;
      throw new InterruptedDownload();
    } finally {
      // Release the Windows file handle before discarding a partial transfer.
      sink.destroy();
      if (!sink.closed) await new Promise<void>((resolve) => sink.once('close', resolve));
    }
    if (bytes < patch.bytes) throw new InterruptedDownload();
    if (hash.digest('hex') !== patch.digest) throw Error('Bad digest');
    return dir;
  } catch (error) {
    await discard(dir);
    throw error;
  } finally {
    clearTimeout(idle);
  }
}
export async function discard(dir: string) {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
