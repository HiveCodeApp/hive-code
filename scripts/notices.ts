import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { noticeDivider, noticeTitle, parseNotices } from '../packages/contracts/src/notices.ts';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

// Read only licenses from packages the client, workers or desktop really use.
// Never include absolute module IDs, author metadata, cache roots or private URLs.
export const noticeFile = 'assets/third-party.txt';
export const inventoryFile = 'assets/components.json';
const onnx = '1.22.0-dev.20250409-89f8206ba4';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const safeName = /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i;
const licenses = [
  'LICENSE',
  'license',
  'LICENSE.md',
  'license.md',
  'LICENSE.txt',
  'license.txt',
  'LICENCE',
  'COPYING',
  'LICENSE-MIT',
];
const notices = ['NOTICE', 'NOTICE.txt', 'NOTICE.md', 'ThirdPartyNotices.txt'];
const limit = 1024 * 1024;
const onnxLicense = '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c';
const onnxNotices = 'e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc';
const lucideLicense = '1e7290b35280a048667bbf0ebabac1c7fd52a75300e8b2946ac165715997f2bc';

function inside(dir: string, file: string) {
  const path = relative(dir, file);
  return path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}
function read(file: string, digest?: string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > limit || !stat.size) throw Error('Invalid attribution source.');
  const input = readFileSync(file, 'utf8');
  if (digest && hash(input) !== digest) throw Error('Upstream attribution changed. Review its source.');
  const text = input.replaceAll('\r\n', '\n').trim();
  if (!text || /[\0\ufffd]/.test(text)) throw Error('Expected a UTF-8 attribution file.');
  return text;
}
function first(directory: string, names: string[]) {
  const file = names.map((name) => join(directory, name)).find((path) => existsSync(path));
  if (file) return read(file);
}

function component(name: string, version: string, license: string, notice: string) {
  const purl = 'pkg:npm/' + name.replace('@', '%40') + '@' + version;
  return {
    type: 'library',
    'bom-ref': purl,
    name,
    version,
    purl,
    licenses: [{ expression: license }],
    properties: [{ name: 'hive:notice:sha256', value: hash(notice) }],
  };
}
type Component = ReturnType<typeof component>;

export function createNotices(root: string) {
  const modules = realpathSync(join(root, 'node_modules'));
  const packages = new Map<string, { item: Component; notice: string }>();
  const visited = new Map<string, string>();

  function include(name: string, folder = join(modules, name)) {
    if (!safeName.test(name)) throw Error('Invalid package name.');
    if (visited.get(folder) === name) return;
    if (!inside(modules, folder) || !inside(modules, realpathSync(folder)))
      throw Error('Unexpected dependency location.');
    const pkg = JSON.parse(read(join(folder, 'package.json')));
    if (
      pkg.name !== name ||
      typeof pkg.version !== 'string' ||
      !/^\d+\.\d+\.\d+[\w.+-]*$/.test(pkg.version) ||
      typeof pkg.license !== 'string' ||
      !/^[a-zA-Z0-9().+ -]+$/.test(pkg.license) ||
      pkg.license === 'UNLICENSED'
    )
      throw Error('Review dependency metadata for ' + name);
    let attribution = first(folder, licenses);
    let extra = first(folder, notices);
    // The published browser runtime lacks the upstream license files.
    if (
      ((name === 'onnxruntime-web' || name === 'onnxruntime-common') && pkg.version === onnx) ||
      (name === 'onnxruntime-common' && pkg.version === '1.21.0')
    ) {
      const dir = join(root, 'third-party', 'onnxruntime');
      attribution = read(join(dir, 'LICENSE'), onnxLicense);
      if (name === 'onnxruntime-web') extra = read(join(dir, 'ThirdPartyNotices.txt'), onnxNotices);
    }
    if (!attribution) throw Error('Missing license for ' + name + '@' + pkg.version);
    const notice = [attribution, extra].filter(Boolean).join('\n\n');
    add(name, pkg.version, pkg.license, notice);
    visited.set(folder, name);
  }
  function add(name: string, version: string, license: string, notice: string) {
    const item = component(name, version, license, notice);
    const earlier = packages.get(item.purl);
    if (earlier && earlier.notice !== notice) throw Error('Conflicting attribution for ' + name);
    packages.set(item.purl, { item, notice });
  }
  function includeAimRelayIcons() {
    // These SVG paths are embedded in the source, outside the installed dependency graph.
    add('lucide', '0.468.0', 'ISC', read(join(root, 'third-party', 'lucide', 'LICENSE'), lucideLicense));
  }
  function track(id: string) {
    const path = resolve(
      root,
      id
        .replace(/^\0/, '')
        .replaceAll('\\', '/')
        .replace(/^\/(?=[A-Z]:\/)/i, ''),
    );
    const prefix = sep + 'node_modules' + sep;
    const i = path.lastIndexOf(prefix);
    if (i < 0) return;
    const base = path.slice(0, i + prefix.length);
    const segments = path.slice(base.length).split(sep);
    const name = segments.slice(0, segments[0].startsWith('@') ? 2 : 1).join('/');
    include(name, join(base, name));
  }
  function emit(web?: { inventory: string; text: string }, name = web ? 'Hive desktop' : 'Hive web') {
    const components: Component[] = web ? JSON.parse(web.inventory).components : [];
    const existing = new Map(components.map((item) => [item.purl, item.properties[0].value]));
    const records = new Map<string, string[]>();
    for (const [key, { item, notice }] of [...packages].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (existing.has(key)) {
        if (existing.get(key) !== item.properties[0].value)
          throw Error('Inconsistent desktop and web attribution.');
        continue;
      }
      components.push(item);
      const names = records.get(notice) ?? [];
      names.push(item.name + '@' + item.version + ' (' + item.licenses[0].expression + ')');
      records.set(notice, names);
    }
    const sections = [
      web?.text.trim() ?? noticeTitle,
      ...[...records].map(([text, labels]) => labels.join('\n') + '\n\n' + text),
    ];
    const catalog = {
      bomFormat: 'CycloneDX',
      specVersion: '1.6',
      version: 1,
      metadata: {
        component: {
          type: 'application',
          name,
          version: JSON.parse(read(join(root, 'package.json'))).version,
        },
      },
      components,
    };
    const text = sections.join(noticeDivider) + '\n';
    // Round-trip the reader used by Settings, including the web worker's
    // entries on a desktop build. Reject stale, ambiguous or missing blocks.
    try {
      const expected = new Map(components.map((item) => [item.purl, item]));
      if (expected.size !== components.length) throw Error();
      for (const notice of parseNotices(text)) {
        const item = component(notice.name, notice.version, notice.license, notice.text);
        if (!isDeepStrictEqual(expected.get(item.purl), item)) throw Error();
        expected.delete(item.purl);
      }
      if (expected.size) throw Error();
    } catch {
      throw Error('Web inventory and notices disagree.');
    }
    return { text, inventory: JSON.stringify(catalog, null, 2) + '\n' };
  }
  return { include, includeAimRelayIcons, track, emit };
}
