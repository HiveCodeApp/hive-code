import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const cwd = mkdtempSync(join(tmpdir(), 'hive-terminal-ui-'));
const secret = randomUUID();
const service = await serve({ cwd, db: ':memory:', available: ['demo'], limit: 1, port: 0, secret });
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const errors: string[] = [];
  const page = await browser.newPage({ viewport: { width: 980, height: 700 } });
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(`
    let settings={keepRunning:false,notifications:false};
    window.hiveDesktop={customTitle:true,terminal:()=>{
      const root=document.documentElement,show=root.toggleAttribute('data-terminal-visible');
      root.toggleAttribute('data-terminal-running',true);
      root.style.setProperty('--terminal-height',show?'260px':'0px');
      window.dispatchEvent(new Event('hive-terminal'));
    },background:async next=>settings=next||settings};
  `);
  await page.goto(service.origin);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  await button('Terminal').click();
  await page.locator('.terminal-button[aria-pressed=true]').waitFor();
  assert.equal(await page.locator('.app').evaluate((e) => e.clientHeight), 440);
  await page.screenshot({ path: join(tmpdir(), 'hive-terminal-project.png') });
  await button('Terminal').click();
  await button('Settings').click();
  const tray = page.getByRole('group', { name: 'Keep Hive running when closed' });
  const alerts = page.getByRole('group', { name: 'Desktop notifications' });
  await tray.locator('button[aria-pressed=true]').waitFor();
  assert.equal(await tray.locator('button[aria-pressed=true]').innerText(), 'Off');
  await tray.getByText('On', { exact: true }).click();
  await alerts.getByText('On', { exact: true }).click();
  await button('Close settings').click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await button('Settings').click();
  await page.getByLabel('Search settings').fill('tray');
  for (const el of [tray, alerts])
    assert.equal(await el.locator('button[aria-pressed=true]').innerText(), 'On');
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(tmpdir(), 'hive-terminal-settings.png') });

  const panel = await browser.newPage({ viewport: { width: 980, height: 260 } });
  panel.setDefaultTimeout(4000);
  panel.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await panel.addInitScript(`
    window.actions=[];
    window.hiveConsole={
      ready:(cols,rows)=>actions.push(['ready',cols,rows]),
      resize:(cols,rows)=>actions.push(['resize',cols,rows]),
      input:value=>actions.push(['input',value]),ack:value=>actions.push(['ack',value]),
      link:(url,target)=>actions.push(['link',url,target]),
      action:value=>actions.push([value]),listen:fn=>window.receive=fn
    };
  `);
  async function until(condition: string) {
    for (let i = 0; i < 80; i++) {
      if (await panel.evaluate(condition)) return;
      await panel.waitForTimeout(30);
    }
    throw Error('No event ' + condition);
  }
  await panel.goto(pathToFileURL(resolve('apps/desktop/dist/terminal/terminal.html')).href);
  await until("window.actions.some(a=>a[0]==='ready')");
  await panel.evaluate(String.raw`receive({kind:'state',title:'PowerShell · Project folder',dark:true,login:false});
    receive({kind:'data',value:'PS C:\\Projects\\Hive> git status\r\nOn branch main\r\nYour branch is up to date.\r\n\r\nPS C:\\Projects\\Hive> '});`);
  await until("actions.some(a=>a[0]==='ack')");
  await panel.keyboard.press('x');
  await until("actions.some(a=>a[0]==='input'&&a[1]==='x')");
  await panel.screenshot({ path: join(tmpdir(), 'hive-terminal-surface.png') });
  const url = 'http://localhost:3000/preview?mode=demo#test';
  await panel.evaluate(String.raw`receive({kind:'data',value:'\r\n${url}.'})`);
  const row = panel.locator('.xterm-rows > div').filter({ hasText: url });
  const screen = panel.locator('.xterm-screen');
  const point = { x: 32, y: (await row.boundingBox())!.y - (await screen.boundingBox())!.y + 7 };
  await screen.hover({ position: point });
  const menu = panel.locator('#link-menu:popover-open');
  await panel.locator('#link-menu').evaluate((el) => {
    el.addEventListener(
      'transitionstart',
      () => {
        for (const animation of el.getAnimations()) animation.currentTime = 70;
        el.dataset.mid = getComputedStyle(el).opacity;
      },
      { once: true },
    );
  });
  await screen.click({ position: point });
  await menu.waitFor();
  assert.equal(await menu.locator('strong').textContent(), 'localhost:3000');
  await until(
    "document.querySelector('#link-menu').dataset.mid > 0 && document.querySelector('#link-menu').dataset.mid < 1",
  );
  await panel.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.equal(await panel.evaluate("actions.some(a=>a[0]==='link')"), false);
  for (const name of ['Open in Hive', 'Default browser']) {
    point.x += 16;
    await screen.click({ position: point });
    await menu.getByRole('button', { name }).click();
  }
  point.x += 16;
  await screen.click({ position: point, modifiers: ['Control'] });
  await screen.click({ position: point, modifiers: ['Control', 'Shift'] });
  assert.deepEqual(
    await panel.evaluate("actions.filter(a=>a[0]==='link')"),
    ['hive', 'external', 'hive', 'external'].map((target) => ['link', url, target]),
  );
  await panel.emulateMedia({ reducedMotion: 'reduce' });
  await screen.click({ position: point });
  await menu.waitFor();
  assert.equal(await menu.evaluate((el) => el.getAnimations().length), 0);
  await panel.keyboard.press('Escape');
  await panel.emulateMedia({ reducedMotion: 'no-preference' });
  await panel.setViewportSize({ width: 740, height: 240 });
  await until("actions.some(a=>a[0]==='resize')");
  await panel.evaluate(`receive({kind:'state',title:'ChatGPT sign-in',dark:false,login:true})`);
  async function paste() {
    await panel.evaluate(String.raw`const data=new DataTransfer();data.setData('text/plain','line 1\nline 2');
    document.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))`);
  }
  await paste();
  const mid = await panel.locator('#confirm').evaluate((el) => {
    const t = el.getAnimations()[0];
    if (!t) return -1;
    t.currentTime = 75;
    return Number(getComputedStyle(el).opacity);
  });
  assert.ok(mid > 0 && mid < 1);
  await panel.getByText('Cancel').click();
  assert.equal(await panel.evaluate('actions.filter(a=>a[0]==="input").length'), 1);
  await panel.emulateMedia({ reducedMotion: 'reduce' });
  await paste();
  assert.equal(await panel.locator('#confirm').evaluate((el) => el.getAnimations().length), 0);
  await panel.getByText('Paste anyway').click();
  await until("actions.some(a=>a[0]==='input'&&a[1].includes('line 2'))");
  await panel.keyboard.press('Control+Backquote');
  await until("actions.some(a=>a[0]==='hide')");
  await panel.evaluate(
    `receive({kind:'state',title:'ChatGPT sign-in',dark:false,login:true,shortcut:['Ctrl+J','H']})`,
  );
  await panel.keyboard.press('Control+Backquote');
  await panel.keyboard.press('Control+j');
  assert.equal(await panel.evaluate("actions.filter(a=>a[0]==='hide').length"), 1);
  await panel.keyboard.press('h');
  await until("actions.filter(a=>a[0]==='hide').length===2");
  await panel.evaluate('receive({kind:"exit",success:false})');
  await panel.getByText('Sign-in incomplete').waitFor();
  await panel.getByLabel('Close terminal').click();
  assert.ok(await panel.evaluate("actions.some(a=>a[0]==='end')"));
  assert.deepEqual(errors, []);
  console.log(
    'Desktop settings, project layout, terminal links, input, paste controls, resize, exit and motion passed',
  );
} finally {
  await browser.close();
  await service.close();
  rmSync(cwd, { recursive: true, force: true });
}
