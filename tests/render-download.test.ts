import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { renderDownload } from '../apps/desktop/src/render-download.ts';

test('desktop grants only the expected MIME type and path for each render download', () => {
  const id = randomUUID();
  const batch = '/api/render-batch/' + id + '/';
  const trial = '/api/render-trial/' + id + '/';
  for (const path of [batch + '0.mp4', batch + '4.mp4', trial + 'local.mp4', trial + 'remote.mp4']) {
    assert.ok(renderDownload(path, 'video/mp4'));
    assert.ok(!renderDownload(path, 'application/json'));
  }
  assert.ok(renderDownload(batch + 'report.json', 'application/json'));
  assert.ok(!renderDownload(batch + 'report.json', 'video/mp4'));
  for (const path of [
    '/api/state',
    trial + 'report.json',
    batch + '5.mp4',
    batch + '0.mp4.exe',
    batch + 'remote.mp4',
    batch + 'source',
    trial + '0.mp4',
    '/api/render-batch/report.json',
  ]) {
    for (const mime of ['application/json', 'video/mp4', 'application/octet-stream'])
      assert.ok(!renderDownload(path, mime));
  }
});
