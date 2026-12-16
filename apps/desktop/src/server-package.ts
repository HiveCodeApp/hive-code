import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import { manifestFile, parseManifest, sha256 } from './server-manifest.ts';

/** Hive for a Linux server, put together from files this app already has. */
export type ServerPackage = {
  version: string;
  build: number;
  /** Compare it with the server's `HostInfo.api`. */
  api: string;
  /** SHA-256 of the manifest and the service manager, which then checks every other file. */
  manifest: string;
  manager: string;
  /** A new .tar.gz stream. `onProgress` gets the part that was read, from 0 to 1. */
  open(onProgress?: (part: number) => void): Readable;
};

/** One header of the portable tar format. The same files always give the same bytes. */
export function tarHeader(name: string, size: number) {
  const header = Buffer.alloc(512);
  if (!/^[\x21-\x7e]{1,100}$/.test(name) || !Number.isSafeInteger(size) || size < 0 || size >= 8 ** 11)
    throw Error('Unsupported file in an archive.');
  const octal = (value: number, at: number, length: number) =>
    header.write(value.toString(8).padStart(length - 1, '0'), at, 'latin1');
  header.write(name, 0, 'latin1');
  octal(0o600, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(0, 136, 12);
  header.write('0', 156, 'latin1');
  header.write('ustar\x0000', 257, 'latin1');
  // The sum counts its own field as spaces.
  header.fill(' ', 148, 156);
  octal(
    header.reduce((sum, byte) => sum + byte, 0),
    148,
    7,
  );
  header[154] = 0;
  return header;
}

/**
 * Reads the package from the app's own folder, also inside `app.asar`. Undefined when
 * this build doesn't carry one, such as a desktop run without its full build.
 */
export async function serverPackage(root: string): Promise<ServerPackage | undefined> {
  let bytes: Buffer;
  try {
    bytes = await readFile(join(root, 'server', manifestFile));
  } catch {
    return;
  }
  const { version, build, api, files } = parseManifest(bytes);
  // The web client is the app's own copy, next to the folder with the server's files.
  const source = (path: string) => join(root, path.startsWith('web/') ? path : 'server/' + path);
  async function* archive(onProgress?: (part: number) => void) {
    const names = Object.keys(files);
    const sizes = await Promise.all(names.map(async (name) => (await stat(source(name))).size));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    let sent = 0;
    for (const name of [...names, manifestFile]) {
      const content = name === manifestFile ? bytes : await readFile(source(name));
      if (name !== manifestFile && sha256(content) !== files[name])
        throw Error('The app’s server files are damaged.');
      yield tarHeader(name, content.length);
      // Small parts, so the progress follows the connection and not this loop.
      for (let at = 0; at < content.length; at += 65536) {
        const part = content.subarray(at, at + 65536);
        yield part;
        if (name !== manifestFile) onProgress?.((sent += part.length) / total);
      }
      yield Buffer.alloc((512 - (content.length % 512)) % 512);
    }
    yield Buffer.alloc(1024);
  }
  return {
    version,
    build,
    api,
    manifest: sha256(bytes),
    manager: files['service.mjs'],
    open(onProgress) {
      const tar = Readable.from(archive(onProgress), { objectMode: false, highWaterMark: 65536 });
      const gzip = createGzip();
      // `pipe` doesn't pass on errors, and a stopped upload must stop reading too.
      tar.once('error', (error) => gzip.destroy(error));
      gzip.once('close', () => tar.destroy());
      return tar.pipe(gzip);
    },
  };
}
