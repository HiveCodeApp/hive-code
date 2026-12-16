import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import {
  importId,
  maxMapBytes,
  maxVideoBytes,
  rhythmRequest,
} from '../../../packages/contracts/src/rhythm.ts';

// Only fixed filenames in this request's folder. Never enumerate Downloads,
// resolve a filename from the conversation, or follow links out of the inbox.
async function artifact(folder: string, name: string, limit: number) {
  const path = join(folder, name);
  const before = await lstat(path);
  if (!before.isFile() || before.nlink !== 1 || relative(path, await realpath(path))) throw Error();
  const flags = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const file = await open(path, constants.O_RDONLY | flags);
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      info.size !== before.size ||
      info.size < 1 ||
      info.size > limit
    )
      throw Error();
    return { file, size: info.size };
  } catch (error) {
    await file.close();
    throw error;
  }
}

export async function rhythmImport(
  path: string,
  threads: readonly Thread[],
  res: ServerResponse,
  send: (status: number, body: unknown) => void,
) {
  const match = /^\/api\/rhythm-import\/([a-f0-9-]{36})\/([a-f0-9-]{36})\/(map|video)$/.exec(path);
  const thread = match && threads.find((t) => t.id === match[1]);
  if (
    !match ||
    !thread ||
    thread.retired ||
    thread.status !== 'idle' ||
    !importId.test(match[2]) ||
    !thread.messages.some((m) => m.role === 'user' && rhythmRequest(m.text) === match[2])
  )
    return send(404, 'No completed request.');
  try {
    let folder = await realpath(homedir());
    for (const component of ['Downloads', 'Hive Rhythm', match[2]]) {
      folder = join(folder, component);
      if (!(await lstat(folder)).isDirectory()) throw Error();
    }
    const map = match[3] === 'map';
    let type = map ? 'application/json' : 'video/webm';
    const { file, size } = map
      ? await artifact(folder, 'song.rhythm.json', maxMapBytes)
      : await artifact(folder, 'song.webm', maxVideoBytes).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          type = 'video/mp4';
          return artifact(folder, 'song.mp4', maxVideoBytes);
        });
    await using handle = file;
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Content-Disposition': 'attachment' });
    await pipeline(handle.createReadStream({ end: size - 1, autoClose: false }), res);
  } catch (error) {
    if (res.headersSent) res.destroy();
    else if ((error as NodeJS.ErrnoException).code === 'ENOENT') send(404, 'Files not ready.');
    else send(422, 'Check the video and map files.');
  }
}
