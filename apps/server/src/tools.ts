import { spawnSync } from 'node:child_process';
import type { Provider } from '../../../packages/contracts/src/index.ts';
import { launch } from '../../../packages/providers/src/executable.ts';
export function versions() {
  return (['codex', 'claude'] as const).map((provider) => {
    try {
      const spec = launch(provider, ['--version'], process.env);
      const result = spawnSync(spec.command, spec.args, {
        env: spec.env,
        windowsHide: true,
        timeout: 4500,
        encoding: 'utf8',
        maxBuffer: 16384,
      });
      return {
        provider,
        version: result.status === 0 ? result.stdout.match(/\d+\.\d+\.\d+/)?.[0] : undefined,
      };
    } catch {
      return { provider, version: undefined };
    }
  });
}
export function installed(): Provider[] {
  return [
    'demo',
    ...versions()
      .filter((v) => v.version)
      .map((v) => v.provider),
  ];
}
