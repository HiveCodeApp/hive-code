import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';

export interface Inventory {
  os: string;
  arch: string;
  cpu: string;
  physicalCores: number | null;
  logicalCores: number;
  memoryBytes: number;
  gpus: { name: string; vramBytes: number | null; driver: string | null }[];
  graphicsStatus: 'detected' | 'none' | 'unknown';
  battery: { percent: number | null; pluggedIn: boolean | null } | null;
  warnings: string[];
}
const run = promisify(execFile);
const limits = { timeout: 7500, maxBuffer: 256 * 1024, windowsHide: true, encoding: 'utf8' } as const;
const schema = z.object({
  caption: z.string().nullish(),
  cpu: z.string().nullish(),
  cores: z.number().int().positive().nullish(),
  adapters: z.array(z.object({ name: z.string(), driver: z.string().nullish() })).nullish(),
  battery: z.object({ level: z.number().nullish(), status: z.number().nullish() }).nullish(),
});
// Win32_VideoController.AdapterRAM cannot reliably report modern VRAM sizes.
const query = [
  "$ProgressPreference='SilentlyContinue'",
  '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)',
  '$os=Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue',
  '$processors=@(Get-CimInstance -ClassName Win32_Processor -ErrorAction SilentlyContinue)',
  '$adapters=$null',
  "try { $adapters=@(Get-CimInstance -ClassName Win32_VideoController -ErrorAction Stop | Where-Object { $_.Name -and $_.Name -notmatch '^Microsoft (Basic|Remote|Virtual)' } | ForEach-Object { @{name=$_.Name;driver=$_.DriverVersion} }) } catch {}",
  '$b=Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1',
  '$power=$null',
  'if ($b) { $power=@{level=$b.EstimatedChargeRemaining;status=$b.BatteryStatus} }',
  "@{caption=$os.Caption;cpu=($processors.Name -join ' / ');cores=($processors | Measure-Object -Property NumberOfCores -Sum).Sum;adapters=$adapters;battery=$power} | ConvertTo-Json -Depth 5 -Compress",
].join('\n');
export function basicInventory(): Inventory {
  const cpus = os.cpus();
  return {
    os: os.type() + ' ' + os.release(),
    arch: os.arch(),
    cpu: cpus[0]?.model.trim() || 'Unknown processor',
    physicalCores: null,
    logicalCores: cpus.length || os.availableParallelism(),
    memoryBytes: os.totalmem(),
    gpus: [],
    graphicsStatus: 'unknown',
    battery: null,
    warnings: [],
  };
}
export function decodeWindows(raw: string): Inventory {
  const info = basicInventory();
  const data = schema.parse(JSON.parse(raw.replace(/^\uFEFF/, '').trim()));
  info.os = data.caption?.trim() || info.os;
  info.cpu = data.cpu?.trim() || info.cpu;
  info.physicalCores = data.cores ?? null;
  if (data.adapters) {
    info.gpus = data.adapters.map((g) => ({
      name: g.name.trim(),
      driver: g.driver ?? null,
      vramBytes: null,
    }));
    info.graphicsStatus = info.gpus.length ? 'detected' : 'none';
  } else info.warnings.push('Windows could not enumerate video adapters.');
  if (data.battery) {
    const { level, status } = data.battery;
    info.battery = {
      percent: level != null && level >= 0 && level <= 100 ? level : null,
      pluggedIn: status === 1 ? false : [2, 6, 7, 8, 9].includes(status ?? 0) ? true : null,
    };
  }
  return info;
}
// lspci prints four domain digits, nvidia-smi prints eight, and domain zero can be omitted.
function pciAddress(value = '') {
  const match = /^(?:([a-f\d]{1,8}):)?([a-f\d]{2}:[a-f\d]{2}\.[0-7])$/i.exec(value.trim());
  return match ? `${parseInt(match[1] ?? '0', 16)}:${match[2].toLowerCase()}` : null;
}
export function addNvidia(info: Inventory, output: string, addresses: (string | null)[] = []) {
  const rows = output.split(/\r?\n/).flatMap((line) => {
    const match = /^(.+?),\s*(\d+),\s*([\d.]+)(?:,\s*([^,]*))?$/.exec(line.trim());
    if (!match) return [];
    const name = match[1].trim();
    const gpu = { name, vramBytes: Number(match[2]) * 1048576 || null, driver: match[3] };
    const address = pciAddress(match[4]);
    return [{ gpu, address, index: address ? addresses.indexOf(address) : -1 }];
  });
  // Reserve exact matches first, even when an earlier same-model row lacks an address.
  const used = new Set(rows.map(({ index }) => index));
  for (const { gpu, address, index } of rows) {
    const i =
      index >= 0
        ? index
        : info.gpus.findIndex(
            (item, n) =>
              !used.has(n) &&
              !(address && addresses[n]) &&
              item.name.toLowerCase() === gpu.name.toLowerCase(),
          );
    if (i < 0) {
      used.add(info.gpus.length);
      info.gpus.push(gpu);
    } else {
      info.gpus[i] = gpu;
      used.add(i);
    }
    info.graphicsStatus = 'detected';
  }
}
// A virtual console adapter cannot provide hardware encoding by itself.
function pciAdapters(output: string) {
  return output
    .split('\n')
    .filter((row) => !/(?:1234:1111|QEMU (?:Standard|Virtual) VGA)/i.test(row))
    .flatMap((row) => {
      const match =
        /(?:VGA compatible controller|3D controller|Display controller)(?: \[[a-f0-9]{4}\])?: (.+)/i.exec(
          row,
        );
      if (!match) return [];
      const name = match[1].replace(/ \[[a-f0-9]{4}:[a-f0-9]{4}\]/gi, '');
      return [{ name, address: pciAddress(row.trim().split(/\s+/, 1)[0]) }];
    });
}
export function pciGraphics(output: string) {
  return pciAdapters(output).map(({ name }) => name);
}
export function addLinuxGraphics(info: Inventory, pci: string | undefined, nvidia: string) {
  const adapters = pciAdapters(pci ?? '');
  if (pci !== undefined) {
    info.gpus = adapters.map(({ name }) => ({ name, driver: null, vramBytes: null }));
    info.graphicsStatus = info.gpus.length ? 'detected' : 'none';
  }
  // PCI addresses are local join keys only. Keep them out of inventory reports.
  addNvidia(
    info,
    nvidia,
    adapters.map(({ address }) => address),
  );
}
export function appleAdapters(json: string): Inventory['gpus'] {
  const data = z
    .object({
      SPDisplaysDataType: z.array(z.object({ sppci_model: z.string().trim().min(1).max(128) })).max(16),
    })
    .parse(JSON.parse(json));
  // Unified memory is not a dedicated VRAM measurement.
  return data.SPDisplaysDataType.map(({ sppci_model: name }) => ({ name, driver: null, vramBytes: null }));
}

export async function inventory(): Promise<Inventory> {
  let info = basicInventory();
  let pci: string | undefined;
  if (process.platform === 'win32') {
    try {
      const powershell = join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      const result = await run(
        powershell,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', query],
        limits,
      );
      info = decodeWindows(result.stdout);
    } catch {
      info.warnings.push('Windows inventory was unavailable. Showing basic operating system metrics.');
    }
  } else if (process.platform === 'darwin') {
    try {
      const { stdout } = await run('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json'], limits);
      info.gpus = appleAdapters(stdout);
      info.graphicsStatus = info.gpus.length ? 'detected' : 'none';
    } catch {
      info.warnings.push('Graphics inventory unavailable.');
    }
  } else if (process.platform === 'linux') {
    const cpu = await readFile('/proc/cpuinfo', 'utf8').catch(() => '');
    const physical = new Set<string>();
    for (const block of cpu.split(/\n\n/)) {
      const socket = /^physical id\s*:\s*(\d+)/m.exec(block)?.[1];
      const core = /^core id\s*:\s*(\d+)/m.exec(block)?.[1];
      if (core && socket) physical.add(socket + '/' + core);
    }
    info.physicalCores = physical.size || null;
    const dist = await readFile('/etc/os-release', 'utf8').catch(() => '');
    info.os = /^PRETTY_NAME="?([^"\n]+)/m.exec(dist)?.[1] || info.os;
    try {
      pci = (await run('lspci', ['-Dnn'], limits)).stdout;
    } catch {
      /* lspci is optional */
    }
  }
  if (process.platform === 'linux' || process.platform === 'win32') {
    const cmd =
      process.platform === 'win32'
        ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe')
        : 'nvidia-smi';
    const fields = 'name,memory.total,driver_version' + (process.platform === 'linux' ? ',pci.bus_id' : '');
    const args = [`--query-gpu=${fields}`, '--format=csv,noheader,nounits'];
    let nvidia = '';
    try {
      nvidia = (await run(cmd, args, limits)).stdout;
    } catch {
      /* optional evidence, keep adapter names even without dedicated memory measurements */
    }
    if (process.platform === 'linux') addLinuxGraphics(info, pci, nvidia);
    else addNvidia(info, nvidia);
  }
  return info;
}
