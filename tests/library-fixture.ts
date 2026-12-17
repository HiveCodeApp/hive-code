import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { openProjectCatalog } from '../apps/server/src/project-catalog.ts';
import { openHome } from '../apps/server/src/runtime.ts';
import { serve } from '../apps/server/src/server.ts';
import { httpSide, type LibrarySide } from '../apps/server/src/library-sync.ts';
import { readAll } from '../apps/server/src/library-side.ts';
import type { demo } from '../packages/core/src/demo.ts';
import type { Thread } from '../packages/contracts/src/index.ts';
import type { HostProjects } from '../packages/contracts/src/host-projects.ts';
import { projectRequestPath } from '../packages/contracts/src/host-projects.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

export const secret = 'a-private-test-access-key';
export type Run = Parameters<ReturnType<typeof demo>>[0] & { finish: () => void };

export async function until<T>(
  read: () => Promise<T | undefined | false | null | ''> | T | undefined | false | null | '',
  ms = 20000,
): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await wait(25);
  }
  throw Error('Timed out');
}

const gitArgs = ['-c', 'core.longpaths=true', '-c', 'user.name=Test', '-c', 'user.email=test@localhost'];
const gitOptions = (cwd: string) => ({
  cwd,
  encoding: 'utf8' as const,
  timeout: 30000,
  env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
});

export function git(cwd: string, ...args: string[]) {
  return execFileSync('git', [...gitArgs, ...args], {
    ...gitOptions(cwd),
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

// Sync and the two hosts run on this event loop too. Let them make progress
// while Git starts, especially on Windows where starting a process can be slow.
const run = promisify(execFile);
export async function waitForGit(cwd: string, args: string[], matches = (text: string) => !!text) {
  await until(async () => {
    if (!existsSync(join(cwd, 'HEAD')) && !existsSync(join(cwd, '.git', 'HEAD'))) return false;
    const { stdout } = await run('git', [...gitArgs, ...args], gitOptions(cwd));
    if (matches(stdout.trim())) return true;
    await wait(100);
    return false;
  }, process.platform === 'win32' ? 60000 : 20000);
}

/** A project folder with one commit. `repo` gives it a GitHub address it never contacts. */
export function repository(path: string, repo?: string) {
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'kept.txt'), 'first\n');
  writeFileSync(join(path, 'gone.txt'), 'delete me\n');
  writeFileSync(join(path, '.gitignore'), 'ignored/\n*.log\n');
  git(path, 'add', '.');
  git(path, 'commit', '-q', '-m', 'Start');
  if (repo) git(path, 'remote', 'add', 'origin', `https://github.com/${repo}.git`);
  return path;
}

/** One computer: its own home and projects, and a service that can stop and start again. */
export function computer(root: string, name: string) {
  const base = join(root, name);
  mkdirSync(join(base, 'projects'), { recursive: true });
  mkdirSync(join(base, 'home'), { mode: 0o700 });
  let home = openHome(join(base, 'home'));
  let catalog = openProjectCatalog(home, { folder: join(base, 'projects') });
  let app: Awaited<ReturnType<typeof serve>> | undefined;
  let cookie = '';
  const runs: Run[] = [];
  const self = {
    base,
    runs,
    get home() {
      return home;
    },
    get app() {
      return app!;
    },
    get cookie() {
      return cookie;
    },
    /** With `hold`, a turn lasts until the test finishes it. */
    async start({ hold = false, busyMs = 15000, patienceMs = 60000 } = {}) {
      const project = home.project();
      app = await serve({
        ...project,
        port: 0,
        limit: 8,
        secret,
        catalog,
        available: ['demo'],
        accountRoot: home.root,
        library: { settleMs: 50, busyMs },
        moves: { patienceMs },
        sampleHost: () => syntheticSample(),
        sampleGpu: async () => [],
        discover: async () => {
          throw Error('Offline fixture');
        },
        simulation: async (input) => {
          if (!hold) {
            input.emit({ type: 'text', text: 'Done.' });
            return;
          }
          await new Promise<void>((finish, reject) => {
            runs.push(Object.assign(input, { finish }));
            input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true });
          });
        },
      });
      const unlock = await fetch(app.origin + '/api/unlock', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: app.origin },
        body: JSON.stringify(secret),
      });
      cookie = unlock.headers.get('set-cookie')!.split(';')[0];
      return app;
    },
    async stop() {
      await app?.close();
      app = undefined;
    },
    /** A restart of the whole process: the home's lock, catalog and service. */
    async restart(options?: { hold?: boolean }) {
      await self.stop();
      catalog.close();
      home.close();
      home = openHome(join(base, 'home'));
      catalog = openProjectCatalog(home, { folder: join(base, 'projects') });
      await self.start(options);
    },
    async end() {
      await self.stop();
      catalog.close();
      home.close();
    },
    async call(path: string, body?: unknown, project?: string) {
      const response = await fetch(app!.origin + projectRequestPath(project, '/api/' + path), {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          cookie,
          ...(body !== undefined && { 'content-type': 'application/json', origin: app!.origin }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    async open(path: string) {
      const { status, body } = await self.call('host-projects', { kind: 'folder', path });
      if (status !== 200) throw Error(String(body));
      return body.id as string;
    },
    close: (id: string) => self.call('host-projects', { kind: 'close', id, force: true }),
    async chat(prompt: string, project?: string) {
      const { status, body } = await self.call(
        'command',
        { key: randomUUID(), command: { kind: 'create', provider: 'demo', prompt } },
        project,
      );
      if (status !== 200) throw Error(String(body));
      return body as string;
    },
    command: (command: unknown, project?: string) =>
      self.call('command', { key: randomUUID(), command }, project),
    async thread(id: string, project?: string) {
      const { body } = await self.call('state', undefined, project);
      return (body.threads as Thread[]).find((t) => t.id === id);
    },
    idle: (id: string, project?: string) =>
      until(async () => (await self.thread(id, project))?.status === 'idle'),
    sidebar: async () => (await self.call('host-projects')).body as HostProjects,
    copies: async () => (await self.sidebar()).threads.filter((t) => t.copy),
    host: async () => (await self.call('host-info')).body.host as string,
    get http(): LibrarySide {
      // Follows a restart, as a tunnel would.
      return { request: (...args) => httpSide(app!.origin, cookie).request(...args) };
    },
  };
  return self;
}
export type Computer = ReturnType<typeof computer>;

export function pair() {
  const root = mkdtempSync(join(tmpdir(), 'hive-library-'));
  const pc = computer(root, 'pc');
  const server = computer(root, 'server');
  return {
    root,
    pc,
    server,
    async end() {
      await Promise.all([pc.end(), server.end()]);
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** A request as the sync makes it, with the reply read. */
export async function ask(
  side: LibrarySide,
  method: 'GET' | 'POST',
  path: string,
  body?: string | Uint8Array,
) {
  const reply = await side.request(
    method,
    '/api/library/' + path,
    body instanceof Uint8Array
      ? (async function* () {
          yield body;
        })()
      : body,
  );
  const bytes = await readAll(reply.body, 1e9);
  let json: any;
  try {
    json = JSON.parse(bytes.toString());
  } catch {}
  return { status: reply.status, headers: reply.headers, bytes, json };
}
