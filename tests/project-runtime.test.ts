import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { probeProjectRuntime, projectRuntimeStamp } from '../packages/worker/src/project-runtime.ts';
import { findPython, type runCheck } from '../packages/worker/src/runtime-probe.ts';

const windows = process.platform === 'win32';
const signal = new AbortController().signal;
const gpu = { name: 'NVIDIA RTX 4090' };
const pass = { name: gpu.name, backend: 'cuda', ok: true };
const output = JSON.stringify([pass]);

// Except for the explicit isolated Python test below, only the injected runner
// can execute. The native signatures here are inert fixture bytes.
function fixture(t: TestContext, installed?: string) {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-venv-')));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const home = installed ? dirname(installed) : join(tmp, 'base');
  const version = installed ? basename(installed).slice('python'.length) : '3.12';
  const base = installed ?? join(home, windows ? 'python.exe' : 'python' + version);
  const root = join(tmp, 'project with spaces');
  const env = join(root, '.venv');
  const bin = join(env, windows ? 'Scripts' : 'bin');
  const python = join(bin, windows ? 'python.exe' : 'python');
  const site = join(env, windows ? 'Lib' : join('lib', 'python' + version), 'site-packages');
  const torch = join(site, 'torch');
  const entry = join(torch, '__init__.py');
  const cfg = join(env, 'pyvenv.cfg');
  const contents = 'home = ' + home + '\nversion = ' + version + '.1\ninclude-system-site-packages = false\n';
  const header = Buffer.from(
    windows ? '4d5a0000' : process.platform === 'darwin' ? 'cffaedfe' : '7f454c46',
    'hex',
  );
  if (!installed) {
    mkdirSync(home);
    writeFileSync(base, header, { mode: 0o700 });
  }
  mkdirSync(bin, { recursive: true });
  mkdirSync(torch, { recursive: true });
  writeFileSync(entry, '');
  writeFileSync(cfg, contents);
  if (windows) writeFileSync(python, header);
  else {
    symlinkSync(base, join(bin, 'python3'));
    symlinkSync('python3', python);
  }
  return { tmp, home, base, root, env, bin, python, version, cfg, contents, site, torch, entry };
}

test('one fixed tensor check, isolated temporary cwd and only matching outcomes in inventory order', async (t) => {
  const f = fixture(t);
  const stamp = projectRuntimeStamp(f.root);
  assert.match(stamp!, /^[a-f0-9]{64}$/);
  const calls: Parameters<typeof runCheck>[] = [];
  const before = Date.now();
  const amd = { name: 'AMD Radeon RX 7900 XTX' };
  const result = await probeProjectRuntime(f.root, [amd, gpu, { name: 'Intel' }], signal, async (...args) => {
    calls.push(args);
    return JSON.stringify([pass, { ...amd, backend: 'rocm', ok: false }]);
  });
  assert.equal(calls.length, 1);
  const dir = calls[0][1];
  assert.deepEqual(calls[0], [f.python, dir, 'torch', signal, f.root, f.version]);
  assert.equal(dir.startsWith(f.root), false);
  assert.equal(existsSync(dir), false);
  assert.ok(result && result.evidence.checkedAt >= before && result.evidence.checkedAt <= Date.now());
  assert.deepEqual(result, {
    stamp,
    evidence: {
      checkedAt: result.evidence.checkedAt,
      cards: [{ backend: 'rocm', torch: false }, { backend: 'cuda', torch: true }, null],
    },
  });
});

test('the stamp follows the interpreter, configuration, PyTorch code and native modules', (t) => {
  const f = fixture(t);
  mkdirSync(join(f.torch, 'lib'));
  mkdirSync(join(f.torch, 'cuda'));
  const files = ['version.py', '_C.cp312.pyd', 'cuda/__init__.py', 'lib/libtorch_cuda.so'].map((name) =>
    join(f.torch, name),
  );
  for (const file of files) writeFileSync(file, '');
  const stamp = () => projectRuntimeStamp(f.root);
  const initial = stamp();
  assert.ok(initial);
  writeFileSync(join(f.root, 'main.py'), 'unrelated');
  assert.equal(stamp(), initial);
  for (const file of [f.cfg, f.base, f.entry, ...files]) {
    const previous = stamp();
    appendFileSync(file, '\n# changed');
    assert.ok(stamp());
    assert.notEqual(stamp(), previous);
  }
  writeFileSync(f.cfg, f.contents.replace('version = ', 'version_info = ').replace('.1\n', '.1.final.0\n'));
  assert.ok(stamp());
  unlinkSync(f.entry);
  assert.equal(stamp(), null);
});

test('absent, malformed, externally managed and system-package environments never run', async (t) => {
  const f = fixture(t);
  let calls = 0;
  const reject = async (root = f.root) => {
    assert.equal(projectRuntimeStamp(root), null);
    assert.equal(await probeProjectRuntime(root, [gpu], signal, async () => String(++calls)), null);
  };
  await reject(f.home);
  for (const contents of [
    '',
    'invalid\n' + f.contents,
    f.contents.replace(f.home, '..'),
    f.contents.replace(f.home, f.root),
    f.contents.replace('false', 'true'),
    f.contents.replace('3.12.1', '3.12/../x'),
    f.contents + 'Home = ' + f.home,
    f.contents + 'prompt = ' + 'x'.repeat(8192),
    f.contents + '\0',
  ]) {
    writeFileSync(f.cfg, contents);
    await reject();
  }
  writeFileSync(f.cfg, f.contents);
  for (const file of [
    join(f.bin, 'pyvenv.cfg'),
    join(f.bin, 'python._pth'),
    join(dirname(f.site), 'EXTERNALLY-MANAGED'),
  ]) {
    writeFileSync(file, '');
    await reject();
    unlinkSync(file);
  }
  writeFileSync(f.base, '#!/bin/sh\nexit 1');
  await reject();
  assert.equal(calls, 0);
});

test(
  'links cannot redirect the environment, module, or interpreter into the checkout',
  { skip: windows },
  (t) => {
    const f = fixture(t);
    for (const file of [f.cfg, f.env, f.bin, f.site, f.torch, f.entry]) {
      const target = join(f.tmp, 'redirected');
      renameSync(file, target);
      symlinkSync(target, file);
      assert.equal(projectRuntimeStamp(f.root), null);
      unlinkSync(file);
      renameSync(target, file);
    }
    assert.ok(projectRuntimeStamp(f.root));
    unlinkSync(f.python);
    writeFileSync(f.python, '#!/bin/sh\nexit 1', { mode: 0o700 });
    assert.equal(projectRuntimeStamp(f.root), null);
    unlinkSync(f.python);
    symlinkSync(join(f.root, 'python3'), f.python);
    writeFileSync(join(f.root, 'python3'), 'never executed', { mode: 0o700 });
    assert.equal(projectRuntimeStamp(f.root), null);
    unlinkSync(join(f.root, 'python3'));
    symlinkSync(f.base, join(f.root, 'python3'));
    assert.equal(projectRuntimeStamp(f.root), null);
  },
);

test('unknown results, duplicate card conflicts, cancellation and mid-check replacement fail closed', async (t) => {
  const f = fixture(t);
  for (const raw of [
    'private error',
    '[]',
    JSON.stringify([{ ...pass, path: f.root }]),
    JSON.stringify([{ ...pass, backend: 'rocm' }]),
    JSON.stringify([pass, { ...pass, ok: false }]),
  ]) {
    const names = raw.includes('false') ? [gpu, gpu] : [gpu];
    assert.equal(await probeProjectRuntime(f.root, names, signal, async () => raw), null);
  }
  const controller = new AbortController();
  let calls = 0;
  const abort = async () => {
    calls++;
    controller.abort();
    return output;
  };
  for (const cards of [[], [{ name: 'Intel' }], Array(17).fill(gpu), [gpu], [gpu]]) {
    assert.equal(await probeProjectRuntime(f.root, cards, controller.signal, abort), null);
  }
  assert.equal(calls, 1);
  const changed = await probeProjectRuntime(f.root, [gpu], signal, async () => {
    appendFileSync(f.entry, '# changed');
    return output;
  });
  assert.equal(changed, null);
});

const python = findPython(process.cwd());
test(
  'real isolated Python uses the approved package, skips hooks and project imports, and writes no bytecode',
  { skip: windows || !python || !/^python3\.\d+$/.test(basename(python)) },
  async (t) => {
    const f = fixture(t, python);
    const marker = join(f.tmp, 'hook-ran');
    const hook = 'import pathlib; pathlib.Path(' + JSON.stringify(marker) + ').touch()\n';
    writeFileSync(join(f.root, 'torch.py'), hook);
    for (const name of ['sitecustomize.py', 'usercustomize.py', 'startup.pth'])
      writeFileSync(join(f.site, name), hook);
    writeFileSync(
      f.entry,
      String.raw`
import os, sys, types
assert sys.flags.isolated and sys.flags.no_site and sys.flags.dont_write_bytecode
assert not any(p.endswith(("site-packages", "dist-packages")) for p in sys.path[:-1])
assert os.getcwd() == os.environ["HOME"] and "PYTHONPATH" not in os.environ
def set_num_threads(n):
    assert n == 1
version = types.SimpleNamespace(hip=None, cuda=True)
cuda = types.SimpleNamespace(is_available=lambda:True, device_count=lambda:1,
                            get_device_name=lambda n:"NVIDIA RTX 4090")
backends = types.SimpleNamespace(mps=types.SimpleNamespace(is_available=lambda:False))
selected = 0
class tensor:
    def __init__(self, value, device):
        assert device == "cuda:0"
        self.device = types.SimpleNamespace(type="cuda", index=selected)
        self.value = value
    def __getitem__(self, i):
        return self
    def __matmul__(self, other):
        return tensor([[7.,10.],[15.,22.]], "cuda:0")
    def __sub__(self, other):
        return tensor([2.,2.], "cuda:0")
    def cpu(self):
        return self
    def tolist(self):
        return self.value
`,
    );
    const result = await probeProjectRuntime(f.root, [gpu], signal);
    assert.deepEqual(result?.evidence.cards, [{ backend: 'cuda', torch: true }]);
    appendFileSync(f.entry, '\nselected = 1\n');
    const wrong = await probeProjectRuntime(f.root, [gpu], signal);
    assert.deepEqual(wrong?.evidence.cards, [{ backend: 'cuda', torch: false }]);
    assert.equal(existsSync(marker), false);
    assert.equal(existsSync(join(f.torch, '__pycache__')), false);
  },
);
