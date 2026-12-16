import { statSync } from 'node:fs';
import { win32 } from 'node:path';
import { homedir } from 'node:os';

export interface Launch {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}
export function isFile(path: string) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Resolve known installation layouts without evaluating .cmd/.ps1 shims or searching the workspace.
export function windowsInstallation(name: string, env: NodeJS.ProcessEnv, exists = isFile) {
  if (!['codex', 'claude'].includes(name)) return null;
  const pathDirs = (env.PATH ?? env.Path ?? '')
    .split(';')
    .map((d) => d.trim().replace(/^"|"$/g, ''))
    .filter((d) => /^[a-z]:[\\/]/i.test(d));
  const dirs = [...pathDirs, win32.join(env.USERPROFILE || homedir(), '.local', 'bin')];
  if (env.APPDATA) dirs.push(win32.join(env.APPDATA, 'npm'));
  for (const dir of dirs) {
    if (!/^[a-z]:[\\/]/i.test(dir)) continue;
    const native = win32.join(dir, name + '.exe');
    if (exists(native)) return { file: native };
    const folder = win32.join(
      dir,
      'node_modules',
      name === 'codex' ? '@openai/codex' : '@anthropic-ai/claude-code',
    );
    const entries = name === 'codex' ? ['bin/codex.js'] : ['bin/claude.exe', 'cli.js'];
    const file = entries.map((entry) => win32.join(folder, entry)).find(exists);
    if (file) {
      const node = pathDirs.map((dir) => win32.join(dir, 'node.exe')).find(exists);
      return { file, prefix: dir, node };
    }
  }
  return null;
}

export function windowsLaunch(
  name: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  exists = isFile,
): Launch | null {
  const install = windowsInstallation(name, env, exists);
  if (!install) return null;
  if (install.file.endsWith('.exe')) return { command: install.file, args, env };
  // npm launchers need a console Node host for their helpers. Keep portable
  // installs working under Electron when Node isn't on PATH.
  return {
    command: install.node ?? process.execPath,
    args: [install.file, ...args],
    env: install.node ? env : { ...env, ELECTRON_RUN_AS_NODE: '1' },
  };
}

export function launch(name: string, args: string[], env: NodeJS.ProcessEnv): Launch {
  if (process.platform !== 'win32') return { command: name, args, env };
  const found = windowsLaunch(name, args, env);
  if (!found) throw Error('Supported CLI installation not found');
  return found;
}
