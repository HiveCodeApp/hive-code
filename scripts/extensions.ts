import assert from 'node:assert/strict';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { Socket } from 'node:net';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { customManifestSchema, extensionBytes, type Manifest } from '../packages/extensions/src/manifest.ts';
import { reducePairs, startPairs } from '../packages/extensions/src/pairs.ts';
import { planParallel } from '../packages/extensions/src/parallel.ts';
import {
  digestManifest,
  fingerprint,
  signManifest,
  verifyManifest,
} from '../packages/extensions/src/verification.ts';

const windows = process.platform === 'win32';
const readFlags = constants.O_RDONLY | (windows ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK);
const passwordFlag = '--passphrase-stdin';
const pipeHelp =
  'Pipe one strong passphrase of 16 to 512 bytes from a password manager using --passphrase-stdin.';

function pipe() {
  const input = process.stdin;
  if (input.isTTY || !(input instanceof Socket) || input.remoteAddress) throw Error();
  return input;
}

async function passphrase(source: AsyncIterable<Buffer> | Iterable<Buffer>, data: Buffer) {
  let length = 0;
  for await (const chunk of source) {
    if (length + chunk.length > data.length) throw Error();
    length += chunk.copy(data, length);
  }
  if (data[length - 1] === 10) {
    length--;
    if (data[length - 1] === 13) length--;
  }
  const value = data.subarray(0, length);
  if (length < 16 || length > 512 || value.some((b) => b < 32 || b === 127) || value.every((b) => b === 32))
    throw Error();
  return value;
}

function inside(root: string, folder: string) {
  const offset = relative(root, folder);
  return !isAbsolute(offset) && offset !== '..' && !offset.startsWith(`..${sep}`);
}

function same(a: BigIntStats, b: BigIntStats) {
  return a.ino !== 0n && a.ino === b.ino && a.dev === b.dev;
}

// Check the actual open file before reading or writing key material. Never loosen or repair permissions.
function openKey(raw: string, create: boolean) {
  const path = resolve(raw);
  const parent = dirname(path);
  if (windows) {
    if (!/^[A-Za-z]:\\/.test(path) || path.slice(3).includes(':')) throw Error();
    for (let part = parent; part !== dirname(part); part = dirname(part)) {
      if (!lstatSync(part).isDirectory()) throw Error();
    }
  }
  const dir = lstatSync(parent, { bigint: true });
  if (!dir.isDirectory()) throw Error();
  const folder = realpathSync.native(parent);
  for (const root of [process.cwd(), fileURLToPath(new URL('..', import.meta.url))]) {
    if (inside(realpathSync.native(root), folder)) throw Error();
  }
  if (windows) {
    // Windows mode bits cannot establish who can read a file. Require encryption as well as a local profile.
    const local = process.env.LOCALAPPDATA;
    if (!local || !/^[A-Za-z]:\\/.test(local) || !inside(realpathSync.native(local), folder)) throw Error();
  } else if (dir.uid !== BigInt(process.getuid!()) || (dir.mode & 0o777n) !== 0o700n) throw Error();
  const file = join(folder, basename(path));
  const before = create ? undefined : lstatSync(file, { bigint: true });
  if (before && (!before.isFile() || before.nlink !== 1n)) throw Error();
  const fd = openSync(file, create ? 'wx' : readFlags, 0o600);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      !same(dir, lstatSync(folder, { bigint: true })) ||
      !same(stat, before ?? lstatSync(file, { bigint: true }))
    )
      throw Error();
    if (!windows) {
      const mode = stat.mode & 0o777n;
      if (stat.uid !== dir.uid || (mode !== 0o600n && (create || mode !== 0o400n))) throw Error();
    }
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

// Use the opened file's size and check for growth without ever reading an unbounded file or pipe.
function read(fd: number, limit: number) {
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !stat.size || stat.size > limit) throw Error();
    const data = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < data.length) {
      const count = readSync(fd, data, length, data.length - length, length);
      if (!count) break;
      length += count;
    }
    if (length !== stat.size) throw Error();
    return data.subarray(0, length);
  } finally {
    closeSync(fd);
  }
}

function newKey(path: string, password?: Buffer) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publisher = publicKey.export({ format: 'jwk' }).x!;
  const pem = privateKey.export({
    type: 'pkcs8',
    format: 'pem',
    ...(password && { cipher: 'aes-256-cbc', passphrase: password }),
  });
  const fd = openKey(path, true);
  try {
    writeFileSync(fd, pem);
  } finally {
    closeSync(fd);
  }
  return fingerprint(publisher);
}

function signingKey(path: string, password?: Buffer) {
  const key = read(openKey(path, false), 4096);
  try {
    // OpenSSL can ignore a supplied password for a plaintext key. Accept exactly one matching PKCS#8 block.
    const label = password ? 'ENCRYPTED PRIVATE KEY' : 'PRIVATE KEY';
    const pem = new RegExp(
      `^-----BEGIN ${label}-----\\r?\\n[A-Za-z0-9+/=\\r\\n]+-----END ${label}-----(?:\\r?\\n)?$`,
    );
    if (!pem.test(key.toString('latin1'))) throw Error();
    return createPrivateKey({ key, passphrase: password });
  } finally {
    key.fill(0);
  }
}

// Only exercise the host's built-in implementations. A package contributes data alone.
function check(path: string) {
  const text = new TextDecoder('utf8', { fatal: true }).decode(
    read(openSync(path, readFlags), extensionBytes),
  );
  const manifest = customManifestSchema.parse(JSON.parse(text));
  if (manifest.proof) assert.ok(verifyManifest(manifest));
  if (manifest.kind === 'game') {
    let state = startPairs(manifest.game);
    for (let pair = 0; pair < manifest.game.pairs; pair++) {
      state = reducePairs(state, { type: 'flip', index: state.deck.indexOf(pair) });
      state = reducePairs(state, { type: 'flip', index: state.deck.lastIndexOf(pair) });
    }
    assert.equal(state.matched.length, 2 * manifest.game.pairs);
    assert.equal(state.moves, manifest.game.pairs);
  } else {
    const job = manifest.workload;
    const host = {
      cores: 128,
      cpuPercent: 0,
      memoryMiB: 1048576,
      availableMiB: 1048576,
      diskMiB: 2097152,
      active: job.limit - 1,
      blocked: false,
    };
    assert.equal(planParallel(job, host).slots, 1);
    assert.equal(planParallel(job, { ...host, blocked: true }).slots, 0);
  }
  return manifest;
}

function report(manifest: Manifest) {
  const { id, version, kind, api, proof } = manifest;
  const signer = proof ? fingerprint(proof.publisher) : 'unsigned';
  return JSON.stringify({ id, version, kind, api, sha256: digestManifest(manifest), signer });
}

export async function run(
  argv: string[],
  out: (line: string) => void = console.log,
  err: (line: string) => void = console.error,
  stdin: () => AsyncIterable<Buffer> | Iterable<Buffer> = pipe,
): Promise<number> {
  const [command, ...args] = argv;
  const encrypted = args.at(-1) === passwordFlag;
  if (encrypted) args.pop();
  const keygen = command === 'keygen' && args.length === 1;
  const sign = command === 'sign' && args.length === 3;
  const schema = command === 'schema' && !args.length && !encrypted;
  const inspect = command === 'check' && args.length === 1 && !encrypted;
  if ((!keygen && !sign && !schema && !inspect) || args.some((arg) => arg.startsWith('--'))) {
    err(
      'Use schema, check <manifest>, keygen <key> [--passphrase-stdin] or sign <manifest> <key> <output> [--passphrase-stdin].',
    );
    return 2;
  }
  let data: Buffer | undefined;
  let failure = 'Could not export the extension schema.';
  try {
    let password: Buffer | undefined;
    if (keygen || sign) {
      failure = pipeHelp;
      if (windows && !encrypted) throw Error();
      if (encrypted) {
        data = Buffer.alloc(514);
        password = await passphrase(stdin(), data);
      }
    }
    if (schema) {
      out(JSON.stringify(z.toJSONSchema(customManifestSchema), null, 2));
    } else if (keygen) {
      failure = windows
        ? 'Choose a new key in a private LOCALAPPDATA folder outside this folder and the Hive repository.'
        : 'Choose a new key in your own 0700 folder outside this folder and the Hive repository.';
      out(newKey(args[0], password));
    } else {
      failure = 'Check the extension file, format and signature.';
      let manifest: Manifest = check(args[0]);
      if (sign) {
        failure = 'Choose an unsigned extension to sign.';
        assert.ok(!manifest.proof);
        failure = windows
          ? 'Check the encrypted Ed25519 key in LOCALAPPDATA and its passphrase.'
          : 'Check your Ed25519 key in a 0700 folder outside the project, use mode 0600 and --passphrase-stdin for encrypted keys.';
        const key = signingKey(args[1], password);
        assert.equal(key.asymmetricKeyType, 'ed25519');
        manifest = signManifest(manifest, key);
        assert.ok(manifest.proof && verifyManifest(manifest));
        failure = 'Choose a new file for the signed extension.';
        writeFileSync(args[2], JSON.stringify(manifest), { flag: 'wx', mode: 0o600 });
      }
      out(report(manifest));
    }
    return 0;
  } catch {
    // Never echo paths, key material, untrusted package text or library diagnostics.
    err(failure);
    return 1;
  } finally {
    data?.fill(0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  process.exitCode = await run(process.argv.slice(2));
