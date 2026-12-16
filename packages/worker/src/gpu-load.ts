import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MIB = 1024 * 1024;
const MAX_GPUS = 16;
const MAX_NAME = 96;
const MAX_TOTAL_MIB = 4 * 1024 * 1024; // 4 TiB: far above any real card, keeps bytes exact
const ARGS = ['--query-gpu=name,memory.free,memory.total,utilization.gpu', '--format=csv,noheader,nounits'];

/** utilization is a fraction from 0 to 1. Cards sharing a model name stay separate entries. */
export type GpuLoad = { name: string; freeBytes: number; totalBytes: number; utilization: number };

async function nvidiaSmi(args: string[], signal: AbortSignal) {
  const binary =
    process.platform === 'win32'
      ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe')
      : 'nvidia-smi';
  const { stdout } = await run(binary, args, {
    encoding: 'utf8',
    windowsHide: true,
    signal,
    timeout: 3000,
    killSignal: 'SIGKILL',
    maxBuffer: 16 * 1024,
  });
  return stdout;
}

const whole = (text: string, max: number) =>
  /^\d{1,9}$/.test(text) && Number(text) <= max ? Number(text) : undefined;

/**
 * Parse `nvidia-smi --query-gpu=name,memory.free,memory.total,utilization.gpu --format=csv,noheader,nounits`.
 * A row with an unknown ([N/A], [Not Supported]) or out-of-range value is dropped, never guessed.
 */
export function parseGpuLoad(output: unknown): GpuLoad[] {
  if (typeof output !== 'string') return [];
  const loads: GpuLoad[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (loads.length === MAX_GPUS) break;
    const fields = line.split(',').map((field) => field.trim());
    if (fields.length < 4) continue;
    const [free, total, used] = fields.slice(-3);
    // The name is free text from the driver; the three numbers are always last.
    const name = fields.slice(0, -3).join(', ');
    const totalMib = whole(total, MAX_TOTAL_MIB);
    const freeMib = whole(free, MAX_TOTAL_MIB);
    const percent = whole(used, 100);
    if (!name || name.length > MAX_NAME || /[^\x20-\x7e]/.test(name) || name.startsWith('[')) continue;
    if (!totalMib || freeMib === undefined || freeMib > totalMib || percent === undefined) continue;
    loads.push({ name, freeBytes: freeMib * MIB, totalBytes: totalMib * MIB, utilization: percent / 100 });
  }
  return loads;
}

/** One bounded NVIDIA sample. Empty when the tool is absent, fails, times out, is cancelled or reports nothing usable. */
export async function sampleGpuLoad(signal: AbortSignal, execute = nvidiaSmi): Promise<GpuLoad[]> {
  if (signal.aborted || (process.platform !== 'linux' && process.platform !== 'win32')) return [];
  try {
    const output = await execute([...ARGS], signal);
    return signal.aborted ? [] : parseGpuLoad(output);
  } catch {
    return [];
  }
}
