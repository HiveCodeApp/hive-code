import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, ClipboardCheck, Flame, Goal, MessageSquare, Network, X } from 'lucide-react';
import type { ChatMode, Thread } from '../../../packages/contracts/src/index.ts';
import './chat-mode.css';

const modes = {
  normal: [MessageSquare, 'Normal', 'Choose a mode'],
  swarm: [Network, 'Swarm', 'Agents work in parallel'],
  review: [ClipboardCheck, 'Review', 'A second agent checks the work'],
  zerg: [Flame, 'Zerg', 'Give this swarm priority'],
  persistent: [Goal, 'Persistent', 'Keep going until the goal is met'],
} as const;

export const threadMode = (thread?: Thread): ChatMode =>
  thread?.chatMode ?? (thread?.peer ? 'swarm' : 'normal');

export function ModeIcon({ mode }: { mode: ChatMode }) {
  const [Icon, name] = modes[mode];
  return (
    <Icon className="mode-icon" size={15} role="img" aria-label={name + ' mode'} data-tip={name + ' mode'} />
  );
}

export function ModePicker({
  mode,
  change,
  locked,
  disabled,
}: {
  mode: ChatMode;
  change: (mode: ChatMode) => void;
  locked: boolean;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const boost = locked && (mode === 'swarm' || mode === 'zerg');
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const [Icon, name] = modes[mode];
  const canClear = !locked && mode !== 'normal';
  const clear = () => {
    if (canClear && !disabled) {
      close();
      change('normal');
    }
  };
  return (
    <div
      ref={root}
      className="chat-mode"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          close();
        }
        if (!open || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        const options = [...root.current!.querySelectorAll<HTMLButtonElement>('.mode-list button:enabled')];
        const index = options.indexOf(document.activeElement as HTMLButtonElement);
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        options[
          index < 0
            ? delta === 1
              ? 0
              : options.length - 1
            : (index + delta + options.length) % options.length
        ]?.focus();
      }}
    >
      <button
        className={'mode-trigger' + (mode === 'normal' ? '' : ' lit')}
        ref={trigger}
        aria-label={'Chat mode · ' + name}
        aria-expanded={open}
        aria-controls={id}
        data-tip={mode === 'normal' ? 'Chat mode' : locked ? name : name + ' · Double-click to turn off'}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        onDoubleClick={clear}
      >
        <span key={mode}>
          <Icon size={15} />
          {mode !== 'normal' && <span>{name}</span>}
        </span>
        {!canClear && <ChevronDown size={12} />}
      </button>
      <button
        className="mode-clear lit"
        hidden={!canClear}
        inert={!canClear}
        aria-label={'Turn off ' + name}
        data-tip={'Turn off ' + name}
        disabled={disabled}
        onClick={clear}
      >
        <X size={14} />
      </button>
      <div id={id} className="mode-list" role="group" aria-label="Chat modes" hidden={!open} inert={!open}>
        {locked && (
          <small>{boost ? 'Switch priority while running.' : 'Finish pending work to switch.'}</small>
        )}
        {(Object.keys(modes) as ChatMode[])
          .filter((value) => value !== 'normal')
          .map((value) => {
            const [Glyph, title, hint] = modes[value];
            return (
              <button
                key={value}
                aria-label={title}
                aria-pressed={mode === value}
                aria-description={mode === value && !locked ? 'Select again to turn off' : hint}
                disabled={locked && !(boost && value !== mode && (value === 'swarm' || value === 'zerg'))}
                onClick={() => {
                  if (mode === value) return clear();
                  close();
                  change(value);
                }}
              >
                <Glyph size={16} />
                <span>
                  {title}
                  <small>{hint}</small>
                </span>
                {mode === value && (locked ? <Check size={15} /> : <X size={15} />)}
              </button>
            );
          })}
      </div>
    </div>
  );
}
