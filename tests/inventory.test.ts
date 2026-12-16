import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addLinuxGraphics,
  addNvidia,
  basicInventory,
  decodeWindows,
  pciGraphics,
} from '../packages/worker/src/inventory.ts';

test('Windows notebook with integrated and discrete adapters and large VRAM', () => {
  const info = decodeWindows(
    '\ufeff' +
      JSON.stringify({
        caption: 'Windows 11',
        cores: 8,
        cpu: 'Sample CPU',
        battery: { level: 79, status: 2 },
        adapters: [{ name: 'Intel graphics' }, { name: 'NVIDIA Example', driver: '10' }],
      }),
  );
  addNvidia(info, 'NVIDIA Example, 16384, 563.12\r\n');
  assert.equal(info.gpus.length, 2);
  assert.equal(info.gpus[0].vramBytes, null);
  assert.equal(info.gpus[1].vramBytes, 16 * 1024 ** 3);
  assert.equal(info.os, 'Windows 11');
  assert.equal(info.physicalCores, 8);
  assert.deepEqual(info.battery, { percent: 79, pluggedIn: true });
});
test('unknown adapter state differs from empty, unavailable battery data stays unknown', () => {
  const info = decodeWindows('{"battery":{"level":255,"status":0}}');
  assert.equal(info.graphicsStatus, 'unknown');
  assert.equal(decodeWindows('{"adapters":[]}').graphicsStatus, 'none');
  assert.deepEqual(info.battery, { percent: null, pluggedIn: null });
  assert.throws(() => decodeWindows('invalid'));
});
test('matching adapters are retained independently', () => {
  const info = decodeWindows('{"adapters":[{"name":"NVIDIA X"},{"name":"NVIDIA X"}]}');
  addNvidia(info, 'NVIDIA X, 8192, 501.10\nNVIDIA X, 8192, 501.10');
  assert.equal(info.gpus.length, 2);
  assert.ok(info.gpus.every((g) => g.vramBytes === 8 * 1024 ** 3));
});

test('a virtual VGA console is not counted as a GPU', () => {
  assert.deepEqual(
    pciGraphics(
      'VGA compatible controller [0300]: Device [1234:1111] (rev 02)\n3D controller [0302]: Renderer [123a:456d]\nUSB controller: Device',
    ),
    ['Renderer'],
  );
});

test('Linux joins different PCI and NVIDIA names without reporting the PCI identifiers', () => {
  const info = basicInventory();
  addLinuxGraphics(
    info,
    [
      '0000:00:01.0 VGA compatible controller [0300]: Device [1234:1111]',
      '0000:00:02.0 VGA compatible controller [0300]: Intel Graphics [8086:1234]',
      '0000:af:00.0 3D controller [0302]: NVIDIA Corporation AD102 [GeForce RTX 4090] [10de:2684] (rev a1)',
    ].join('\n'),
    'NVIDIA GeForce RTX 4090, 24564, 550.54.14, 00000000:AF:00.0\n',
  );
  assert.equal(info.graphicsStatus, 'detected');
  assert.deepEqual(info.gpus, [
    { name: 'Intel Graphics', driver: null, vramBytes: null },
    { name: 'NVIDIA GeForce RTX 4090', driver: '550.54.14', vramBytes: 24564 * 1024 ** 2 },
  ]);
});

test('Linux keeps same-model cards in distinct PCI domains even when probes disagree on order', () => {
  const info = basicInventory();
  addLinuxGraphics(
    info,
    [
      '01:00.0 3D controller: NVIDIA X',
      '000a:01:00.0 3D controller: NVIDIA X',
      '000c:01:00.0 3D controller: NVIDIA X',
    ].join('\n'),
    [
      'NVIDIA X, 8192, 550.54, 0000000A:01:00.0',
      'NVIDIA X, 16384, 550.54, 00000000:01:00.0',
      'NVIDIA X, 4096, 550.54, 0000000B:01:00.0',
    ].join('\n'),
  );
  assert.deepEqual(
    info.gpus.map((gpu) => gpu.vramBytes),
    [16 * 1024 ** 3, 8 * 1024 ** 3, null, 4 * 1024 ** 3],
  );
});

test('Linux falls back to names only for missing addresses and reserves exact matches first', () => {
  const info = basicInventory();
  addLinuxGraphics(
    info,
    [
      '0000:01:00.0 3D controller: NVIDIA X',
      '0000:02:00.0 3D controller: NVIDIA X',
      '3D controller: NVIDIA Y',
      '0000:03:00.0 3D controller: NVIDIA Z',
    ].join('\n'),
    [
      'NVIDIA X, 8192, 550.54, N/A',
      'NVIDIA X, 16384, 550.54, 00000000:01:00.0',
      'NVIDIA Y, 4096, 550.54, 00000000:04:00.0',
      'NVIDIA Z, N/A, 550.54, 00000000:03:00.0',
    ].join('\n'),
  );
  assert.deepEqual(
    info.gpus.map((gpu) => gpu.vramBytes),
    [16 * 1024 ** 3, 8 * 1024 ** 3, 4 * 1024 ** 3, null],
  );
});

test('Linux retains the available evidence when either GPU probe is unavailable', () => {
  function probe(pci: string | undefined, nvidia = '') {
    const info = basicInventory();
    addLinuxGraphics(info, pci, nvidia);
    return info;
  }
  assert.equal(probe(undefined).graphicsStatus, 'unknown');
  assert.equal(probe('').graphicsStatus, 'none');
  const smi = probe(undefined, 'NVIDIA X, 8192, 550.54, 00000000:01:00.0');
  assert.equal(smi.graphicsStatus, 'detected');
  assert.deepEqual(smi.gpus, [{ name: 'NVIDIA X', driver: '550.54', vramBytes: 8 * 1024 ** 3 }]);
  const pci = probe('0000:01:00.0 3D controller: NVIDIA X');
  assert.deepEqual(pci.gpus, [{ name: 'NVIDIA X', driver: null, vramBytes: null }]);
});
