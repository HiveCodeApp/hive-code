import { checkCollapse } from './check-collapse.ts';
import { chooseOption } from './dropdown.ts';
// Real owner UI, settings persistence and pairing over loopback. No installed
// interpreter, provider, physical accelerator or network broadcast is used.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { openDeviceLink } from '../apps/server/src/device-link.ts';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-controls-'));
const shots = process.env.HIVE_M5_SHOTS;
const GiB = 1024 ** 3;
const gpu = { name: 'NVIDIA GeForce RTX 4090', driver: null, vramBytes: 24 * GiB };
let server: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
let link: ReturnType<typeof openDeviceLink> | undefined;
try {
  const accountRoot = join(root, 'data'),
    cwd = join(root, 'project'),
    worker = join(root, 'worker');
  for (const folder of [accountRoot, cwd, worker, join(cwd, '.venv')]) mkdirSync(folder, { mode: 0o700 });
  let packets = 0;
  let probes = 0;
  const stamp = 'a'.repeat(64);
  const app = await serve({
    db: ':memory:',
    cwd,
    accountRoot,
    port: 0,
    limit: 2,
    available: ['demo'],
    webRoot: process.env.HIVE_TEST_WEB_ROOT,
    sampleHost: () => syntheticSample(),
    discover: async () => ({
      os: 'Windows',
      arch: 'x64',
      cpu: 'Fixture',
      physicalCores: 4,
      logicalCores: 8,
      memoryBytes: 32 * GiB,
      gpus: [gpu],
      graphicsStatus: 'detected',
      battery: null,
      warnings: [],
    }),
    sampleGpu: async () => [
      { name: gpu.name, totalBytes: gpu.vramBytes, freeBytes: 20 * GiB, utilization: 0.15 },
    ],
    desktopUse: () => ({ onBattery: false, idleSeconds: 40 }),
    sampleUse: async () => ({
      sampledAt: Date.now(),
      onBattery: false,
      batteryPercent: 82,
      idleSeconds: null,
    }),
    projectStampRuntime: () => stamp,
    checkProjectRuntime: async (_cwd, _cards, signal) => {
      probes++;
      if (probes === 2)
        await new Promise<void>((end) => signal.addEventListener('abort', () => end(), { once: true }));
      return { stamp, evidence: { checkedAt: Date.now(), cards: [{ backend: 'cuda', torch: true }] } };
    },
    wakeOptions: {
      interfaces: () => ({ fake: [{ address: '192.168.1.2', family: 'IPv4', internal: false }] }),
      createSocket: () => ({
        on() {},
        bind(_port, _address, done) {
          done();
        },
        setBroadcast() {},
        send(packet, port, _address, done) {
          assert.equal(packet.length, 102);
          assert.equal(port, 9);
          packets++;
          done(null);
        },
        close() {},
      }),
    },
  });
  server = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1300, height: 896 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(14000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.context().addCookies([{ name: 'hive', url: app.origin, value: app.createSession() }]);
  const state = async (): Promise<Snapshot> => (await page.request.get(app.origin + '/api/state')).json();
  const pair = async (data: unknown) => {
    const response = await page.request.post(app.origin + '/api/pairing', {
      data,
      headers: { origin: app.origin },
    });
    assert.equal(response.status(), 200);
    return response.json();
  };
  link = openDeviceLink(worker);
  const invitation = await pair({ kind: 'invite' });
  const reply = link.request({ kind: 'join', code: invitation.code, name: 'Studio PC' });
  const id = (await pair({ kind: 'submit', code: reply.code })).devices[0].id;
  await pair({ kind: 'approve', id });
  assert.equal((await state()).machines[0].name, 'Studio PC');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const screen = async (name: string) => {
    if (shots) await page.screenshot({ path: join(shots, name + '.png') });
  };
  const openSettings = async () => {
    await button('Settings').click();
    await button('Machines').click();
  };
  await page.goto(app.origin);
  await button('Try the local demo').click();
  await openSettings();
  const limits = page.getByRole('form', { name: 'Machine limits' });
  const load = limits.getByRole('spinbutton', { name: 'GPU load limit' });
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  await search.fill('limits battery');
  await load.waitFor();
  assert.equal(await load.inputValue(), '90');
  await load.fill('72');
  await limits.getByRole('spinbutton', { name: 'Minimum free GPU memory' }).fill('2048');
  await limits.getByRole('spinbutton', { name: 'Battery floor' }).fill('30');
  await limits.getByRole('spinbutton', { name: 'Worker idle time' }).fill('2');
  const faster = limits.getByRole('group', { name: 'Prefer faster workers' });
  await faster.getByRole('button', { name: 'Off' }).click();
  await button('Save limits').click();
  await limits.getByText('Limits saved', { exact: true }).last().waitFor();
  assert.deepEqual((await state()).hardware?.control?.limits, {
    maxGpuPercent: 72,
    minGpuFreeMiB: 2048,
    batteryFloor: 30,
    workerIdleMinutes: 2,
    preferFaster: false,
  });
  await limits.getByText('Waiting for idle time', { exact: true }).last().waitFor();
  await screen('limits');
  await button('Use defaults').click();
  await button('Save limits').click();
  await faster.getByRole('button', { name: 'On', pressed: true }).waitFor();
  assert.equal((await state()).hardware?.control?.limits.preferFaster, true);
  await search.fill('project venv');
  await button('Check project PyTorch').click();
  assert.equal(probes, 0);
  const trust = button('Trust and run check');
  const panel = page.locator('.native-check .team-collapse').filter({ has: trust });
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  await screen('project-open');
  await button('Cancel').click();
  assert.equal(probes, 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const project = page.locator('.native-check').filter({ hasText: 'Project PyTorch' });
  const details = project.locator('.team-collapse');
  await checkCollapse(button('Check project PyTorch'), details, true, () => screen('project-mid'));
  await checkCollapse(project.getByRole('button', { name: 'Cancel', exact: true }), details, false);
  await project.locator('.setting-line button').evaluate(async (el) => {
    for (let i = 0; i < 5; i++) {
      (el as HTMLButtonElement).click();
      await new Promise(requestAnimationFrame);
    }
  });
  await trust.click();
  await project.getByText('Project PyTorch passed', { exact: true }).last().waitFor();
  assert.equal(probes, 1);
  await button('Check project PyTorch').click();
  await trust.click();
  await button('Cancel project check').click();
  await project
    .getByText(/GPU check stopped/)
    .last()
    .waitFor();
  assert.equal(probes, 2);
  await search.fill('wake');
  const address = page.getByLabel('MAC address for Studio PC');
  await button('Set up wake for Studio PC').click();
  await address.fill('02:11:22:33:44:55');
  await screen('wake-open');
  await button('Save address').click();
  await button('Wake Studio PC').waitFor();
  assert.equal(packets, 0);
  const snapshot = await state();
  assert.deepEqual(snapshot.wakeConfigured, [id]);
  assert.ok(!JSON.stringify(snapshot).includes('021122334455'));
  await button('Wake Studio PC').click();
  await page
    .getByText(/Wake packet sent/)
    .last()
    .waitFor();
  assert.equal(packets, 1);
  await button('Edit wake settings for Studio PC').click();
  assert.equal(await address.inputValue(), '');
  await button('Forget address').click();
  await button('Set up wake for Studio PC').waitFor();
  assert.deepEqual((await state()).wakeConfigured, []);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [term, name] of [
    ['limits battery', 'limits-small'],
    ['project venv', 'project-small'],
    ['wake', 'wake-small'],
  ]) {
    await search.fill(term);
    if (name === 'project-small') await button('Check project PyTorch').click();
    if (name === 'wake-small') await button('Set up wake for Studio PC').click();
    await screen(name);
    assert.ok(
      await page.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      name,
    );
  }
  await page.setViewportSize({ width: 1300, height: 896 });
  await button('Close settings').click();
  // Two identically named computers, then a revocation from another owner
  // window. The surviving computer must not silently receive the offer.
  const folder = join(root, 'sync');
  const other = join(root, 'other');
  for (const dir of [folder, other]) mkdirSync(dir, { mode: 0o700 });
  const extra = openDeviceLink(other);
  try {
    await pair({ kind: 'sync', folder });
    const next = await pair({ kind: 'invite' });
    const request = extra.request({ kind: 'join', code: next.code, name: 'Studio PC' });
    await pair({ kind: 'submit', code: request.code });
    await pair({ kind: 'approve', id: extra.deviceId });
    const targets = (await state()).machines;
    const label = targets.find((m) => m.id === extra.deviceId)!.name;
    assert.match(label, /^[\da-f]{4}-[\da-f]{4} · Studio PC$/);
    await openSettings();
    await page.getByRole('dialog', { name: 'Settings' }).getByText('This computer', { exact: true }).click();
    await page.getByText('Paired tasks', { exact: true }).click();
    const picker = page.getByLabel('Accept from', { exact: true });
    await chooseOption(picker, extra.deviceId);
    assert.ok((await picker.innerText()).includes(label));
    assert.ok(await button('Allow one task').isEnabled());
    await pair({ kind: 'revoke', id: extra.deviceId });
    await picker.getByText('Choose a computer', { exact: true }).waitFor();
    assert.ok(await button('Allow one task').isDisabled());
    await chooseOption(picker, id);
    assert.ok(await button('Allow one task').isEnabled());
    await button('Close machine panel').click();
    if (await button('Close settings').isVisible()) await button('Close settings').click();
  } finally {
    extra.close();
  }
  // Inject only the display's historical observations. Delivery and admission
  // have separate two-engine coverage in task-placement-service.test.ts.
  const deviceId = 'A'.repeat(43);
  let routeState: 'available' | 'busy' | 'uncertain' = 'available';
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const view = await response.json();
    const now = view.render.now;
    const job = 'demo:build:cpu:any:plain';
    view.handoff = {
      deviceId,
      state:
        routeState === 'busy'
          ? { role: 'worker', run: 'offer', phase: 'waiting', peer: id, message: 'Waiting for the sender' }
          : null,
      ...(routeState === 'uncertain' && { uncertain: [{ worker: id, transfer: 'prior', createdAt: now }] }),
      placement: {
        allowed: [id],
        costs: { [id]: { samples: 5, overheadMs: 900, successRate: 1 } },
        durations: {
          local: { [job]: { samples: 4, lowMs: 61000, medianMs: 65000, highMs: 71000 } },
          [id]: { [job]: { samples: 4, lowMs: 12000, medianMs: 15800, highMs: 19000 } },
        },
      },
    };
    Object.assign(view.machines[0], {
      lastReportAt: now,
      capabilities: {
        os: 'Windows',
        arch: 'x64',
        logicalCores: 12,
        memoryBytes: 32 * GiB,
        gpus: [],
        encoders: [],
      },
      activity: {
        agents: 0,
        cpuPercent: 15,
        memoryAvailable: 16 * GiB,
        diskAvailable: 300 * GiB,
        diskTotal: 512 * GiB,
        onBattery: false,
        taskGrant: {
          forDevice: deviceId,
          measuredRouting: true,
          provider: 'demo',
          code: 'abcdef123456',
          expiresAt: now + 60000,
        },
      },
    });
    await route.fulfill({ response, json: view });
  });
  await page.reload();
  const draft = page.getByLabel('Message', { exact: true });
  await button('Try the local demo').or(draft).first().waitFor();
  if (await button('Try the local demo').isVisible()) await button('Try the local demo').click();
  await draft.fill('Build the app');
  await button('Keep here').waitFor();
  await page
    .getByText(/Faster on CPU/)
    .last()
    .waitFor();
  await screen('route');
  await button('Task hardware · CPU').click();
  const dialog = page.getByRole('dialog', { name: 'Task hardware' });
  await dialog
    .getByText(/consistently finished/)
    .last()
    .waitFor();
  await dialog
    .getByText(/15.8 s median/)
    .last()
    .waitFor();
  await screen('route-details');
  await dialog.getByText(/Share the prompt, Git revision and hardware choice/).waitFor();
  const sendTo = button('Send to Studio PC');
  await sendTo.waitFor();
  routeState = 'busy';
  await dialog
    .getByText(/until the current handoff finishes/)
    .last()
    .waitFor();
  assert.ok(await sendTo.isHidden());
  routeState = 'uncertain';
  await dialog.getByText(/Review the previous task/).waitFor();
  assert.ok(await sendTo.isHidden());
  routeState = 'available';
  await sendTo.waitFor();
  await button('Close task hardware').click();
  await button('Keep here').click();
  assert.ok(await button('Keep here').isHidden());
  assert.equal(await draft.inputValue(), 'Build the app');
  assert.deepEqual(errors, []);
  console.log(
    'Machine settings passed · consent, motion, limits, simulated wake, revocation, busy and uncertain workers, faster placement and keep here',
  );
} finally {
  await browser?.close();
  await server?.close();
  link?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
