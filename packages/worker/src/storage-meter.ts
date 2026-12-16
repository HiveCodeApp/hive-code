import type { BigIntStats } from 'node:fs';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve } from 'node:path';

type Workspace = { id: string; path: string };
type Measurement = { id: string; bytes: number; partial: boolean };

const maxRoots = 8;
const maxDepth = 12;
const maxOperations = 12_000;
const maxMilliseconds = 2_000;
const omitted = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  '.pnpm-store',
  '.yarn',
  'bower_components',
  'vendor',
  'dist',
  'build',
  'target',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.output',
  '.turbo',
  '.vite',
  '.venv',
  'venv',
  '.tox',
  '.nox',
  '.gradle',
  '.cargo',
  '.rustup',
  '.angular',
  '.svelte-kit',
]);

function skipDirectory(name: string) {
  const lower = name.toLowerCase();
  return omitted.has(lower) || lower.includes('cache');
}

// The caller verifies ownership before and after measurement. These checks also
// reject a link in the path, a volume boundary or a directory replaced mid-scan.
function sameDirectory(a: BigIntStats, b: BigIntStats) {
  return b.isDirectory() && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
}

/** Bounded logical byte estimates for previously verified local worktrees only. */
export async function measureWorkspaces(
  entries: readonly Workspace[],
  signal?: AbortSignal,
): Promise<Measurement[]> {
  const results = entries.map(({ id }) => ({ id, bytes: 0, partial: true }));
  if (!entries.length || signal?.aborted) return results;

  const deadline = performance.now() + maxMilliseconds;
  let remaining = maxOperations;
  let stopped = false;
  let active = -1;
  const exhausted = () => stopped || remaining <= 0 || performance.now() >= deadline;
  function reserve() {
    if (exhausted()) return false;
    remaining--;
    return true;
  }

  async function scan(path: string, directory: BigIntStats, depth: number, result: Measurement) {
    if (depth > maxDepth || !reserve() || relative(path, await realpath(path)) !== '') {
      result.partial = true;
      return;
    }
    if (!reserve()) {
      result.partial = true;
      return;
    }
    const dir = await opendir(path, { bufferSize: 16 });
    try {
      if (!reserve() || !sameDirectory(directory, await lstat(path, { bigint: true }))) {
        result.partial = true;
        return;
      }
      while (reserve()) {
        const entry = await dir.read();
        if (!entry) return;
        if (entry.name.includes('\uFFFD') || entry.isSymbolicLink() || !reserve()) {
          result.partial = true;
          continue;
        }
        try {
          const child = join(path, entry.name);
          const stat = await lstat(child, { bigint: true });
          if (stat.dev !== directory.dev || stat.isSymbolicLink()) {
            result.partial = true;
          } else if (stat.isDirectory()) {
            if (skipDirectory(entry.name)) result.partial = true;
            else {
              const nested = { id: result.id, bytes: 0, partial: false };
              await scan(child, stat, depth + 1, nested);
              const bytes = result.bytes + nested.bytes;
              if (
                reserve() &&
                sameDirectory(stat, await lstat(child, { bigint: true })) &&
                Number.isSafeInteger(bytes)
              ) {
                result.bytes = bytes;
                result.partial ||= nested.partial;
              } else result.partial = true;
            }
          } else if (stat.isFile() && stat.nlink === 1n && stat.size >= 0n) {
            const bytes = result.bytes + Number(stat.size);
            if (Number.isSafeInteger(bytes)) result.bytes = bytes;
            else result.partial = true;
          } else {
            result.partial = true;
          }
        } catch {
          result.partial = true;
        }
      }
      result.partial = true;
    } finally {
      await dir.close();
    }
  }

  async function measure() {
    for (let i = 0; i < Math.min(entries.length, maxRoots) && !exhausted(); i++) {
      const { id, path } = entries[i];
      if (!isAbsolute(path) || resolve(path) === parse(path).root || path.split(/[\\/]/).includes('..')) {
        continue;
      }
      if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path)) continue;
      const current = results[i];
      try {
        if (!reserve()) break;
        const directory = await lstat(path, { bigint: true });
        if (!directory.isDirectory() || exhausted()) continue;
        active = i;
        current.partial = false;
        await scan(path, directory, 0, current);
        if (!reserve()) current.partial = true;
        else if (!sameDirectory(directory, await lstat(path, { bigint: true }))) {
          results[i] = { id, bytes: 0, partial: true };
        }
      } catch {
        current.partial = true;
      } finally {
        active = -1;
      }
    }
  }

  // A filesystem call already in progress cannot be cancelled. Return a snapshot
  // on timeout or abort and close any open directory handles as that call settles.
  let stop!: () => void;
  const cancelled = new Promise<void>((resolve) => {
    stop = () => {
      stopped = true;
      resolve();
    };
  });
  const timer = setTimeout(stop, maxMilliseconds);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    await Promise.race([measure(), cancelled]);
    return results.map((row, i) => ({ ...row, partial: row.partial || i === active }));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
