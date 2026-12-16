import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chatImage } from '../apps/server/src/chat-image.ts';
import { attachmentBytes } from '../packages/contracts/src/attachments.ts';

test('chat images stay inside the workspace and require a supported image signature', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hive-chat-image-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'workspace');
  const file = join(root, 'images', 'mock up.png');
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  await mkdir(join(root, 'images'), { recursive: true });
  await writeFile(file, png);
  const expected = { type: 'image/png', data: png };
  assert.deepEqual(await chatImage(root, file), expected);
  assert.deepEqual(await chatImage(root, './images/mock up.png'), expected);
  assert.deepEqual(await chatImage(root, 'images\\mock up.png'), expected);
  // An alias above the workspace is allowed. A junction inside it is not.
  const alias = join(dir, 'alias');
  await symlink(join(root, 'images'), alias, 'junction');
  await mkdir(join(root, 'images', 'project'));
  await writeFile(join(root, 'images', 'project', 'chart.png'), png);
  const project = join(alias, 'project');
  assert.deepEqual(await chatImage(project, join(project, 'chart.png')), expected);
  assert.deepEqual(await chatImage(project, 'chart.png'), expected);
  await writeFile(join(root, 'spoof.png'), '<svg></svg>');
  await writeFile(join(root, '.hidden.png'), png);
  await writeFile(join(dir, 'outside.png'), png);
  await symlink(dir, join(root, 'linked'), 'junction');
  for (const path of [
    '../outside.png',
    join(dir, 'outside.png'),
    'linked/outside.png',
    'spoof.png',
    '.hidden.png',
    '//example.org/image.png',
    'file:///image.png',
    'image.svg',
    'name:stream.png',
  ])
    assert.equal(await chatImage(root, path), undefined, path);
  await truncate(file, attachmentBytes + 1);
  assert.equal(await chatImage(root, file), undefined);
});
