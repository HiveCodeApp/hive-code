import { chatLink } from '../../../packages/contracts/src/chat-link.ts';

export type LinkTarget = 'hive' | 'external';

export function terminalLink(value: unknown, target: unknown) {
  const url = chatLink(value);
  if (url && (target === 'hive' || target === 'external')) return { url, target };
}

export function linkShortcut(
  event: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): LinkTarget | undefined {
  if (event.ctrlKey || event.metaKey) return event.shiftKey ? 'external' : 'hive';
}
