import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { pipeline } from 'node:stream';
import { contentPolicy, page } from '../../server/src/web.ts';

/** Where a gateway sends requests while its server is connected. */
export type Upstream = {
  /** This PC's end of the tunnel. */
  port: number;
  /** The address the server knows itself by. It refuses any other. */
  origin: string;
  /** The server's owner session. */
  session: string;
  /** Ends with the tunnel. Another program can listen at its port after that. */
  ended: AbortSignal;
  /** Signs in again after the server restarted. Resolves to the new session. */
  renew: (old: string) => Promise<string>;
};

export type Answer = {
  status: number;
  headers: IncomingMessage['headers'];
  body: IncomingMessage;
};
/** A request from this process to the server. `fetch` can't name the host the server expects. */
export function ask(
  {
    port,
    origin,
    session,
    ended,
  }: Pick<Upstream, 'port' | 'origin'> & { session?: string; ended?: AbortSignal },
  method: 'GET' | 'POST',
  path: string,
  options: {
    body?: Buffer | AsyncIterable<Uint8Array> | string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  } = {},
) {
  return new Promise<Answer>((resolve, reject) => {
    ended?.throwIfAborted();
    const call = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        agent: false,
        signal:
          ended && options.signal ? AbortSignal.any([ended, options.signal]) : (ended ?? options.signal),
        headers: {
          ...options.headers,
          host: origin.slice('http://'.length),
          ...(method === 'POST' && {
            origin,
            'content-type': options.headers?.['content-type'] ?? 'application/json',
          }),
          ...(session && { cookie: 'hive=' + session }),
        },
      },
      (body) => resolve({ status: body.statusCode ?? 502, headers: body.headers, body }),
    );
    call.once('error', reject);
    if (options.body && typeof options.body !== 'string' && !Buffer.isBuffer(options.body))
      pipeline(options.body, call, (error) => error && reject(error));
    else call.end(options.body);
  });
}
/** Reads a small JSON answer. */
export async function readJson(answer: Answer, limit = 16 * 1024 * 1024): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of answer.body) {
    size += part.length;
    if (size > limit) {
      answer.body.destroy();
      throw Error('Answer too large');
    }
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

// Anything larger is streamed, and can't be sent again after signing in once more.
const replayable = 1024 * 1024;
const forwarded = ['content-type', 'content-length', 'accept', 'accept-language', 'range', 'last-event-id'];
const returned = [
  'content-type',
  'content-length',
  'content-disposition',
  'content-range',
  'accept-ranges',
  'last-modified',
];
/** Unlocking and phones have their own proof, and belong to whoever is at the server. */
const refused = /^\/api\/(?:unlock|phone\/)/;

/**
 * Serves this app's own pages on loopback and passes only `/api/` to another
 * computer. The server can't put a page, a script or a cookie in the window.
 */
export async function openGateway(opts: {
  port: number;
  webRoot: string | undefined;
  /** Sessions this app gave its own windows. */
  allowed: (session: string) => boolean;
  upstream: () => Upstream | undefined;
}) {
  let origin = '';
  const server = createServer(async (req, res) => {
    const path = req.url || '/';
    const send = (status: number, body: unknown) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', contentPolicy);
    if (
      'http://' + req.headers.host !== origin ||
      (req.headers.origin !== undefined && req.headers.origin !== origin)
    )
      return send(403, 'Invalid origin');
    try {
      if (!path.startsWith('/api/')) {
        if (req.method !== 'GET') return send(405, 'GET only');
        return await page(path.split('?')[0], opts.webRoot, res, send);
      }
      // What the server answers is data. Never let it run as a page of this origin.
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox; frame-ancestors 'none'");
      const session = req.headers.cookie?.match(/(?:^|; )hive=([a-f0-9]{64})(?:;|$)/)?.[1];
      if (!session || !opts.allowed(session)) return send(401, 'Unlock Hive');
      if (refused.test(path)) return send(404, 'Not found');
      if (req.method !== 'GET' && req.method !== 'POST') return send(405, 'Not supported');
      if (req.method === 'POST' && req.headers.origin !== origin) return send(403, 'Invalid request');
      const upstream = opts.upstream();
      if (!upstream) return send(503, 'This computer isn’t connected.');
      await forward(req, res, path, upstream, send);
    } catch {
      send(503, 'This computer isn’t connected.');
    }
  });
  async function forward(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    upstream: Upstream,
    send: (status: number, body: unknown) => void,
  ) {
    const headers: Record<string, string> = { host: upstream.origin.slice('http://'.length) };
    for (const [name, value] of Object.entries(req.headers))
      if (typeof value === 'string' && (forwarded.includes(name) || name.startsWith('x-hive-')))
        headers[name] = value;
    if (req.method === 'POST') headers.origin = upstream.origin;
    let body: Buffer | undefined;
    if (req.method === 'POST' && Number(req.headers['content-length']) <= replayable) {
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > replayable) return send(413, 'Request too large');
        parts.push(part);
      }
      body = Buffer.concat(parts);
    }
    const pass = (session: string) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        upstream.ended.throwIfAborted();
        const call = request(
          {
            host: '127.0.0.1',
            port: upstream.port,
            method: req.method,
            path,
            headers: { ...headers, cookie: 'hive=' + session },
            agent: false,
            signal: upstream.ended,
          },
          resolve,
        );
        call.once('error', reject);
        // A closed page must not leave an event stream open on the server.
        res.once('close', () => call.destroy());
        if (body || req.method === 'GET') call.end(body);
        else req.pipe(call);
      });
    let answer = await pass(upstream.session);
    if (answer.statusCode === 401) {
      answer.resume();
      // The server refused before it did anything, so this is safe to repeat.
      if (req.method === 'POST' && !body) {
        await upstream.renew(upstream.session);
        return send(503, 'The connection was renewed. Try again.');
      }
      answer = await pass(await upstream.renew(upstream.session));
      if (answer.statusCode === 401) {
        answer.resume();
        return send(503, 'This computer isn’t connected.');
      }
    }
    for (const name of returned) {
      const value = answer.headers[name];
      if (typeof value === 'string') res.setHeader(name, value);
    }
    res.writeHead(answer.statusCode ?? 502);
    // Events must leave at once, even before the first one arrives.
    res.flushHeaders();
    answer.once('error', () => res.destroy());
    answer.once('close', () => {
      if (!answer.complete) res.destroy();
    });
    answer.pipe(res);
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address !== 'object') throw Error('No gateway address');
  origin = 'http://127.0.0.1:' + address.port;
  return {
    origin,
    /** Ends open requests, so pages notice at once that the connection is gone. */
    drop: () => server.closeAllConnections(),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
export type Gateway = Awaited<ReturnType<typeof openGateway>>;
