import assert from 'node:assert/strict';
import { test } from 'node:test';
import { machineUseMonitor, sampleMachineUse, type MachineUse } from '../packages/worker/src/machine-use.ts';

const signal = () => new AbortController().signal;
function reading(
  sampledAt: number,
  onBattery: boolean | null = true,
  batteryPercent: number | null = 42,
): MachineUse {
  return { sampledAt, onBattery, batteryPercent, idleSeconds: null };
}

function check(value: MachineUse, onBattery: boolean | null, percent: number | null) {
  assert.ok(Number.isSafeInteger(value.sampledAt));
  assert.deepEqual(value, reading(value.sampledAt, onBattery, percent));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('Windows reads only power state through a hidden, bounded system PowerShell command', async () => {
  const value = await sampleMachineUse(signal(), {
    platform: 'win32',
    execute: async (file, args, options) => {
      assert.match(file, /^[a-z]:\\.+\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
      assert.deepEqual(args.slice(0, -1), [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
      ]);
      assert.match(args.at(-1)!, /Windows\.System\.Power\.PowerManager/);
      assert.match(args.at(-1)!, /RemainingChargePercent/);
      assert.equal(options.shell, false);
      assert.equal(options.windowsHide, true);
      assert.equal(options.signal.aborted, false);
      assert.ok(options.timeout > 0 && options.timeout < 5000);
      assert.ok(options.maxBuffer > 0 && options.maxBuffer <= 8192);
      return '\uFEFFDischarging,NotPresent,0\r\n';
    },
  });
  check(value, true, 0);
});

test('Windows distinguishes an absent battery, a draining pack and unknown charge', async () => {
  const sample = (output: string) =>
    sampleMachineUse(signal(), { platform: 'win32', execute: async () => output });
  check(await sample('Idle,Adequate,100'), false, 100);
  check(await sample('Charging,Adequate,78'), false, 78);
  check(await sample('Idle,Inadequate,32'), true, 32);
  check(await sample('Idle,Unknown,18'), null, 18);
  check(await sample('NotPresent,Adequate,100'), null, null);
  check(await sample('Discharging,NotPresent,255'), true, null);
  check(await sample('Charging,Adequate,'), false, null);
  check(await sample('Idle,Adequate,-1'), false, null);
  check(await sample('unrecognized'), null, null);
  check(await sample('Idle,Adequate,87,unexpected'), null, null);
});

function linux(entries: Record<string, string>) {
  return sampleMachineUse(signal(), {
    platform: 'linux',
    list: async () => Object.keys(entries),
    read: async (file) => {
      const name = /^\/sys\/class\/power_supply\/([^/]+)\/uevent$/.exec(file)?.[1];
      if (!name || !(name in entries)) throw Error('Missing supply');
      return entries[name];
    },
  });
}

test('Linux reads system batteries without treating peripherals or absent packs as host power', async () => {
  const ac = 'POWER_SUPPLY_TYPE=Mains\nPOWER_SUPPLY_ONLINE=1\n';
  const battery = 'POWER_SUPPLY_TYPE=Battery\nPOWER_SUPPLY_CAPACITY=63\n';
  const ignored = {
    BAT0: battery + 'POWER_SUPPLY_PRESENT=0\n',
    BAT1: battery + 'POWER_SUPPLY_SCOPE=Device\n',
    mouse: battery + 'POWER_SUPPLY_STATUS=Discharging\n',
  };
  check(await linux({ ...ignored, AC: ac }), null, null);
  check(await linux({ ...ignored, BAT2: battery + 'POWER_SUPPLY_STATUS=Charging\n' }), false, 63);
  check(await linux({ BAT0: battery + 'POWER_SUPPLY_STATUS=Discharging\n' }), true, 63);
  check(await linux({ BAT0: battery + 'POWER_SUPPLY_STATUS=Full\n' }), null, 63);
  check(await linux({ AC: ac, BAT0: battery + 'POWER_SUPPLY_STATUS=Not charging\n' }), false, 63);
  check(await linux({ internal: battery + 'POWER_SUPPLY_SCOPE=System\n' }), null, 63);
  check(await linux({ BAT0: battery, BAT1: battery.replace('63', '35') }), null, null);
  check(await linux({ BAT0: battery.replace('63', '101') + 'POWER_SUPPLY_STATUS=Discharging' }), true, null);
  check(await linux({ BAT0: battery.replace('63', '') }), null, null);
});

test('macOS uses only the internal battery and the current power source from pmset', async () => {
  const sample = (output: string) =>
    sampleMachineUse(signal(), {
      platform: 'darwin',
      execute: async (file, args) => {
        assert.equal(file, '/usr/bin/pmset');
        assert.deepEqual(args, ['-g', 'batt']);
        return output;
      },
    });
  const ac = "Now drawing from 'AC Power'\n";
  const pack = ' -InternalBattery-0 (id=123)\t82%; charging; 0:24 remaining present: true\n';
  check(await sample(ac + pack), false, 82);
  const dc = "Now drawing from 'Battery Power'\n";
  check(await sample(dc + pack.replace('charging', 'discharging')), true, 82);
  check(await sample(ac + pack.replace('true', 'false')), null, null);
  check(await sample(ac + ' -UPS-0\t88%; AC attached'), null, null);
  check(await sample(ac + pack.replace('82%', '-1%')), false, null);
  check(await sample(pack), null, 82);
});

test('missing tools, unsupported platforms and cancellation leave no invented readings', async (t) => {
  let calls = 0;
  const execute = async () => {
    calls++;
    throw Error('Unavailable');
  };
  check(await sampleMachineUse(AbortSignal.abort(), { platform: 'win32', execute }), null, null);
  check(await sampleMachineUse(signal(), { platform: 'freebsd', execute }), null, null);
  assert.equal(calls, 0);
  check(await sampleMachineUse(signal(), { platform: 'win32', execute }), null, null);
  assert.equal(calls, 1);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = sampleMachineUse(signal(), {
    platform: 'linux',
    list: () => new Promise<string[]>(() => {}),
  });
  t.mock.timers.tick(5000);
  check(await pending, null, null);
});

test('monitor polls on demand, joins refreshes, throttles and expires stale samples', async () => {
  let time = 0;
  let calls = 0;
  const monitor = machineUseMonitor(
    signal(),
    async () => {
      calls++;
      return reading(time);
    },
    () => time,
  );
  assert.equal(calls, 0);
  assert.equal(monitor.state(), null);
  const first = monitor.refresh();
  assert.ok(first);
  assert.equal(monitor.refresh(), first);
  assert.equal(monitor.refresh(true), first);
  await first;
  assert.deepEqual(monitor.state(), reading(0));
  time = 29_999;
  assert.equal(monitor.refresh(), undefined);
  assert.equal(calls, 1);
  time++;
  await monitor.refresh();
  assert.equal(calls, 2);
  time += 100;
  await monitor.refresh(true);
  assert.equal(calls, 3);
  const snapshot = monitor.state()!;
  snapshot.idleSeconds = 9;
  time += 74_999;
  assert.deepEqual(monitor.state(), reading(30_100));
  time++;
  assert.equal(monitor.state(), null);
  await monitor.close();
});

test('a stuck probe times out, cannot overwrite a newer result and does not prevent a retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = 1;
  const late = deferred<MachineUse>();
  const probes: AbortSignal[] = [];
  const monitor = machineUseMonitor(
    signal(),
    (cancel) => {
      probes.push(cancel);
      return probes.length === 1 ? late.promise : Promise.resolve(reading(time, false));
    },
    () => time,
  );
  const pending = monitor.refresh();
  assert.equal(probes[0].aborted, false);
  t.mock.timers.tick(5000);
  await pending;
  assert.equal(probes[0].aborted, true);
  assert.equal(monitor.state(), null);
  assert.equal(monitor.refresh(), undefined);
  time = 30_001;
  await monitor.refresh();
  late.resolve(reading(time));
  await late.promise;
  assert.deepEqual(monitor.state(), reading(time, false));
  await monitor.close();
});

test('a delayed timer cannot admit a late reply, and failed samples always settle', async () => {
  let time = 1;
  let calls = 0;
  const monitor = machineUseMonitor(
    signal(),
    () => {
      calls++;
      if (calls === 1) throw Error('Synchronous failure');
      if (calls === 2) return Promise.reject(Error('Rejected'));
      time += 5001;
      return Promise.resolve(reading(time));
    },
    () => time,
  );
  await monitor.refresh();
  await monitor.refresh(true);
  await monitor.refresh(true);
  assert.equal(calls, 3);
  assert.equal(monitor.state(), null);
  await monitor.close();
});

test('close and parent abort both release waiters even if the sampler ignores cancellation', async () => {
  for (const parentAbort of [false, true]) {
    const parent = new AbortController();
    const late = deferred<MachineUse>();
    const monitor = machineUseMonitor(parent.signal, () => late.promise);
    const pending = monitor.refresh();
    if (parentAbort) parent.abort();
    else await monitor.close();
    await pending;
    late.resolve(reading(Date.now()));
    await late.promise;
    assert.equal(monitor.state(), null);
    assert.equal(monitor.refresh(true), undefined);
    await monitor.close();
  }
});
