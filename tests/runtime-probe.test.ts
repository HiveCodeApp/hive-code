import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { driverCheck } from '../packages/worker/src/driver-check.ts';
import { checkCards, findPython, runCheck, torchCheck } from '../packages/worker/src/runtime-probe.ts';

const nvidia = 'NVIDIA RTX 4090',
  amd = 'AMD Radeon RX 7900 XTX';
const signal = new AbortController().signal;
test('match by GPU name and backend even when the inventories are in different orders', async () => {
  const cards = await checkCards(
    ['Intel Iris', 'AMD/ATI Navi 31 [Radeon RX 7900 XTX] (rev c8)', nvidia],
    signal,
    async (step) =>
      JSON.stringify(
        step === 'cuda'
          ? [{ name: nvidia, ok: true }]
          : step === 'rocm'
            ? [{ name: amd, ok: true }]
            : [
                { backend: 'cuda', name: nvidia, ok: false },
                { backend: 'cuda', name: amd, ok: true },
              ],
      ),
  );
  assert.deepEqual(cards, [
    null,
    { backend: 'rocm', driver: true },
    { backend: 'cuda', driver: true, torch: false },
  ]);
});
test('duplicate adapters need the complete group and consistent outcomes', async () => {
  for (const flags of [[true], [true, false], [true, true], [false, false]]) {
    const results = await checkCards([nvidia, nvidia], signal, async (step) =>
      step === 'torch' ? '[]' : JSON.stringify(flags.map((ok) => ({ name: nvidia, ok }))),
    );
    const expected =
      flags.length === 2 && flags[0] === flags[1] ? { backend: 'cuda', driver: flags[0] } : null;
    assert.deepEqual(results, [expected, expected]);
  }
});
test('empty, malformed, verbose and crashed probes are inconclusive', async () => {
  for (const raw of [
    '[]',
    'null',
    'text',
    '[{"name":"NVIDIA RTX 4090","ok":"true"}]',
    JSON.stringify([{ name: nvidia, ok: true, path: 'unexpected' }]),
  ]) {
    assert.deepEqual(
      await checkCards([nvidia], signal, async (step) => {
        if (step === 'torch') throw Error('private');
        return raw;
      }),
      [null],
    );
  }
  const abort = new AbortController();
  let count = 0;
  await assert.rejects(
    checkCards([nvidia], abort.signal, async () => {
      count++;
      abort.abort();
      return '[]';
    }),
    { name: 'AbortError' },
  );
  assert.equal(count, 1);
});
test('Python discovery ignores the project, relative entries and Windows app aliases', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-probe-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeFileSync(join(root, process.platform === 'win32' ? 'python.exe' : 'python3'), 'never run', {
    mode: 0o700,
  });
  assert.equal(findPython(root, ['.', root, join(root, 'WindowsApps')].join(delimiter)), undefined);
});

const python = findPython(process.cwd());
function execute(source: string, ...args: string[]) {
  return JSON.parse(
    execFileSync(python!, ['-I', '-B', '-S', '-c', source, ...args], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 16384,
    }),
  );
}
test(
  'the embedded CUDA and HIP code checks actual returned bytes with simulated driver bindings',
  { skip: !python },
  () => {
    const fake = String.raw`
import ctypes
class Fake:
    def __getattr__(self,name):
        return lambda *args: 0
    def count(self,ptr):
        ptr._obj.value=2
        return 0
    cuDeviceGetCount=hipGetDeviceCount=count
    def get(self,ptr,index):
        ptr._obj.value=index
        self.index=index
        return 0
    cuDeviceGet=hipDeviceGet=get
    def label(self,buf,n,dev):
        buf.value=b'fake'
        return 0
    cuDeviceGetName=hipDeviceGetName=label
    def upload(self,ptr,src,size):
        self.data=src.raw
        return 0
    cuMemcpyHtoD_v2=hipMemcpyHtoD=upload
    def download(self,dst,ptr,size):
        if self.index==0:
            dst.raw=self.data
        return 0
    cuMemcpyDtoH_v2=hipMemcpyDtoH=download
ctypes.WinDLL=ctypes.CDLL=lambda *args,**kwargs:Fake()
`;
    for (const step of ['cuda', 'rocm'])
      assert.deepEqual(execute(fake + driverCheck, step), [
        { name: 'fake', ok: true },
        { name: 'fake', ok: false },
      ]);
  },
);
test(
  'the embedded tensor check separates HIP and CUDA and rejects CPU fallback, wrong devices and wrong arithmetic',
  { skip: !python },
  () => {
    const mock = String.raw`
import sys, types, importlib.machinery
class Tensor:
    def __init__(self,value,device):
        self.value=value
        self.device=types.SimpleNamespace(type=device.split(':')[0],index=int(device[-1])%3)
    def __getitem__(self,i):
        return self
    def __sub__(self,other):
        return Tensor([2.,2.],'cuda:'+str(self.device.index))
    def __matmul__(self,other):
        i=self.device.index
        return Tensor([[7.,10.],[15.,22.]] if i!=2 else [],('cpu:' if i==1 else 'cuda:')+str(i))
    def cpu(self):
        return self
    def tolist(self):
        return self.value
torch=types.ModuleType('torch')
torch.__spec__=importlib.machinery.ModuleSpec('torch',None,origin=sys.executable)
torch.cuda=types.SimpleNamespace(is_available=lambda:True,device_count=lambda:4,get_device_name=lambda i:'fake')
torch.backends=types.SimpleNamespace(mps=types.SimpleNamespace(is_available=lambda:False))
torch.version=types.SimpleNamespace(hip=sys.argv[2]=='rocm',cuda=sys.argv[2]=='cuda')
torch.set_num_threads=lambda n:None
torch.tensor=Tensor
sys.modules['torch']=torch
`;
    for (const backend of ['cuda', 'rocm']) {
      assert.deepEqual(
        execute(mock + torchCheck, process.cwd(), backend),
        [true, false, false, false].map((ok) => ({ name: 'fake', backend, ok })),
      );
    }
  },
);
test('a project module and startup hook do not run in the check subprocess', { skip: !python }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-isolation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['sitecustomize.py', 'torch.py'])
    writeFileSync(join(dir, name), 'open("marker","w").close()');
  // No real GPU or package import. Mark the interpreter itself as inside the project.
  const result = await runCheck(python!, dir, 'torch', signal, join(python!, '..', '..'));
  assert.deepEqual(JSON.parse(result), []);
  assert.equal(existsSync(join(dir, 'marker')), false);
});
