import { useLayoutEffect, type RefObject } from 'react';
import type { DraftFile, useAttachments } from './Attachments';
import { useDraftInput } from './DraftField';

export type MessageField = HTMLTextAreaElement | HTMLDivElement;
type FieldRef = RefObject<MessageField | null>;

// The browser owns the editable DOM (including IME and undo). Only real file
// nodes carry a marker. Plain text pasted from another app cannot create a file.
function read(fragment: DocumentFragment) {
  for (const chip of fragment.querySelectorAll<HTMLElement>('[data-marker]'))
    chip.replaceWith(chip.dataset.marker!);
  return fragment.textContent ?? '';
}

export function selection(el: MessageField) {
  if (el instanceof HTMLTextAreaElement) return [el.selectionStart, el.selectionEnd];
  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(el);
  if (!sel?.rangeCount || !el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    const end = read(range.cloneContents()).length;
    return [end, end];
  }
  const selected = sel.getRangeAt(0);
  range.setEnd(selected.startContainer, selected.startOffset);
  const start = read(range.cloneContents()).length;
  return [start, start + read(selected.cloneContents()).length];
}

export function place(el: MessageField, at: number) {
  el.focus();
  if (el instanceof HTMLTextAreaElement) return el.setSelectionRange(at, at);
  const sel = window.getSelection();
  for (const [i, node] of Array.from(el.childNodes).entries()) {
    const token = node instanceof HTMLElement && node.dataset.marker;
    const size = token ? token.length : (node.textContent?.length ?? 0);
    if (at <= size) {
      if (token || node.nodeType !== Node.TEXT_NODE) sel?.collapse(el, i + Number(at > 0));
      else sel?.collapse(node, at);
      return;
    }
    at -= size;
  }
  sel?.collapse(el, el.childNodes.length);
}

function chip({ marker, file }: DraftFile) {
  const el = document.createElement('span');
  el.className = 'inline-file';
  el.contentEditable = 'false';
  el.dataset.marker = marker;
  el.dataset.tip = file.name;
  el.setAttribute('role', 'img');
  const label = marker.slice(1, -1);
  const picture = label.startsWith('Image');
  if (picture) el.classList.add('inline-image');
  el.setAttribute('aria-label', label + ' ' + file.name);
  el.textContent = picture ? label : file.name;
  return el;
}

export function AttachmentEditor({
  box,
  draft,
  attachments,
}: {
  box: FieldRef;
  draft: string;
  attachments: ReturnType<typeof useAttachments>;
}) {
  const { files, change } = attachments;
  useDraftInput(box, (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = read(range.cloneContents());
    const remaining = files.filter((f) => el.querySelector('[data-id="' + f.id + '"]'));
    const caret = selection(el)[0];
    if (text.length > 32000) {
      change(draft, files, Math.min(caret, draft.length));
      return;
    }
    change(text, remaining, remaining.length ? undefined : caret);
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || el instanceof HTMLTextAreaElement) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    const nodes = el.querySelectorAll<HTMLElement>('[data-marker]');
    if (
      read(range.cloneContents()) === draft &&
      nodes.length === files.length &&
      files.every((item, i) => nodes[i].dataset.id === item.id)
    )
      return;
    const caret = document.activeElement === el ? selection(el)[0] : undefined;
    const children: (Node | string)[] = [];
    let offset = 0;
    for (const item of files) {
      const at = draft.indexOf(item.marker);
      const ref = chip(item);
      ref.dataset.id = item.id;
      children.push(draft.slice(offset, at), ref);
      offset = at + item.marker.length;
    }
    el.replaceChildren(...children, draft.slice(offset));
    if (caret !== undefined) place(el, caret);
  });
  return (
    <div
      ref={(el) => {
        box.current = el;
      }}
      role="textbox"
      aria-label="Message"
      aria-multiline="true"
      className="attachment-editor"
      contentEditable="plaintext-only"
    />
  );
}
