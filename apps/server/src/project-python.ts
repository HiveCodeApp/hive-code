import { lstatSync } from 'node:fs';
import { join } from 'node:path';

// A host tensor check cannot establish what an isolated project interpreter
// imports. Inspect fixed entry names only, including ignored files. Never follow
// a link, read the contents or invoke a project-controlled interpreter.
export function separatePython(cwd: string) {
  try {
    if (!lstatSync(cwd).isDirectory()) return true;
    return [
      '.venv',
      'venv',
      '.conda',
      'pyvenv.cfg',
      'uv.lock',
      'poetry.lock',
      'Pipfile.lock',
      '.python-version',
    ].some((name) => !!lstatSync(join(cwd, name), { throwIfNoEntry: false }));
  } catch {
    return true;
  }
}
