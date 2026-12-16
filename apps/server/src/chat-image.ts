import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { attachmentBytes } from '../../../packages/contracts/src/attachments.ts';
import { imageType } from '../../../packages/core/src/attachments.ts';

// Only read regular image files inside this thread's existing workspace.
// Never interpret a model-supplied path as a network location or a URL.
export async function chatImage(root: string, path: string) {
  if (path.length > 4096 || !/\.(?:png|jpe?g|webp)$/i.test(path)) return;
  path = path.replaceAll('\\', '/');
  if (process.platform === 'win32') path = path.replace(/^\/(?=[a-z]:\/)/i, '');
  if (path.startsWith('//') || /[:\x00-\x1f]/.test(path.replace(/^[a-z]:\//i, ''))) return;
  if (path.split('/').includes('..')) return;
  const target = resolve(root, path);
  const local = relative(root, target);
  if (!local || isAbsolute(local) || local.split(sep).some((part) => part.startsWith('.'))) return;
  // Check each component before following it, including directory junctions.
  let cursor = root;
  for (const part of local.split(sep)) {
    if (!(await lstat(cursor)).isDirectory()) return;
    cursor = resolve(cursor, part);
  }
  const info = await lstat(target);
  if (!info.isFile() || info.nlink !== 1 || info.size > attachmentBytes) return;
  // Windows can shorten an ancestor of the workspace (e.g. RUNNER~1).
  // Compare the same child path under the canonical root on both sides.
  const canonical = resolve(await realpath(root), local);
  if (relative(canonical, await realpath(target))) return;
  const flags =
    constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const file = await open(target, flags);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.dev !== info.dev || stat.ino !== info.ino || stat.size !== info.size) return;
    const data = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) return;
      offset += bytesRead;
    }
    const type = imageType(data);
    if (type) return { data, type };
  } finally {
    await file.close();
  }
}
