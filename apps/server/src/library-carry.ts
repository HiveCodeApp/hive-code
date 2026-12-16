import {
  copyStored,
  libraryLimits,
  libraryManifest,
  libraryPrefix,
  libraryWants,
} from '../../../packages/contracts/src/library.ts';
import { readAll, type LibrarySide, type SideBody } from './library-side.ts';

/** The other side refused, in its own words. */
export class CarryRefused extends Error {}

const minute = 60000;

/**
 * Brings one chat from the host that has it to another one: the conversation, its
 * attachments and its checkpoint. What is already there isn't sent again. The sync
 * does the same for every chat, but a move can't wait for its turn. Returns the hash
 * of the copy that has to be there now.
 */
export async function carryChat(options: {
  from: LibrarySide;
  to: LibrarySide;
  /** The host ID of `from`. */
  host: string;
  thread: string;
  checkpoint?: string;
  signal: AbortSignal;
}) {
  const { from, to, host, thread, checkpoint, signal } = options;
  async function call(side: LibrarySide, method: 'GET' | 'POST', path: string, body?: SideBody, ms = minute) {
    const reply = await side.request(
      method,
      libraryPrefix + path,
      body,
      AbortSignal.any([signal, AbortSignal.timeout(ms)]),
    );
    if (reply.status === 200) return reply;
    const text = (await readAll(reply.body, 10000).catch(() => Buffer.alloc(0))).toString('utf8');
    if (reply.status === 401 || reply.status >= 500) {
      if (reply.status !== 507) throw Error('The connection was lost.');
    }
    let reason: unknown;
    try {
      reason = JSON.parse(text);
    } catch {}
    throw new CarryRefused(typeof reason === 'string' ? reason : 'The chat couldn’t be copied.');
  }
  const json = async (reply: { body: AsyncIterable<Uint8Array> }): Promise<unknown> =>
    JSON.parse((await readAll(reply.body)).toString('utf8'));

  let hash = '';
  async function offer() {
    const body = (await readAll((await call(from, 'GET', 'manifest')).body)).toString('utf8');
    const manifest = libraryManifest.parse(JSON.parse(body));
    if (manifest.host !== host) throw new CarryRefused('Another Hive answered at this address.');
    const entry = manifest.entries.find((item) => item.id === thread);
    if (!entry) throw new CarryRefused('This chat is too large to move.');
    hash = entry.hash;
    return libraryWants.parse(await json(await call(to, 'POST', 'offer', body)));
  }
  const sendFile = async (id: string) => {
    const path = `attachment/${host}/${thread}/${id}`;
    const file = await call(from, 'GET', path, undefined, 10 * minute);
    await json(await call(to, 'POST', path, file.body, 10 * minute));
  };

  // A copy can be replaced by the sync while this one is sent. Then it is asked for again.
  let wants = await offer();
  for (let i = 0; wants.copies.includes(thread); i++) {
    if (i === 5) throw new CarryRefused('The chat couldn’t be copied.');
    const copy = await call(from, 'GET', `copy/${host}/${thread}`, undefined, 10 * minute);
    const text = await readAll(copy.body, libraryLimits.copy);
    const stored = copyStored.parse(
      await json(await call(to, 'POST', 'copy?host=' + host, text.toString('utf8'), 10 * minute)),
    );
    for (const file of stored.attachments) await sendFile(file.id);
    wants = await offer();
  }
  for (const file of wants.attachments) if (file.thread === thread) await sendFile(file.id);
  if (!checkpoint) return hash;
  const wanted = wants.checkpoints.find((item) => item.id === thread);
  // A short list without it means it arrived before.
  if (!wanted && wants.checkpoints.length < 20) return hash;
  const path = `checkpoint/${host}/${thread}`;
  const have = wanted?.have ?? [];
  const bundle = await call(from, 'GET', path + '?have=' + have.join(','), undefined, 120 * minute);
  await json(await call(to, 'POST', path, bundle.body, 120 * minute));
  return hash;
}
