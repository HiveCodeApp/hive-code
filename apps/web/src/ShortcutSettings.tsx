import { Pencil, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  actions,
  defaults,
  formatShortcut,
  saveShortcut,
  stroke,
  validateShortcut,
  type Bindings,
} from './shortcuts';
import './shortcut-settings.css';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Keep the outgoing text for its fade without delaying keyboard input.
function ShortcutText({ value }: { value: string }) {
  const [current, setCurrent] = useState(value);
  const [previous, setPrevious] = useState<string>();
  if (current !== value) {
    setPrevious(reduced() ? undefined : current);
    setCurrent(value);
  }
  return (
    <span className="shortcut-text">
      {previous && (
        <span key={previous} aria-hidden="true" onAnimationEnd={() => setPrevious(undefined)}>
          {previous}
        </span>
      )}
      <span key={value}>{value}</span>
    </span>
  );
}

export function ShortcutHint({
  keys,
  searching,
  clear,
}: {
  keys: string[];
  searching: boolean;
  clear: () => void;
}) {
  const text = formatShortcut(keys);
  return (
    <div className="shortcut-hint">
      <kbd title={text} aria-hidden={searching || !keys.length}>
        <ShortcutText value={text} />
      </kbd>
      <button aria-label="Clear search" inert={!searching} aria-hidden={!searching} onClick={clear}>
        <X size={15} />
      </button>
    </div>
  );
}

function ShortcutRow({ action, bindings }: { action: (typeof actions)[number]; bindings: Bindings }) {
  const { id, label, desktop } = action;
  const saved = bindings[id];
  const [draft, setDraft] = useState<string[]>();
  const [error, setError] = useState<string>();
  const recorder = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const help = useId();
  const editing = !!draft;
  const conflict = error || (draft?.length ? validateShortcut(id, draft, bindings) : undefined);
  const original = formatShortcut(defaults[id]);

  useLayoutEffect(() => {
    if (!editing || !panel.current) return;
    const row = panel.current;
    let active = true;
    void Promise.allSettled(row.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => {
      if (active) row.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'instant' : 'smooth' });
    });
    return () => {
      active = false;
    };
  }, [editing, conflict]);

  function finish() {
    setDraft(undefined);
    setError(undefined);
  }

  function apply(keys: string[]) {
    const message = saveShortcut(id, keys);
    if (message) return setError(message);
    finish();
    recorder.current?.focus();
  }

  return (
    <div
      className="shortcut-row"
      ref={panel}
      data-shortcut-editing={editing || undefined}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) finish();
      }}
      onKeyDown={(event) => {
        if (!draft || event.key === 'Tab') return;
        if (event.key === 'Escape') {
          event.preventDefault();
          finish();
          recorder.current?.focus();
          return;
        }
        if (event.target !== recorder.current) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat || event.nativeEvent.isComposing) return;
        const key = stroke(event.nativeEvent);
        if (!key) return;
        setError(undefined);
        setDraft(draft.length === 3 ? [key] : [...draft, key]);
      }}
    >
      <button
        ref={recorder}
        className="shortcut-action"
        aria-label={'Edit ' + label + ' shortcut'}
        aria-expanded={editing}
        aria-describedby={help}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.currentTarget.focus();
          setDraft([]);
          setError(undefined);
        }}
      >
        <span>
          {label}
          {desktop && <small>Desktop only</small>}
        </span>
        <kbd aria-live="polite">
          <ShortcutText
            value={
              draft
                ? draft.length
                  ? formatShortcut(draft)
                  : 'Press keys…'
                : saved.length
                  ? formatShortcut(saved)
                  : 'Unassigned'
            }
          />
        </kbd>
        <Pencil size={14} aria-hidden="true" />
      </button>
      <div className="shortcut-panel" inert={!editing} aria-hidden={!editing}>
        <div>
          <div role="status" id={help} className={conflict ? 'danger' : undefined}>
            <ShortcutText
              value={conflict || 'Press up to three keystrokes in order. Tab to save or Esc to cancel.'}
            />
          </div>
          <div className="shortcut-tools">
            <button
              className="shortcut-save"
              disabled={!draft?.length || !!conflict}
              onClick={() => draft && apply(draft)}
            >
              Save
            </button>
            <button
              onClick={() => {
                finish();
                recorder.current?.focus();
              }}
            >
              Cancel
            </button>
            <button
              aria-label={'Clear ' + label + ' shortcut'}
              disabled={!saved.length}
              onClick={() => apply([])}
            >
              Clear
            </button>
            <button
              aria-label={'Reset ' + label + ' shortcut'}
              disabled={original === formatShortcut(saved)}
              onClick={() => apply(defaults[id])}
            >
              Reset to {original || 'unassigned'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function shortcutSections(bindings: Bindings) {
  const category = 'Keyboard shortcuts';
  const groups = [...new Set(actions.map((action) => action.group))];
  return [
    ...groups.map((title) => ({
      category: category as 'Keyboard shortcuts',
      title,
      items: actions
        .filter((action) => action.group === title)
        .map((action) => ({
          keywords: [
            action.label,
            'hotkeys keybindings controls sequence',
            action.desktop ? 'desktop' : '',
          ].join(' '),
          binding: formatShortcut(bindings[action.id]),
          control: <ShortcutRow action={action} bindings={bindings} />,
        })),
    })),
    {
      category: category as 'Keyboard shortcuts',
      title: 'Fixed shortcuts',
      items: [
        {
          keywords: 'controls hotkeys keybindings composer new line Shift+Enter',
          control: (
            <div className="shortcut-fixed">
              New line in the composer <kbd>Shift+Enter</kbd>
            </div>
          ),
        },
        {
          keywords: 'controls hotkeys keybindings move reorder thread Alt+ArrowUp Alt+ArrowDown',
          control: (
            <div className="shortcut-fixed">
              Move a focused thread in its group <kbd>Alt+↑ / Alt+↓</kbd>
            </div>
          ),
        },
        {
          keywords: 'controls hotkeys keybindings escape discard recording cancel dictation',
          control: (
            <div className="shortcut-fixed">
              Cancel dictation in the composer <kbd>Esc</kbd>
            </div>
          ),
        },
      ],
    },
  ];
}
