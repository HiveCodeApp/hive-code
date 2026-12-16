// The project page and the isolated terminal must interpret a sequence identically.
export const defaultTerminal = ['Ctrl+`'];

const modifier = /^(Control|Shift|Alt|AltGraph|Meta|CapsLock|NumLock|ScrollLock|Dead|Process|Unidentified)$/;
const special =
  /^(Space|Enter|Backspace|Delete|Home|End|Insert|PageUp|PageDown|Arrow(Up|Down|Left|Right)|F([1-9]|1\d|2[0-4]))$/;
const modifiers = ['Ctrl', 'Alt', 'Shift', 'Meta'];

export function stroke(event: KeyboardEvent) {
  if (event.isComposing || event.getModifierState('AltGraph') || modifier.test(event.key)) return;
  // Use the logical letter on non-QWERTY keyboards. Keep the grave key usable
  // on layouts where it produces a different printable character.
  const key =
    event.code === 'Backquote'
      ? '`'
      : event.key === ' '
        ? 'Space'
        : event.key.length === 1
          ? event.key.toUpperCase()
          : event.key;
  const held = [event.ctrlKey, event.altKey, event.shiftKey, event.metaKey];
  return [...modifiers.filter((_, i) => held[i]), key].join('+');
}

function validStroke(key: unknown): boolean {
  if (typeof key !== 'string') return false;
  const base = key.replace(/^(Ctrl\+)?(Alt\+)?(Shift\+)?(Meta\+)?/, '');
  return special.test(base) || (/^[\p{L}\p{N}\p{P}\p{S}]$/u.test(base) && base === base.toUpperCase());
}

export function isShortcut(keys: unknown): keys is string[] {
  return Array.isArray(keys) && keys.length <= 3 && keys.every(validStroke);
}

export function shortcutStart(key: string) {
  return /^(Ctrl\+|Alt\+|Meta\+|F\d+$)/.test(key);
}

export function formatShortcut(keys: string[]) {
  return keys.join(' → ');
}

export function ariaShortcut(keys: string[]) {
  // aria-keyshortcuts expresses alternatives, not sequential keystrokes.
  return keys.length === 1 ? keys[0].replace(/^Ctrl\+/, 'Control+').replace(/\+$/, 'plus') : undefined;
}

export function createShortcutMatcher<T extends string>() {
  let prefix: string[] = [];
  let until = 0;
  function reset() {
    prefix = [];
  }
  const pending = () => prefix.length > 0 && performance.now() < until;
  function match(key: string, bindings: Partial<Record<T, string[]>>): T | 'pending' | undefined {
    if (!pending()) reset();
    // If a sequence breaks, let this stroke begin a different shortcut.
    for (;;) {
      const next = [...prefix, key];
      const action = (Object.keys(bindings) as T[]).find((id) =>
        next.every((part, index) => bindings[id]?.[index] === part),
      );
      if (action) {
        if (next.length === bindings[action]!.length) {
          reset();
          return action;
        }
        prefix = next;
        until = performance.now() + 1500;
        return 'pending';
      }
      if (!prefix.length) return;
      reset();
    }
  }
  return { reset, pending, match };
}
