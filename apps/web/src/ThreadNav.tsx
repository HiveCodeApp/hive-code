import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import type { ThreadDrop, ThreadGroupName, ThreadOrder } from './threadOrder';
import type { Thread } from '../../../packages/contracts/src/index.ts';

function readOrder(key: string): ThreadOrder {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    const ids = (list: unknown) =>
      Array.isArray(list) && list.every((id) => typeof id === 'string') ? list : undefined;
    return { working: ids(saved.working), settled: ids(saved.settled) };
  } catch {
    return {};
  }
}

export function useThreadOrder(
  project: string | undefined,
  threads: Thread[] | undefined,
  arrived?: ThreadOrder,
) {
  const key = 'hive.threadOrder.' + project;
  const [saved, setSaved] = useState(() => ({ key, order: readOrder(key) }));
  if (saved.key !== key) setSaved({ key, order: readOrder(key) });
  const order = arrived ?? saved.order;
  const save = (next: ThreadOrder) => setSaved({ key, order: next });
  useEffect(() => {
    if (!threads || (!order.working && !order.settled)) return;
    // Forget rows that left a group, including automatic moves by scheduled checks.
    const group = new Map(threads.filter((t) => !t.snoozedUntil).map((t) => [t.id, !!t.settled]));
    const working = order.working?.filter((id) => group.get(id) === false);
    const settled = order.settled?.filter((id) => group.get(id) === true);
    if (working?.length !== order.working?.length || settled?.length !== order.settled?.length || arrived)
      setSaved({ key, order: { working, settled } });
  }, [threads, key, order, arrived]);
  useEffect(() => {
    if (!saved.order.working && !saved.order.settled) return;
    try {
      localStorage.setItem(saved.key, JSON.stringify(saved.order));
    } catch {
      // Private browsing can leave only the current window's ordering available.
    }
  }, [saved]);
  return { order, save };
}

function targetAt(
  event: DragEvent<HTMLElement>,
  source: HTMLElement,
): { element: HTMLElement; drop: ThreadDrop } | undefined {
  const hit = event.target as Element;
  if (hit.closest('.thread-load-more')) return;
  const section = hit.closest<HTMLElement>('[data-thread-group]');
  const group = section?.dataset.threadGroup as ThreadGroupName | undefined;
  if (!section || (group !== 'working' && group !== 'settled')) return;
  if (section.matches('.working-drop')) {
    if (source.dataset.status !== 'settled') return;
    // The open space follows the last visible Working card, even during search.
    const anchor = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        '#working-threads:not([inert]) > [data-thread-id]:not([data-remote],[data-pinned])',
      ),
    ).at(-1)?.dataset.threadId;
    return { element: section, drop: { group, anchor, after: !!anchor } };
  }
  let row = hit.closest<HTMLElement>('[data-thread-id]');
  // The space between cards belongs to the insertion point, too.
  if (!row && hit === section && section.matches('.thread-list')) {
    const rows = Array.from(section.querySelectorAll<HTMLElement>('[data-thread-id]'));
    row = rows.find((item) => item.getBoundingClientRect().top > event.clientY) ?? rows.at(-1) ?? null;
  }
  if (!row) return { element: section, drop: { group } };
  if (
    row.hasAttribute('data-remote') ||
    (group === 'working' && row.dataset.pinned !== source.dataset.pinned)
  )
    return;
  const rect = row.getBoundingClientRect();
  const offset = event.clientY - rect.top - rect.height / 2;
  // A center-to-center drag should swap adjacent cards in either direction.
  const after =
    Math.abs(offset) < 2
      ? !!(source.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)
      : offset > 0;
  return { element: row, drop: { group, anchor: row.dataset.threadId, after } };
}

export function ThreadNav({
  children,
  emptySettled,
  disabled,
  move,
}: {
  children: ReactNode;
  emptySettled: boolean;
  disabled: boolean;
  move: (id: string, drop: ThreadDrop) => void;
}) {
  const source = useRef<HTMLElement | null>(null);
  const marker = useRef<HTMLElement | null>(null);
  const clearMarker = () => {
    marker.current?.removeAttribute('data-drop');
    marker.current = null;
  };
  const finish = () => {
    clearMarker();
    source.current?.removeAttribute('data-dragging');
    source.current = null;
  };
  useEffect(() => {
    window.addEventListener('dragend', finish);
    window.addEventListener('drop', finish);
    return () => {
      window.removeEventListener('dragend', finish);
      window.removeEventListener('drop', finish);
    };
  }, []);
  return (
    <nav
      aria-label="Thread list"
      onDragStart={(event) => {
        const row = (event.target as Element).closest<HTMLElement>('[data-thread-id]');
        if (!row || disabled || !row.matches('[data-status]:not([data-remote],[data-status=snoozed])'))
          return event.preventDefault();
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-hive-thread', row.dataset.threadId!);
        source.current = row;
        row.dataset.dragging = '';
      }}
      onDragOver={(event) => {
        if (!source.current) return;
        const target = targetAt(event, source.current);
        if (disabled || !target || target.element === source.current) return clearMarker();
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (marker.current !== target.element) clearMarker();
        marker.current = target.element;
        marker.current.dataset.drop = target.drop.after ? 'after' : 'before';
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) clearMarker();
      }}
      onDrop={(event) => {
        const id = source.current?.dataset.threadId;
        if (!id || !source.current) return;
        event.preventDefault();
        const target = targetAt(event, source.current);
        finish();
        if (!disabled && target) move(id, target.drop);
      }}
      onKeyDown={(event) => {
        if (disabled || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        const link = event.target as HTMLElement;
        const row = link.closest<HTMLElement>('[data-thread-id]');
        if (!row || !link.matches('.thread-link[draggable=true]')) return;
        event.preventDefault();
        const after = event.key === 'ArrowDown';
        const direction = after ? 'nextElementSibling' : 'previousElementSibling';
        let adjacent = row[direction];
        while (adjacent?.hasAttribute('data-remote')) adjacent = adjacent[direction];
        const anchor = adjacent?.getAttribute('data-thread-id');
        if (anchor)
          move(row.dataset.threadId!, { group: row.dataset.status as ThreadGroupName, anchor, after });
      }}
    >
      {children}
      {emptySettled && (
        <div className="settled-drop" aria-hidden="true" data-thread-group="settled">
          <Check size={15} /> Move to Settled
        </div>
      )}
    </nav>
  );
}
