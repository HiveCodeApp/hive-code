import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';
import { chatLink } from '../../../packages/contracts/src/chat-link.ts';

export function contextMenu(
  params: Pick<ContextMenuParams, 'linkURL' | 'isEditable' | 'selectionText' | 'editFlags'>,
  copy: (url: string) => void,
): MenuItemConstructorOptions[] {
  const items = textMenu(params);
  const url = chatLink(params.linkURL);
  if (url) {
    if (items.length) items.unshift({ type: 'separator' });
    items.unshift({ label: 'Copy link', click: () => copy(url) });
  }
  return items;
}

// Native roles operate on the focused selection and preserve Chromium's undo,
// paste and input events, including the attachment editor's paste handler.
export function textMenu({
  isEditable,
  selectionText,
  editFlags: flags,
}: Pick<ContextMenuParams, 'isEditable' | 'selectionText' | 'editFlags'>): MenuItemConstructorOptions[] {
  if (!isEditable && !selectionText) return [];
  const items: MenuItemConstructorOptions[] = [];
  if (isEditable)
    items.push(
      { role: 'undo', enabled: flags.canUndo },
      { role: 'redo', enabled: flags.canRedo },
      { type: 'separator' },
      { role: 'cut', enabled: flags.canCut },
    );
  items.push({ role: 'copy', enabled: flags.canCopy });
  if (isEditable)
    items.push({ role: 'paste', enabled: flags.canPaste }, { role: 'delete', enabled: flags.canDelete });
  items.push({ type: 'separator' }, { role: 'selectAll', enabled: flags.canSelectAll });
  return items;
}
