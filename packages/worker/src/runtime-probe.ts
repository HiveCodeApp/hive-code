import { execFile } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { driverCheck } from './driver-check.ts';
import { gpuBackend, type Backend, type CardRuntime } from './runtime-evidence.ts';

// Host checks exclude the checkout. An explicit project check imports only
// from its approved .venv in addition to the isolated interpreter's stdlib.
export const torchCheck = String.raw`
import json, sys
def check():
    # -S prevents site startup, executable .pth files and editable installs.
    import importlib.util, os
    root = os.path.normcase(os.path.realpath(sys.argv[1]))
    def project(path):
        path = os.path.normcase(os.path.realpath(path))
        try:
            return os.path.commonpath([root, path]) == root
        except ValueError:
            return False
    if any(project(path) for path in sys.path):
        return []
    venv = sys.argv[2:3] == ["--venv"]
    if venv:
        version = "%d.%d" % sys.version_info[:2]
        if sys.argv[3:] != [version]:
            return []
        lib = "Lib" if sys.platform == "win32" else os.path.join("lib", "python"+version)
        packages = os.path.join(root, ".venv", lib, "site-packages")
        sys.path.append(packages)
    else:
        import site
        for path in site.getsitepackages():
            if os.path.isabs(path) and not project(path):
                sys.path.append(path)
    spec = importlib.util.find_spec("torch")
    if not spec or not spec.origin:
        return []
    if venv:
        expected = os.path.normcase(os.path.join(packages, "torch", "__init__.py"))
        if os.path.normcase(os.path.realpath(spec.origin)) != expected:
            return []
    elif project(spec.origin):
        return []
    import torch
    torch.set_num_threads(1)
    devices = []
    if torch.cuda.is_available():
        backend = "rocm" if torch.version.hip else "cuda" if torch.version.cuda else None
        if backend:
            for n in range(min(16, torch.cuda.device_count())):
                devices.append((backend, torch.cuda.get_device_name(n), "cuda:"+str(n)))
    if sys.platform == "darwin" and torch.backends.mps.is_available():
        devices.append(("metal", "Apple MPS", "mps"))
    results = []
    for backend, name, target in devices:
        try:
            x = torch.tensor([[1.,2.],[3.,4.]], device=target)
            square = x @ x
            diff = x[1] - x[0]
            ok = (x.device.type == target.split(":")[0] and square.device == x.device and
                diff.device == x.device and square.cpu().tolist() == [[7.,10.],[15.,22.]] and
                diff.cpu().tolist() == [2.,2.])
            if target.startswith("cuda:"):
                ok = ok and x.device.index == int(target.split(":")[1])
        except Exception:
            ok = False
        results.append({"backend":backend, "name":name, "ok":ok})
    return results
try:
    result = check()
except Exception:
    result = []
print(json.dumps(result))
`;

type Step = 'cuda' | 'rocm' | 'torch';
type Run = (step: Step, signal: AbortSignal) => Promise<string>;
const row = z.strictObject({ name: z.string().trim().min(1).max(128), ok: z.boolean() });
const torchRow = row.extend({ backend: z.enum(['cuda', 'rocm', 'metal']) });
function key(name: string) {
  const text = name.trim().toLowerCase().replace(/\s+/g, ' ');
  // lspci may wrap an exact Radeon model in brackets. Never guess from
  // a chip family, multiple alternatives or the sole presence of an AMD card.
  const radeon = text.match(/\[(radeon [a-z0-9 ]+)\]/)?.[1] ?? text;
  return radeon.replace(/^amd (?=radeon )/, '');
}

// A probe's device ordinal need not match the OS inventory order. With repeated
// names, only a full group of identical outcomes can be mapped unambiguously.
export async function checkCards(names: string[], signal: AbortSignal, run: Run) {
  const cards: (CardRuntime | null)[] = names.map(() => null);
  const backends = names.map(gpuBackend);
  const steps: Step[] = ['torch'];
  for (const backend of ['rocm', 'cuda'] as const) if (backends.includes(backend)) steps.unshift(backend);
  for (const step of steps) {
    signal.throwIfAborted();
    try {
      const out = JSON.parse(await run(step, signal));
      const rows =
        step === 'torch'
          ? torchRow.array().max(16).parse(out)
          : row
              .array()
              .max(16)
              .parse(out)
              .map((r) => ({ ...r, backend: step }));
      for (const [index, name] of names.entries()) {
        const backend = backends[index];
        if (!backend) continue;
        const same = (other: string) =>
          backend === 'metal' ? gpuBackend(other) === 'metal' : key(other) === key(name);
        const matches = rows.filter((r) => r.backend === backend && same(r.name));
        if (
          !matches.length ||
          matches.length !== names.filter(same).length ||
          matches.some((r) => r.ok !== matches[0].ok)
        )
          continue;
        cards[index] = { backend, ...cards[index], [step === 'torch' ? 'torch' : 'driver']: matches[0].ok };
      }
    } catch {
      // A missing library, crash or malformed reply proves nothing for this step.
    }
  }
  signal.throwIfAborted();
  return cards;
}

export function outside(root: string, path: string) {
  const delta = relative(root, path);
  return isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep);
}

export function findPython(project: string, search = process.env.PATH ?? '') {
  const root = realpathSync(project);
  for (const dir of search.split(delimiter)) {
    if (!isAbsolute(dir) || !outside(root, dir) || /[\\/]WindowsApps(?:[\\/]|$)/i.test(dir)) continue;
    for (const file of process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3']) {
      try {
        const path = realpathSync(join(dir, file));
        if (!outside(root, path) || !statSync(path).isFile()) continue;
        accessSync(path, constants.X_OK);
        return path;
      } catch {
        /* Try the next installation. */
      }
    }
  }
}

export const gpuVisibility = [
  'CUDA_VISIBLE_DEVICES',
  'HIP_VISIBLE_DEVICES',
  'ROCR_VISIBLE_DEVICES',
  'GPU_DEVICE_ORDINAL',
] as const;

// The subprocess gets no account environment, custom module path, dynamic
// loader overrides or shell. Preserve GPU visibility restrictions.
export function runCheck(
  python: string,
  cwd: string,
  step: Step,
  signal: AbortSignal,
  project: string,
  venvVersion?: string,
) {
  signal.throwIfAborted();
  const args =
    step === 'torch'
      ? ['-I', '-B', '-S', '-c', torchCheck, realpathSync(project)]
      : ['-I', '-B', '-S', '-c', driverCheck, step];
  if (venvVersion !== undefined) args.push('--venv', venvVersion);
  const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const env: NodeJS.ProcessEnv = {
    PATH:
      process.platform === 'win32'
        ? venvVersion === undefined
          ? [dirname(python), system].join(delimiter)
          : system
        : '/usr/bin:/bin',
    TEMP: cwd,
    TMP: cwd,
    TMPDIR: cwd,
    HOME: cwd,
    USERPROFILE: cwd,
    OMP_NUM_THREADS: '1',
    OPENBLAS_NUM_THREADS: '1',
    MKL_NUM_THREADS: '1',
    PYTORCH_ENABLE_MPS_FALLBACK: '0',
  };
  for (const k of ['SystemRoot', 'WINDIR', ...gpuVisibility]) {
    if (process.env[k] !== undefined) env[k] = process.env[k];
  }
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      python,
      args,
      {
        cwd,
        env,
        windowsHide: true,
        maxBuffer: 16384,
        encoding: 'utf8',
        killSignal: 'SIGKILL',
      },
      (error, out) => {
        clearTimeout(limit);
        signal.removeEventListener('abort', stop);
        if (error || signal.aborted) reject(Error('Runtime check unavailable'));
        else resolve(out);
      },
    );
    const stop = () => {
      // A library starting a helper must not keep the check alive via a pipe.
      child.kill('SIGKILL');
      child.stdout?.destroy();
      child.stderr?.destroy();
      reject(Error('Runtime check stopped'));
    };
    const limit = setTimeout(stop, step === 'torch' ? 15000 : 5000);
    signal.addEventListener('abort', stop, { once: true });
    child.stdin?.end();
  });
}

export async function probeRuntimes(project: string, names: string[], signal: AbortSignal) {
  const python = findPython(project);
  if (!python) return null;
  const dir = await mkdtemp(join(tmpdir(), 'hive-runtime-'));
  try {
    return await checkCards(names, signal, (step, s) => runCheck(python, dir, step, s, project));
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
  }
}
