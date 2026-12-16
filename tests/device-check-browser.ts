import { chooseOption } from './dropdown.ts';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../apps/server/src/server.ts';

// Exercise the compiled worker over a real loopback session. Only this test
// instance enables Chromium's software implementation on a headless Linux box.
const app = await serve({
  cwd: process.cwd(),
  db: ':memory:',
  port: 0,
  limit: 2,
  available: ['demo'],
  discover: async () => ({
    os: 'Linux',
    arch: 'x64',
    cpu: 'Fixture',
    physicalCores: 4,
    logicalCores: 8,
    memoryBytes: 16 * 2 ** 30,
    gpus: [],
    graphicsStatus: 'none',
    battery: null,
    warnings: [],
  }),
});
try {
  for (const software of [true, false]) {
    const browser = await chromium.launch({
      args: software
        ? [
            '--enable-unsafe-webgpu',
            '--use-angle=swiftshader',
            '--use-vulkan=swiftshader',
            '--enable-unsafe-swiftshader',
          ]
        : ['--disable-webgpu', '--disable-gpu'],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      page.setDefaultTimeout(22000);
      await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.name));
      await page.goto(app.origin);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('Try the local demo').click();
      await button('Threads').click();
      await button('Settings').click();
      await chooseOption(page.getByLabel('Settings category'), 'Machines');
      assert.ok(await button('Check GPU runtimes').isDisabled());
      await page.getByText(/No supported NVIDIA/).waitFor();
      const control = button('Check WebGPU');
      const status = page.locator('.device-check [role=status]');
      const requests: string[] = [];
      page.on('request', (r) => {
        if (r.method() === 'POST' || !r.url().startsWith(app.origin + '/')) requests.push(r.method());
      });
      await control.click();
      await status.filter({ hasText: /matched|unavailable|unknown|differed|finish|seconds/ }).waitFor();
      const result = await status.innerText();
      console.log(result);
      if (software) assert.match(result, /81,920 values matched using software WebGPU/);
      else assert.match(result, /WebGPU is unavailable/);
      await status.scrollIntoViewIfNeeded();
      await page.getByRole('dialog', { name: 'Settings' }).screenshot({
        path: join(tmpdir(), software ? 'hive-device-check.png' : 'hive-device-unavailable.png'),
      });
      if (software) {
        // Replace the real worker only after its results have been checked.
        // Hold a job open to observe cleanup on cancel and modal dismissal.
        await page.evaluate(`
          Object.defineProperty(window, 'Worker', {
            configurable: true,
            value: class {
              terminate() {
                const root = document.documentElement;
                root.dataset.stopped = String(Number(root.dataset.stopped ?? 0) + 1);
              }
            },
          });
        `);
        await control.click();
        await button('Cancel check').click();
        await control.waitFor();
        await page.waitForFunction(() => document.documentElement.dataset.stopped === '1');
        await control.click();
        await button('Cancel check').waitFor();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.documentElement.dataset.stopped === '2');
      }
      assert.deepEqual(requests, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
} finally {
  await app.close();
}
