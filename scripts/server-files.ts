import { build } from 'esbuild';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join, relative, resolve } from 'node:path';
import {
  manifestFile,
  parseManifest,
  sha256,
  type ServerManifest,
} from '../apps/desktop/src/server-manifest.ts';
import { hostDefines } from './api-version.ts';

/**
 * The part of a server package that the app doesn't already have: the service and the
 * manager that installs it. `server-package.ts` adds the app's own web client and notices.
 */
export async function bundleServer(
  checkout: string,
  folder: string,
  buildNumber: number,
  entries: Record<string, string> = {
    hive: 'apps/server/src/main.ts',
    service: 'scripts/service-package.ts',
  },
) {
  mkdirSync(folder, { recursive: true });
  const inputs: string[] = [];
  for (const [name, entry] of Object.entries(entries)) {
    const { metafile } = await build({
      absWorkingDir: checkout,
      entryPoints: [entry],
      outfile: join(folder, name + '.mjs'),
      platform: 'node',
      target: 'node24',
      format: 'esm',
      bundle: true,
      minify: true,
      define: { __HIVE_WEB__: '"web"', ...hostDefines(checkout, buildNumber) },
      metafile: true,
      logLevel: 'error',
    });
    if (
      Object.values(metafile.outputs).some((output) => output.imports.some((item) => !isBuiltin(item.path)))
    )
      throw Error('The server package must run without installed packages.');
    inputs.push(...Object.keys(metafile.inputs));
  }
  return inputs;
}

/** Lists every file the server will get. Write it last, after the notices are final. */
export function writeServerManifest(
  folder: string,
  web: string,
  host: Omit<ServerManifest, 'format' | 'files'>,
) {
  const files: Record<string, string> = {};
  for (const name of ['hive.mjs', 'service.mjs']) files[name] = sha256(readFileSync(join(folder, name)));
  const names = readdirSync(web, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(web, resolve(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
  for (const name of names) files['web/' + name] = sha256(readFileSync(join(web, name)));
  const bytes = Buffer.from(JSON.stringify({ format: 1, ...host, files }) + '\n');
  // The same check as on the server, so a bad name fails the build.
  parseManifest(bytes);
  writeFileSync(join(folder, manifestFile), bytes);
}
