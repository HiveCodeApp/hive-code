import { BrowserWindow } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';

// Packaged desktop check. The smoke profile has no accounts. Exercise the real
// isolated renderer, packaged worker, lifecycle and cross-window revocation.
export async function checkArcade(win: BrowserWindow) {
  const owner = win.webContents;
  const expect = async (label: string, predicate: () => Promise<boolean>) => {
    for (let i = 0; i < 90; i++) {
      if (await predicate()) return;
      await delay(80);
    }
    throw Error('Arcade check failed at ' + label);
  };
  const origin = new URL(owner.getURL()).origin;
  const ok = await owner.executeJavaScript(`(async () => {
    if (typeof window.hiveArcade !== 'undefined') return false;
    const list = await (await fetch('/api/extensions')).json();
    const result = await fetch('/api/extensions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind:'enable', revision:list.revision, id:'hive.pulse-pairs', grants:['activity'] }) });
    if (!result.ok) return false;
    Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Try the local demo'))?.click();
    return true;
  })()`);
  if (!ok) throw Error('Arcade smoke setup failed');
  const button = (name: string) =>
    owner.executeJavaScript(
      `(() => { const b=document.querySelector('button[aria-label="${name}"]'); if (!b) return false; b.click(); return true; })()`,
    );
  await expect('launcher', () => button('Open Agent Arcade'));
  await expect('pop out', () => button('Pop out Arcade'));
  const child = () =>
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === origin + '/arcade');
  await expect('detached window', async () => !!child()?.isVisible());
  const panel = child()!.webContents;
  if (
    panel.session === owner.session ||
    (await panel.session.cookies.get({ name: 'hive' })).length ||
    !(await panel.executeJavaScript(`typeof window.hiveArcade?.review === 'function' &&
      typeof window.hiveDesktop === 'undefined' && typeof require === 'undefined' && !window.opener`))
  )
    throw Error('Arcade isolation failed');
  await expect('gallery', () =>
    panel.executeJavaScript(`(() => {
    const button = Array.from(document.querySelectorAll('.rush-grid button')).find(b => b.textContent === 'Pulse Pairs');
    if (!button) return false;
    button.click();
    return true;
  })()`),
  );
  await expect('packaged worker', () =>
    panel.executeJavaScript(`(() => {
    const card = document.querySelector('.pulse-card');
    if (!card) return false;
    card.click();
    return true;
  })()`),
  );
  await expect('first flip', () =>
    panel.executeJavaScript(`!!document.querySelector('.pulse-card[data-face=open]')`),
  );
  const disabled = await owner.executeJavaScript(`(async () => {
    const list = await (await fetch('/api/extensions')).json();
    const response = await fetch('/api/extensions', { method:'POST', headers:{ 'Content-Type':'application/json' },
      body:JSON.stringify({kind:'disable',revision:list.revision,id:'hive.pulse-pairs'}) });
    if (!response.ok) return false;
    const entry = (await response.json()).entries.find(item => item.manifest.id === 'hive.pulse-pairs');
    return entry?.enabled === false && entry.grants.length === 0;
  })()`);
  if (!disabled) throw Error('Arcade grant revocation failed');
  await expect('revoked', () =>
    panel.executeJavaScript(
      `!document.querySelector('.pulse-stage') &&
      Array.from(document.querySelectorAll('.rush-grid button')).some(b => b.textContent === 'Agent Roll') &&
      !document.querySelector('.rush-grid').textContent.includes('Pulse Pairs')`,
    ),
  );
  await panel.executeJavaScript('document.querySelector(\'button[aria-label="Close game"]\').click()');
  await expect('close', async () => panel.isDestroyed());
}
