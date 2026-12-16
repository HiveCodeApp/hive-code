import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import type { PhoneCommand, PhoneSnapshot } from '../../../../packages/contracts/src/phone.ts';
import { invoke, PhoneError, type Link } from './keyring';

export function change(update: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) update();
  else startTransition(update);
}

type Connection = 'checking' | 'live' | 'waiting' | 'offline' | 'revoked' | 'away';
type Receipt = { id: string | null };
export type Send = (command: PhoneCommand) => Promise<boolean>;

export type Draft = { text: string; destination?: string; dictated?: boolean; projectName?: string };

// A new WebView can look up an unanswered receipt after the old one is
// destroyed. Persist only opaque ids scoped to this pairing and key. Drafts,
// answers and conversation history stay in memory, never in a replay queue.
function read(name: string) {
  try {
    const value = localStorage.getItem(name);
    return value && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value) ? value : undefined;
  } catch {
    return;
  }
}
function keep(name: string, value?: string) {
  try {
    if (value) localStorage.setItem(name, value);
    else localStorage.removeItem(name);
  } catch {
    /* A private session can disable storage. */
  }
}
// Only transition changes to the layout. Streaming text is kept live.
function layout(snapshot: PhoneSnapshot) {
  const d = snapshot.detail;
  return JSON.stringify([
    snapshot.draining,
    snapshot.writeFailed,
    snapshot.alerts,
    snapshot.voice,
    snapshot.projects,
    snapshot.accounts.map((a) => a.stamp),
    d
      ? [
          d.id,
          d.project,
          d.status,
          d.destination,
          d.approval?.id,
          !!d.stop,
          !!d.steer,
          !!d.queue,
          d.queued,
          d.reason,
          d.team?.map((member) => [member.id, member.status]),
          d.messages.map((m) => m.id),
        ]
      : snapshot.threads.map((t) => [
          t.id,
          t.project,
          t.status,
          t.queued,
          t.question,
          t.title,
          t.model,
          t.chatMode,
        ]),
  ]);
}
export function useProject(link: Link) {
  const base = 'hive.phone.' + link.audience + '.' + link.id;
  const last = base + '.thread',
    waiting = base + '.receipt',
    preference = base + '.project';
  const [project, setProject] = useState(() => {
    try {
      return link.all ? localStorage.getItem(preference) : null;
    } catch {
      return null;
    }
  });
  function remember(id: string) {
    keep(preference, id);
    setProject(id);
  }
  const [selected, select] = useState(() => read(last));
  const [snapshot, setSnapshot] = useState<PhoneSnapshot>();
  const [connection, connect] = useState<Connection>('checking');
  const [notice, setNotice] = useState('');
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [verified, verify] = useState(false);
  const previousLayout = useRef('');
  const drafts = useRef(new Map<string, Draft>()).current;
  const pendingDraft = useRef<string | undefined>(undefined);
  const [delivered, setDelivered] = useState(0);
  const [unknown, setUnknown] = useState(false);
  const pending = useRef(read(waiting));
  const writing = useRef(false),
    ready = useRef(false);
  const request = useRef<AbortController | null>(null);
  const visibility = useRef(0);
  const check = useCallback(() => {
    ready.current = false;
    verify(false);
    refresh((n) => n + 1);
  }, []);
  const open = useCallback(
    (id?: string, notice = '') => {
      keep(last, id);
      change(() => {
        select(id);
        setNotice(notice);
      });
    },
    [last],
  );
  // A command, a file preview or a state poll can be the first response
  // after revocation. Don't depend on a later successful poll to hide data.
  const revoked = useCallback(() => {
    ready.current = false;
    verify(false);
    setSnapshot(undefined);
    keep(waiting);
    keep(last);
    keep(preference);
    setProject(null);
    drafts.clear();
    pending.current = undefined;
    pendingDraft.current = undefined;
    setUnknown(false);
    setNotice('');
    connect('revoked');
  }, [waiting, last, preference, drafts]);
  const unpaired = connection === 'revoked';
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (unpaired) return;
    let alive = true,
      timer: number | undefined,
      reading: AbortController | undefined;
    let cursor: string | undefined;
    function clear() {
      clearTimeout(timer);
      reading?.abort();
      reading = undefined;
      ready.current = false;
    }
    function offline() {
      visibility.current++;
      clear();
      verify(false);
      connect('offline');
    }
    async function poll() {
      // navigator.onLine can be false even with a working private tunnel.
      // Only a successful signed read can enable controls.
      if (!alive || document.hidden || reading || writing.current) return;
      const controller = (reading = new AbortController());
      const { signal } = controller;
      let delay = 2000;
      try {
        // A missing HTTP response never causes a second write. Check the
        // original durable receipt with a new signature after reconnecting.
        if (pending.current) {
          const key = pending.current;
          const receipt = await invoke<Receipt>(link, { kind: 'receipt', key }, signal).catch((error) => {
            // A storage failure can make receipts unreadable while the host can
            // still show its last state. Keep the key and block another send.
            if (error instanceof PhoneError && error.status === 503) return { id: null };
            throw error;
          });
          if (signal.aborted || !alive || pending.current !== key) return;
          if (receipt.id) {
            if (read(waiting) === key) keep(waiting);
            pending.current = undefined;
            setUnknown(false);
            if (pendingDraft.current) {
              drafts.delete(pendingDraft.current);
              pendingDraft.current = undefined;
              setDelivered((v) => v + 1);
            }
            if (receipt.id !== selected) {
              open(receipt.id, 'Delivery confirmed.');
              return;
            }
            setNotice('Delivery confirmed.');
          } else setUnknown(true);
        }
        const next = await invoke<PhoneSnapshot | { unchanged: true }>(
          link,
          { kind: 'state', selected, cursor },
          signal,
        );
        if (signal.aborted || !alive) return;
        ready.current = true;
        if ('unchanged' in next) {
          connect('live');
          verify(true);
          return;
        }
        cursor = next.cursor;
        const shape = layout(next);
        const apply = () => {
          setSnapshot(next);
          connect('live');
          verify(true);
          if (selected && !next.detail) {
            keep(last);
            select(undefined);
          }
        };
        if (shape !== previousLayout.current) change(apply);
        else apply();
        previousLayout.current = shape;
      } catch (e) {
        if (signal.aborted || !alive) return;
        ready.current = false;
        verify(false);
        const status = e instanceof PhoneError ? e.status : 0;
        if (status === 403) {
          revoked();
          delay = 0;
        } else if (status === 425) {
          connect('waiting');
          delay = 1400;
        } else if (status === 423) {
          cursor = undefined;
          setSnapshot(undefined);
          connect('away');
          delay = 5000;
        } else {
          connect('offline');
          delay = 4000;
        }
      } finally {
        if (alive && reading === controller) {
          reading = undefined;
          if (delay) timer = window.setTimeout(poll, delay);
        }
      }
    }
    function resume() {
      clear();
      if (document.hidden) {
        offline();
        return;
      }
      cursor = undefined;
      verify(false);
      connect('checking');
      void poll();
    }
    window.addEventListener('offline', offline);
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('pagehide', offline);
    document.addEventListener('visibilitychange', resume);
    if (!document.hidden) void poll();
    else offline();
    return () => {
      alive = false;
      clear();
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('pagehide', offline);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [link, selected, revision, busy, open, last, waiting, unpaired, revoked]);

  const send: Send = async (command) => {
    if (!ready.current || writing.current || pending.current || document.hidden) return false;
    const another = read(waiting);
    if (another) {
      pending.current = another;
      pendingDraft.current = undefined;
      setUnknown(true);
      check();
      return false;
    }
    const key = crypto.randomUUID();
    const controller = (request.current = new AbortController());
    writing.current = true;
    ready.current = false;
    const view = visibility.current;
    let attempted = false;
    setBusy(true);
    setNotice('');
    try {
      const { id } = await invoke<{ id: string }>(
        link,
        { kind: 'command', key, command },
        controller.signal,
        () => {
          // A failed challenge or signature never left the phone as a command.
          // Remember only a write that could have reached the computer.
          if (document.hidden || view !== visibility.current) throw new PhoneError(0);
          const other = read(waiting);
          if (other) {
            pending.current = other;
            pendingDraft.current = undefined;
            setUnknown(true);
            throw new PhoneError(0, 'Check the previous request before sending.');
          }
          pending.current = key;
          pendingDraft.current =
            command.kind === 'create' ? 'new' : command.kind === 'send' ? command.id : undefined;
          keep(waiting, key);
          attempted = true;
        },
      );
      if (!id) throw new PhoneError(0);
      if (controller.signal.aborted) return false;
      pending.current = undefined;
      if (read(waiting) === key) keep(waiting);
      if (pendingDraft.current) drafts.delete(pendingDraft.current);
      pendingDraft.current = undefined;
      open(id);
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      if (error instanceof PhoneError && error.status === 403) {
        revoked();
        return false;
      }
      if (!attempted) {
        setNotice(
          error instanceof PhoneError && error.status !== 0
            ? error.message
            : 'Request wasn’t sent. Check your connection and try again.',
        );
      } else if (error instanceof PhoneError && error.status >= 400 && error.status < 500) {
        pending.current = undefined;
        pendingDraft.current = undefined;
        if (read(waiting) === key) keep(waiting);
        setNotice(error.message);
      } else {
        setNotice('Checking whether the computer received your request…');
        setUnknown(true);
      }
      return false;
    } finally {
      writing.current = false;
      if (!controller.signal.aborted) {
        setBusy(false);
        check();
      }
    }
  };
  function dismiss() {
    if (unknown) {
      if (read(waiting) === pending.current) keep(waiting);
      pending.current = undefined;
      pendingDraft.current = undefined;
      setUnknown(false);
      check();
    }
    change(() => setNotice(''));
  }
  const live =
    verified &&
    connection === 'live' &&
    !busy &&
    !unknown &&
    !snapshot?.draining &&
    !snapshot?.writeFailed &&
    (!selected || snapshot?.detail?.id === selected);
  return {
    drafts,
    project,
    remember,
    selected,
    open,
    connection,
    snapshot,
    busy,
    live,
    send,
    check,
    notice,
    unknown,
    dismiss,
    delivered,
    revoked,
  };
}
