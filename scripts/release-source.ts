// Offline inventory of Git objects. Never check out old commits, invoke filters,
// follow links, fetch missing objects or copy content into the report.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Scope = 'index' | 'head' | 'history';
type Finding = { kind: string; object: string };
export type Audit = {
  scope: Scope;
  commits: number;
  blobs: number;
  identities: number;
  images: number;
  blocked: boolean;
  findings: Finding[];
};
const maxBytes = 2 * 1024 * 1024;
const batchBytes = 8 * 1024 * 1024;
const oidPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const text = new TextDecoder('utf-8', { fatal: true });
const markers = [
  ['private network', /[a-z0-9-]\.ts\.net\b/i],
  ['private key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:\s|\\[rn])+[a-zA-Z0-9+/=]{24}/],
  [
    'credential',
    /\b(?:github_pat_[\w]{48,}|gh[pousr]_[a-zA-Z0-9]{32,}|sk-(?:[a-z]+-)?[\w-]{24,}|xox[bpars]-[\w-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16})/,
  ],
  ['credential URL', /(?:https?|ssh):\/\/[^\s/:@]+:[^\s/@]{4,}@/i],
  ['authorization', /\b(?:bearer\s+[\w.+/=-]{24,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,})/i],
  [
    'credential assignment',
    /(?:api[_-]?key|(?:access|refresh|id)[_-]?token|client[_-]?secret|password|auth[_-]?token)["']?\s*[:=]\s*["']?[\w.+/=-]{20,}/i,
  ],
] as const;

export function auditSource(cwd: string, scope: Scope): Audit {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  function git(args: string[], input?: string) {
    return execFileSync('git', ['--no-replace-objects', '-c', 'core.fsmonitor=false', ...args], {
      cwd,
      timeout: 30000,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'ignore'],
      input,
      env: {
        ...env,
        GIT_ALLOW_PROTOCOL: '',
        GIT_NO_LAZY_FETCH: '1',
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  }
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const identities = new Set<string>();
  let blobs = 0,
    commits = 0,
    images = 0;
  function flag(kind: string, id: string) {
    if (!oidPattern.test(id)) throw Error('Unexpected object identifier');
    const key = id + kind;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ kind, object: id.slice(0, 12) });
  }
  function inspect(id: string, value: string) {
    for (const [kind, expression] of markers) if (expression.test(value)) flag(kind, id);
  }
  function entry(mode: string, id: string, name: string) {
    if (!oidPattern.test(id)) throw Error('Invalid tree entry');
    if (!['100644', '100755', '40000', '040000'].includes(mode)) flag('link or submodule', id);
    if (
      /^(?:\.env(?!\.example$)(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|\.hive|\.codex|\.claude|\.ssh|\.aws|\.gnupg|id_(?:rsa|ed25519|ecdsa)|access|credentials?(?:\..+)?|auth\.json|google-services\.json|GoogleService-Info\.plist|node_modules|dist|coverage|test-results)$/i.test(
        name,
      ) ||
      /\.(?:sqlite3?|db)(?:-.+)?$|\.(?:hive(?:\.json)?|jks|p8|p12|pfx|mobileprovision|pem|key|dmp|log|har|asar|zip|tgz|7z|exe|dll|onnx|safetensors)$/i.test(
        name,
      )
    )
      flag('private or generated file', id);
    if (/\.(?:wav|mp3|aac|opus|flac|ogg|m4[av]|mov|mp4|webm|avi|mkv)$/i.test(name)) flag('recording', id);
    inspect(id, name);
  }
  function object(id: string, type: string, bytes: Buffer) {
    if (type === 'tree') {
      const width = id.length / 2;
      for (let pos = 0; pos < bytes.length;) {
        const space = bytes.indexOf(32, pos),
          end = bytes.indexOf(0, pos);
        if (space < pos || end <= space || end + 1 + width > bytes.length) throw Error('Invalid tree');
        entry(
          bytes.toString('ascii', pos, space),
          bytes.toString('hex', end + 1, end + 1 + width),
          text.decode(bytes.subarray(space + 1, end)),
        );
        pos = end + 1 + width;
      }
      return;
    }
    if (type === 'blob') {
      const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
      const webp = bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
      if (png || webp) {
        images++;
        // Inspect uncompressed markers as well as chunk headers. A magic
        // number alone cannot vouch for metadata or appended content.
        inspect(id, bytes.toString('latin1'));
        let pos = png ? 8 : 12;
        let end = false;
        let pixels = false;
        while (pos + (png ? 12 : 8) <= bytes.length) {
          const length = png ? bytes.readUInt32BE(pos) : bytes.readUInt32LE(pos + 4);
          const start = png ? pos + 4 : pos;
          const chunk = bytes.toString('latin1', start, start + 4);
          if (png ? /^(?:eXIf|tEXt|iTXt|zTXt|tIME)$/.test(chunk) : /^(?:EXIF|XMP )$/.test(chunk))
            flag('image metadata', id);
          if (png ? chunk === 'IDAT' : /^(?:VP8 |VP8L|ANMF)$/.test(chunk)) pixels = true;
          pos += length + (png ? 12 : 8 + (length % 2));
          if (png && chunk === 'IEND') {
            end = length === 0;
            break;
          }
        }
        if (!pixels || pos !== bytes.length || (png ? !end : bytes.readUInt32LE(4) + 8 !== bytes.length))
          flag('unrecognized image layout', id);
        return;
      }
    }
    let source: string;
    try {
      source = text.decode(bytes);
    } catch {
      flag('binary or non-UTF-8', id);
      return;
    }
    if (source.includes('\0')) flag('binary or non-UTF-8', id);
    if (type === 'blob') {
      if (/^version https:\/\/(?:git-lfs\.github\.com|hawser\.github\.com)\/spec\/v1\r?$/m.test(source))
        flag('external file pointer', id);
      let start = source
        .slice(0, 8192)
        .trimStart()
        .replace(/^<\?xml[^>]*>\s*/i, '');
      while (start.startsWith('<!--')) {
        const end = start.indexOf('-->', 4);
        if (end === -1) break;
        start = start.slice(end + 3).trimStart();
      }
      if (/^<svg\b/i.test(start)) images++;
    }
    if (type === 'commit' || type === 'tag') {
      const headers = source.split('\n\n', 1)[0];
      for (const match of headers.matchAll(/^(?:author|committer|tagger) (.+ <[^>]*>) /gm))
        identities.add(match[1]);
    }
    inspect(id, source);
  }

  const ids = new Set<string>();
  if (scope === 'history') {
    if (git(['rev-parse', '--is-shallow-repository']).toString().trim() !== 'false')
      throw Error('Full history required');
    for (const hash of git(['rev-list', '--objects', '--no-object-names', '--all', 'HEAD'])
      .toString()
      .trim()
      .split('\n'))
      ids.add(hash);
    for (const line of git(['for-each-ref', '--format=%(objectname) %(refname)'])
      .toString()
      .trim()
      .split('\n')) {
      const [id, name] = line.split(' ');
      if (name) inspect(id, name);
    }
  } else {
    const index = scope === 'index';
    const head = index ? '' : git(['rev-parse', '--verify', 'HEAD^{commit}']).toString().trim();
    if (!index) ids.add(head);
    const records = git(
      index
        ? ['ls-files', '--full-name', '--stage', '-z', '--', ':/']
        : ['ls-tree', '-rz', '--full-tree', head],
    );
    for (const row of text.decode(records).split('\0')) {
      if (!row) continue;
      const tab = row.indexOf('\t');
      const [mode, field, last] = row.slice(0, tab).split(' ');
      if (tab < 0 || (index && last !== '0')) throw Error('Unresolved index');
      const id = index ? field : last;
      for (const name of row.slice(tab + 1).split('/')) entry(mode, id, name);
      if (mode !== '160000') ids.add(id);
    }
  }
  if (!ids.size || [...ids].some((id) => !oidPattern.test(id))) throw Error('Missing source');
  const list = git(['cat-file', '--batch-check'], [...ids].join('\n') + '\n')
    .toString()
    .trim()
    .split('\n');
  if (list.length !== ids.size) throw Error('Incomplete inventory');
  let queue: string[] = [];
  let size = 0;
  function flush() {
    if (!queue.length) return;
    const data = git(['cat-file', '--batch'], queue.join('\n') + '\n');
    let pos = 0;
    for (const expected of queue) {
      const end = data.indexOf(10, pos);
      const [id, type, n] = data.toString('ascii', pos, end).split(' ');
      if (end < 0 || id !== expected || !/^\d+$/.test(n)) throw Error('Unexpected object');
      const next = end + 1 + Number(n);
      if (data[next] !== 10) throw Error('Short read');
      object(id, type, data.subarray(end + 1, next));
      pos = next + 1;
    }
    queue = [];
    size = 0;
  }
  for (const row of list) {
    const [id, type, n] = row.split(' ');
    if (!ids.delete(id) || !['blob', 'commit', 'tree', 'tag'].includes(type) || !/^\d+$/.test(n))
      throw Error('Missing object');
    if (type === 'blob') blobs++;
    if (type === 'commit') commits++;
    if (Number(n) > maxBytes) {
      flag('oversize object', id);
      continue;
    }
    if (size + Number(n) > batchBytes || queue.length === 1024) flush();
    size += Number(n);
    queue.push(id);
  }
  flush();
  return {
    scope,
    commits,
    blobs,
    images,
    identities: identities.size,
    blocked: findings.length !== 0,
    findings,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const scope = process.argv[2]?.slice(2);
  try {
    if (
      process.argv.length !== 3 ||
      !process.argv[2].startsWith('--') ||
      (scope !== 'head' && scope !== 'history' && scope !== 'index')
    )
      throw Error();
    const report = auditSource(process.cwd(), scope);
    console.log(JSON.stringify(report));
    if (report.blocked) process.exitCode = 1;
  } catch {
    console.error(
      JSON.stringify({
        error: 'Source audit incomplete. Use --head, --index or --history in a complete Git checkout.',
      }),
    );
    process.exitCode = 2;
  }
}
