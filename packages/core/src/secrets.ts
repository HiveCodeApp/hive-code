// Running one approved command with a key, writing one approved env file, and
// keeping keys the owner asked to save. Nothing here logs, throws or returns a
// value. The broker that asks the owner lives in apps/server/src/secrets.ts.
//
// What this can't do: a command that receives a key can send it anywhere, store
// it, or print it in a form nobody predicted. Removing values from output
// catches ordinary accidents. The owner's decision about the command is the
// actual protection.

import { execFile } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { secretName, type SavedSecrets, type SecretRequest } from '../../contracts/src/secrets.ts';
import type { KeyAccess } from '../../providers/src/key-tools.ts';
import { profileEnv } from '../../providers/src/process.ts';
import { spawnManaged } from '../../worker/src/process.ts';

export type SecretValues = Record<string, string>;
/** A refusal written for the agent or the owner. Never includes a value. */
export class SecretError extends Error {}

/** What the engine offers one turn. Values never pass through `ask`, only the owner's decision. */
export type KeyTurn = {
  cwd: string;
  signal: AbortSignal;
  /** Open the endpoint for a provider CLI. The demo asks without one. */
  listen: boolean;
  ask: (request: SecretRequest, cancelled: AbortSignal) => Promise<boolean>;
};
export type KeySession = Partial<KeyAccess> & {
  /** Raises a request and does nothing with the answer. */
  simulate: (kind: SecretRequest['action']['kind']) => Promise<boolean>;
  /** Ends the token now. Resolves once a running command has stopped. */
  close: () => Promise<void>;
};

const posix = process.platform !== 'win32';
const code = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

// ---------------------------------------------------------------------------
// Removing values from output

const removed = '[removed]';
/** Shorter text matches by accident, and removing it would spell out the value. */
const shortest = 4;

function encodings(value: string) {
  const url = encodeURIComponent(value);
  const strict = url.replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const form = new URLSearchParams({ v: value }).toString().slice(2);
  const json = JSON.stringify(value).slice(1, -1);
  const ascii = json.replace(
    /[\u007f-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  );
  const urls = [url, strict, form, url.replaceAll('%2F', '/'), encodeURI(value)];
  return [
    value,
    json,
    ascii,
    json.replaceAll('/', '\\/'),
    ...urls,
    ...urls.map((text) => text.replace(/%[0-9A-F]{2}/g, (hex) => hex.toLowerCase())),
    ...base64(value),
  ];
}

// The same bytes encode three ways depending on what precedes them, as in the
// `user:key` of an HTTP header. Keep the characters that depend on the value alone.
function base64(value: string) {
  const forms: string[] = [];
  const add = (text: string) => forms.push(text, text.replaceAll('+', '-').replaceAll('/', '_'));
  for (const ending of ['', '\n']) {
    const text = Buffer.from(value + ending).toString('base64');
    add(text);
    add(text.replace(/=+$/, ''));
    // `base64` and older tools wrap long lines.
    for (const width of [64, 76])
      if (text.length > width) forms.push(text.replace(new RegExp(`(.{${width}})(?=.)`, 'g'), '$1\n'));
  }
  const bytes = Buffer.from(value);
  for (const shift of [0, 1, 2]) {
    const text = Buffer.concat([Buffer.alloc(shift), bytes])
      .toString('base64')
      .replace(/=+$/, '');
    const stable = text.slice(shift && shift + 1, (shift + bytes.length) % 3 ? text.length - 1 : text.length);
    if (stable.length >= 8) add(stable);
  }
  return forms;
}

// Programs read one field of a JSON key file and print it without the rest.
function jsonStrings(value: string) {
  const found: string[] = [];
  if (!/^\s*[{[]/.test(value)) return found;
  try {
    JSON.parse(value, (_key, item: unknown) => {
      if (typeof item === 'string') found.push(item);
      return item;
    });
  } catch {
    // Not JSON. The value itself is still removed.
  }
  return found;
}

/** Every text that stands for one of these values. */
function needles(values: readonly string[]) {
  const found = new Set<string>();
  for (const raw of values) {
    // A process receives UTF-8, where half of a surrogate pair can't exist.
    const value = Buffer.from(raw).toString();
    const parts = new Set([value, value.trim()]);
    // A JSON key file holds line breaks as `\n`, and a program prints them as lines.
    const texts = [value, value.replaceAll('\\r', '').replaceAll('\\n', '\n'), ...jsonStrings(value)];
    for (const text of texts) {
      if (text.includes('\n')) for (const line of text.split('\n')) parts.add(line.trim());
      if (text.length >= 8) parts.add(text);
    }
    try {
      // A connection string. Programs often print the password alone.
      const { password } = new URL(value);
      parts.add(password).add(decodeURIComponent(password));
    } catch {
      // Not an address.
    }
    for (const part of parts)
      if (part === value || part.length >= shortest)
        for (const text of encodings(part)) if (text.length >= shortest) found.add(text);
  }
  return [...found];
}

export function scrubber(values: readonly string[]) {
  const index = new Map<string, string[]>();
  let longest = 0;
  for (const needle of needles(values)) {
    longest = Math.max(longest, needle.length);
    const start = needle.slice(0, shortest);
    index.set(start, [...(index.get(start) ?? []), needle]);
  }
  for (const list of index.values()) list.sort((a, b) => b.length - a.length);
  /** Cleans `text` between two positions. Matches reaching across either edge count. */
  const clean = (text: string, from = 0, to = text.length) => {
    let out = '',
      kept = from,
      hiddenTo = 0;
    const hide = (start: number, end: number) => {
      // Overlapping matches become one gap, so no remainder of either shows.
      if (start >= hiddenTo) {
        if (start > kept) out += text.slice(kept, Math.min(start, to));
        if (end > from && start < to) out += removed;
      }
      hiddenTo = Math.max(hiddenTo, end);
      kept = Math.max(kept, hiddenTo);
    };
    for (let at = 0; at < to && at + shortest <= text.length; at++) {
      const match = index.get(text.slice(at, at + shortest))?.find((needle) => text.startsWith(needle, at));
      if (match) hide(at, at + match.length);
    }
    return kept < to ? out + text.slice(kept, to) : out;
  };
  return {
    clean,
    /** How much text past an edge is needed to recognise a value crossing it. */
    reach: longest,
    /** A value this short can't be removed without giving it away. */
    unsafe: values.some((value) => value.length < shortest),
  };
}

/**
 * Keeps the start and end of one stream. Memory stays bounded however much a
 * command prints, and text is only cleaned once joined, so a value split
 * between two chunks is still whole here.
 */
export function outputBuffer(scrub: ReturnType<typeof scrubber>, limit = 24000) {
  const decoder = new StringDecoder('utf8');
  const side = Math.ceil(limit / 2);
  const span = side + scrub.reach;
  let head = '',
    tail = '',
    total = 0;
  const add = (text: string) => {
    total += text.length;
    const room = limit + scrub.reach - head.length;
    if (room > 0) head += text.slice(0, room);
    tail += text;
    if (tail.length > 4 * span) tail = tail.slice(-span);
  };
  return {
    write: (chunk: Buffer) => add(decoder.write(chunk)),
    read() {
      add(decoder.end());
      if (total <= limit) return scrub.clean(head);
      const end = tail.slice(-span);
      return (
        scrub.clean(head, 0, side) +
        `\n… ${total - 2 * side} characters left out …\n` +
        // Text before `reach` may be the rest of a value that began earlier.
        scrub.clean(end, end.length - side)
      );
    },
  };
}

// ---------------------------------------------------------------------------
// Running one command

export const commandSeconds = { default: 300, most: 3600 };
/** Told to the agent, so it writes for the right shell. */
export const commandShell = posix ? (existsSync('/bin/bash') ? 'bash' : 'sh') : 'PowerShell';

function shell(command: string): [string, string[]] {
  if (posix) return ['/bin/' + commandShell, ['-c', command]];
  return [
    join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    // Encoded, so no quoting rule can change the command the owner read.
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')],
  ];
}

// The same environment a provider CLI gets, without Hive's own settings or
// anything that would run another file before the approved command.
function commandEnvironment(values: SecretValues) {
  const env = profileEnv('codex');
  for (const name of Object.keys(env)) if (/^(HIVE_.*|BASH_ENV|ENV)$/i.test(name)) delete env[name];
  return { ...env, ...values };
}

/**
 * Runs exactly the command the owner allowed, outside any provider sandbox.
 * Stopping or timing out ends its whole process group, background children included.
 */
export async function runWithSecrets(options: {
  command: string;
  cwd: string;
  values: SecretValues;
  signal: AbortSignal;
  seconds?: number;
  limit?: number;
}) {
  const scrub = scrubber(Object.values(options.values));
  const stdout = outputBuffer(scrub, options.limit);
  const stderr = outputBuffer(scrub, options.limit);
  const job = spawnManaged(...shell(options.command), {
    cwd: options.cwd,
    env: commandEnvironment(options.values),
    stdio: ['ignore', 'pipe', 'pipe'],
    timeoutMs: (options.seconds ?? commandSeconds.default) * 1000,
    graceMs: 1500,
    signal: posix ? options.signal : undefined,
  });
  const closed = [job.child.stdout, job.child.stderr].map((stream, i) => {
    stream?.on('data', (chunk: Buffer) => (i ? stderr : stdout).write(chunk));
    stream?.on('error', () => undefined);
    return new Promise<void>((done) => (stream ? stream.once('close', done) : done()));
  });
  // Only the direct child can be signalled on Windows. Ask the system to end its tree.
  const endTree = () => {
    const pid = job.pid;
    if (pid === null) return;
    const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    execFile(
      taskkill,
      ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: 5000 },
      () => void job.cancel('aborted'),
    );
  };
  if (!posix) {
    if (options.signal.aborted) endTree();
    else options.signal.addEventListener('abort', endTree, { once: true });
  }
  const outcome = await job.done;
  options.signal.removeEventListener('abort', endTree);
  // A process that left the group can hold a pipe open. Don't wait for it.
  await Promise.race([Promise.all(closed), new Promise((done) => setTimeout(done, 500).unref())]);
  job.child.stdout?.destroy();
  job.child.stderr?.destroy();
  return {
    started: outcome.error === null,
    code: outcome.code,
    signal: outcome.signal,
    timedOut: outcome.timedOut,
    stopped: outcome.cancelled && !outcome.timedOut,
    /** A process may still be running. */
    unconfirmed: !outcome.groupGone,
    ...(scrub.unsafe
      ? { withheld: true as const, stdout: '', stderr: '' }
      : { withheld: false as const, stdout: stdout.read(), stderr: stderr.read() }),
  };
}

// ---------------------------------------------------------------------------
// Writing one env file

const fileBytes = 1024 * 1024;

/** A relative path inside the folder, in the form the owner sees. */
export function envFileName(file: string) {
  const parts = (posix ? file : file.replaceAll('\\', '/')).replace(/^(?:\.\/)+/, '').split('/');
  if (
    file.length > 400 ||
    /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(file) ||
    /^[a-z]:/i.test(file) ||
    parts.some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')
  )
    throw new SecretError('Choose a relative path to an env file inside this folder, such as .env.local.');
  return parts.join('/');
}

const privateName =
  /^(?:\.env(?!\.(?:example|sample|template|dist)$).*|\.npmrc|[._]netrc|\.pypirc|\.git-credentials|\.secrets?|credentials?(?:\.json|\.ya?ml|\.ini|\.toml|\.txt)?|auth\.json|kubeconfig|id_(?:rsa|ed25519|ecdsa|dsa)(?:_sk)?|.*\.(?:key|p8|p12|pfx|pem|jks|ppk))(?:[~]|\.(?:bak|old|orig|save|swp))?$/i;
const privateFolder = /^\.(?:ssh|aws|azure|kube|gnupg|docker|codex|claude)$/i;

/**
 * Env files, key files and sign-ins, by name. Git ignoring them is what usually
 * keeps them in place. This also covers the ones nobody remembered to ignore.
 */
export function keepsKeys(path: string) {
  const parts = path.split(/[\\/]/);
  return privateName.test(parts.at(-1)!) || parts.slice(0, -1).some((part) => privateFolder.test(part));
}

async function ignoredByGit(target: string) {
  let folder = dirname(target);
  for (;;) {
    if (existsSync(join(folder, '.git'))) break;
    const parent = dirname(folder);
    // Not a repository, so nothing can commit the file by accident.
    if (parent === folder) return true;
    folder = parent;
  }
  return new Promise<boolean>((done) => {
    // A tracked file is reported as not ignored, even when a pattern matches it.
    // Any failure, such as an untrusted repository, counts as not ignored.
    execFile(
      'git',
      ['-c', 'core.fsmonitor=false', 'check-ignore', '--quiet', '--', './' + basename(target)],
      {
        cwd: dirname(target),
        timeout: 5000,
        windowsHide: true,
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
          GIT_OPTIONAL_LOCKS: '0',
          GIT_TERMINAL_PROMPT: '0',
        },
      },
      (error) => done(!error),
    );
  });
}

/** Where the file is, after checking that only this private, ignored file would change. */
export async function envFileTarget(cwd: string, file: string) {
  const name = envFileName(file);
  const root = realpathSync(cwd);
  const target = resolve(root, ...name.split('/'));
  if (!target.startsWith(root.endsWith(sep) ? root : root + sep))
    throw new SecretError('The file must be inside this folder.');
  let parent: string;
  try {
    parent = realpathSync(dirname(target));
  } catch {
    throw new SecretError('The folder for this file does not exist. Create it first.');
  }
  // The resolved folder must be the one that was named. A link could lead anywhere.
  if (parent !== dirname(target)) throw new SecretError('The path to this file goes through a link.');
  try {
    const info = lstatSync(target);
    if (!info.isFile() || info.nlink !== 1)
      throw new SecretError('The env file must be a regular file, not a link or folder.');
    if (info.size > fileBytes) throw new SecretError('The env file is too large to update.');
  } catch (error) {
    if (code(error) !== 'ENOENT') throw error;
  }
  if (!(await ignoredByGit(target)))
    throw new SecretError(
      'Git does not ignore this file. Add it to .gitignore first, or choose another file.',
    );
  return target;
}

// Single quotes are literal in shells and in dotenv readers. Readers disagree
// about escapes, so a value that would need one is refused instead of damaged.
function quoted(name: string, value: string) {
  if (/^[\w.:/@%+,=-]+$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  if (!/["$`\\]/.test(value)) return `"${value}"`;
  throw new SecretError(
    name + ' contains quotes that env files can’t hold reliably. Run a command with it instead.',
  );
}

/** Replaces keys where they are, adds the rest at the end and keeps every other line. */
export function updateEnvText(text: string, values: SecretValues) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const left = new Map(Object.entries(values));
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^(\s*(?:export\s+)?)([\w.-]+)\s*=[ \t]*(.*)$/.exec(lines[i]);
    let end = i;
    const quote = match && /^["'`]/.exec(match[3])?.[0];
    if (quote && !match[3].slice(1).includes(quote)) {
      // A value over several lines belongs to its key, even if a line looks like another key.
      const close = lines.findIndex((line, at) => at > i && line.includes(quote));
      if (close > 0) end = close;
    }
    const name = match?.[2];
    if (!name || !Object.hasOwn(values, name)) out.push(...lines.slice(i, end + 1));
    else if (left.has(name)) {
      out.push(match[1] + name + '=' + quoted(name, values[name]));
      left.delete(name);
    }
    // A later duplicate would override the new value, so it goes.
    i = end;
  }
  for (const [name, value] of left) out.push(name + '=' + quoted(name, value));
  return out.join(eol) + eol;
}

function writePrivate(path: string, data: string | Buffer) {
  const temp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const fd = openSync(temp, 'wx', 0o600);
    try {
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function readRegular(path: string, most: number) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > most) throw Error('Unexpected file');
    return { text: readFileSync(fd), info };
  } finally {
    closeSync(fd);
  }
}

/** Checks the path again, since the owner may have taken hours to answer. */
export async function saveEnvFile(cwd: string, file: string, values: SecretValues) {
  const target = await envFileTarget(cwd, file);
  let text = '';
  try {
    text = readRegular(target, fileBytes).text.toString('utf8');
  } catch (error) {
    if (code(error) !== 'ENOENT') throw new SecretError('The env file could not be read.');
  }
  const next = updateEnvText(text, values);
  try {
    writePrivate(target, next);
  } catch {
    throw new SecretError('The env file could not be written.');
  }
}

// ---------------------------------------------------------------------------
// Keys the owner asked to keep

/** The desktop sign-in's own encryption. Electron's `safeStorage` has this shape. */
export type Protector = {
  protect: (text: string) => Buffer;
  unprotect: (data: Buffer) => string;
};
type Saved = Record<string, { value: string; at: number }>;
type Sealed = { version: 1; key: 'keychain' | 'file'; iv: string; tag: string; data: string };

const storeBytes = 4 * 1024 * 1024;
const mostSaved = 64;

function privateFile(path: string) {
  const { text, info } = readRegular(path, storeBytes);
  if (posix && (info.uid !== process.getuid!() || info.mode & 0o077)) throw Error('Not private');
  return text;
}

/**
 * One encrypted file per project in the private Hive home. Values are read from
 * disk when a command needs them and are not kept in memory.
 *
 * With a protector the encryption key itself is sealed by the desktop sign-in.
 * Without one it sits in another private file, which stops a copied project
 * file from being readable but not a program running as the same user.
 */
export function secretStore(root: string | undefined, project: string, protector?: Protector) {
  const id = createHash('sha256').update(project).digest('hex');
  const folder = root && join(root, 'secrets');
  const mode = protector ? ('keychain' as const) : ('file' as const);

  function key(kind: 'keychain' | 'file', create: boolean) {
    const path = join(folder!, kind === 'file' ? 'key' : 'key.sealed');
    const read = () => {
      const raw = privateFile(path);
      if (kind === 'file') return raw;
      if (!protector) throw Error('Needs the desktop sign-in');
      return Buffer.from(protector.unprotect(raw), 'base64');
    };
    if (create && !existsSync(path)) {
      const fresh = randomBytes(32);
      const data = kind === 'file' ? fresh : protector!.protect(fresh.toString('base64'));
      try {
        writeFileSync(path, data, { mode: 0o600, flag: 'wx' });
      } catch (error) {
        if (code(error) !== 'EEXIST') throw error;
      }
    }
    const found = read();
    if (found.length !== 32) throw Error('Invalid key');
    return found;
  }
  // Binds the contents to this project, so files can't be swapped between projects.
  const label = Buffer.from('hive-secrets-1\0' + id);

  function read(): Saved {
    if (!folder) throw Error('No private folder');
    let raw: Buffer;
    try {
      raw = privateFile(join(folder, id + '.json'));
    } catch (error) {
      if (code(error) === 'ENOENT') return {};
      throw error;
    }
    const sealed = JSON.parse(raw.toString('utf8')) as Sealed;
    if (sealed.version !== 1 || (sealed.key !== 'keychain' && sealed.key !== 'file')) throw Error('Unknown');
    const cipher = createDecipheriv('aes-256-gcm', key(sealed.key, false), Buffer.from(sealed.iv, 'base64'), {
      authTagLength: 16,
    });
    cipher.setAAD(label);
    cipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
    const text = Buffer.concat([cipher.update(Buffer.from(sealed.data, 'base64')), cipher.final()]);
    const saved = JSON.parse(text.toString('utf8')) as Saved;
    // Encrypted before a keychain was available. Seal it again with the better key.
    if (sealed.key !== mode && mode === 'keychain') write(saved);
    return saved;
  }

  function write(saved: Saved) {
    if (!folder) throw Error('No private folder');
    mkdirSync(folder, { mode: 0o700, recursive: true });
    const info = lstatSync(folder);
    if (!info.isDirectory() || (posix && (info.uid !== process.getuid!() || info.mode & 0o077)))
      throw Error('Not private');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(mode, true), iv, { authTagLength: 16 });
    cipher.setAAD(label);
    const data = Buffer.concat([cipher.update(JSON.stringify(saved), 'utf8'), cipher.final()]);
    const sealed: Sealed = {
      version: 1,
      key: mode,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    };
    writePrivate(join(folder, id + '.json'), JSON.stringify(sealed));
  }

  // Errors from JSON, ciphers and the filesystem can quote what they read.
  function quietly<T>(action: () => T, message: string): T {
    try {
      return action();
    } catch {
      throw new SecretError(message);
    }
  }

  return {
    list(): SavedSecrets {
      try {
        return {
          saved: Object.entries(read())
            .map(([name, { at }]) => ({ name, savedAt: at }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          protection: mode,
        };
      } catch {
        // Unreadable keys are left alone, and nothing is saved over them.
        return { saved: [], protection: 'none' };
      }
    },
    values(names: readonly string[]): SecretValues {
      const saved = quietly(read, 'Saved keys can’t be read on this computer. Type the key again.');
      return Object.fromEntries(
        names.flatMap((name) => (Object.hasOwn(saved, name) ? [[name, saved[name].value]] : [])),
      );
    },
    save(values: SecretValues, at = Date.now()) {
      quietly(() => {
        const next = { ...read() };
        for (const [name, value] of Object.entries(values)) next[secretName.parse(name)] = { value, at };
        if (Object.keys(next).length > mostSaved) throw Error('Too many');
        write(next);
      }, 'Couldn’t save the key on this computer. Turn off saving to use it once.');
    },
    forget(name: string) {
      quietly(() => {
        const { [name]: gone, ...rest } = read();
        if (gone) write(rest);
      }, 'Couldn’t forget the key. Check that the Hive folder is writable.');
    },
  };
}
