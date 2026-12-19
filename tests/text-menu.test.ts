import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextMenu, textMenu } from '../apps/desktop/src/text-menu.ts';

const editFlags = {
  canUndo: false,
  canRedo: false,
  canCut: false,
  canCopy: false,
  canPaste: true,
  canDelete: false,
  canSelectAll: true,
  canEditRichly: false,
};

test('Copy link writes the full download URL only when chosen and preserves selection actions', () => {
  const linkURL = 'https://example.org/releases/Hive-Setup.exe?os=windows&arch=x64#download';
  const params = { isEditable: false, editFlags, selectionText: '', linkURL };
  const copied: string[] = [];
  const copy = (url: string) => copied.push(url);
  const menu = contextMenu(params, copy);
  assert.deepEqual(
    menu.map((item) => item.label),
    ['Copy link'],
  );
  assert.equal(copied.length, 0);
  Reflect.apply(menu[0].click!, undefined, []);
  assert.deepEqual(copied, [linkURL]);
  const selected = {
    ...params,
    selectionText: 'Windows download',
    editFlags: { ...editFlags, canCopy: true },
  };
  assert.deepEqual(contextMenu(selected, copy).slice(1), [{ type: 'separator' }, ...textMenu(selected)]);
  for (const linkURL of ['', 'file:///sample', 'javascript:void(0)', 'https://name@example.org/'])
    assert.deepEqual(contextMenu({ ...params, linkURL }, copy), []);
});

test('selected chat text offers native copy and select all without including the text in the menu', () => {
  const message = { isEditable: false, editFlags: { ...editFlags, canCopy: true } };
  assert.deepEqual(textMenu({ ...message, selectionText: '' }), []);
  assert.deepEqual(textMenu({ ...message, selectionText: 'selected reply' }), [
    { role: 'copy', enabled: true },
    { type: 'separator' },
    { role: 'selectAll', enabled: true },
  ]);
});

test('the editor menu respects Chromium edit permissions with and without a selection', () => {
  const editor = { isEditable: true, selectionText: '', editFlags };
  assert.deepEqual(
    textMenu(editor)
      .filter((item) => item.enabled)
      .map((item) => item.role),
    ['paste', 'selectAll'],
  );
  const selected = textMenu({
    ...editor,
    selectionText: 'draft',
    editFlags: { ...editFlags, canUndo: true, canCut: true, canCopy: true, canPaste: false, canDelete: true },
  });
  assert.deepEqual(selected, [
    { role: 'undo', enabled: true },
    { role: 'redo', enabled: false },
    { type: 'separator' },
    { role: 'cut', enabled: true },
    { role: 'copy', enabled: true },
    { role: 'paste', enabled: false },
    { role: 'delete', enabled: true },
    { type: 'separator' },
    { role: 'selectAll', enabled: true },
  ]);
});
