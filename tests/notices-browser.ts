import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { noticeDivider } from '../packages/contracts/src/notices.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';
import { chooseOption } from './dropdown.ts';

const shots = process.env.HIVE_NOTICE_SHOTS;
let step = 'startup';

async function exercise(page: Page, origin: string, secret: string) {
  page.setDefaultTimeout(9500);
  const asset = origin + '/assets/third-party.txt';
  let requests = 0;
  let unexpected = false;
  page.on('pageerror', () => (unexpected = true));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname === '/assets/components.json') {
      unexpected = true;
      return route.abort();
    }
    if (url.href === asset && ++requests === 1) return route.fulfill({ status: 503, body: 'Unavailable' });
    return route.continue();
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const toggle = button('Licenses and notices');
  const panel = settings.locator('.notice-panel');
  const component = settings.getByRole('combobox', { name: 'Component', exact: true });
  const license = settings.locator('pre[aria-label="License text"]');
  async function shot(name: string) {
    if (!shots) return;
    await toggle.evaluate((el) => el.closest('section')!.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' });
  }
  async function settled(open: boolean) {
    await settings.getByRole('button', { name: 'Licenses and notices', expanded: open }).waitFor();
    await page.waitForFunction((open) => {
      const panel = document.querySelector('.notice-panel');
      if (!panel) return !open;
      return (
        Number(getComputedStyle(panel).opacity) === Number(open) &&
        panel.clientHeight > 0 === open &&
        !panel.getAnimations().some((a) => a.playState === 'running')
      );
    }, open);
  }

  step = 'lazy loading';
  await page.goto(origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  await button('Settings').click();
  await settings.getByRole('heading', { name: 'About', exact: true }).waitFor();
  await toggle.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(requests, 0);

  step = 'failed load and retry';
  await toggle.click();
  const retry = settings.getByRole('button', { name: 'Retry', exact: true });
  await retry.waitFor();
  await settled(true);
  assert.equal(requests, 1);
  await shot('notices-retry');
  const [response] = await Promise.all([page.waitForResponse(asset), retry.press('Enter')]);
  assert.equal(response.status(), 200);
  const sections = (await response.text()).split(noticeDivider);
  await component.waitFor();
  assert.equal(requests, 2);
  assert.equal((await license.textContent())?.trim(), (await readFile('LICENSE', 'utf8')).trim());
  await shot('hive-license');

  async function visible(name: 'react' | 'three' | 'lucide' | 'lucide-react') {
    // Compare the complete license to the matching section in the actual local response.
    const section = sections.find((s) =>
      s
        .split('\n\n', 1)[0]
        .split('\n')
        .some((label) => label.startsWith(name + '@')),
    );
    assert.ok(section);
    const text = section.slice(section.indexOf('\n\n') + 2).trim();
    assert.ok(text.length > 500);
    await settled(true);
    await page.waitForFunction((expected) => {
      const panel = document.querySelector('.notice-panel')!;
      const items = panel.querySelectorAll('pre[aria-label="License text"]');
      return (
        items.length === 1 &&
        items[0].textContent?.trim() === expected &&
        !panel.getAnimations({ subtree: true }).some((a) => a.playState === 'running')
      );
    }, text);
    await license.waitFor();
    for (const item of [
      page.locator('html'),
      settings,
      settings.locator('.settings-content'),
      panel,
      license,
    ])
      assert.ok(await item.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }

  step = 'component selection';
  await chooseOption(component, 'lucide');
  await visible('lucide');
  const icons = (await readFile('third-party/lucide/LICENSE', 'utf8')).trim();
  assert.equal((await license.textContent())?.trim(), icons);
  await chooseOption(component, 'lucide-react');
  await visible('lucide-react');
  assert.notEqual((await license.textContent())?.trim(), icons);
  const option = (name: string) => page.getByRole('option', { name, exact: true });
  await component.press('ArrowDown');
  const react = await option('react').getAttribute('data-value');
  assert.ok(react);
  await component.press('Escape');
  await chooseOption(component, react);
  await visible('react');
  await shot('notices-react');

  step = 'keyboard navigation';
  await component.press('Enter');
  await page.keyboard.type('three');
  assert.equal(
    await component.getAttribute('aria-activedescendant'),
    await option('three').getAttribute('id'),
  );
  await page.keyboard.press('Enter');
  await visible('three');
  await page.keyboard.press('Tab');
  assert.ok(await license.evaluate((el) => el === document.activeElement));
  await shot('notices-three');

  step = 'motion and reversal';
  const full = await panel.evaluate((el) => el.getBoundingClientRect().height);
  const frames = await toggle.evaluateHandle((button) => {
    const samples: { expanded: boolean; height: number; opacity: number }[] = [];
    document.addEventListener('transitionrun', (event) => {
      const el = event.target;
      if (
        !(event instanceof TransitionEvent) ||
        event.propertyName !== 'grid-template-rows' ||
        !(el instanceof HTMLElement) ||
        !el.matches('.notice-panel')
      )
        return;
      // Sample both CSS transitions together even when the host skips a paint.
      for (const a of el.getAnimations()) {
        if (a instanceof CSSTransition && ['opacity', 'grid-template-rows'].includes(a.transitionProperty)) {
          const { duration, delay } = a.effect!.getTiming();
          a.currentTime = Number(duration) / 2 + (delay ?? 0);
        }
      }
      samples.push({
        expanded: button.getAttribute('aria-expanded') === 'true',
        height: el.getBoundingClientRect().height,
        opacity: Number(getComputedStyle(el).opacity),
      });
      // Reverse the second close before it reaches the collapsed state.
      if (samples.length === 3) (button as HTMLButtonElement).click();
    });
    return samples;
  });
  await toggle.press('Space');
  await settled(false);
  await toggle.press('Enter');
  await settled(true);
  await toggle.press('Space');
  await page.waitForFunction((samples) => samples.length >= 4, frames);
  await settled(true);
  const samples = await frames.jsonValue();
  assert.deepEqual(
    samples.map((s) => s.expanded),
    [false, true, false, true],
  );
  for (const { height, opacity } of samples)
    assert.ok(height > 0 && height < full && opacity > 0 && opacity < 1);

  step = 'narrow layout and reduced motion';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 720 });
  await toggle.press('Enter');
  await settled(false);
  await toggle.press('Space');
  await chooseOption(component, react);
  await visible('react');
  await shot('notices-narrow');
  assert.equal((await frames.jsonValue()).length, samples.length);
  assert.equal(requests, 2);
  assert.equal(unexpected, false);
}

async function run() {
  await using project = await mkdtempDisposable(join(tmpdir(), 'hive-notices-'));
  const secret = randomUUID();
  const app = await serve({
    cwd: project.path,
    db: ':memory:',
    secret,
    port: 0,
    limit: 1,
    available: ['demo'],
    discover: async () => basicInventory(),
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
  });
  try {
    const browser = await chromium.launch({ args: ['--disable-gpu', '--no-proxy-server'] });
    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 820 },
        reducedMotion: 'no-preference',
        serviceWorkers: 'block',
      });
      await exercise(page, app.origin, secret);
    } finally {
      await browser.close();
    }
  } finally {
    await app.close();
  }
}

try {
  await run();
  console.log('Hive third-party notices browser check passed');
} catch {
  console.error('Hive third-party notices browser check failed during ' + step);
  process.exitCode = 1;
}
