// Stands in for OpenSSH in tests. It understands the options Hive uses, runs
// commands with the local `sh` and forwards ports on this machine.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';

// The control file can change while tests run:
// { key, down, denied, home }
const [control, ...args] = process.argv.slice(2);
const read = () =>
  JSON.parse(readFileSync(control, 'utf8')) as {
    key: string;
    down?: boolean;
    denied?: boolean;
    home?: string;
  };
const fail = (text: string): never => {
  console.error(text);
  process.exit(255);
};
const options = new Map<string, string>();
let forward: string | undefined;
let i = 0;
for (; args[i] !== '--'; i++) {
  if (args[i] === '-o') {
    const [, name, value] = /^(\w+)=(.*)$/s.exec(args[++i])!;
    options.set(name, value);
  } else if (args[i] === '-L') forward = args[++i];
  else if (!['-T', '-t'].includes(args[i])) fail('unknown option');
}
const [, address, command] = args.slice(i);
if (!address || !command) fail('usage');
const state = read();
if (state.down) fail('ssh: connect to host server port 22: Connection timed out');
const known = options.get('UserKnownHostsFile')!.replace(/^"|"$/g, '').replaceAll('%%', '%');
const line = `${options.get('HostKeyAlias')} ssh-ed25519 ${state.key}`;
const saved = existsSync(known) ? readFileSync(known, 'utf8').trim() : undefined;
if (saved && saved !== line) fail('Host key verification failed.');
if (!saved && options.get('StrictHostKeyChecking') !== 'accept-new') fail('Host key verification failed.');
if (!saved) appendFileSync(known, line + '\n');
if (state.denied || options.get('PreferredAuthentications') === 'none')
  fail('user@server: Permission denied (publickey).');

function run() {
  const child = spawn('sh', ['-c', command], {
    stdio: 'inherit',
    env: { ...process.env, ...(state.home && { HOME: state.home }) },
  });
  child.once('close', (code) => process.exit(code ?? 1));
}
if (forward) {
  const [host, port, toHost, toPort] = forward.split(':');
  const server = createServer((socket) => {
    const other = connect(Number(toPort), toHost);
    socket.on('error', () => other.destroy());
    other.on('error', () => socket.destroy());
    socket.pipe(other).pipe(socket);
  });
  server.once('error', () => fail('bind: Address already in use\nCould not request local forwarding.'));
  server.listen(Number(port), host, run);
  // The network going away ends an established connection too.
  setInterval(() => read().down && fail('Connection reset by peer'), 50).unref();
} else run();
