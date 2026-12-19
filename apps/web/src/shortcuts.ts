import { useEffect, useEffectEvent, useSyncExternalStore } from 'react';
import {
  createShortcutMatcher,
  defaultTerminal,
  isShortcut,
  shortcutStart,
  stroke,
} from '../../../packages/contracts/src/shortcut-keys';
export { stroke, ariaShortcut, formatShortcut } from '../../../packages/contracts/src/shortcut-keys';

const mod = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? 'Meta+' : 'Ctrl+';
export const defaults = {
  newThread: [mod + 'N'],
  details: [mod + 'Shift+B'],
  search: [mod + 'K'],
  openProject: [mod + 'O'],
  terminal: defaultTerminal,
  settings: [mod + ','],
  searchSettings: ['/'],
  focus: [mod + 'Shift+M'],
  send: ['Enter'],
  dictate: [mod + 'Shift+D'],
  sendVoice: [mod + 'Shift+Enter'],
};
type Action = keyof typeof defaults;
export type Bindings = Record<Action, string[]>;
export const actions: { id: Action; label: string; group: string; desktop?: boolean }[] = [
  { id: 'newThread', label: 'New thread', group: 'Workspace' },
  { id: 'details', label: 'Toggle thread details', group: 'Workspace' },
  { id: 'search', label: 'Find a thread', group: 'Workspace' },
  { id: 'openProject', label: 'Open project', group: 'Workspace' },
  { id: 'terminal', label: 'Toggle terminal', group: 'Workspace', desktop: true },
  { id: 'settings', label: 'Open settings', group: 'Workspace' },
  { id: 'searchSettings', label: 'Search settings', group: 'Workspace' },
  { id: 'focus', label: 'Focus message field', group: 'Composer' },
  { id: 'send', label: 'Send message', group: 'Composer' },
  { id: 'dictate', label: 'Start or review dictation', group: 'Composer' },
  { id: 'sendVoice', label: 'Stop dictation and send', group: 'Composer' },
];

export function validateShortcut(action: Action, keys: string[], bindings: Bindings) {
  if (!isShortcut(keys)) return 'Choose up to three supported keystrokes.';
  if (!keys.length) return;
  if (
    keys.length === 1 &&
    ((action === 'send' && keys[0] === 'Enter') || (action === 'searchSettings' && keys[0] === '/'))
  )
    return;
  if (!shortcutStart(keys[0])) return 'Start with Ctrl, Alt, Meta or a function key so you can still type.';
  if (/^((Ctrl|Meta)\+(A|C|V|X|Y|Z|Shift\+Z|W|R)|Alt\+(ArrowUp|ArrowDown|F4))$/.test(keys[0]))
    return 'That shortcut is reserved for editing or navigation.';
  const conflict = actions.find(({ id }) => {
    const other = bindings[id];
    return id !== action && other.length && keys.slice(0, other.length).every((key, i) => other[i] === key);
  });
  if (conflict) return 'Conflicts with “' + conflict.label + '”. Choose a different sequence.';
}

const storageKey = 'hive.shortcuts.v1';
export const shortcutStorageKey = storageKey;
function readBindings(): Bindings {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!stored) return defaults;
    const result = { ...defaults };
    for (const { id } of actions) if (isShortcut(stored[id])) result[id] = stored[id];
    // Preserve older custom shortcuts that already occupy the new default.
    if (!isShortcut(stored.details) && validateShortcut('details', result.details, result)) result.details = [];
    if (!actions.some(({ id }) => validateShortcut(id, result[id], result))) return result;
  } catch {
    /* Unavailable storage or invalid JSON. */
  }
  return defaults;
}
let current = readBindings();
const listeners = new Set<() => void>();
function notify(next: Bindings) {
  current = next;
  for (const listener of listeners) listener();
}
/** Another page of this app saved new bindings into this page's storage. */
export function reloadShortcuts() {
  notify(readBindings());
}
function storageChanged(e: StorageEvent) {
  if (e.key === storageKey || e.key === null) notify(readBindings());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', storageChanged);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', storageChanged);
  };
}
export function useShortcuts() {
  return useSyncExternalStore(subscribe, () => current);
}
export function saveShortcut(action: Action, keys: string[]) {
  const error = validateShortcut(action, keys, current);
  if (error) return error;
  const next = { ...current, [action]: keys };
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    return 'Could not save this shortcut. Check storage permissions.';
  }
  notify(next);
}

type Handlers = Partial<Record<Action, (event: KeyboardEvent) => void>>;
export function useShortcutActions(bindings: Bindings, handlers: Handlers) {
  const latest = useEffectEvent(() => handlers);
  useEffect(() => {
    // The desktop keeps one terminal binding, from the page in front. Send it again when this
    // page returns to the front, in case another computer's page replaced it.
    const send = () => window.hiveDesktop?.terminalShortcut?.(bindings.terminal);
    send();
    window.addEventListener('focus', send);
    return () => window.removeEventListener('focus', send);
  }, [bindings.terminal]);
  useEffect(() => {
    const matcher = createShortcutMatcher<Action>();
    const keydown = (event: KeyboardEvent) => {
      // Leave ordinary typing on the fast path, including long conversations.
      if (
        !matcher.pending() &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.length === 1 &&
        event.key !== '/'
      )
        return;
      const target = event.target;
      if (
        event.defaultPrevented ||
        event.isComposing ||
        !(target instanceof Element) ||
        target.closest('[data-shortcut-editing]') ||
        document.querySelector(':popover-open:not(.hive-tip, [inert]), [aria-modal="true"]')
      )
        return matcher.reset();
      const key = stroke(event);
      if (!key) return;
      if (event.repeat) {
        if (
          matcher.pending() ||
          (key === 'Enter' && target.closest('.message-field') && bindings.send[0] === key)
        )
          event.preventDefault();
        return;
      }
      const dialog = document.querySelector('dialog[open]');
      const settingsSearch = dialog?.querySelector<HTMLInputElement>('.settings-search input');
      const available: Partial<Bindings> = {};
      const active = latest();
      if (dialog) {
        if (
          !settingsSearch ||
          document.querySelectorAll('dialog[open]').length > 1 ||
          (bindings.searchSettings[0] === '/' &&
            target.closest('input,textarea,[role=combobox],[contenteditable]'))
        )
          return matcher.reset();
        available.searchSettings = bindings.searchSettings;
      } else {
        const message = target.closest('.message-field [aria-label="Message"]');
        if (!message && target.closest('input,textarea,[contenteditable]') && !target.closest('.search'))
          return matcher.reset();
        for (const id of Object.keys(active) as Action[]) {
          if (id !== 'send' || message) available[id] = bindings[id];
        }
      }
      const action = matcher.match(key, available);
      if (!action) return;
      event.preventDefault();
      if (action === 'searchSettings') settingsSearch?.focus();
      else if (action !== 'pending') active[action]?.(event);
    };
    document.addEventListener('keydown', keydown);
    document.addEventListener('focusin', matcher.reset);
    document.addEventListener('pointerdown', matcher.reset);
    window.addEventListener('blur', matcher.reset);
    return () => {
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('focusin', matcher.reset);
      document.removeEventListener('pointerdown', matcher.reset);
      window.removeEventListener('blur', matcher.reset);
    };
  }, [bindings]);
}
