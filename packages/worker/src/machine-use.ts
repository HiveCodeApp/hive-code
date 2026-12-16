import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { win32 } from 'node:path';
import { promisify } from 'node:util';

export type MachineUse = {
  onBattery: boolean | null;
  batteryPercent: number | null;
  idleSeconds: number | null;
  sampledAt: number;
};

type Power = Pick<MachineUse, 'onBattery' | 'batteryPercent'>;
const unknown: Power = { onBattery: null, batteryPercent: null };
const deadlineMs = 5000;
const run = promisify(execFile);
const limits = {
  encoding: 'utf8',
  windowsHide: true,
  shell: false,
  timeout: 4000,
  killSignal: 'SIGKILL',
  maxBuffer: 8192,
} as const;
type Sources = {
  platform?: NodeJS.Platform;
  execute?: (
    file: string,
    args: string[],
    options: typeof limits & { signal: AbortSignal },
  ) => Promise<string>;
  list?: (directory: string) => Promise<string[]>;
  read?: (file: string, signal: AbortSignal) => Promise<string>;
};

// A driver or an injected sampler can ignore cancellation. Stop waiting for it anyway.
async function bounded<T>(parent: AbortSignal, read: (signal: AbortSignal) => Promise<T>, now = Date.now) {
  if (parent.aborted) return null;
  const stop = new AbortController();
  const signal = AbortSignal.any([parent, stop.signal]);
  const until = now() + deadlineMs;
  const timer = setTimeout(() => stop.abort(), deadlineMs);
  const cancelled = new Promise<null>((resolve) =>
    signal.addEventListener('abort', () => resolve(null), { once: true }),
  );
  try {
    const value = await Promise.race([cancelled, read(signal)]);
    return signal.aborted || now() >= until ? null : value;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

function percent(text?: string) {
  return text && /^\d{1,3}$/.test(text) && Number(text) <= 100 ? Number(text) : null;
}

// Windows PowerManager reports total charge across batteries, including on multi-pack laptops.
const query = [
  "$ErrorActionPreference='Stop'",
  '$pm=[Windows.System.Power.PowerManager,Windows.System.Power,ContentType=WindowsRuntime]',
  "($pm::BatteryStatus,$pm::PowerSupplyStatus,$pm::RemainingChargePercent) -join ','",
].join('\n');

function windowsPower(output: string): Power {
  const [status, supply, level, extra] = output.trim().split(',');
  if (extra !== undefined || !['Discharging', 'Charging', 'Idle'].includes(status)) return unknown;
  // An inadequate adapter can still drain the battery.
  const draining = status === 'Discharging' || supply === 'Inadequate' || supply === 'NotPresent';
  return {
    onBattery: draining ? true : supply === 'Adequate' ? false : null,
    batteryPercent: percent(level),
  };
}

function macPower(output: string): Power {
  const line = /^[ \t]*-InternalBattery-\d+\b[^\r\n]*/m.exec(output)?.[0];
  if (!line || /present:\s*false/i.test(line)) return unknown;
  const source = /^Now drawing from '(AC|Battery) Power'/m.exec(output)?.[1];
  return {
    onBattery: source ? source === 'Battery' : null,
    batteryPercent: percent(/\s(\d{1,3})%;/.exec(line)?.[1]),
  };
}

async function linuxPower(signal: AbortSignal, sources: Sources): Promise<Power> {
  const root = '/sys/class/power_supply';
  const names = await (sources.list ?? readdir)(root);
  const read: Sources['read'] =
    sources.read ?? ((file, signal) => readFile(file, { encoding: 'utf8', signal }));
  const levels: (number | null)[] = [];
  let charging = false;
  let discharging = false;
  let online = false;
  for (const name of names.slice(0, 32)) {
    if (signal.aborted) return unknown;
    if (!/^[\w-][\w.:-]*$/.test(name)) continue;
    // A sysfs uevent is a single kernel page. Read each supply once, skipping peripheral batteries.
    const text = await read(`${root}/${name}/uevent`, signal).catch(() => '');
    const field = (key: string) => new RegExp('^POWER_SUPPLY_' + key + '=(.*)$', 'm').exec(text)?.[1];
    if (field('SCOPE') === 'Device' || field('PRESENT') === '0') continue;
    const type = field('TYPE');
    if (type === 'Battery') {
      if (field('SCOPE') !== 'System' && !/^(BAT\d*|battery|CMB\d+|macsmc-battery)$/i.test(name)) continue;
      levels.push(percent(field('CAPACITY')));
      charging ||= field('STATUS') === 'Charging';
      discharging ||= field('STATUS') === 'Discharging';
    } else if (type && /^(Mains|USB.*|Wireless)$/.test(type) && field('ONLINE') === '1') online = true;
  }
  if (!levels.length) return unknown;
  return {
    onBattery: discharging ? true : charging || online ? false : null,
    // Different pack sizes make averaging percentages misleading.
    batteryPercent: levels.every((level) => level === levels[0]) ? levels[0] : null,
  };
}

/** One power reading. The desktop supplies the current idle time separately, at the point of use. */
export async function sampleMachineUse(signal: AbortSignal, sources: Sources = {}): Promise<MachineUse> {
  const power = await bounded(signal, async (cancel) => {
    const platform = sources.platform ?? process.platform;
    if (platform === 'linux') return linuxPower(cancel, sources);
    const execute: Sources['execute'] =
      sources.execute ?? (async (file, args, options) => (await run(file, args, options)).stdout);
    const options = { ...limits, signal: cancel };
    if (platform === 'win32') {
      const root = process.env.SystemRoot || 'C:\\Windows';
      if (!/^[a-z]:\\/i.test(root)) return unknown;
      const file = win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', query];
      return windowsPower(await execute(file, args, options));
    }
    if (platform === 'darwin') return macPower(await execute('/usr/bin/pmset', ['-g', 'batt'], options));
    return unknown;
  });
  return { ...(power ?? unknown), idleSeconds: null, sampledAt: Date.now() };
}

export function machineUseMonitor(signal: AbortSignal, sample = sampleMachineUse, now = Date.now) {
  const stop = new AbortController();
  const lifetime = AbortSignal.any([signal, stop.signal]);
  let last: MachineUse | null = null;
  let started: number | undefined;
  let pending: Promise<void> | undefined;

  return {
    refresh(force = false) {
      if (lifetime.aborted) return;
      if (pending) return pending;
      const time = now();
      if (!force && started !== undefined && time >= started && time - started < 30_000) return;
      started = time;
      return (pending = bounded(lifetime, sample, now)
        .then((reading) => {
          if (reading && !lifetime.aborted) last = reading;
        })
        .finally(() => {
          pending = undefined;
        }));
    },
    state(): MachineUse | null {
      if (lifetime.aborted || !last) return null;
      const age = now() - last.sampledAt;
      return age >= 0 && age < 75_000 ? { ...last } : null;
    },
    async close() {
      stop.abort();
      last = null;
      await pending;
    },
  };
}
