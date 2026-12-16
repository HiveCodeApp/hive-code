import { projectDesktop } from './api';
import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import {
  AlarmClock,
  Monitor,
  ChevronLeft,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Folder,
  FolderInput,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Sparkles,
  Square,
  type LucideIcon,
} from 'lucide-react';
import { scratchProject, type ProjectThreads } from '../../../packages/contracts/src/projects.ts';
import type { Command } from '../../../packages/contracts/src/index.ts';
import { busy, type SidebarThread } from './threadOrder';
import './thread-menu.css';

type Target = { id: string; x: number; y: number; row: HTMLElement; opened: number; keyboard: boolean };
export function useThreadMenu() {
  const [target, show] = useState<Target>();
  const timer = useRef<number>(undefined);
  const press = useRef({ x: 0, y: 0, consumed: false });
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, []);
  function events(id: string): HTMLAttributes<HTMLDivElement> {
    const open = (row: HTMLElement, x: number, y: number, keyboard = false) => {
      cancel();
      show({ id, x, y, row, keyboard, opened: Date.now() });
    };
    return {
      onContextMenu(e) {
        e.preventDefault();
        if (!press.current.consumed) open(e.currentTarget, e.clientX, e.clientY);
      },
      onKeyDown(e) {
        if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        open(e.currentTarget, r.left + 20, r.top + r.height / 2, true);
      },
      onPointerDown(e) {
        cancel();
        press.current = { x: e.clientX, y: e.clientY, consumed: false };
        if (e.pointerType !== 'touch' || !e.isPrimary) return;
        const row = e.currentTarget;
        timer.current = window.setTimeout(() => {
          if (!row.isConnected) return;
          press.current.consumed = true;
          open(row, press.current.x, press.current.y);
        }, 500);
      },
      onPointerMove(e) {
        if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 9) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onDragStartCapture: cancel,
      onClickCapture(e) {
        if (press.current.consumed && e.detail) {
          e.preventDefault();
          e.stopPropagation();
          press.current.consumed = false;
        }
      },
    };
  }
  function header(id: string, row: HTMLElement, keyboard: boolean) {
    const rect = row.getBoundingClientRect();
    show({ id, row, x: rect.left, y: rect.bottom + 5, opened: Date.now(), keyboard });
  }
  return { target, events, header, close: () => show(undefined) };
}

export function returnTime(at: number) {
  return new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

type Item = {
  label: string;
  icon: LucideIcon;
  hint?: string;
  divide?: boolean;
  disabled?: boolean;
  children?: Item[];
  run?: () => void;
};

function presets(now: number, choose: (at: number) => void): Item[] {
  function morning(days: number, hour = 9) {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    return d.setHours(hour, 0, 0, 0);
  }
  const options: [string, number][] = [
    ['1 hour', now + 3600000],
    ['This evening', morning(0, 18)],
    ['Tomorrow morning', morning(1)],
    ['Next week', morning(7)],
  ];
  return options
    .filter(([, at]) => at > now)
    .map(([label, at]) => ({ label, hint: returnTime(at), icon: Clock3, run: () => choose(at) }));
}

type Mode = 'hover' | 'pointer' | 'keyboard';
type Child = { index: number; button: HTMLElement; mode: Mode; leaving?: boolean };

function Panel({
  items,
  label,
  target,
  parent,
  mode = target.keyboard ? 'keyboard' : 'pointer',
  enter,
  exit,
  back,
  close,
  closing = false,
}: {
  items: Item[];
  label: string;
  target: Target;
  parent?: HTMLElement;
  mode?: Mode;
  enter?: () => void;
  exit?: () => void;
  back?: (keyboard?: boolean) => void;
  close: () => void;
  closing?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [child, setChild] = useState<Child>();
  const [replaced, setReplaced] = useState<Child>();
  const [keyboard, setKeyboard] = useState(mode === 'keyboard');
  const timer = useRef<number>(undefined);
  const cancel = () => clearTimeout(timer.current);
  useLayoutEffect(() => cancel, [closing]);
  const search = useRef({ word: '', at: 0 });
  const buttons = () => Array.from(ref.current!.querySelectorAll<HTMLButtonElement>('button:enabled'));
  const leave = (keyboard = false) => {
    cancel();
    if (!child || child.leaving) return;
    if (keyboard || child.mode !== 'hover') {
      setKeyboard(keyboard);
      (keyboard ? child.button : ref.current)?.focus({ preventScroll: true });
    }
    setChild({ ...child, leaving: true });
  };
  function open(next: Child) {
    setReplaced(child?.index === next.index ? undefined : child);
    setChild(next);
  }
  function drop(index: number) {
    setReplaced((old) => (old?.index === index ? undefined : old));
    setChild((old) => (old?.index === index && old.leaving ? undefined : old));
  }
  function schedule(next?: Child) {
    cancel();
    if (closing || (child && !child.leaving && child.mode !== 'hover')) return;
    if (next && child?.index === next.index) {
      if (child.leaving) setChild(next);
      return;
    }
    if (next || (child && !child.leaving))
      timer.current = window.setTimeout(() => (next ? open(next) : leave()), child ? 250 : 120);
  }
  useLayoutEffect(() => {
    const menu = ref.current!;
    if (!menu.matches(':popover-open')) menu.showPopover();
    const r = parent?.getBoundingClientRect();
    const x = r
      ? r.right + menu.offsetWidth + 12 <= innerWidth
        ? r.right + 5
        : r.left - menu.offsetWidth - 5
      : target.x;
    const y = r ? r.top - 6 : target.y;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
  }, [target, parent]);
  useLayoutEffect(() => {
    if (closing || mode === 'hover') return;
    setKeyboard(mode === 'keyboard');
    const menu = ref.current!;
    const first = menu.querySelector<HTMLButtonElement>(':scope > div > button:enabled');
    (mode === 'keyboard' && first ? first : menu).focus({ preventScroll: true });
  }, [target, mode, closing]);
  useLayoutEffect(() => {
    if (!closing) return;
    let active = true;
    Promise.allSettled(ref.current!.getAnimations().map((a) => a.finished)).then(() => {
      if (active) back?.();
    });
    return () => {
      active = false;
    };
  }, [closing]);
  return (
    <>
      <div
        className="dropdown-menu thread-menu"
        role="menu"
        tabIndex={-1}
        aria-label={label}
        ref={ref}
        popover="manual"
        inert={closing}
        data-keyboard={keyboard}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') enter?.();
        }}
        onPointerMove={(e) => {
          if (e.pointerType !== 'touch' && keyboard) setKeyboard(false);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'touch') return;
          setKeyboard(false);
          exit?.();
        }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          e.stopPropagation();
          cancel();
          setKeyboard(true);
          const all = buttons();
          const i = all.indexOf(document.activeElement as HTMLButtonElement);
          const key = e.key;
          let next: HTMLElement | undefined;
          if (key === 'Escape' || key === 'ArrowLeft') {
            if (child && !child.leaving) leave(true);
            else if (parent) back?.(true);
            else if (key === 'Escape') close();
          } else if (key === 'Tab') close();
          else if (key === 'Home') next = all[0];
          else if (key === 'End') next = all.at(-1);
          else if (key === 'ArrowDown') next = all[(i + 1) % all.length];
          else if (key === 'ArrowUp') next = all.at(i < 0 ? -1 : i - 1);
          else if (key === 'ArrowRight') {
            if (all[i]?.hasAttribute('aria-haspopup')) all[i].click();
          } else if (key.length === 1 && key !== ' ' && !e.metaKey && !e.ctrlKey) {
            const at = performance.now(),
              letter = key.toLowerCase();
            const last = at - search.current.at < 600 ? search.current.word : '';
            const word = last === letter ? letter : last + letter;
            search.current = { word, at };
            const start = i + Number(word.length === 1);
            next = [...all.slice(start), ...all.slice(0, start)].find((b) =>
              b.innerText.toLowerCase().startsWith(word),
            );
          } else return;
          e.preventDefault();
          if (next && child?.mode === 'hover') leave();
          next?.focus();
        }}
      >
        {parent && innerWidth < 620 && (
          <button role="menuitem" tabIndex={-1} onClick={(e) => back?.(!e.detail)}>
            <ChevronLeft size={15} />
            Back
          </button>
        )}
        {items.map(({ label, icon: Icon, divide, disabled, children, run, hint }, index) => (
          <div key={label + index}>
            {divide && <div role="separator" />}
            <button
              role="menuitem"
              tabIndex={-1}
              disabled={disabled}
              aria-haspopup={children ? 'menu' : undefined}
              aria-expanded={children ? child?.index === index && !child.leaving : undefined}
              onPointerEnter={(e) => {
                if (children && e.pointerType !== 'touch')
                  schedule({ index, button: e.currentTarget, mode: 'hover' });
              }}
              onPointerLeave={(e) => {
                if (children && e.pointerType !== 'touch') schedule();
              }}
              onClick={(e) => {
                cancel();
                if (child?.index === index && !child.leaving && child.mode !== 'hover')
                  return leave(!e.detail);
                if (children)
                  return open({
                    index,
                    button: e.currentTarget,
                    mode: e.detail ? 'pointer' : 'keyboard',
                  });
                close();
                run?.();
              }}
            >
              <Icon size={15} />
              <span>{label}</span>
              {hint && <small>{hint}</small>}
              {children && <ChevronRight size={14} />}
            </button>
          </div>
        ))}
      </div>
      {[replaced, child].map((entry) => {
        if (!entry) return null;
        const item = items[entry.index];
        if (!item?.children) return null;
        const leaving = entry !== child || entry.leaving;
        return (
          <Panel
            key={entry.index}
            parent={entry.button}
            mode={entry.mode}
            enter={cancel}
            exit={() => schedule()}
            target={target}
            label={item.label}
            items={item.children}
            close={close}
            closing={closing || leaving}
            back={leaving ? () => drop(entry.index) : leave}
          />
        );
      })}
    </>
  );
}

export function ThreadMenu({
  target,
  thread,
  projects,
  destinations,
  continueOn,
  close,
  send,
  rename,
  generate,
  generating,
  pick,
  move,
  open,
  disabled,
}: {
  target: Target;
  thread: SidebarThread;
  projects: ProjectThreads['projects'];
  destinations: { id: string; name: string }[];
  continueOn: (id: string) => void;
  close: () => void;
  send: (command: Command) => void;
  rename: () => void;
  generate: () => void;
  generating: boolean;
  pick: () => void;
  move: (project: string) => void;
  open: () => void;
  disabled: boolean;
}) {
  const [outgoing, hide] = useState<Item[]>();
  const closing = !!outgoing;
  const { id } = target;
  function dismiss() {
    hide(items);
    const row = target.row.isConnected
      ? target.row
      : document.querySelector('[data-thread-id="' + CSS.escape(id) + '"]');
    (row instanceof HTMLButtonElement ? row : row?.querySelector<HTMLElement>('.thread-link'))?.focus({
      preventScroll: true,
    });
  }
  useEffect(() => {
    if (closing) return;
    function outside(e: Event) {
      if (e.target instanceof Element && e.target.closest('.thread-menu')) return;
      dismiss();
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', outside);
    window.addEventListener('blur', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', outside);
      window.removeEventListener('blur', outside);
    };
  }, [closing]);
  const items: Item[] = [];
  if ('project' in thread) {
    items.push({
      label: thread.copy ? 'Open chat' : 'Open in ' + projects.find((p) => p.id === thread.project)?.name,
      icon: Folder,
      run: open,
      disabled,
    });
  } else {
    const snooze = (until: number | null) => send({ kind: 'snooze', id, until });
    items.push(
      {
        label: thread.pinned ? 'Unpin' : 'Pin',
        icon: thread.pinned ? PinOff : Pin,
        run: () => send({ kind: 'pin', id, pinned: !thread.pinned }),
      },
      { label: 'Rename', icon: Pencil, run: rename },
      { label: 'Write a new title', icon: Sparkles, run: generate, disabled: generating },
    );
    if (thread.snoozedUntil)
      items.push({ label: 'Wake now', icon: AlarmClock, divide: true, run: () => snooze(null) });
    items.push({
      label: thread.snoozedUntil ? 'Change time' : 'Snooze',
      icon: Clock3,
      divide: !thread.snoozedUntil,
      children: [
        ...presets(target.opened, snooze),
        { label: 'Pick a time…', icon: CalendarDays, divide: true, run: pick },
      ],
    });
    const destinations = projects.filter((p) => !p.current && p.id !== scratchProject);
    if (projectDesktop?.moveThread && destinations.length)
      items.push({
        label: 'Move to project',
        icon: FolderInput,
        children: destinations.map((p) => ({ label: p.name, icon: Folder, run: () => move(p.id) })),
      });
    items.push({
      label: thread.settled ? 'Move to Working' : 'Settle',
      icon: thread.settled ? RotateCcw : Check,
      divide: true,
      run: () => send({ kind: 'settle', id, settled: !thread.settled }),
    });
    if (busy(thread)) items.push({ label: 'Stop', icon: Square, run: () => send({ kind: 'stop', id }) });
    if (disabled) for (const item of items) item.disabled = true;
  }
  if (destinations.length && ('project' in thread ? !thread.copy : !thread.parent))
    items.push({
      label: 'Continue on…',
      icon: Monitor,
      disabled,
      children: destinations.map((c) => ({ label: c.name, icon: Monitor, run: () => continueOn(c.id) })),
    });
  return createPortal(
    <Panel
      label="Thread actions"
      items={outgoing ?? items}
      target={target}
      close={dismiss}
      closing={closing}
      back={close}
    />,
    document.body,
  );
}
