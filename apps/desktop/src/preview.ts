// Preview builds come from the maintainers' private repository, through the
// GitHub CLI sign-in on this computer. Only builds made there include this feed.
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { PreviewError, type Offer, type Patch } from './feed.ts';
import { previewSigner, readManifest } from './manifest.ts';

const repo = 'HiveCodeApp/hive-code-private';
const page = 'https://github.com/' + repo + '/releases/tag/';
const env = () => ({
  ...process.env,
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
  GH_PAGER: 'cat',
  GH_DEBUG: '',
});

export { PreviewError };

function cli() {
  const dirs = [
    join(process.env.ProgramFiles || 'C:\\Program Files', 'GitHub CLI'),
    ...(process.env.PATH ?? process.env.Path ?? '').split(';').map((s) => s.trim().replace(/^"|"$/g, '')),
  ];
  const file = dirs
    .filter((dir) => /^[A-Za-z]:[\\/]/.test(dir))
    .map((dir) => win32.join(dir, 'gh.exe'))
    .find((f) => existsSync(f));
  if (!file) throw new PreviewError('Install GitHub CLI and run gh auth login to get preview builds.');
  return file;
}
const args = (path: string, accept: string) => [
  'api',
  '--hostname',
  'github.com',
  '-H',
  'Accept: ' + accept,
  '-H',
  'Cache-Control: no-cache',
  'repos/' + repo + '/releases' + (path.startsWith('?') ? '' : '/') + path,
];
const json = 'application/vnd.github+json';
const file = 'application/octet-stream';

async function gh(path: string, accept: string): Promise<string> {
  const { stdout } = await promisify(execFile)(cli(), args(path, accept), {
    windowsHide: true,
    timeout: 20000,
    env: env(),
    maxBuffer: path.startsWith('?') ? 1024 * 1024 : 256 * 1024,
  });
  return stdout;
}

const published = z.object({
  tag_name: z.string().regex(/^preview-\d+$/),
  draft: z.literal(false),
  prerelease: z.literal(false),
});
const releaseSchema = published.extend({
  assets: z.array(z.object({ id: z.number().int().positive(), name: z.string() })).max(20),
});

const reason = (error: unknown) => (error as { stderr?: string })?.stderr ?? '';
const buildOf = (release: { tag_name: string }) => Number(release.tag_name.slice('preview-'.length));

// The workflow keeps 20 previews. A missing or stale "latest" pointer can
// still leave the newest published build accessible through the release list.
async function publishedPreview(request: typeof gh) {
  const list = z.array(z.unknown()).parse(JSON.parse(await request('?per_page=30', json)));
  const [latest] = list
    .flatMap((item) => {
      return published.safeParse(item).success ? [releaseSchema.parse(item)] : [];
    })
    .sort((a, b) => buildOf(b) - buildOf(a));
  if (!latest) throw new PreviewError('No published Hive preview found. Try checking again later.');
  return latest;
}

export async function latestPreview(
  build: number,
  runtime: string,
  request = gh,
  key = previewSigner,
): Promise<Offer> {
  async function offer(release: z.infer<typeof releaseSchema>): Promise<Offer> {
    const { assets } = release;
    const asset = (name: string) => {
      const found = assets.filter((a) => a.name === name);
      if (found.length !== 1) throw Error('Unexpected release files');
      return found[0].id;
    };
    const { patch, electron, ...manifest } = readManifest(
      await request('assets/' + asset('update.json'), file),
      key,
    );
    if (manifest.build !== buildOf(release)) throw Error('Preview tag and signed build disagree');
    if (manifest.build <= build) return null;
    if (electron !== runtime) return { page: page + release.tag_name };
    const id = asset('Hive-patch-win32-x64-' + runtime + '.zip');
    return { ...manifest, digest: patch, source: { preview: id } };
  }
  try {
    try {
      const latest = releaseSchema.parse(JSON.parse(await request('latest', json)));
      if (buildOf(latest) > build) return await offer(latest);
    } catch (error) {
      if (!/HTTP 404/.test(reason(error))) throw error;
    }
    return await offer(await publishedPreview(request));
  } catch (error) {
    if (/HTTP 40[34]/.test(reason(error)))
      throw new PreviewError(
        'Cannot read the Hive preview. Check GitHub CLI access to ' + repo + ' and retry.',
      );
    if (/auth login|HTTP 401/.test(reason(error)))
      throw new PreviewError('Run gh auth login in PowerShell to get preview builds.');
    throw error;
  }
}

// gh owns the credentials. The pipe ends early if it fails, so check its exit too.
export async function* openPreview(
  asset: number,
  signal: AbortSignal,
  command = { file: '', args: args('assets/' + asset, file) },
): AsyncGenerator<Buffer> {
  const child = spawn(command.file || cli(), command.args, {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    signal,
    env: env(),
  });
  const exit = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  try {
    for await (const data of child.stdout) yield data as Buffer;
    if ((await exit) !== 0) throw Error('Download stopped');
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

/** Offers whichever is newer. A problem counts only when nothing else is on offer. */
export async function newest(...feeds: Promise<Offer>[]): Promise<Offer> {
  const results = await Promise.allSettled(feeds);
  const offers = results.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : []));
  const patches = offers.filter((o): o is Patch => 'build' in o).sort((a, b) => b.build - a.build);
  const failed = results.find((r) => r.status === 'rejected');
  if (!offers.length && failed) throw failed.reason;
  return patches[0] ?? offers[0] ?? null;
}
