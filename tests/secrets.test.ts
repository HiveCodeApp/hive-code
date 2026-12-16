import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { looksLikeSecret, secretName } from '../packages/contracts/src/secrets.ts';
import {
  envFileName,
  outputBuffer,
  runWithSecrets,
  saveEnvFile,
  scrubber,
  secretStore,
  updateEnvText,
} from '../packages/core/src/secrets.ts';

// Synthetic throughout. None of these was ever issued by anyone.
const value = 'synthetic/Key+42 "quoted" & more';
const pem = [
  '-----BEGIN PRIVATE KEY-----',
  'c3ludGhldGljLWxpbmUtb25l',
  'c3ludGhldGljLWxpbmUtdHdv',
  '-----END PRIVATE KEY-----',
].join('\n');

function folder(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-secrets-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}
function repository(t: TestContext, ignore = '.env*\n') {
  const root = folder(t);
  execFileSync('git', ['init', '-q', root]);
  writeFileSync(join(root, '.gitignore'), ignore);
  return root;
}
const posix = process.platform !== 'win32';

test('output loses a value in every common encoding', () => {
  const { clean } = scrubber([value]);
  const basic = (shift: string) => Buffer.from(shift + value).toString('base64');
  for (const text of [
    value,
    JSON.stringify({ key: value }),
    encodeURIComponent(value),
    encodeURIComponent(value).toLowerCase().replace('key', 'Key'),
    new URLSearchParams({ key: value }).toString(),
    basic(''),
    Buffer.from(value + '\n').toString('base64'),
    Buffer.from(value).toString('base64url'),
  ]) {
    const result = clean(`before ${text} after`);
    assert.match(result, /\[removed\]/, text);
    for (const part of ['synthetic', 'Key', 'quoted', 'c3ludGhl'])
      assert.ok(!result.includes(part), `${part} in ${result}`);
    assert.ok(result.startsWith('before ') && result.endsWith(' after'));
  }
  // An HTTP header encodes the value after a user name of any length.
  for (const user of ['a:', 'ab:', 'abc:']) {
    const result = clean(basic(user));
    assert.match(result, /\[removed\]/);
    assert.ok(result.length < '[removed]'.length + 10, result);
  }
});

test('each line of a multi-line value is removed, also from a JSON key file', () => {
  const json = JSON.stringify({ private_key: pem, project: 'synthetic-project' });
  for (const secret of [pem, json]) {
    const { clean } = scrubber([secret]);
    const result = clean(`one\nc3ludGhldGljLWxpbmUtdHdv\n${pem}\ntwo`);
    assert.ok(!/c3lud|PRIVATE/.test(result), result);
    assert.ok(result.startsWith('one\n') && result.endsWith('\ntwo'));
  }
  // Built from parts, so the source check doesn't take it for a real one.
  const file = JSON.stringify({ client_secret: ['synthetic', 'client', 'secret'].join('-') });
  assert.equal(scrubber([file]).clean('got synthetic-client-secret'), 'got [removed]');
  assert.ok(
    !scrubber(['postgres://app:synthetic-pass@db.invalid/x']).clean('auth synthetic-pass').includes('pass'),
  );
});

test('overlapping values leave no remainder of either', () => {
  assert.equal(scrubber(['abcdef', 'defghi']).clean('<abcdefghi>'), '<[removed]>');
  assert.equal(scrubber(['abcd', 'abcdefgh']).clean('<abcdefgh>'), '<[removed]>');
});

test('a value split across chunks is removed, and a long output keeps only clean ends', () => {
  const secret = 'synthetic-key-é-0123456789';
  const bytes = Buffer.from(`start ${secret} end`);
  for (let cut = 0; cut <= bytes.length; cut++) {
    const out = outputBuffer(scrubber([secret]));
    out.write(bytes.subarray(0, cut));
    out.write(bytes.subarray(cut));
    assert.equal(out.read(), 'start [removed] end');
  }
  // Move the value across both edges of the part that is left out.
  for (let offset = 0; offset < 60; offset++) {
    const out = outputBuffer(scrubber([secret]), 100);
    const text = '.'.repeat(offset) + (secret + '.'.repeat(7)).repeat(200);
    for (let i = 0; i < text.length; i += 37) out.write(Buffer.from(text.slice(i, i + 37)));
    const result = out.read();
    assert.match(result, /characters left out/);
    assert.equal(result.replace(/\[removed\]|… \d+ characters left out …/g, '').replace(/[.\n]/g, ''), '');
    assert.ok(result.length < 400);
  }
});

test('a command gets the value, its output does not', { skip: !posix }, async (t) => {
  const cwd = folder(t);
  const run = (command: string, extra = {}) =>
    runWithSecrets({ command, cwd, values: { DEMO_KEY: value }, signal: t.signal, ...extra });
  const result = await run(
    'printf %s "$DEMO_KEY" > got; echo "out $DEMO_KEY"; echo "err $DEMO_KEY" >&2; pwd; exit 3',
  );
  assert.equal(readFileSync(join(cwd, 'got'), 'utf8'), value);
  assert.equal(result.code, 3);
  assert.equal(result.stdout, `out [removed]\n${cwd}\n`);
  assert.equal(result.stderr, 'err [removed]\n');
  const split = await run(
    'printf %s "${DEMO_KEY%????????}"; sleep 0.2; printf %s "${DEMO_KEY#${DEMO_KEY%????????}}"',
  );
  assert.equal(split.stdout, '[removed]');
  // Three characters can't be hidden. Their absence would spell them out.
  const short = await run('echo "$DEMO_KEY abc"', { values: { DEMO_KEY: 'abc' } });
  assert.ok(short.withheld && !short.stdout);
});

test('stopping or timing out ends the whole process group', { skip: !posix }, async (t) => {
  const cwd = folder(t);
  const alive = () => {
    const pid = Number(readFileSync(join(cwd, 'pid'), 'utf8'));
    try {
      process.kill(pid, 0);
      // An exited child nobody has reaped yet still answers.
      return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
    } catch {
      return false;
    }
  };
  const command = 'sleep 60 & echo $! > pid; wait';
  const late = await runWithSecrets({ command, cwd, values: {}, signal: t.signal, seconds: 0.3 });
  assert.ok(late.timedOut);
  assert.equal(alive(), false);
  const stop = new AbortController();
  const running = runWithSecrets({ command, cwd, values: {}, signal: stop.signal });
  setTimeout(() => stop.abort(), 300);
  assert.ok((await running).stopped);
  assert.equal(alive(), false);
});

test('an env file keeps other lines and updates a key where it is', () => {
  const before = [
    '# settings',
    'PORT=3000',
    'export API_KEY="old',
    'TOKEN=not a key, part of the old value"',
    '',
    'TOKEN=old',
    "NOTE='keep me'",
    'TOKEN=duplicate',
  ].join('\n');
  assert.equal(
    updateEnvText(before, { TOKEN: 'a b#c', API_KEY: 'new', EXTRA: pem }),
    [
      '# settings',
      'PORT=3000',
      'export API_KEY=new',
      '',
      "TOKEN='a b#c'",
      "NOTE='keep me'",
      `EXTRA='${pem}'`,
      '',
    ].join('\n'),
  );
  assert.equal(updateEnvText('', { KEY: 'x' }), 'KEY=x\n');
  assert.equal(updateEnvText('A=1\r\n', { KEY: 'x' }), 'A=1\r\nKEY=x\r\n');
  assert.throws(() => updateEnvText('', { KEY: `it's $HOME` }), /KEY contains quotes/);
});

test('an env file stays private, ignored and inside the folder', async (t) => {
  const cwd = repository(t);
  const outside = folder(t);
  const save = (file: string) => saveEnvFile(cwd, file, { API_KEY: 'synthetic' });
  writeFileSync(join(cwd, '.env'), 'PORT=1\n', { mode: 0o644 });
  await save('.env');
  assert.equal(readFileSync(join(cwd, '.env'), 'utf8'), 'PORT=1\nAPI_KEY=synthetic\n');
  if (posix) assert.equal(lstatSync(join(cwd, '.env')).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(cwd).sort(), ['.env', '.git', '.gitignore']);

  for (const file of [
    '../.env',
    '/tmp/.env',
    'a/../../.env',
    '.git/.env',
    'C:/.env',
    '.env/',
    'a//.env',
    '.env\n',
  ])
    await assert.rejects(save(file), /relative path/, file);
  assert.equal(envFileName('./app/.env'), 'app/.env');
  await assert.rejects(save('missing/.env'), /does not exist/);
  await assert.rejects(save('config.txt'), /Git does not ignore/);
  // A tracked file matches the pattern, and would still be committed.
  writeFileSync(join(cwd, '.env.shared'), 'A=1\n');
  execFileSync('git', ['-C', cwd, 'add', '-f', '.env.shared']);
  await assert.rejects(save('.env.shared'), /Git does not ignore/);
  assert.equal(readFileSync(join(cwd, '.env.shared'), 'utf8'), 'A=1\n');
  mkdirSync(join(cwd, '.env.d'));
  await assert.rejects(save('.env.d'), /regular file/);

  if (posix) {
    writeFileSync(join(outside, 'target'), 'safe');
    symlinkSync(join(outside, 'target'), join(cwd, '.env.link'));
    linkSync(join(outside, 'target'), join(cwd, '.env.hard'));
    symlinkSync(outside, join(cwd, 'away'));
    await assert.rejects(save('.env.link'), /not a link/);
    await assert.rejects(save('.env.hard'), /not a link/);
    await assert.rejects(save('away/.env'), /goes through a link/);
    assert.deepEqual(readdirSync(outside), ['target']);
    assert.equal(readFileSync(join(outside, 'target'), 'utf8'), 'safe');
  }
  // No repository, so nothing can commit it.
  await saveEnvFile(outside, 'settings.env', { API_KEY: 'synthetic' });
});

test('saved keys are encrypted, listed by name and bound to one project', (t) => {
  const root = folder(t);
  const store = secretStore(root, '/one');
  assert.deepEqual(store.list(), { saved: [], protection: 'file' });
  store.save({ API_KEY: value, OTHER_KEY: 'second-value' }, 5);
  assert.deepEqual(store.list().saved, [
    { name: 'API_KEY', savedAt: 5 },
    { name: 'OTHER_KEY', savedAt: 5 },
  ]);
  assert.deepEqual(secretStore(root, '/one').values(['API_KEY', 'NOPE']), { API_KEY: value });
  assert.deepEqual(secretStore(root, '/two').list().saved, []);
  const files = readdirSync(join(root, 'secrets'));
  for (const file of files) {
    const path = join(root, 'secrets', file);
    const bytes = readFileSync(path);
    for (const text of [value, 'second-value', 'API_KEY', Buffer.from(value).toString('base64')])
      assert.ok(!bytes.includes(text), `${text} in ${file}`);
    if (posix) assert.equal(lstatSync(path).mode & 0o777, 0o600);
  }
  store.forget('API_KEY');
  assert.deepEqual(store.values(['API_KEY', 'OTHER_KEY']), { OTHER_KEY: 'second-value' });

  // Another project's file doesn't open under this name.
  const own = files.find((file) => file.endsWith('.json'))!;
  secretStore(root, '/two').save({ TWO_KEY: 'two' });
  const other = readdirSync(join(root, 'secrets')).find((file) => file.endsWith('.json') && file !== own)!;
  writeFileSync(join(root, 'secrets', own), readFileSync(join(root, 'secrets', other)));
  assert.equal(store.list().protection, 'none');
  // Nothing may be saved over keys that can't be read.
  assert.throws(
    () => store.save({ API_KEY: value }),
    (error: Error) => !error.message.includes(value),
  );
  if (posix) {
    chmodSync(join(root, 'secrets', other), 0o644);
    assert.equal(secretStore(root, '/two').list().protection, 'none');
  }
  assert.equal(secretStore(undefined, '/one').list().protection, 'none');
});

test('a desktop sign-in seals the key and takes over keys saved without it', (t) => {
  const root = folder(t);
  const flip = (data: Buffer) => Buffer.from(data.map((byte) => byte ^ 0x5a));
  const protector = {
    protect: (text: string) => flip(Buffer.from(text)),
    unprotect: (data: Buffer) => flip(data).toString(),
  };
  secretStore(root, '/one').save({ API_KEY: value });
  const sealed = secretStore(root, '/one', protector);
  assert.equal(sealed.list().protection, 'keychain');
  assert.deepEqual(sealed.values(['API_KEY']), { API_KEY: value });
  // Sealed again on first read, so the plain key no longer opens it.
  assert.equal(secretStore(root, '/one').list().protection, 'none');
});

test('only names that can change how programs start are refused', () => {
  for (const name of ['PATH', 'NODE_OPTIONS', 'LD_PRELOAD', 'GIT_SSH_COMMAND', 'HIVE_HOME', 'lower', '1KEY'])
    assert.equal(secretName.safeParse(name).success, false, name);
  for (const name of ['STRIPE_API_KEY', 'DATABASE_URL', 'GITHUB_TOKEN'])
    assert.ok(secretName.safeParse(name).success, name);
});

test('the composer notices issued keys and leaves ordinary writing alone', () => {
  const body = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  for (const text of [
    'use sk-proj-' + body,
    'sk_' + 'live_' + body.slice(0, 24),
    'ghp_' + body,
    'AKIA' + 'ABCDEFGHIJKLMNOP',
    'STRIPE_SECRET=' + body,
    '"api_key": "' + body + '"',
    '-----BEGIN RSA PRIVATE KEY-----\nabc',
  ])
    assert.equal(looksLikeSecret(text), true, text);
  for (const text of [
    'Fix the token refresh in the password form',
    'Revert 618328bfde3d325671cb0054a3dcaa0e36fe9249',
    'thread 3cbd80e6-d2a9-4b3d-9f95-2f09ff8f4072',
    'curl -H "Authorization: Bearer $STRIPE_API_KEY" https://api.invalid/v1',
    'API_KEY=' + 'your-api-key-goes-here-please',
    'OPENAI_API_KEY=$OPENAI_API_KEY pnpm test',
    'sk-learn-contrib-examples',
    'search for "-----BEGIN PRIVATE KEY-----"',
  ])
    assert.equal(looksLikeSecret(text), false, text);
});
