import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import { extensionExport, issueReport } from '../../../packages/extensions/src/api.ts';
import { extensionBytes } from '../../../packages/extensions/src/manifest.ts';
import { extensionService, inspectPackage } from './extensions.ts';
import { rhythmImport } from './rhythm-import.ts';

// Web and desktop share these routes. package:host leaves this entire module
// and the extension catalog out of the standalone service.
export { extensionService };
export const contentPolicy =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co; font-src 'self' data:; media-src 'self' blob:; img-src 'self' data: blob: https:; frame-src http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

type Send = (status: number, body: unknown) => void;

export async function page(path: string, root: string | undefined, res: ServerResponse, send: Send) {
  const file =
    path === '/'
      ? 'index.html'
      : path === '/phone'
        ? 'phone.html'
        : path === '/arcade'
          ? 'arcade.html'
          : path.slice(1);
  if (path === '/arcade') {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; connect-src 'none'; img-src 'self' data: blob:; font-src 'self' data:; media-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  }
  if (file !== 'index.html' && file !== 'phone.html' && path !== '/arcade' && !/^assets\/[\w.-]+$/.test(file))
    return send(404, 'Not found');
  const ext = file.split('.').pop()!;
  const content = await readFile(
    root ? join(root, file) : fileURLToPath(new URL('../../web/dist/' + file, import.meta.url)),
  ).catch(() => null);
  if (!content) return send(404, 'Run pnpm build before starting Hive');
  res.setHeader(
    'Content-Type',
    (
      {
        html: 'text/html',
        css: 'text/css',
        txt: 'text/plain; charset=utf-8',
        json: 'application/json',
        js: 'text/javascript',
        webp: 'image/webp',
        woff2: 'font/woff2',
        wasm: 'application/wasm',
      } as Record<string, string>
    )[ext] ?? 'application/octet-stream',
  );
  res.end(content);
}

export function packageLimit(path: string) {
  if (path === '/api/extensions/inspect') return extensionBytes;
  if (path === '/api/extensions') return extensionBytes + 256;
}

export function ownerRoute(path: string) {
  return (
    path === '/api/extensions' ||
    path.startsWith('/api/extensions/') ||
    path.startsWith('/api/rhythm-import/')
  );
}

export function ownerRequest({
  path,
  method,
  body,
  threads,
  extensions,
  updating,
  broadcast,
  res,
  send,
}: {
  path: string;
  method?: string;
  body: unknown;
  threads: () => readonly Thread[];
  extensions?: ReturnType<typeof extensionService>;
  updating: boolean;
  broadcast: () => void;
  res: ServerResponse;
  send: Send;
}) {
  if (method === 'GET' && path.startsWith('/api/rhythm-import/'))
    return rhythmImport(path, threads(), res, send);
  if (path === '/api/extensions/inspect' && method === 'POST') {
    const result = inspectPackage(body);
    if (!result)
      return send(400, 'Choose a compatible API 1 package with a valid manifest and signature, if signed.');
    return send(200, result);
  }
  const exported = extensionExport.exec(path);
  if (exported && method === 'GET') {
    try {
      const item = extensions?.read().entries.find((e) => !e.bundled && e.sha256 === exported[1]);
      if (!item) return send(404, 'Package unavailable. Refresh the library.');
      const { id, version } = item.manifest;
      const report = exported[2] === 'report';
      const name = 'Hive-' + id + '-' + version + (report ? '-report' : '') + '.json';
      res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
      return send(200, report ? issueReport(item) : item.manifest);
    } catch {
      return send(503, 'The local extension library is unavailable.');
    }
  }
  if (path === '/api/extensions') {
    if (!extensions) return send(503, 'The local extension library is unavailable.');
    if (method === 'GET') {
      try {
        return send(200, extensions.read());
      } catch {
        return send(503, 'The local extension library is unavailable.');
      }
    }
    if (method !== 'POST') return send(405, 'Read or change an extension.');
    if (updating) return send(409, 'Update pending');
    try {
      const library = extensions.apply(body);
      broadcast();
      return send(200, library);
    } catch (error) {
      return send(409, (error as Error).message);
    }
  }
  return send(404, 'Not found');
}
