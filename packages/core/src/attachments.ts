import { isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import {
  attachmentBytes,
  inTextOrder,
  type Attachment,
  type Upload,
} from '../../contracts/src/attachments.ts';
import type { InputPart } from '../../providers/src/types.ts';

export type StoredFile = { ref: Attachment; data: Uint8Array };

export function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp';
}

function mediaType(bytes: Buffer) {
  const image = imageType(bytes);
  if (image) return image;
  if (bytes.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  if (!bytes.includes(0) && isUtf8(bytes)) return 'text/plain';
  return 'application/octet-stream';
}

export function decodeFiles(prompt: string, uploads: Upload[]): StoredFile[] {
  const ordered = inTextOrder(prompt, uploads);
  if (ordered.length !== uploads.length || new Set(uploads.map((f) => f.marker)).size !== uploads.length)
    throw Error('Each attachment needs a separate reference in the message.');
  let total = 0;
  return ordered.map(({ name, marker, data }) => {
    if (prompt.indexOf(marker) !== prompt.lastIndexOf(marker))
      throw Error('Use each attachment reference once.');
    const bytes = Buffer.from(data, 'base64');
    total += bytes.length;
    if (total > attachmentBytes || !bytes.length || bytes.toString('base64') !== data)
      throw Error('Check the attached files. The total limit is 12 MB per message.');
    const type = mediaType(bytes);
    if (marker.startsWith('[Image ') && !type.startsWith('image/'))
      throw Error('Use a PNG, JPEG or WebP image.');
    return { ref: { id: randomUUID(), name, marker, size: bytes.length, type }, data: bytes };
  });
}

// Resolve only the original message, never matching marker-like text in project
// notes, continuation history, attached documents or the provider instructions.
export function prepareInput(
  prompt: string,
  original: string,
  files: Attachment[],
  load: (id: string) => Uint8Array | undefined,
) {
  let dir: string | undefined;
  const cleanup = () => {
    try {
      if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
    } catch {
      // A provider may still hold a Windows file handle. Always release the turn.
      console.warn('Could not remove temporary attachment folder.');
    }
  };
  try {
    const parts: InputPart[] = [];
    const offset = prompt.lastIndexOf(original);
    if (offset < 0) throw Error('Cannot locate the attachment references.');
    let cursor = 0;
    let textBudget = 128 * 1024;
    const ordered = inTextOrder(original, files);
    if (ordered.length !== files.length) throw Error('Missing attachment reference.');
    for (const file of ordered) {
      const at = offset + original.indexOf(file.marker);
      const bytes = load(file.id);
      if (!bytes || bytes.length !== file.size) throw Error('Missing attachment. Attach the file again.');
      const text = prompt.slice(cursor, at) + file.marker;
      cursor = at + file.marker.length;
      if (file.type.startsWith('image/')) {
        parts.push(
          { type: 'text', text },
          { type: 'image', mime: file.type, data: Buffer.from(bytes).toString('base64') },
        );
      } else if (file.type === 'text/plain' && bytes.length <= textBudget) {
        textBudget -= bytes.length;
        parts.push({
          type: 'text',
          text:
            text +
            '\nAttached text file ' +
            JSON.stringify(file.name) +
            ':\n' +
            Buffer.from(bytes).toString('utf8') +
            '\nEnd of ' +
            file.marker +
            '\n',
        });
      } else {
        // Never materialize arbitrary filenames, executable paths or repository files.
        dir ??= mkdtempSync(join(tmpdir(), 'hive-attachments-'));
        const ext = extname(file.name);
        const path = join(dir, String(parts.length) + (/^\.[a-z0-9]{1,12}$/i.test(ext) ? ext : '.bin'));
        writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
        parts.push({
          type: 'text',
          text:
            text +
            '\nAttached file ' +
            JSON.stringify(file.name) +
            ' is available to inspect during this turn at ' +
            JSON.stringify(path) +
            '.\n',
        });
      }
    }
    if (cursor < prompt.length) parts.push({ type: 'text', text: prompt.slice(cursor) });
    return { parts, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
