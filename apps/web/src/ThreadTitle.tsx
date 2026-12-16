import { Check, Pencil, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { invalidTitle, titleLimit } from '../../../packages/contracts/src/thread-title.ts';
import type { Thread } from '../../../packages/contracts/src/index.ts';

export function ThreadTitle({
  thread,
  disabled,
  rename,
}: {
  thread: Thread;
  disabled: boolean;
  rename: (title: string) => Promise<unknown>;
}) {
  const [draft, edit] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    edit(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  if (draft === undefined)
    return (
      <button
        className="thread-title"
        ref={trigger}
        aria-label="Rename thread"
        aria-description={thread.title}
        data-tip={'Rename thread · ' + thread.title}
        onClick={() => edit(thread.title)}
      >
        <span>{thread.title}</span>
        <Pencil size={13} />
      </button>
    );
  return <RenameThread initial={draft} disabled={disabled} close={close} rename={rename} />;
}

export function RenameThread({
  initial,
  disabled,
  close,
  rename,
}: {
  initial: string;
  disabled: boolean;
  close: () => void;
  rename: (title: string) => Promise<unknown>;
}) {
  const [draft, edit] = useState(initial);
  const name = draft.trim();
  const canSave = !disabled && name.length > 0 && !invalidTitle.test(name);
  return (
    <form
      className="thread-rename"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) close();
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (canSave && (await rename(name))) close();
      }}
    >
      <input
        aria-label="Thread name"
        autoFocus
        onFocus={(event) => event.target.select()}
        value={draft}
        maxLength={titleLimit}
        onChange={(event) => edit(event.target.value)}
      />
      <button className="gold" aria-label="Save name" data-tip="Save name" disabled={!canSave}>
        <Check size={16} />
      </button>
      <button type="button" aria-label="Cancel rename" data-tip="Cancel rename" onClick={close}>
        <X size={16} />
      </button>
    </form>
  );
}
