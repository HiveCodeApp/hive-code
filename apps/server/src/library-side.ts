import { Readable } from 'node:stream';
import { libraryLimits } from '../../../packages/contracts/src/library.ts';

/** Text is sent as JSON. Bytes and streams are sent as they are. */
export type SideBody = string | AsyncIterable<Uint8Array>;
export type SideReply = { status: number; headers: Headers; body: AsyncIterable<Uint8Array> };

/**
 * One host as the sync sees it: in this process, or over HTTP through a tunnel.
 * A reply's body must be read to the end or cancelled with `discard`.
 */
export type LibrarySide = {
  request(method: 'GET' | 'POST', path: string, body?: SideBody, signal?: AbortSignal): Promise<SideReply>;
};

/** The other side sent more than it may. */
export class Overflow extends Error {}

/** Never holds more than `limit` bytes, whatever the sender announced. */
export async function readAll(body: AsyncIterable<Uint8Array>, limit: number = libraryLimits.list) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > limit) throw new Overflow();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Frees a body nobody will read, with the connection or the file behind it. */
export async function discard(body: AsyncIterable<Uint8Array>) {
  if (body instanceof Readable) return void body.destroy();
  await body[Symbol.asyncIterator]()
    .return?.()
    .catch(() => {});
}

async function* nothing(): AsyncGenerator<Uint8Array> {}

/** A host over HTTP. `cookie` is its owner session, such as `hive=…`. */
export function httpSide(origin: string, cookie: string): LibrarySide {
  return {
    async request(method, path, body, signal) {
      const reply = await fetch(origin + path, {
        method,
        signal,
        // The session belongs to this address only.
        redirect: 'error',
        headers: {
          cookie,
          ...(method === 'POST' && {
            origin,
            'content-type': typeof body === 'string' ? 'application/json' : 'application/octet-stream',
          }),
        },
        ...(body !== undefined && {
          body: typeof body === 'string' ? body : (Readable.toWeb(Readable.from(body)) as ReadableStream),
          duplex: 'half',
        }),
      } as RequestInit);
      // The DOM types don't know that a stream can be read this way.
      const stream = reply.body as unknown as AsyncIterable<Uint8Array> | null;
      return { status: reply.status, headers: reply.headers, body: stream ?? nothing() };
    },
  };
}
