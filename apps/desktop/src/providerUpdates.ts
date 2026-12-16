import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { loginEnvironment } from '../../../packages/contracts/src/console-command.ts';
import {
  isFile,
  windowsInstallation,
  windowsLaunch,
  type Launch,
} from '../../../packages/providers/src/executable.ts';
import { startResolvedProcess } from '../../../packages/providers/src/process.ts';

const providers = {
  codex: { name: 'Codex', pkg: '@openai/codex' },
  claude: { name: 'Claude Code', pkg: '@anthropic-ai/claude-code' },
} as const;
type Provider = keyof typeof providers;

async function release(pkg: string, signal: AbortSignal) {
  const response = await fetch('https://registry.npmjs.org/' + pkg.replace('/', '%2F') + '/latest', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    redirect: 'error',
  });
  if (!response.ok) throw Error('Release unavailable');
  const { name, version } = await response.json();
  if (name !== pkg || typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version))
    throw Error('Invalid release');
  return version;
}

async function run(spec: Launch, cwd: string, signal: AbortSignal) {
  signal.throwIfAborted();
  let output = '';
  const proc = startResolvedProcess(spec, {
    cwd,
    onLine(line) {
      if (output.length < 16384) output += line + '\n';
    },
  });
  proc.endInput();
  const stop = () => void proc.destroy();
  signal.addEventListener('abort', stop, { once: true });
  try {
    const { code } = await proc.exited;
    signal.throwIfAborted();
    if (code !== 0) throw Error('Provider command failed');
    return output;
  } finally {
    signal.removeEventListener('abort', stop);
    await proc.destroy();
  }
}

function newer(candidate: string, installed: string) {
  const current = installed.split('.').map(Number);
  for (const [i, part] of candidate.split('.').map(Number).entries()) {
    if (part !== current[i]) return part > current[i];
  }
  return false;
}

// Only run in the verified, relaunched desktop, before any account checks or
// resumed turns take a lock on the old binaries. Never run inside a project.
export async function updateProviders(
  source = process.env,
  tools: { exists: typeof isFile; release: typeof release; run?: typeof run } = { exists: isFile, release },
) {
  const env = loginEnvironment(source);
  const execute = tools.run ?? run;
  const cwd = await mkdtemp(join(tmpdir(), 'hive-providers-'));
  const results: string[] = [];
  try {
    for (const provider of Object.keys(providers) as Provider[]) {
      const { name, pkg } = providers[provider];
      const install = windowsInstallation(provider, env, tools.exists);
      if (!install) continue;
      // Leave time for the normal startup inside the helper's 60-second handoff.
      const signal = AbortSignal.timeout(17000);
      const cli = (arg: string) => {
        const spec = windowsLaunch(provider, [arg], env, tools.exists);
        if (!spec) throw Error('Missing provider');
        return execute(spec, cwd, signal);
      };
      const version = async () => {
        const value = (await cli('--version')).match(/^(?:codex-cli\s+)?(\d+\.\d+\.\d+)(?=\s|$)/m)?.[1];
        if (!value) throw Error('Unknown provider version');
        return value;
      };
      try {
        const before = await version();
        if (!install.prefix && provider === 'claude') {
          // Native Claude handles its own configured release channel.
          await cli('update');
        } else {
          const latest = await tools.release(pkg, signal);
          if (!newer(latest, before)) {
            results.push(name + ' ' + before);
            continue;
          }
          if (install.prefix) {
            const { prefix, node } = install;
            if (!node) throw Error('Node unavailable');
            const npm = [win32.dirname(node), prefix]
              .map((dir) => win32.join(dir, 'node_modules/npm/bin/npm-cli.js'))
              .find(tools.exists);
            if (!npm) throw Error('npm unavailable');
            await execute(
              {
                command: node,
                args: [
                  npm,
                  'install',
                  '--global',
                  '--prefix',
                  prefix,
                  '--no-audit',
                  '--no-fund',
                  pkg + '@' + latest,
                ],
                env,
              },
              cwd,
              signal,
            );
          } else {
            // Older Codex versions interpret unknown subcommands as prompts.
            if (!/^\s*update\s+/m.test(await cli('--help'))) throw Error('Manual update required');
            await cli('update');
          }
        }
        const after = await version();
        if (!newer(after, before) && (install.prefix || provider === 'codex'))
          throw Error('Update not applied');
        results.push(name + ' ' + after + (after !== before ? ' (updated)' : ''));
      } catch {
        results.push(name + ' update unverified');
      }
    }
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
  return results.join(' · ');
}
