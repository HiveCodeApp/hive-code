import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import {
  FolderOpen,
  ChartColumn,
  GitCompare,
  Clock3,
  Monitor,
  Moon,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';

// A document transition paints above even a native modal. Retire the previous
// layer when switching surfaces, including a queued task leaving on its own.
export function finishTransition() {
  const transition = (document as Document & { activeViewTransition?: ViewTransition }).activeViewTransition;
  // Skipping before the browser has captured the next frame rejects ready
  // and can make React report a normal modal change as a failed transition.
  if (transition)
    void transition.ready.then(
      () => transition.skipTransition(),
      () => {},
    );
}

export function useModal(close: () => void) {
  const dialog = useRef<HTMLDialogElement>(null);
  async function dismiss(after?: () => void) {
    const el = dialog.current;
    if (!el?.open || el.inert) return;
    finishTransition();
    // Prevent a second Escape from closing the native dialog mid-transition.
    el.setAttribute('closedby', 'none');
    el.inert = true;
    await Promise.allSettled(el.getAnimations().map((animation) => animation.finished));
    if (dialog.current !== el) return;
    el.close();
    close();
    after?.();
  }
  return { dialog, dismiss };
}

export type ModalControls = ReturnType<typeof useModal>;

function outside(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

export function useDialogSurface({ dialog, dismiss }: ModalControls, open = true) {
  const backdrop = useRef(false);
  useLayoutEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    finishTransition();
    el.showModal();
    // A document transition escapes overflow clipping. Keep its images within
    // the dialog, below any fixed header, even when the list is scrolled.
    const content = el.querySelector<HTMLElement>('[data-transition-clip]');
    const clip = () => {
      const top = el.offsetTop + (content?.offsetTop ?? 0);
      // Without a root snapshot Chromium can give the transition layer a
      // zero-sized box. Clip to absolute dialog bounds, independent of that box.
      const right = `calc(100% - ${el.offsetLeft + el.offsetWidth}px)`;
      const bottom = `calc(100% - ${el.offsetTop + el.offsetHeight}px)`;
      document.documentElement.style.setProperty(
        '--dialog-clip',
        `inset(${top}px ${right} ${bottom} ${el.offsetLeft}px round 19px)`,
      );
    };
    const observer = new ResizeObserver(clip);
    observer.observe(el);
    if (content) observer.observe(content);
    window.addEventListener('resize', clip);
    clip();
    return () => {
      backdrop.current = false;
      finishTransition();
      observer.disconnect();
      window.removeEventListener('resize', clip);
      document.documentElement.style.removeProperty('--dialog-clip');
      el.close();
    };
  }, [dialog, open]);
  return {
    ref: dialog,
    // Clicks can be retargeted to the dialog when its contents move or
    // disappear between press and release. Only a true backdrop tap closes it.
    onPointerDownCapture(event: MouseEvent<HTMLDialogElement>) {
      backdrop.current = outside(event);
    },
    onClick(event: MouseEvent<HTMLDialogElement>) {
      const close = backdrop.current && outside(event);
      backdrop.current = false;
      if (close) void dismiss();
    },
  };
}

export function Modal({
  title,
  modal,
  children,
  actions,
  onEscape,
}: {
  title:
    | 'Projects'
    | 'Create project'
    | 'Open project'
    | 'Private keys'
    | 'Decision needed'
    | `Move to ${string}`
    | 'Continue from a copy?'
    | 'Settings'
    | 'Attachment'
    | 'Image preview'
    | 'Usage'
    | 'Computers'
    | 'Machine activity'
    | 'Task hardware'
    | 'Sleep thread'
    | 'Snooze until'
    | 'Schedule message'
    | 'Scheduled task'
    | 'Project changes'
    | 'Isolated changes';
  modal: ModalControls;
  children: ReactNode;
  actions?: ReactNode;
  onEscape?: () => void;
}) {
  const changes = title === 'Project changes' || title === 'Isolated changes';
  const closeLabel = changes
    ? 'Close changes'
    : title === 'Machine activity'
      ? 'Close machine panel'
      : 'Close ' + title.toLowerCase();
  const surface = useDialogSurface(modal);
  const { dismiss } = modal;
  return (
    <dialog
      {...surface}
      className="tool-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (onEscape) onEscape();
        else void dismiss();
      }}
    >
      <div className="tool-body">
        <div className="tool-title">
          {['Projects', 'Create project', 'Open project'].includes(title) ? (
            <FolderOpen size={19} />
          ) : changes ? (
            <GitCompare size={19} />
          ) : title === 'Usage' ? (
            <ChartColumn size={19} />
          ) : title === 'Settings' ? (
            <Settings size={19} />
          ) : title === 'Private keys' || title === 'Decision needed' ? (
            <ShieldCheck size={19} />
          ) : title === 'Sleep thread' ? (
            <Moon size={19} />
          ) : title === 'Snooze until' || title === 'Schedule message' || title === 'Scheduled task' ? (
            <Clock3 size={19} />
          ) : (
            <Monitor size={19} />
          )}
          <h2>{title}</h2>
          {actions}
          <button aria-label={closeLabel} onClick={() => void dismiss()}>
            <X size={17} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
