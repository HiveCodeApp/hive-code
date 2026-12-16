import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve, relative, sep } from 'node:path';
import { ProviderError, type ProviderName } from './types.ts';

export interface Workspace {
  /** Canonical absolute path of the approved root. */
  readonly root: string;
  /** True when the path, after resolving symlinks of its existing part, stays inside the root. */
  contains(path: string, base?: string): boolean;
}

function canonical(path: string): string {
  let current = path;
  const tail: string[] = [];
  for (;;) {
    try {
      return resolve(realpathSync(current), ...tail.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(path);
      tail.push(current.slice(parent.length).replace(/^[\\/]+/, ''));
      current = parent;
    }
  }
}

export function openWorkspace(cwd: string, provider: ProviderName): Workspace {
  if (!isAbsolute(cwd)) throw new ProviderError('input', 'cwd must be an absolute path', provider);
  let root: string;
  try {
    root = realpathSync(cwd);
    if (!statSync(root).isDirectory()) throw new Error('not a directory');
  } catch {
    throw new ProviderError('input', 'cwd is not an existing directory', provider);
  }
  if (root === dirname(root)) {
    throw new ProviderError('policy', 'Refusing to use the filesystem root as a workspace', provider);
  }

  return {
    root,
    contains(path: string, base?: string): boolean {
      if (path.includes('\0')) return false;
      const target = canonical(resolve(base ?? root, path));
      const rel = relative(root, target);
      return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
    },
  };
}
