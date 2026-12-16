import { type BrowserWindow, WebContentsView } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';

// Packaged Windows CI, using a disposable Hive home and no provider accounts.
export async function checkTerminal(win: BrowserWindow) {
  const workspace = win.webContents;
  const check = async (label: string, predicate: () => Promise<boolean>) => {
    for (let i = 0; i < 120; i++) {
      if (await predicate()) return;
      await delay(100);
    }
    throw Error('Terminal check failed at ' + label);
  };
  if (
    !(await workspace.executeJavaScript(
      "typeof window.hiveConsole==='undefined' && typeof window.hiveDesktop.terminal==='function'",
    ))
  )
    throw Error('Workspace bridge isolation failed');
  await workspace.executeJavaScript('window.hiveDesktop.terminal()');
  await check('open', () =>
    workspace.executeJavaScript("document.documentElement.hasAttribute('data-terminal-visible')"),
  );
  const view = win.contentView.children.find(
    (v) => v instanceof WebContentsView && v.webContents.getURL().endsWith('/terminal/terminal.html'),
  );
  if (!(view instanceof WebContentsView)) throw Error('No terminal panel');
  const panel = view.webContents;
  await check('isolated view', () =>
    panel.executeJavaScript(
      "!!document.querySelector('.xterm') && typeof window.hiveDesktop==='undefined' && typeof require==='undefined'",
    ),
  );
  await check('PowerShell prompt', () =>
    panel.executeJavaScript("/PS\\s/.test(document.querySelector('.xterm-rows').textContent)"),
  );
  await panel.executeJavaScript(
    'window.hiveConsole.input("$value = 6*7; Write-Output (\'HIVE_TEST_\' + $value)\\r")',
  );
  await check('interactive command', () =>
    panel.executeJavaScript("document.querySelector('.xterm-rows').textContent.includes('HIVE_TEST_42')"),
  );
  await panel.executeJavaScript("document.querySelector('#hide').click()");
  await check('hide', () =>
    workspace.executeJavaScript(
      "document.documentElement.style.getPropertyValue('--terminal-height')==='0px'",
    ),
  );
  await workspace.executeJavaScript('window.hiveDesktop.terminal()');
  await check('resume', () =>
    workspace.executeJavaScript("document.documentElement.hasAttribute('data-terminal-visible')"),
  );
  await panel.executeJavaScript(
    'window.hiveConsole.input("Write-Output (\'HIVE_RESUME_\' + $value); exit 0\\r")',
  );
  await check('resume and exit', () =>
    panel.executeJavaScript(
      "document.querySelector('.xterm-rows').textContent.includes('HIVE_RESUME_42') && document.body.classList.contains('done') && !document.querySelector('#result').classList.contains('failed')",
    ),
  );
  await panel.executeJavaScript("document.querySelector('#end').click()");
  await check('close', async () => panel.isDestroyed());
}
