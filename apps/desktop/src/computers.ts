import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { savePrivateJson } from './private-json.ts';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  computerId,
  thisComputer,
  type Computer,
  type ComputerPhase,
  type ComputerReply,
  type ComputerRequest,
  type Computers,
} from '../../../packages/contracts/src/computers.ts';
import { hostProjectId } from '../../../packages/contracts/src/host-projects.ts';
import { ask, openGateway, readJson, type Gateway, type Upstream } from './gateway.ts';
import { openTunnel, readHostKey, SshError, sshRemote, type SshTarget, type Tunnel } from './ssh.ts';
import type { Remote } from './remote.ts';

/** What one look at the server over SSH found. The access key must stay in this process. */
export type Inspection =
  | { kind: 'ready'; port: number; access: string; managed: boolean }
  /** Hive is missing or stopped there. `installable` is false when the owner must fix something first. */
  | { kind: 'setup'; detail: string; installable: boolean };

const saved = z.strictObject({
  version: z.literal(1),
  preferred: computerId,
  /** Shown when the app last closed or updated. */
  last: z.strictObject({ id: computerId, project: hostProjectId.optional() }).optional(),
  computers: z
    .array(
      z.strictObject({
        id: computerId,
        name: z.string(),
        address: z.string(),
        host: z.uuid().optional(),
        // Page storage belongs to an address, so each computer keeps its own port.
        port: z.int().min(1024).max(65535),
      }),
    )
    .max(16),
});
type Saved = z.infer<typeof saved>;
type Entry = Saved['computers'][number];

// The server's answers are checked like any other input.
const hostStatus = z.object({
  host: z.uuid(),
  name: z.string(),
  api: z.string(),
  build: z.number(),
  service: z.boolean(),
  working: z.number(),
  waiting: z.number(),
});

const firstPort = 4319;
const pauses = [1000, 2000, 5000, 10000, 20000, 30000];
const countEvery = 3000;

type Link = {
  entry: Entry;
  gateway: Gateway;
  phase: ComputerPhase;
  detail?: string;
  /** What the owner should still do there after an installation, for this run. */
  advice?: string;
  working: number;
  waiting: number;
  updateReady?: true;
  installable: boolean;
  /** Hive there is a service this app may update by itself. */
  managed: boolean;
  /** Updated automatically once per run, so a failing update is never repeated in a loop. */
  updated: boolean;
  upstream?: Upstream;
  attempt: number;
  stop: AbortController;
  wake?: () => void;
  installing?: AbortController;
  /** It was connected before, so this is a break and not a first attempt. */
  had?: boolean;
  /** Ends the current tunnel. */
  drop?: () => void;
};

export type ComputersOptions = {
  root: string;
  webRoot: string | undefined;
  own: { api: string; build: number };
  /** Sessions this app gave its own windows. */
  allowed: (session: string) => boolean;
  inspect: (remote: Remote, signal: AbortSignal) => Promise<Inspection>;
  /** Resolves to advice the owner should still see, or nothing. */
  install: (
    remote: Remote,
    progress: (detail: string) => void,
    signal: AbortSignal,
  ) => Promise<string | void>;
  /** Counts for This PC, which has no connection. */
  local: () => { name: string; host?: string; working: number; waiting: number };
  notify: () => void;
  /**
   * Whether Hive may update this computer by itself now, such as when no chat is moving
   * to or from it. Absent means never: the owner updates it from the list.
   */
  mayUpdate?: (id: string) => boolean;
  /** A connection is ready. The signal ends with it. */
  connected?: (id: string, host: string, upstream: Upstream, signal: AbortSignal) => void;
  /** Tests replace the SSH program and the pauses. */
  launch?: SshTarget['launch'];
  pauses?: number[];
};

const reason = (error: unknown) =>
  error instanceof SshError ? error.message : 'This computer isn’t answering. Hive keeps trying.';

/** The other computers this app knows, with one live connection to each. */
export async function openComputers(opts: ComputersOptions) {
  const file = join(opts.root, 'computers.json');
  const knownHosts = (id: string) => join(opts.root, 'known-host-' + id);
  let state: Saved = { version: 1, preferred: thisComputer, computers: [] };
  let writable = true;
  try {
    state = saved.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    // A newer or unreadable list must survive the next local project switch.
    writable = (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
  const saveError = () =>
    writable
      ? 'Hive couldn’t save the computer list. Check free space and write access.'
      : 'Hive couldn’t read the computer list. Check it before saving changes.';
  function save(next: Saved) {
    if (!writable) return false;
    try {
      savePrivateJson(file, next);
      return true;
    } catch {
      return false;
    }
  }
  function saveEntry(entry: Entry, change: Pick<Entry, 'host'> | Pick<Entry, 'name'>) {
    if (
      !state.computers.includes(entry) ||
      !save({
        ...state,
        computers: state.computers.map((c) => (c === entry ? { ...c, ...change } : c)),
      })
    )
      return false;
    // The live link and the saved list refer to the same entry.
    Object.assign(entry, change);
    return true;
  }
  // Its own file, so an older app still reads computers.json. On unless the owner turned it off.
  const updatesFile = join(opts.root, 'computer-updates.json');
  let autoUpdate = true;
  try {
    autoUpdate = z
      .object({ autoUpdate: z.boolean() })
      .parse(JSON.parse(readFileSync(updatesFile, 'utf8'))).autoUpdate;
  } catch {
    // Missing or unreadable: the default.
  }
  const links = new Map<string, Link>();
  const checked = new Map<string, { line: string; fingerprint: string }>();
  let current: string = thisComputer;
  let closed = false;

  const target = (entry: Entry): SshTarget => ({
    address: entry.address,
    knownHosts: knownHosts(entry.id),
    launch: opts.launch,
  });
  function show(link: Link, phase: ComputerPhase, detail?: string) {
    if (link.phase === phase && link.detail === detail) return;
    // An installation restarts the server. Those breaks are part of it.
    if (link.installing && phase !== 'working') return;
    link.phase = phase;
    link.detail = detail;
    opts.notify();
  }
  /** Signs in with the access key. Only SSH's own tunnel can be at this port. */
  async function unlock(
    at: Pick<Upstream, 'port' | 'origin' | 'ended'>,
    access: string,
    signal: AbortSignal,
  ) {
    const answer = await ask(at, 'POST', '/api/unlock', {
      body: JSON.stringify(access),
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    answer.body.resume();
    const session = answer.headers['set-cookie']?.[0]?.match(/^hive=([a-f0-9]{64});/)?.[1];
    if (answer.status !== 200 || !session)
      throw new SshError('Hive there didn’t accept its own access key. Restart it and try again.');
    return session;
  }
  async function json(upstream: Upstream, path: string, signal: AbortSignal) {
    const answer = await ask(upstream, 'GET', path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    const body = await readJson(answer).catch(() => undefined);
    return { status: answer.status, body };
  }

  /** One connection, from looking at the server until the tunnel closes. Returns why it ended. */
  async function connect(link: Link, signal: AbortSignal): Promise<'retry' | 'wait'> {
    const { entry } = link;
    const remote = sshRemote(target(entry));
    const found = await opts.inspect(remote, signal);
    link.installable = found.kind === 'setup' ? found.installable : found.managed;
    link.managed = found.kind === 'ready' && found.managed;
    if (found.kind === 'setup') {
      show(link, 'setup', found.detail);
      return 'wait';
    }
    const tunnel: Tunnel = await openTunnel(target(entry), found.port, signal);
    // Nothing may use the port after the tunnel, least of all the access key.
    const ending = new AbortController();
    const end = () => ending.abort(new SshError('The connection was lost.'));
    void tunnel.closed.then(end, end);
    try {
      const at = { port: tunnel.port, origin: 'http://127.0.0.1:' + found.port, ended: ending.signal };
      const upstream: Upstream = {
        ...at,
        session: await unlock(at, found.access, signal),
        renew(old) {
          // Several requests can find out at once that the server restarted.
          if (upstream.session !== old) return Promise.resolve(upstream.session);
          renewing ??= unlock(at, found.access, signal)
            .then(async (session) => {
              // The page can replay a command as soon as this resolves. A new
              // home behind the same tunnel must never receive that replay.
              const reply = await json({ ...upstream, session }, '/api/host-info', signal);
              const current = hostStatus.safeParse(reply.body);
              if (
                reply.status !== 200 ||
                !current.success ||
                current.data.host !== entry.host ||
                current.data.api !== opts.own.api
              )
                throw new SshError('Check the Hive installation on this computer before reconnecting.');
              return (upstream.session = session);
            })
            .catch((error) => {
              end();
              tunnel.close();
              throw error;
            })
            .finally(() => (renewing = undefined));
          return renewing;
        },
      };
      let renewing: Promise<string> | undefined;
      const reply = await json(upstream, '/api/host-info', signal);
      // Versions before this one don't know the question.
      const info = reply.status === 200 ? hostStatus.parse(reply.body) : undefined;
      if (entry.host && entry.host !== info?.host) {
        link.installable = false;
        throw new SshError(
          'This address now leads to a different Hive. Check its home before reconnecting. If you replaced it, remove the saved computer and add it again.',
          true,
        );
      }
      if (info && state.computers.some((c) => c.id !== entry.id && c.host === info.host))
        throw new SshError('This is the same Hive as another computer in your list.', true);
      if (info && info.host === opts.local().host)
        throw new SshError('This address leads back to this PC.', true);
      if (info && !entry.host) {
        // Do not start library sync until the identity survives a restart.
        if (!saveEntry(entry, { host: info.host })) throw new SshError(saveError(), true);
      }
      if (info?.api !== opts.own.api) {
        if (info && info.build > opts.own.build) {
          show(link, 'outdated', 'Hive on this computer is newer. Update this app to open it.');
          return 'wait';
        }
        // The owner can keep servers on their version. Then this one waits for Update Hive.
        if (link.managed && !link.updated && autoUpdate) {
          link.updated = true;
          end();
          tunnel.close();
          return (await install(link)) ? 'retry' : 'wait';
        }
        show(link, 'update', 'Hive on this computer is older than this app. Update it to open it.');
        return 'wait';
      }
      link.updateReady = link.managed && info.build < opts.own.build ? true : undefined;
      link.upstream = upstream;
      link.attempt = 0;
      link.had = true;
      link.drop = () => tunnel.close();
      const counting = new AbortController();
      const stopped = AbortSignal.any([signal, counting.signal]);
      const count = async () => {
        while (!stopped.aborted) {
          const now = await json(upstream, '/api/host-info', stopped).catch(() => undefined);
          if (now?.status === 401) await upstream.renew(upstream.session).catch(() => {});
          if (now?.status === 200 && !stopped.aborted) {
            const { working, waiting, api, host } = hostStatus.parse(now.body);
            // Someone updated it in place. Compare versions again before using it.
            if (api !== opts.own.api || host !== entry.host) return tunnel.close();
            if (working !== link.working || waiting !== link.waiting) {
              Object.assign(link, { working, waiting });
              opts.notify();
            }
            // The app was updated, so this computer follows, once per run. It waits until
            // nothing is running there, because the switch restarts Hive.
            if (
              link.updateReady &&
              autoUpdate &&
              !link.updated &&
              !link.installing &&
              working === 0 &&
              opts.mayUpdate?.(entry.id)
            ) {
              link.updated = true;
              void update(link);
              return;
            }
          }
          await delay(countEvery, undefined, { signal: stopped }).catch(() => {});
        }
      };
      show(link, 'connected', link.advice);
      opts.connected?.(entry.id, info.host, upstream, stopped);
      void count().catch(() => {});
      try {
        throw await tunnel.closed;
      } finally {
        counting.abort();
        link.upstream = undefined;
        link.drop = undefined;
        link.gateway.drop();
      }
    } finally {
      end();
      tunnel.close();
    }
  }
  async function install(link: Link) {
    const stop = (link.installing = new AbortController());
    show(link, 'working', 'Preparing Hive for this computer.');
    try {
      link.advice =
        (await opts.install(
          sshRemote(target(link.entry)),
          (detail) => show(link, 'working', detail),
          AbortSignal.any([stop.signal, link.stop.signal]),
        )) || undefined;
      return true;
    } catch (error) {
      link.installing = undefined;
      show(link, 'setup', reason(error));
      return false;
    } finally {
      link.installing = undefined;
    }
  }
  /** Installs this app's Hive there, then connects to the new one. */
  async function update(link: Link) {
    const done = await install(link);
    // The old session and tunnel belong to the Hive that was replaced.
    link.drop?.();
    retry(link);
    return done;
  }
  /** Keeps one computer connected until it is removed. */
  async function keep(link: Link) {
    const { signal } = link.stop;
    while (!signal.aborted) {
      while (link.installing && !signal.aborted) await delay(100);
      show(link, link.had ? 'reconnecting' : 'connecting');
      let next: 'retry' | 'wait' = 'retry';
      let final = false;
      try {
        next = await connect(link, signal);
      } catch (error) {
        if (signal.aborted) return;
        final = error instanceof SshError && error.final;
        // A short break is usual. Say why only when it lasts.
        if (link.attempt > 0 || !link.had || final) show(link, 'offline', reason(error));
        else show(link, 'reconnecting');
      }
      if (next === 'retry' && !final && link.phase === 'working') continue;
      const list = opts.pauses ?? pauses;
      const pause = list[Math.min(link.attempt++, list.length - 1)];
      await new Promise<void>((resolve) => {
        // Nothing changes by itself after some answers, so look again only now and then.
        const timer = setTimeout(resolve, next === 'wait' || final ? list.at(-1)! * 4 : pause);
        link.wake = () => {
          clearTimeout(timer);
          resolve();
        };
        signal.addEventListener('abort', link.wake, { once: true });
      });
      if (link.wake) signal.removeEventListener('abort', link.wake);
      link.wake = undefined;
    }
  }
  async function gateway(entry: Entry) {
    const link: Link = {
      entry,
      gateway: await openGateway({
        port: entry.port,
        webRoot: opts.webRoot,
        allowed: opts.allowed,
        upstream: () => link.upstream,
      }),
      phase: 'connecting',
      working: 0,
      waiting: 0,
      installable: false,
      managed: false,
      updated: false,
      attempt: 0,
      stop: new AbortController(),
    };
    return link;
  }
  function begin(link: Link) {
    links.set(link.entry.id, link);
    void keep(link);
  }
  function retry(link: Link) {
    link.attempt = 0;
    link.wake?.();
  }
  for (const entry of state.computers)
    await gateway(entry)
      .then(begin)
      .catch(() => {});

  function list(): Computers {
    const own = opts.local();
    return {
      preferred: state.preferred,
      autoUpdate,
      computers: [
        {
          id: thisComputer,
          name: 'This PC',
          phase: 'connected',
          current: current === thisComputer,
          ...(own.host && { host: own.host }),
          working: own.working,
          waiting: own.waiting,
        },
        ...state.computers.map((entry): Computer => {
          const link = links.get(entry.id);
          return {
            id: entry.id,
            name: entry.name,
            address: entry.address,
            ...(entry.host && { host: entry.host }),
            phase: link?.phase ?? 'offline',
            detail: link
              ? link.detail
              : 'Another program is using this computer’s local address. Restart Hive.',
            current: current === entry.id,
            working: link?.working ?? 0,
            waiting: link?.waiting ?? 0,
            ...(link?.updateReady && { updateReady: true as const }),
          };
        }),
      ],
    };
  }
  const refuse = (reason: string): ComputerReply => ({ ok: false, reason });
  /** Everything except `open` and `sign-in`, which need the window. */
  async function act(
    request: Exclude<ComputerRequest, { kind: 'open' | 'sign-in' }>,
  ): Promise<ComputerReply> {
    if (closed) return refuse('Hive is closing.');
    if (request.kind === 'check') {
      try {
        const key = await readHostKey(request.address, opts.launch);
        checked.set(request.address, key);
        return { ok: true, fingerprint: key.fingerprint };
      } catch (error) {
        return refuse(reason(error));
      }
    }
    if (request.kind === 'add') {
      if (!writable) return refuse(saveError());
      const key = checked.get(request.address);
      if (key?.fingerprint !== request.fingerprint)
        return refuse('Check the server again and confirm its fingerprint.');
      if (state.computers.some((c) => c.address === request.address))
        return refuse('This computer is already in your list.');
      if (state.computers.length >= 16) return refuse('Remove a computer before adding another.');
      const used = new Set(state.computers.map((c) => c.port));
      let port = firstPort;
      while (used.has(port)) port++;
      const id = randomBytes(8).toString('hex');
      try {
        writeFileSync(knownHosts(id), key.line + '\n', { mode: 0o600, flag: 'wx', flush: true });
      } catch {
        return refuse(saveError());
      }
      const entry: Entry = { id, name: request.name, address: request.address, port };
      let pending: Link;
      try {
        // Another program can hold a port. The choice is saved, so try a few once.
        for (let i = 0; ; i++)
          try {
            pending = await gateway(entry);
            break;
          } catch (error) {
            if (i === 20) throw error;
            do entry.port++;
            while (used.has(entry.port));
          }
      } catch {
        rmSync(knownHosts(id), { force: true });
        return refuse('Hive couldn’t open a local address for this computer. Restart Hive and try again.');
      }
      // The gateway can take time to bind. Check the confirmation and list
      // again, then persist the new computer before opening its connection.
      const stale =
        closed ||
        checked.get(request.address) !== key ||
        state.computers.length >= 16 ||
        state.computers.some((c) => c.address === request.address);
      const next = {
        ...state,
        computers: [...state.computers, entry],
        preferred: state.computers.length ? state.preferred : id,
      };
      if (stale || !save(next)) {
        await pending.gateway.close();
        rmSync(knownHosts(id), { force: true });
        return refuse(stale ? 'The computer list changed. Check the server again.' : saveError());
      }
      state = next;
      checked.delete(request.address);
      begin(pending);
      opts.notify();
      return { ok: true, id };
    }
    if (request.kind === 'auto-update') {
      try {
        savePrivateJson(updatesFile, { autoUpdate: request.on });
      } catch {
        return refuse('Hive couldn’t save this setting. Check free space and write access.');
      }
      autoUpdate = request.on;
      opts.notify();
      return { ok: true };
    }
    if (request.kind === 'prefer') {
      if (request.id !== thisComputer && !state.computers.some((c) => c.id === request.id))
        return refuse('This computer is no longer in your list.');
      const next = { ...state, preferred: request.id };
      if (!save(next)) return refuse(saveError());
      state = next;
      opts.notify();
      return { ok: true };
    }
    const entry = state.computers.find((c) => c.id === request.id);
    const link = entry && links.get(entry.id);
    if (!entry) return refuse('This computer is no longer in your list.');
    if (request.kind === 'rename') {
      if (!saveEntry(entry, { name: request.name })) return refuse(saveError());
      opts.notify();
      return { ok: true };
    }
    if (request.kind === 'remove') {
      if (current === entry.id) return refuse('Open This PC first.');
      if (link?.installing) return refuse('Wait for the installation to finish.');
      const next = { ...state, computers: state.computers.filter((c) => c !== entry) };
      if (next.preferred === entry.id) next.preferred = thisComputer;
      if (next.last?.id === entry.id) delete next.last;
      if (!save(next)) return refuse(saveError());
      state = next;
      links.delete(entry.id);
      link?.stop.abort();
      await link?.gateway.close();
      try {
        rmSync(knownHosts(entry.id), { force: true });
      } catch {
        // A removed key is never reused. The saved list already excludes it.
      }
      opts.notify();
      return { ok: true };
    }
    if (!link) return refuse('Restart Hive to connect to this computer.');
    if (request.kind === 'retry') {
      if (!link.installing) retry(link);
      return { ok: true };
    }
    if (link.installing) return refuse('Hive is already being installed there.');
    if (!link.installable) return refuse(link.detail ?? 'Connect to this computer first.');
    const done = await update(link);
    return done ? { ok: true } : refuse(link.detail ?? 'Hive couldn’t be installed.');
  }
  return {
    list,
    act,
    get current() {
      return current;
    },
    /** The window now shows this computer, in this project there. */
    show(id: string, project?: string) {
      const moved = current !== id;
      current = id;
      if (state.last?.id !== id || state.last.project !== project) {
        const known = hostProjectId.safeParse(project);
        // Remembering the last page is optional. A failed write must neither
        // interrupt navigation nor leak into a later, unrelated settings save.
        const next = { ...state, last: { id, ...(known.success && { project: known.data }) } };
        if (save(next)) state = next;
      }
      if (moved) opts.notify();
    },
    /** What to show at start. After an update, the page that was open. */
    first: (restored: boolean): { id: string; project?: string } =>
      (restored && state.last) || { id: state.preferred },
    origin: (id: string) => links.get(id)?.gateway.origin,
    /** Which computer a page belongs to. */
    owner: (origin: string) => [...links.values()].find((l) => l.gateway.origin === origin)?.entry.id,
    phase: (id: string) => links.get(id)?.phase,
    upstream: (id: string) => links.get(id)?.upstream,
    ssh: (id: string) => {
      const link = links.get(id);
      return link && target(link.entry);
    },
    /** The PC woke up or its network changed. */
    wake() {
      for (const link of links.values()) if (link.phase !== 'connected') retry(link);
    },
    async close() {
      closed = true;
      for (const link of links.values()) link.stop.abort();
      await Promise.all([...links.values()].map((link) => link.gateway.close()));
      links.clear();
    },
  };
}
export type ComputerLinks = Awaited<ReturnType<typeof openComputers>>;
