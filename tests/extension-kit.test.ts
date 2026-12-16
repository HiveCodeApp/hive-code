import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { z } from 'zod';
import { customManifestSchema, extensionBytes, type Manifest } from '../packages/extensions/src/manifest.ts';
import { digestManifest, verifyManifest } from '../packages/extensions/src/verification.ts';
import { run } from '../scripts/extensions.ts';

const windows = process.platform === 'win32';
const flag = '--passphrase-stdin';
const password = randomBytes(24).toString('base64url');
const common = {
  api: 1,
  id: 'example.local',
  name: 'Local example',
  author: 'Private author',
  summary: 'Private description',
  version: '1.0.0',
} as const;
const game = {
  ...common,
  kind: 'game',
  permissions: ['activity'],
  game: { template: 'pairs', pairs: 8, seed: 37, palette: 'mint' },
} satisfies Manifest;
const workload = {
  ...common,
  kind: 'workload',
  permissions: ['hardware'],
  workload: { template: 'parallel', cores: 64, memoryMiB: 524288, diskMiB: 1048576, limit: 32 },
} satisfies Manifest;

function files(t: TestContext) {
  const root = mkdtempSync(join(windows ? process.env.LOCALAPPDATA! : tmpdir(), 'hive-kit-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const input = join(root, 'input.json');
  writeFileSync(input, JSON.stringify(game));
  return { root, input, key: join(root, 'private.pem'), output: join(root, 'output.json') };
}

async function cli(args: string[], chunks = [password]) {
  const out: string[] = [];
  const err: string[] = [];
  let reads = 0;
  const status = await run(
    args,
    (line) => out.push(line),
    (line) => err.push(line),
    () => {
      reads++;
      return chunks.map((chunk) => Buffer.from(chunk));
    },
  );
  return { out, err, status, reads };
}

async function success(...args: string[]) {
  const { out, err, status, reads } = await cli(args);
  assert.equal(status, 0, err.join('\n'));
  assert.equal(reads, args.includes(flag) ? 1 : 0);
  assert.equal(err.length, 0);
  assert.equal(out.length, 1);
  return out[0];
}

async function refused(...args: string[]) {
  const { out, err, status } = await cli(args);
  assert.equal(status, 1);
  assert.equal(out.length, 0);
  assert.equal(err.length, 1);
  assert.ok(/^[A-Za-z0-9 ,-]+\.$/.test(err[0]));
}

test('schema exports the custom package format and check reports only safe metadata for both templates', async (t) => {
  const { input } = files(t);
  assert.deepEqual(JSON.parse(await success('schema')), z.toJSONSchema(customManifestSchema));
  for (const manifest of [game, workload]) {
    writeFileSync(input, JSON.stringify(manifest, null, 2));
    assert.deepEqual(JSON.parse(await success('check', input)), {
      id: manifest.id,
      version: manifest.version,
      kind: manifest.kind,
      api: 1,
      sha256: digestManifest(manifest),
      signer: 'unsigned',
    });
  }
});

test('the publisher CLI accepts a real stdin pipe and verifies the exported file', (t) => {
  const { input, key, output } = files(t);
  function command(...args: string[]) {
    const child = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/extensions.ts', ...args], {
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
      maxBuffer: 8192,
      input: args.includes(flag) ? password + '\r\n' : undefined,
    });
    assert.ok(!child.stdout?.includes(password) && !child.stderr?.includes(password));
    assert.equal(child.status, 0, child.stderr);
    return child.stdout.trim();
  }
  const signer = command('keygen', key, flag);
  const result = command('sign', input, key, output, flag);
  assert.equal(command('check', output), result);
  assert.equal(JSON.parse(result).signer, signer);
});

test('keygen and sign create encrypted, exclusive files and verify the exact signed bytes', async (t) => {
  const { input, key, output } = files(t);
  const signer = await success('keygen', key, flag);
  assert.ok(/^[0-9a-f]{64}$/.test(signer));
  if (!windows) assert.equal(statSync(key).mode & 0o777, 0o600);
  const pem = readFileSync(key);
  assert.ok(pem.toString().startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'));
  assert.throws(() => createPrivateKey(pem));
  assert.equal(createPrivateKey({ key: pem, passphrase: password }).asymmetricKeyType, 'ed25519');
  const keyHash = createHash('sha256').update(readFileSync(key)).digest('hex');
  await refused('keygen', key, flag);
  assert.equal(createHash('sha256').update(readFileSync(key)).digest('hex'), keyHash);
  await refused('sign', input, key, output);
  const wrong = await cli(['sign', input, key, output, flag], [password + 'wrong']);
  assert.equal(wrong.status, 1);
  assert.equal(wrong.out.length, 0);
  assert.ok(!wrong.err.join('').includes(password));
  assert.equal(existsSync(output), false);
  const report = await success('sign', input, key, output, flag);
  const bytes = readFileSync(output);
  const signed = JSON.parse(bytes.toString());
  assert.ok(signed.proof && verifyManifest(signed));
  assert.equal(await success('check', output), report);
  assert.equal(JSON.parse(report).signer, signer);
  assert.equal(JSON.parse(report).sha256, createHash('sha256').update(bytes).digest('hex'));
  await refused('sign', input, key, output, flag);
  assert.ok(bytes.equals(readFileSync(output)));
  await refused('sign', output, key, input, flag);
  assert.deepEqual(JSON.parse(readFileSync(input, 'utf8')), game);
  writeFileSync(output, JSON.stringify({ ...signed, version: '1.0.1' }));
  await refused('check', output);
});

test('keygen and sign refuse the working tree including an alias of its directory', async (t) => {
  const { root, input, output } = files(t);
  const cwd = process.cwd();
  const local = join(root, 'project');
  mkdirSync(local, { mode: 0o700 });
  const key = join(local, 'private.pem');
  await success('keygen', key, flag);
  process.chdir(local);
  try {
    await refused('keygen', 'local.pem', flag);
    await refused('sign', input, key, output, flag);
    symlinkSync(local, join(root, 'alias'), windows ? 'junction' : 'dir');
    await refused('keygen', join(root, 'alias', 'local.pem'), flag);
    assert.equal(existsSync('local.pem'), false);
    assert.equal(existsSync(output), false);
  } finally {
    process.chdir(cwd);
  }
});

test('the passphrase flag accepts one bounded line only on key commands', async (t) => {
  const { input, key, output } = files(t);
  for (const args of [
    ['schema', flag],
    ['check', input, flag],
    ['keygen', key, flag, flag],
  ]) {
    const usage = await cli(args);
    assert.equal(usage.status, 2);
    assert.equal(usage.reads, 0);
    assert.match(usage.err[0], /--passphrase-stdin/);
  }
  for (const chunks of [
    [],
    ['too short'],
    [' '.repeat(20)],
    [password, '\n', password],
    [password, '\0'],
    ['x'.repeat(513)],
    ['x'.repeat(512), 'abc'],
  ]) {
    const failure = await cli(['keygen', key, flag], chunks);
    assert.equal(failure.status, 1);
    assert.equal(failure.out.length, 0);
    assert.match(failure.err[0], /password manager/);
    assert.ok(!failure.err.join('').includes(password));
    assert.equal(existsSync(key), false);
  }
  const secret = password.repeat(16);
  const generated = await cli(['keygen', key, flag], [secret, '\r', '\n']);
  assert.equal(generated.status, 0);
  const signed = await cli(['sign', input, key, output, flag], [secret, '\n']);
  assert.equal(signed.status, 0);
  assert.equal(JSON.parse(signed.out[0]).signer, generated.out[0]);
});

test('sign rejects links and plaintext in encrypted mode', async (t) => {
  const { root, input, key, output } = files(t);
  await success('keygen', key, flag);
  const alias = join(root, 'another.pem');
  linkSync(key, alias);
  await refused('sign', input, key, output, flag);
  await refused('sign', input, alias, output, flag);
  rmSync(alias);
  if (!windows) {
    symlinkSync(key, alias);
    await refused('sign', input, alias, output, flag);
  }
  const plaintext = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  writeFileSync(key, plaintext);
  await refused('sign', input, key, output, flag);
  writeFileSync(key, '-----BEGIN ENCRYPTED PRIVATE KEY-----\n' + plaintext);
  await refused('sign', input, key, output, flag);
  assert.equal(existsSync(output), false);
});

test(
  'POSIX confines keys to private files and directories without changing their permissions',
  { skip: windows },
  async (t) => {
    const { root, input, key, output } = files(t);
    chmodSync(root, 0o755);
    await refused('keygen', key);
    await refused('keygen', key, flag);
    assert.equal(existsSync(key), false);
    assert.equal(statSync(root).mode & 0o777, 0o755);
    chmodSync(root, 0o700);
    const signer = await success('keygen', key);
    assert.equal(statSync(key).mode & 0o777, 0o600);
    assert.equal(createPrivateKey(readFileSync(key)).asymmetricKeyType, 'ed25519');
    chmodSync(root, 0o750);
    await refused('sign', input, key, output);
    chmodSync(root, 0o700);
    chmodSync(key, 0o640);
    await refused('sign', input, key, output);
    assert.equal(statSync(key).mode & 0o777, 0o640);
    assert.equal(existsSync(output), false);
    chmodSync(key, 0o400);
    assert.equal(JSON.parse(await success('sign', input, key, output)).signer, signer);
  },
);

test('Windows requires encrypted keys under LocalAppData', { skip: !windows }, async (t) => {
  const { root, key, input, output } = files(t);
  const missing = await cli(['keygen', key]);
  assert.equal(missing.status, 1);
  assert.equal(missing.reads, 0);
  assert.match(missing.err[0], /--passphrase-stdin/);
  assert.equal(existsSync(key), false);
  await refused('keygen', key + ':stream', flag);
  await success('keygen', key, flag);
  await refused('sign', input, key, output);
  // Narrow the simulated profile so the valid test key now sits outside it.
  const profile = process.env.LOCALAPPDATA!;
  const nested = join(root, 'local');
  const outside = join(root, 'local-sibling');
  mkdirSync(nested);
  mkdirSync(outside);
  try {
    process.env.LOCALAPPDATA = nested;
    const other = join(outside, 'another.pem');
    await refused('keygen', other, flag);
    assert.equal(existsSync(other), false);
    await refused('sign', input, key, output, flag);
    await success('keygen', join(nested, 'inside.pem'), flag);
  } finally {
    process.env.LOCALAPPDATA = profile;
  }
  assert.equal(existsSync(output), false);
});

test('untrusted, bundled, incompatible and oversized files fail without disclosing data', async (t) => {
  const { root, input, key, output } = files(t);
  await success('keygen', key, flag);
  for (const manifest of [
    { ...game, api: 2 },
    { ...game, id: 'hive.private' },
    { ...game, game: { template: 'bundled', game: 'roll' } },
    { ...game, permissions: ['hardware'] },
    { ...workload, script: 'Private data' },
    { ...workload, proof: { publisher: 'A'.repeat(43), signature: 'B'.repeat(86) } },
  ]) {
    writeFileSync(input, JSON.stringify(manifest));
    await refused('check', input);
    await refused('sign', input, key, output, flag);
    assert.equal(existsSync(output), false);
  }
  writeFileSync(input, JSON.stringify(game) + ' '.repeat(extensionBytes));
  await refused('check', input);
  writeFileSync(input, 'Private malformed JSON');
  await refused('check', input);
  await refused('check', root);
  await refused('check', output);
  const usage = await cli(['keygen', output, 'extra']);
  assert.equal(usage.status, 2);
  assert.equal(usage.out.length, 0);
  assert.equal(existsSync(output), false);
});

test('sign fails before creating output for invalid, incompatible or oversized keys', async (t) => {
  const { input, key, output } = files(t);
  await refused('sign', input, input, output, flag);
  await success('keygen', key, flag);
  appendFileSync(key, ' '.repeat(4096));
  await refused('sign', input, key, output, flag);
  const other = generateKeyPairSync('x25519').privateKey;
  writeFileSync(
    key,
    other.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: password }),
  );
  await refused('sign', input, key, output, flag);
  assert.equal(existsSync(output), false);
});
