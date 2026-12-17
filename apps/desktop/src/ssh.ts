import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Remote, RemoteResult } from './remote.ts';

/** A failure in plain words. It never repeats what the server or SSH printed. */
export class SshError extends Error {
  constructor(
    message: string,
    /** Trying again won't help until the owner changes something. */
    readonly final = false,
  ) {
    super(message);
  }
}

const maxOutput = 256 * 1024;

/** Windows carries its own OpenSSH. Another `ssh` earlier on the path can use other keys. */
export function sshProgram(env: NodeJS.ProcessEnv = process.env) {
  if (process.platform === 'win32') {
    const own = join(env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
    if (existsSync(own)) return own;
  }
  return 'ssh';
}

// SSH reads `\` and spaces in option values, and expands `%`.
const optionPath = (path: string) => '"' + path.replaceAll('\\', '/').replaceAll('%', '%%') + '"';

/**
 * The known-hosts file holds only the key the owner confirmed, under a fixed
 * name. The address, a jump host or the SSH configuration can't swap in another.
 */
function options(knownHosts: string, checking: 'yes' | 'accept-new') {
  return [
    '-T',
    ...[
      'BatchMode=yes',
      'ConnectTimeout=10',
      'ServerAliveInterval=10',
      'ServerAliveCountMax=3',
      'StrictHostKeyChecking=' + checking,
      'UserKnownHostsFile=' + optionPath(knownHosts),
      'GlobalKnownHostsFile=none',
      'HostKeyAlias=hive',
      'CheckHostIP=no',
      'HashKnownHosts=no',
      'UpdateHostKeys=no',
      'VerifyHostKeyDNS=no',
      'ForwardAgent=no',
      'ForwardX11=no',
      'PermitLocalCommand=no',
      // A shared connection from the owner's configuration skips the key check.
      'ControlMaster=no',
      'ControlPath=none',
      'RemoteCommand=none',
      'LogLevel=ERROR',
    ].flatMap((option) => ['-o', option]),
  ];
}

export function explain(stderr: string, code: number | null): SshError {
  const has = (text: RegExp) => text.test(stderr);
  if (has(/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed|No .* host key is known/i))
    return new SshError(
      'The server’s key is not the one you confirmed. If you reinstalled the server, remove it here and add it again. Otherwise someone may be intercepting the connection.',
      true,
    );
  if (has(/Permission denied|Too many authentication failures/i))
    return new SshError(
      'The server didn’t accept your SSH key. Check that `ssh` works from PowerShell without asking for a password. A key with a passphrase must be in the SSH agent.',
      true,
    );
  if (has(/Could not resolve hostname/i))
    return new SshError(
      'The server’s address wasn’t found. Check the address, your connection and your VPN.',
    );
  if (has(/Connection refused/i))
    return new SshError(
      'The server refused the SSH connection. Check that SSH is running and the port is right.',
    );
  if (has(/Bad configuration option|Bad owner or permissions|terminating, .* bad configuration/i))
    return new SshError('Your SSH configuration has an error. Run `ssh` in PowerShell to see it.', true);
  if (has(/Could not request local forwarding|bind .*: |cannot listen to port/i))
    return new SshError(
      'SSH couldn’t open its tunnel. Check for port forwards to this server in your SSH configuration.',
    );
  if (has(/administratively prohibited|forwarding disabled/i))
    return new SshError('The server doesn’t allow SSH tunnels. Set AllowTcpForwarding to yes there.', true);
  if (has(/timed out|No route to host|Network is unreachable|Connection (?:closed|reset)/i))
    return new SshError('The server didn’t answer. Check that it is on and that your VPN is connected.');
  return new SshError(
    code === null ? 'SSH stopped before it connected.' : 'SSH couldn’t connect to the server.',
  );
}

const missing = () =>
  new SshError(
    'SSH isn’t installed on this PC. In Windows, add OpenSSH Client under Settings, System, Optional features.',
    true,
  );

type Launch = { program: string; args?: string[] };

function start({ program, args = [] }: Launch, rest: string[]) {
  return spawn(program, [...args, ...rest], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}

function collect(
  launch: Launch,
  rest: string[],
  { input, timeoutMs = 30000, signal }: Parameters<Remote['run']>[1] = {},
) {
  return new Promise<RemoteResult>((resolve, reject) => {
    if (signal?.aborted) return reject(new SshError('Stopped.'));
    const child = start(launch, rest);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    let failure: SshError | undefined;
    const stop = (error: SshError) => {
      failure ??= error;
      child.kill();
      // Something SSH started can still hold these open, such as a jump host's process.
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const keep = (list: Buffer[]) => (part: Buffer) => {
      size += part.length;
      if (size > maxOutput) return stop(new SshError('The server sent an unexpected answer.'));
      list.push(part);
    };
    child.stdout.on('data', keep(out));
    child.stderr.on('data', keep(err));
    // The command may end before it has read all of its input.
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => stop(new SshError('The server took too long to answer.')), timeoutMs);
    const cancel = () => stop(new SshError('Stopped.'));
    signal?.addEventListener('abort', cancel, { once: true });
    child.once('error', () => stop(missing()));
    child.once('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (failure) return reject(failure);
      resolve({
        ok: code === 0,
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      });
    });
    if (input && !Buffer.isBuffer(input)) {
      input.once('error', () => stop(new SshError('Could not read the files to send.')));
      input.pipe(child.stdin);
    } else child.stdin.end(input);
  });
}

/** One shell word for the server. */
export const word = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

/** Asks the server for its key without signing in. Saves nothing. */
export async function readHostKey(address: string, launch: Launch = { program: sshProgram() }) {
  const folder = mkdtempSync(join(tmpdir(), 'hive-ssh-'));
  try {
    const file = join(folder, 'known');
    // SSH writes the key down, then has no way to sign in. The owner's jump hosts still apply.
    const result = await collect(launch, [
      ...options(file, 'accept-new'),
      '-o',
      'PreferredAuthentications=none',
      '--',
      address,
      'true',
    ]);
    const line = existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .find((text) => /^\S+ [\w@.-]+ [A-Za-z0-9+/]+=*$/.test(text.trim()))
          ?.trim()
      : undefined;
    if (!line) throw explain(result.stderr, result.code);
    const key = line.split(' ')[2];
    const digest = createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64');
    return { line, fingerprint: 'SHA256:' + digest.replace(/=+$/, '') };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export type SshTarget = { address: string; knownHosts: string; launch?: Launch };

export function sshRemote({ address, knownHosts, launch = { program: sshProgram() } }: SshTarget): Remote {
  return {
    async run(script, run) {
      // A login shell can be fish or PowerShell, so only `sh` ever reads the script.
      const inline = run?.input !== undefined;
      const result = await collect(
        launch,
        [...options(knownHosts, 'yes'), '--', address, inline ? 'sh -c ' + word(script) : 'sh -s'],
        { ...run, input: run?.input ?? Buffer.from(script) },
      );
      // 255 is SSH itself failing, not the command.
      if (result.code === 255 || result.code === null) throw explain(result.stderr, result.code);
      return result;
    },
  };
}

/** The same connection for a terminal, where the owner can answer a passphrase or a one-time code. */
export function sshConsole(
  { address, knownHosts, launch = { program: sshProgram() } }: SshTarget,
  command: string,
) {
  const args = options(knownHosts, 'yes').filter((arg) => arg !== '-T');
  const batch = args.indexOf('BatchMode=yes');
  args.splice(batch - 1, 2);
  return { command: launch.program, args: [...(launch.args ?? []), '-t', ...args, '--', address, command] };
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(Error())));
    });
  });

export type Tunnel = { port: number; closed: Promise<SshError>; close(): void };

/**
 * Forwards a random loopback port to the server's loopback port. SSH runs the
 * command only once it holds the port, so its word proves that nothing else on
 * this PC took the port and would receive the access key instead.
 */
export async function openTunnel(
  { address, knownHosts, launch = { program: sshProgram() } }: SshTarget,
  remotePort: number,
  signal?: AbortSignal,
): Promise<Tunnel> {
  const port = await freePort();
  const child = start(launch, [
    ...options(knownHosts, 'yes'),
    '-o',
    'ExitOnForwardFailure=yes',
    '-L',
    `127.0.0.1:${port}:127.0.0.1:${remotePort}`,
    '--',
    address,
    // `cat` ends when this app does, because its input closes.
    'echo hive-tunnel; exec cat',
  ]);
  let error = '';
  child.stdin.on('error', () => {});
  child.stderr.on('data', (part: Buffer) => {
    if (error.length < 16384) error += part.toString('utf8');
  });
  let failure: SshError | undefined;
  const closed = new Promise<SshError>((resolve) => {
    child.once('error', () => {
      failure ??= missing();
      resolve(failure);
    });
    child.once('close', (code) => resolve((failure ??= explain(error, code))));
  });
  const close = () => {
    child.stdin.end();
    child.kill();
  };
  signal?.addEventListener('abort', close, { once: true });
  void closed.then(() => signal?.removeEventListener('abort', close));
  if (signal?.aborted) close();
  let timer: NodeJS.Timeout | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    let text = '';
    child.stdout.on('data', (part: Buffer) => {
      // Login banners can come first. Keep reading afterwards, or the pipe fills up.
      if (text.length > 65536) return;
      text += part.toString('utf8');
      if (/^hive-tunnel\r?$/m.test(text)) resolve();
    });
    timer = setTimeout(() => {
      failure ??= new SshError('The server took too long to open the tunnel.');
      close();
    }, 30000);
    void closed.then(reject);
  });
  try {
    await ready;
  } finally {
    clearTimeout(timer);
  }
  return { port, closed, close };
}
