import {
  copyStored,
  libraryLimits,
  libraryManifest,
  libraryPrefix,
  libraryWants,
  type LibraryManifest,
  type LibraryWants,
} from '../../../packages/contracts/src/library.ts';
import { discard, readAll, type LibrarySide, type SideBody } from './library-side.ts';

export { httpSide, type LibrarySide } from './library-side.ts';

/** The connection or the other service failed. Everything waits and then starts where it was. */
class Unreachable extends Error {}
/** One thing was refused. The rest goes on. */
class Refused extends Error {}

type Direction = {
  from: LibrarySide;
  to: LibrarySide;
  tag?: string;
  text?: string;
  manifest?: LibraryManifest;
  /** When to offer again although nothing changed here. */
  next: number;
};

const minute = 60000;
const limits = { short: minute, file: 5 * minute, bundle: 60 * minute };
/** An unchanged list is still offered this often, so the other side knows its copies are current. */
const heartbeat = 30000;
const longest = 30000;

/**
 * Keeps both hosts' copies current until `signal` aborts. One round runs at a
 * time. What a lost connection interrupted is offered again, and everything
 * that had arrived stays.
 */
export function librarySync(options: {
  local: LibrarySide;
  remote: LibrarySide;
  /** The host the owner connected to. An answer that names another one is refused. */
  remoteHost?: string;
  intervalMs?: number;
  signal: AbortSignal;
  /** Copies arrived or went away on either side. */
  onChange?: () => void;
}) {
  const { local, remote, intervalMs = 3000, signal, onChange } = options;
  const up: Direction = { from: local, to: remote, next: 0 };
  const down: Direction = { from: remote, to: local, next: 0 };
  let problem: string | undefined;
  let wake: (() => void) | undefined;
  let poked = false;

  async function call(
    side: LibrarySide,
    method: 'GET' | 'POST',
    path: string,
    body?: SideBody,
    ms = limits.short,
  ) {
    const stop = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
    let reply: Awaited<ReturnType<LibrarySide['request']>>;
    try {
      reply = await side.request(method, libraryPrefix + path, body, stop);
    } catch {
      signal.throwIfAborted();
      throw new Unreachable('The connection was lost.');
    }
    if (reply.status === 200 || reply.status === 304) return reply;
    await discard(reply.body);
    // A lost session or a failing service isn't about this one chat.
    if ([401, 403].includes(reply.status) || (reply.status >= 500 && reply.status !== 507))
      throw new Unreachable('The other Hive refused the connection.');
    throw new Refused();
  }
  async function read(reply: Awaited<ReturnType<typeof call>>, limit?: number) {
    try {
      return (await readAll(reply.body, limit)).toString('utf8');
    } catch {
      signal.throwIfAborted();
      throw new Unreachable('The connection was lost.');
    }
  }
  async function ask<T>(
    schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
    reply: Awaited<ReturnType<typeof call>>,
  ) {
    const text = await read(reply);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {}
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new Unreachable('The other Hive sent something unexpected.');
    return { text, data: parsed.data };
  }

  // Something that keeps failing, or keeps being asked for after it was sent, is
  // tried less and less often. A newer version of it starts again.
  const attempts = new Map<string, { count: number; until: number }>();
  let retry = Infinity;
  function due(key: string) {
    const known = attempts.get(key);
    if (!known || known.until <= Date.now()) return true;
    retry = Math.min(retry, known.until);
    return false;
  }
  function tried(key: string, failed: boolean) {
    const count = (attempts.get(key)?.count ?? 0) + 1;
    const wait = !failed && count < 3 ? 0 : Math.min(60 * minute, intervalMs * 2 ** Math.min(count, 20));
    attempts.set(key, { count, until: Date.now() + wait });
    if (failed) retry = Math.min(retry, Date.now() + wait);
    if (attempts.size > 5000)
      for (const [old, { until }] of attempts) if (until < Date.now() - 60 * minute) attempts.delete(old);
  }
  /** Returns whether it arrived. */
  async function once(key: string, send: () => Promise<void>) {
    if (!due(key)) return false;
    try {
      await send();
      tried(key, false);
      return true;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      tried(key, true);
      return false;
    }
  }

  async function list(way: Direction) {
    const reply = await call(way.from, 'GET', 'manifest' + (way.tag ? '?not=' + way.tag : ''));
    if (reply.status === 304) return discard(reply.body);
    const { text, data } = await ask<LibraryManifest>(libraryManifest, reply);
    if (way === down && options.remoteHost && data.host !== options.remoteHost)
      throw new Unreachable('Another Hive answered at this address.');
    const tag = reply.headers.get('etag') ?? '';
    way.tag = /^[a-f0-9]{32}$/.test(tag) ? tag : undefined;
    way.text = text;
    way.manifest = data;
    way.next = 0;
  }

  async function sendFile(way: Direction, host: string, thread: string, id: string) {
    const path = `attachment/${host}/${thread}/${id}`;
    return once(path, async () => {
      const file = await call(way.from, 'GET', path, undefined, limits.file);
      await discard((await call(way.to, 'POST', path, file.body, limits.file)).body);
    });
  }

  /** Offers one side's list to the other and sends the chats it asks for. */
  async function sendChats(way: Direction): Promise<LibraryWants['checkpoints']> {
    const { host, entries } = way.manifest!;
    if (way.next > Date.now()) return [];
    const { data: wants } = await ask<LibraryWants>(
      libraryWants,
      await call(way.to, 'POST', 'offer', way.text),
    );
    way.next = Date.now() + heartbeat;
    const offered = new Map(entries.map((entry) => [entry.id, entry]));
    if (wants.dropped) onChange?.();
    if (wants.superseded.length)
      await once('superseded ' + JSON.stringify(wants.superseded), async () => {
        // The other side knows a newer owner, so this one has to stop running the chat.
        // What this side's own host took over, the owner asked for. Anything else is only a claim.
        const own = way === down ? up.manifest!.host : undefined;
        const known = wants.superseded
          .filter((item) => offered.has(item.id))
          .map((item) => ({ ...item, ...(item.host === own && { confirmed: true as const }) }));
        await discard((await call(way.from, 'POST', 'superseded', JSON.stringify(known))).body);
        // It accepts the new owner's copy from here, so that is offered again at once.
        (way === up ? down : up).next = 0;
      });
    const refreshed = new Set<string>();
    for (const id of wants.copies) {
      const entry = offered.get(id);
      if (!entry) continue;
      const arrived = await once(`copy/${host}/${id}/${entry.epoch}/${entry.hash}`, async () => {
        const copy = await read(
          await call(way.from, 'GET', `copy/${host}/${id}`, undefined, limits.file),
          libraryLimits.copy,
        );
        const reply = await call(way.to, 'POST', 'copy?host=' + host, copy, limits.file);
        const { data } = await ask<{ attachments: { thread: string; id: string }[] }>(copyStored, reply);
        onChange?.();
        for (const file of data.attachments) if (file.thread === id) await sendFile(way, host, id, file.id);
      });
      if (!arrived) continue;
      refreshed.add(id);
      if (entry.checkpoint) way.next = 0;
    }
    // A stored copy already supplied the current list of missing files. The offer's
    // older list still applies to unchanged chats, failed copies and takeovers.
    for (const { thread, id } of wants.attachments)
      if (!refreshed.has(thread)) await sendFile(way, host, thread, id);
    return wants.checkpoints.filter((item) => offered.has(item.id));
  }

  async function sendCheckpoint(way: Direction, { id, commit, have }: LibraryWants['checkpoints'][number]) {
    const path = `checkpoint/${way.manifest!.host}/${id}`;
    const arrived = await once(path + '/' + commit, async () => {
      const bundle = await call(way.from, 'GET', path + '?have=' + have.join(','), undefined, limits.bundle);
      await discard((await call(way.to, 'POST', path, bundle.body, limits.bundle)).body);
    });
    if (arrived) way.next = 0;
  }

  async function round() {
    const start = Date.now();
    retry = Infinity;
    await Promise.all([list(up), list(down)]);
    if (up.manifest!.host === down.manifest!.host)
      throw new Unreachable('Both computers have the same Hive home.');
    // Every chat first. Files are larger, and a chat can be read without them.
    const files = [
      ...(await sendChats(up)).map((item) => [up, item] as const),
      ...(await sendChats(down)).map((item) => [down, item] as const),
    ];
    for (const [way, item] of files) {
      // Newer messages go before the next one.
      if (Date.now() - start > intervalMs) {
        way.next = 0;
        continue;
      }
      await sendCheckpoint(way, item);
    }
    for (const way of [up, down]) way.next = Math.min(way.next, retry);
  }

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      if (signal.aborted || poked) return resolve();
      const end = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', end);
        wake = undefined;
        resolve();
      };
      const timer = setTimeout(end, ms);
      signal.addEventListener('abort', end, { once: true });
      wake = end;
    });

  async function run() {
    let failures = 0;
    while (!signal.aborted) {
      let ms = intervalMs;
      poked = false;
      try {
        await round();
        failures = 0;
        problem = undefined;
      } catch (error) {
        if (signal.aborted) return;
        // The other side can be another Hive now, or have restarted without what it was told.
        for (const way of [up, down]) {
          way.next = 0;
          way.tag = undefined;
        }
        ms = Math.min(longest, intervalMs * 2 ** Math.min(failures++, 10));
        problem = error instanceof Unreachable ? error.message : 'Chats couldn’t be copied.';
      }
      await pause(ms);
    }
  }
  return {
    /** Settles once the last request ended after `signal` aborted. Never rejects. */
    done: run(),
    /** Looks again at once, such as after a reconnect. */
    poke() {
      poked = true;
      wake?.();
    },
    /** Why chats aren't being copied now, in plain words. */
    get problem() {
      return problem;
    },
  };
}
