import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { freePort } from './fake-server.ts';

/**
 * The real OpenSSH server, as this user, on a loopback port, with keys and settings
 * of its own. Sessions get `env`, so they end up in the home of a `fakeServer`.
 */
export async function privateSshd(root: string, env: NodeJS.ProcessEnv) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const at = (name: string) => join(root, name);
  for (const name of ['host', 'user'])
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', at(name)]);
  const port = await freePort();
  writeFileSync(
    at('sshd_config'),
    [
      `Port ${port}`,
      'ListenAddress 127.0.0.1',
      `HostKey ${at('host')}`,
      `AuthorizedKeysFile ${at('user.pub')}`,
      'AuthenticationMethods publickey',
      'PidFile none',
      'UsePAM no',
      'StrictModes no',
      'SetEnv ' +
        Object.entries(env)
          .map(([name, value]) => `${name}="${value}"`)
          .join(' '),
    ].join('\n') + '\n',
  );
  // What the owner would have in `~/.ssh/config`. `ssh` on the path reads only this.
  writeFileSync(
    at('ssh_config'),
    [
      'Host studio',
      '  HostName 127.0.0.1',
      `  Port ${port}`,
      `  User ${userInfo().username}`,
      `  IdentityFile ${at('user')}`,
      '  IdentitiesOnly yes',
      '  IdentityAgent none',
    ].join('\n') + '\n',
    { mode: 0o600 },
  );
  mkdirSync(at('bin'));
  writeFileSync(at('bin/ssh'), `#!/bin/sh\nexec /usr/bin/ssh -F '${at('ssh_config')}' "$@"\n`, {
    mode: 0o755,
  });

  let daemon: ChildProcess | undefined;
  const children = (pid: number): number[] =>
    readdirSync('/proc').flatMap((name) => {
      if (!/^\d+$/.test(name)) return [];
      try {
        const parent = Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${name}/status`, 'utf8'))![1]);
        return parent === pid ? [...children(Number(name)), Number(name)] : [];
      } catch {
        return [];
      }
    });
  return {
    bin: at('bin'),
    fingerprint: execFileSync('ssh-keygen', ['-lf', at('host.pub')], { encoding: 'utf8' }).split(' ')[1],
    async start() {
      daemon = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', at('sshd_config')], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let log = '';
      daemon.stderr!.on('data', (part) => (log = (log + part).slice(-4000)));
      for (let i = 0; i < 100; i++) {
        if (daemon.exitCode !== null) throw Error('sshd did not start. ' + log);
        const socket = connect(port, '127.0.0.1');
        const open = await Promise.race([
          once(socket, 'connect').then(
            () => true,
            () => false,
          ),
          wait(500, false),
        ]);
        socket.destroy();
        if (open) return;
        await wait(50);
      }
      throw Error('sshd did not answer.');
    },
    /** The network goes away: no new connections, and the ones there are end. */
    async stop() {
      if (!daemon || daemon.exitCode !== null) return;
      const ended = once(daemon, 'exit');
      for (const pid of [daemon.pid!, ...children(daemon.pid!)])
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // It has just ended.
        }
      await ended;
    },
  };
}
