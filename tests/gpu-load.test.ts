import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGpuLoad, sampleGpuLoad } from '../packages/worker/src/gpu-load.ts';

const MIB = 1024 * 1024;
const supported = process.platform === 'linux' || process.platform === 'win32';

test('parses rows, keeping repeated cards as separate entries', () => {
  const rows = 'NVIDIA GeForce RTX 4090, 20000, 24564, 37\r\nNVIDIA GeForce RTX 4090, 24564, 24564, 0\n\n';
  assert.deepEqual(parseGpuLoad(rows), [
    { name: 'NVIDIA GeForce RTX 4090', freeBytes: 20000 * MIB, totalBytes: 24564 * MIB, utilization: 0.37 },
    { name: 'NVIDIA GeForce RTX 4090', freeBytes: 24564 * MIB, totalBytes: 24564 * MIB, utilization: 0 },
  ]);
  assert.deepEqual(parseGpuLoad('Vendor, Model X, 0, 8192, 100'), [
    { name: 'Vendor, Model X', freeBytes: 0, totalBytes: 8192 * MIB, utilization: 1 },
  ]);
});

test('unknown and out-of-range values drop the row and nothing else', () => {
  const good = 'Tesla T4, 15000, 15360, 5';
  const bad = [
    'Tesla T4, [N/A], 15360, 5',
    'Tesla T4, 15000, [Not Supported], 5',
    'Tesla T4, 15000, 15360, [N/A]',
    '[Unknown Error], 15000, 15360, 5',
    'Tesla T4, 15361, 15360, 5',
    'Tesla T4, 0, 0, 5',
    'Tesla T4, 15000, 15360, 101',
    'Tesla T4, -1, 15360, 5',
    'Tesla T4, 15000, 15360, 5.5',
    'Tesla T4, 15000 MiB, 15360 MiB, 5 %',
    'Tesla T4, 1e3, 15360, 5',
    'Tesla T4, 15000, 4194305, 5',
    'Tesla T4, 15000, 99999999999999999999, 5',
    'Tesla T4, 15000, 15360',
    ', 15000, 15360, 5',
    'Tesla\u0007T4, 15000, 15360, 5',
    `${'x'.repeat(97)}, 15000, 15360, 5`,
    'name, memory.free [MiB], memory.total [MiB], utilization.gpu [%]',
    'NVIDIA-SMI has failed because it could not communicate with the NVIDIA driver.',
  ];
  const expected = [{ name: 'Tesla T4', freeBytes: 15000 * MIB, totalBytes: 15360 * MIB, utilization: 0.05 }];
  for (const row of bad) assert.deepEqual(parseGpuLoad(`${row}\n${good}`), expected, row);
  for (const input of ['', '\n\n', undefined, null, 7, {}]) assert.deepEqual(parseGpuLoad(input), []);
});

test('at most 16 cards are reported', () => {
  const rows = Array.from({ length: 40 }, (_, index) => `Card ${index}, 1, 2, 3`).join('\n');
  const loads = parseGpuLoad(rows);
  assert.equal(loads.length, 16);
  assert.equal(loads[15].name, 'Card 15');
});

test('sampling runs one fixed query', { skip: !supported }, async () => {
  const calls: string[][] = [];
  const loads = await sampleGpuLoad(new AbortController().signal, async (args) => {
    calls.push(args);
    return 'Quadro P2000, 4000, 5120, 12\n';
  });
  assert.deepEqual(calls, [
    ['--query-gpu=name,memory.free,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
  ]);
  assert.deepEqual(loads, [
    { name: 'Quadro P2000', freeBytes: 4000 * MIB, totalBytes: 5120 * MIB, utilization: 0.12 },
  ]);
});

test('missing, failing, invalid and cancelled samples are empty', async () => {
  const live = new AbortController().signal;
  const row = 'Quadro P2000, 4000, 5120, 12\n';
  const fail = (code: string) => async () => {
    throw Object.assign(Error('private detail'), { code });
  };
  assert.deepEqual(await sampleGpuLoad(live, fail('ENOENT')), []);
  assert.deepEqual(await sampleGpuLoad(live, fail('ETIMEDOUT')), []);
  assert.deepEqual(await sampleGpuLoad(live, fail('ERR_CHILD_PROCESS_STDIO_MAXBUFFER')), []);
  assert.deepEqual(await sampleGpuLoad(live, async () => 'No devices were found\n'), []);
  assert.deepEqual(await sampleGpuLoad(live, (async () => undefined) as never), []);

  const before = new AbortController();
  before.abort();
  let ran = false;
  assert.deepEqual(
    await sampleGpuLoad(before.signal, async () => {
      ran = true;
      return row;
    }),
    [],
  );
  assert.equal(ran, false);

  const during = new AbortController();
  assert.deepEqual(
    await sampleGpuLoad(during.signal, async () => {
      during.abort();
      return row;
    }),
    [],
  );
});
