import { chooseOption } from './dropdown.ts';
// Run explicitly on a machine with FFmpeg. No existing project or subscription is opened.
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Page, type Browser } from 'playwright';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDeviceLink } from '../apps/server/src/device-link.ts';
import { serve } from '../apps/server/src/server.ts';
import type { BatchState, TrialState } from '../packages/contracts/src/render-trial.ts';
import { verifyClip } from '../packages/worker/src/render-video.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-real-clip-')));
function dir(name: string) {
  const d = join(root, name);
  mkdirSync(d);
  return d;
}
const first = dir('sender'),
  second = dir('worker'),
  mail = dir('sync');
const services: Awaited<ReturnType<typeof serve>>[] = [];
const errors: string[] = [];
let browser: Browser | undefined;
async function open(home: string, width: number) {
  const service = await serve({
    accountRoot: home,
    cwd: dir('project-' + width),
    port: 0,
    limit: 1,
    db: ':memory:',
    available: ['demo'],
  });
  services.push(service);
  const page = await browser!.newPage({ viewport: { width, height: 850 }, reducedMotion: 'reduce' });
  page.on('pageerror', (e) => errors.push(e.name));
  page.setDefaultTimeout(12000);
  await page.context().addCookies([{ name: 'hive', value: service.createSession(), url: service.origin }]);
  await page.goto(service.origin);
  await page.getByRole('button', { name: 'Try the local demo' }).click();
  if (width < 800) await page.getByRole('button', { name: 'Threads', exact: true }).click();
  await page.locator('.machine').click();
  await page.getByRole('button', { name: 'Video trial' }).click();
  return page;
}
async function state(p: Page): Promise<TrialState | null> {
  return p.evaluate(async () => (await (await fetch('/api/state')).json()).trial);
}
async function phase(p: Page, wanted: string) {
  const until = Date.now() + 110000;
  let trial = await state(p);
  while (trial?.phase !== wanted && trial?.phase !== 'stopped' && Date.now() < until) {
    await delay(200);
    trial = await state(p);
  }
  assert.ok(trial);
  assert.equal(trial.phase, wanted, trial.message);
  return trial;
}
async function capture(p: Page, name: string) {
  const panel = p.locator('dialog');
  await p.evaluate(() => document.fonts.ready);
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await panel.screenshot({ path: join(tmpdir(), 'hive-trial-' + name + '.png'), animations: 'disabled' });
}
try {
  const a = openDeviceLink(first),
    b = openDeviceLink(second);
  try {
    for (const [host, client, name] of [
      [a, b, 'Studio PC'],
      [b, a, 'Desk'],
    ] as const) {
      const joined = client.request({ kind: 'join', code: host.request({ kind: 'invite' }).code, name });
      host.request({ kind: 'submit', code: joined.code });
      host.request({ kind: 'approve', id: client.deviceId });
    }
  } finally {
    a.close();
    b.close();
  }
  for (const home of [first, second]) writeFileSync(join(home, 'device-sync.json'), JSON.stringify(mail));
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const sender = await open(first, 1120),
    worker = await open(second, 390);
  await worker.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  const begin = sender.getByRole('button', { name: 'Measure locally and create code' });
  await begin.waitFor();
  await capture(sender, 'start');
  const source = join(root, 'generated.mp4');
  for (const index of [0, 1]) {
    if (index) await sender.getByLabel('Choose MP4').setInputFiles(source);
    await begin.click();
    const started = await phase(sender, 'waiting');
    if (index)
      assert.equal(started.inputHash, createHash('sha256').update(readFileSync(source)).digest('hex'));
    await worker.getByRole('button', { name: 'Receive clip' }).click();
    if (!index) await capture(worker, 'worker');
    await worker.getByLabel('Video trial code').fill(started.code!);
    await worker.getByRole('button', { name: 'Accept one trial' }).click();
    const trial = await phase(sender, 'done');
    await phase(worker, 'done');
    assert.ok(trial.local && trial.remote);
    assert.equal(trial.remote.frames, 90);
    assert.ok(trial.maxFrameDifference !== undefined && trial.maxFrameDifference <= 12);
    assert.equal(trial.local.frames, 90);
    const result = sender.getByRole('link', { name: 'Save remote video' });
    await result.waitFor();
    const url = services[0].origin + (await result.getAttribute('href'));
    assert.equal((await fetch(url)).status, 401);
    const download = sender.waitForEvent('download');
    await result.click();
    await (await download).saveAs(source);
    const file = readFileSync(source);
    assert.equal(createHash('sha256').update(file).digest('hex'), trial.remote.sha256);
    await verifyClip(new AbortController().signal, file, 90);
    assert.ok(!readdirSync(mail).some((name) => /-(out|back)-(0[2-9]|[1-5]\d)\.packet$/.test(name)));
    console.log(
      JSON.stringify({
        input: trial.inputBytes,
        output: trial.remote.bytes,
        wire: trial.wireBytes,
        localMs: trial.local.wallMs,
        remoteMs: trial.remote.wallMs,
        encodeMs: trial.remote.encodeMs,
        verifyMs: trial.checkMs,
        frames: trial.remote.frames,
      }),
    );
    await capture(sender, 'done');
    await sender.getByRole('button', { name: 'Clear trial' }).click();
    await worker.getByRole('button', { name: 'Clear trial' }).click();
    await begin.waitFor();
    assert.equal((await sender.request.get(url)).status(), 404);
  }
  // Two independent inputs share one batch grant. Exercise both transfer slots,
  // check an authenticated download, then clear the queue and reject the old link.
  const batchState = async (p: Page): Promise<BatchState> =>
    p.evaluate(async () => (await (await fetch('/api/state')).json()).batch);
  const queue = async () => {
    await sender.getByRole('button', { name: 'Batch', exact: true }).click();
    const data = readFileSync(source);
    await sender
      .getByLabel('Choose clips')
      .setInputFiles(
        ['first', 'second'].map((name) => ({ name: name + '.mp4', mimeType: 'video/mp4', buffer: data })),
      );
    await sender.getByRole('button', { name: 'Queue on this computer' }).click();
    await sender.getByText('0 of 2 verified').waitFor();
  };
  const clearBatch = async () => {
    await sender.getByRole('button', { name: 'Clear batch' }).click();
    await sender.getByRole('button', { name: 'Delete clips and results' }).click();
    await sender.getByText('No clips selected').waitFor();
  };
  const api = services[0].origin + '/api/render-batch/source';
  const headers = { origin: services[0].origin, 'content-type': 'video/mp4', 'x-hive-sizes': '1,1' };
  assert.equal((await fetch(api, { method: 'POST', headers, body: 'ab' })).status, 401);
  for (const [sizes, status] of [
    ['1,1,1,1,1,1', 400],
    ['0', 400],
    ['1,2', 413],
    ['10485761', 413],
  ] as const) {
    assert.equal(
      (
        await sender.request.post(api, {
          headers: { ...headers, 'x-hive-sizes': sizes },
          data: Buffer.from('ab'),
        })
      ).status(),
      status,
    );
  }
  assert.equal((await batchState(sender)).record, null);
  await queue();
  await chooseOption(sender.getByLabel('Batch machine'), { index: 1 });
  await sender.getByRole('checkbox', { name: /Finish locally/ }).uncheck();
  await capture(sender, 'batch-ready');
  await sender.getByRole('button', { name: 'Create batch code' }).click();
  const batchCode = await sender.getByLabel('Batch code', { exact: true }).textContent({ timeout: 40000 });
  assert.match(batchCode!, /^2-[0-9a-f]{12}$/);
  await worker.getByRole('button', { name: 'Receive clip' }).click();
  await worker.getByLabel('Video trial code').fill(batchCode!);
  await capture(worker, 'batch-receive');
  await worker.getByRole('button', { name: 'Accept up to 2 clips' }).click();
  await sender.getByText('2 of 2 verified').waitFor({ timeout: 120000 });
  await worker.getByText('The sender verified the batch.').waitFor();
  const completed = (await batchState(sender)).record!;
  assert.ok(completed.items.every((item) => item.result?.remote?.frames === 90));
  const save = sender.getByRole('link', { name: 'Save clip 2' });
  const outputUrl = services[0].origin + (await save.getAttribute('href'));
  assert.equal((await fetch(outputUrl)).status, 401);
  const output = await (await sender.request.get(outputUrl)).body();
  assert.equal(createHash('sha256').update(output).digest('hex'), completed.items[1].result!.remote!.sha256);
  await verifyClip(new AbortController().signal, output, 90);
  const reportUrl = services[0].origin + '/api/render-batch/' + completed.id + '/report.json';
  assert.equal((await fetch(reportUrl)).status, 401);
  const reportDownload = sender.waitForEvent('download');
  await sender.getByRole('link', { name: 'Save report' }).click();
  const report = join(root, 'report.json');
  await (await reportDownload).saveAs(report);
  assert.deepEqual(JSON.parse(readFileSync(report, 'utf8')).items, completed.items);
  await capture(sender, 'batch-done');
  await clearBatch();
  assert.equal((await sender.request.get(outputUrl)).status(), 404);
  assert.equal((await sender.request.get(reportUrl)).status(), 404);
  // An update stops the running item. A fresh host sees the exact completed
  // result and waits for an explicit choice before starting the second one.
  await queue();
  await sender.getByRole('button', { name: 'Run locally' }).click();
  await sender.getByText('1 of 2 verified').waitFor({ timeout: 45000 });
  services[0].setDraining(true);
  await sender.getByText('Batch stopped.').waitFor();
  const partial = (await batchState(sender)).record!;
  assert.ok(partial.items[0].result);
  assert.ok(!partial.items[1].result);
  await sender.close();
  await services[0].close('update');
  services.shift();
  const restored = await open(first, 1110);
  assert.deepEqual((await batchState(restored)).record, partial);
  await restored.getByRole('button', { name: 'Finish locally' }).click();
  await restored.getByText('2 of 2 verified').waitFor({ timeout: 45000 });
  assert.deepEqual((await batchState(restored)).record!.items[0], partial.items[0]);
  console.log('Verified paired batch, authenticated output, cleanup, update interruption and restart');
  // A waiting grant must not hold desktop updates until the whole code window expires.
  await worker.getByRole('button', { name: 'Receive clip' }).click();
  await worker.getByLabel('Video trial code').fill('0123456789ab');
  await worker.getByRole('button', { name: 'Accept one trial' }).click();
  await phase(worker, 'waiting');
  assert.equal(services[0].hasWork(), true);
  services[0].setDraining(true);
  await phase(worker, 'stopped');
  assert.ok(services[0].readyToRestart());
  services[0].setDraining(false);
  assert.deepEqual(errors, []);
  console.log('Verified two trial round trips, authenticated download and cleanup');
} finally {
  await browser?.close();
  for (const s of services) await s.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
