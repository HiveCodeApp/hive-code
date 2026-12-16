import { apiPath } from './api';
import { place, selection, type MessageField } from './AttachmentEditor';
import { FileText, Paperclip, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type KeyboardEvent } from 'react';
import {
  attachmentBytes,
  attachmentLimit,
  inTextOrder,
  type Attachment,
  type Upload,
} from '../../../packages/contracts/src/attachments';
import { Modal, useModal } from './Tools';
import './attachments.css';

export type DraftFile = { id: string; marker: string; file: File };
const image = (file: File) => ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);

export async function encodeFiles(files: DraftFile[]): Promise<Upload[]> {
  return Promise.all(
    files.map(async ({ file, marker }) => {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      return { name: file.name, marker, data };
    }),
  );
}

export function useAttachments(
  id: string,
  draft: string,
  box: RefObject<MessageField | null>,
  write: (text: string) => void,
  fail: (msg: string) => void,
) {
  const [drafts, set] = useState<Record<string, DraftFile[]>>({});
  const files = inTextOrder(draft, drafts[id] ?? []);
  const caret = useRef<{ id: string; at: number } | null>(null);
  useLayoutEffect(() => {
    const position = caret.current;
    caret.current = null;
    if (position?.id !== id) return;
    if (box.current) place(box.current, position.at);
  });
  function change(text: string, next = files, at?: number) {
    if (at !== undefined) caret.current = { id, at };
    if (next.length || drafts[id]?.length) set((prev) => ({ ...prev, [id]: inTextOrder(text, next) }));
    write(text);
  }
  function insert(list: FileList) {
    const el = box.current;
    if (!el || !list.length) return;
    const [start, end] = selection(el);
    const left = draft.slice(0, start),
      right = draft.slice(end);
    const kept = inTextOrder(left + right, files);
    const added = Array.from(list);
    if (added.some((f) => !f.size)) return fail('Empty files cannot be attached.');
    if (
      kept.length + added.length > attachmentLimit ||
      [...kept.map((f) => f.file), ...added].reduce((sum, f) => sum + f.size, 0) > attachmentBytes
    )
      return fail('Attach up to 8 files totaling 12 MB per message.');
    let number = 1;
    const fresh = added.map((file) => {
      while (draft.includes('[Image ' + number + ']') || draft.includes('[File ' + number + ']')) number++;
      return {
        id: crypto.randomUUID(),
        file,
        marker: '[' + (image(file) ? 'Image ' : 'File ') + number++ + ']',
      };
    });
    const before =
      left +
      (left && !/\s$/.test(left) ? ' ' : '') +
      fresh.map((f) => f.marker).join(' ') +
      (/^\s/.test(right) ? '' : ' ');
    if (before.length + right.length > 32000)
      return fail('Make room for attachment references in the message.');
    fail('');
    change(before + right, [...kept, ...fresh], before.length);
  }
  function remove({ marker }: DraftFile) {
    const at = draft.indexOf(marker);
    const end = at + marker.length + (draft[at + marker.length] === ' ' ? 1 : 0);
    change(
      draft.slice(0, at) + draft.slice(end),
      files.filter((f) => f.marker !== marker),
      at,
    );
  }
  function erase(e: KeyboardEvent) {
    const el = box.current;
    if (!el || !files.length || !['Delete', 'Backspace'].includes(e.key)) return;
    const [start, end] = selection(el);
    if (e.nativeEvent.isComposing || start !== end) return;
    const pos = start - (e.key === 'Backspace' ? 1 : 0);
    const file = files.find(
      (f) => pos >= draft.indexOf(f.marker) && pos < draft.indexOf(f.marker) + f.marker.length,
    );
    if (file) {
      e.preventDefault();
      remove(file);
    }
  }
  function moveToNew() {
    if (!files.length) return true;
    if (drafts['']?.length) {
      fail('Send or clear the attachments in New thread first.');
      return false;
    }
    set((prev) => ({ ...prev, '': files, [id]: [] }));
    return true;
  }
  function sent() {
    if (files.length) set((prev) => (prev[id] === drafts[id] ? { ...prev, [id]: [] } : prev));
  }
  const preview = (text?: string) =>
    drafts['']?.reduce((value, f) => value.replace(f.marker, f.file.name), text ?? '') ?? text;
  return { files, drafts, insert, remove, erase, change, moveToNew, sent, preview };
}

export function AttachButton({ insert }: { insert: (files: FileList) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        type="file"
        multiple
        hidden
        ref={input}
        onChange={(e) => {
          if (e.target.files) insert(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        className="attach-files"
        aria-label="Attach files"
        data-tip="Attach files or paste into the message"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => input.current?.click()}
      >
        <Paperclip size={16} />
      </button>
    </>
  );
}

function Preview({ src, name, marker }: { src: string; name: string; marker?: string }) {
  const [open, show] = useState(false);
  const modal = useModal(() => show(false));
  return (
    <>
      <button
        className="attachment-preview"
        aria-label={marker ? 'View ' + marker.slice(1, -1) + ' ' + name : 'View ' + name}
        data-tip={marker ? name : undefined}
        onClick={() => show(true)}
      >
        <img src={src} alt="" loading="lazy" />
        {marker && <span>{marker.slice(1, -1)}</span>}
      </button>
      {open && (
        <Modal title="Attachment" modal={modal}>
          <figure className="attachment-full">
            <img src={src} alt={name} />
            <figcaption>{name}</figcaption>
          </figure>
        </Modal>
      )}
    </>
  );
}

function FileLabel({ name }: { name: string }) {
  return (
    <span className="attachment-label" data-tip={name}>
      <FileText size={17} />
      <span>{name}</span>
    </span>
  );
}

function DraftPreview({ item: { marker, file } }: { item: DraftFile }) {
  const [url, set] = useState('');
  useEffect(() => {
    if (!image(file)) return;
    const src = URL.createObjectURL(file);
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return url ? <Preview src={url} name={file.name} marker={marker} /> : <FileLabel name={file.name} />;
}

export function AttachmentTray({ files, remove }: { files: DraftFile[]; remove: (item: DraftFile) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<Element, number>());
  const order = files.map((file) => file.id).join(',');
  useLayoutEffect(() => {
    const row = strip.current!;
    const previous = positions.current;
    const children = Array.from(row.children) as HTMLElement[];
    positions.current = new Map(children.map((child) => [child, child.offsetLeft]));
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const child of children) {
      const start = previous.get(child);
      if (start !== undefined && start !== child.offsetLeft && !reduce) {
        child.animate(
          [{ transform: 'translateX(' + (start - child.offsetLeft) + 'px)' }, { transform: 'none' }],
          { duration: 200, easing: 'ease-out' },
        );
      }
    }
    const added = children.findLast((child) => !previous.has(child));
    if (added)
      row.scrollTo({
        left: added.offsetLeft + added.offsetWidth - row.clientWidth,
        behavior: reduce ? 'instant' : 'smooth',
      });
  }, [order]);
  return (
    <div className="attachment-tray" data-open={!!files.length}>
      <div>
        <div className="attachment-strip" ref={strip}>
          {files.map((item) => (
            <div key={item.id} className="attachment-chip">
              <DraftPreview item={item} />
              <button
                aria-label={'Remove ' + (image(item.file) ? item.marker.slice(1, -1) : item.file.name)}
                data-tip="Remove attachment"
                onClick={() => remove(item)}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AttachedText({ text, files }: { text: string; files: Attachment[] }) {
  let cursor = 0;
  const items = inTextOrder(text, files).map((file) => {
    const start = text.indexOf(file.marker);
    const before = text.slice(cursor, start);
    cursor = start + file.marker.length;
    return (
      <span key={file.id}>
        {before}
        {file.type.startsWith('image/') ? (
          <Preview src={apiPath('/api/attachments/') + file.id} name={file.name} />
        ) : (
          <FileLabel name={file.name} />
        )}
      </span>
    );
  });
  return (
    <div className="attached-text">
      {items}
      {text.slice(cursor)}
    </div>
  );
}
