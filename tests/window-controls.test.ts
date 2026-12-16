import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WebContents } from 'electron';
import { captionAction } from '../apps/desktop/src/caption.ts';

test('only the local caption main frame can act on its owner', () => {
  const page = 'file:///Hive/caption.html';
  const mainFrame = { url: page };
  const contents = { mainFrame } as WebContents;
  const calls: string[] = [];
  let maximized = false;
  const win = {
    minimize: () => calls.push('minimize'),
    maximize: () => calls.push('maximize'),
    unmaximize: () => calls.push('restore'),
    isMaximized: () => maximized,
    close: () => calls.push('close'),
  };
  const trusted = { sender: contents, senderFrame: contents.mainFrame };
  for (const event of [
    { ...trusted, sender: {} as WebContents },
    { ...trusted, senderFrame: { url: page } as WebContents['mainFrame'] },
    { ...trusted, senderFrame: null },
  ])
    captionAction(win, contents, page, event, 'close');
  mainFrame.url = page + '?other';
  captionAction(win, contents, page, trusted, 'close');
  mainFrame.url = page;
  for (const other of [null, ['close'], { action: 'close' }, 'destroy', 'quit'])
    captionAction(win, contents, page, trusted, other);
  assert.deepEqual(calls, []);

  captionAction(win, contents, page, trusted, 'minimize');
  captionAction(win, contents, page, trusted, 'maximize');
  maximized = true;
  captionAction(win, contents, page, trusted, 'maximize');
  captionAction(win, contents, page, trusted, 'close');
  assert.deepEqual(calls, ['minimize', 'maximize', 'restore', 'close']);
});
