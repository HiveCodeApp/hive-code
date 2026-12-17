import { useEffect, useRef, useState } from 'react';
import type { Thread } from '../../../../../packages/contracts/src/index.ts';
import { importId, rhythmRequest } from '../../../../../packages/contracts/src/rhythm.ts';

type Request = { key: string; thread: string; expires: number };
// A separate receipt per request lets two owner tabs finish in either order.
const prefix = 'arcade.rhythm.import.';
function pending(): Request[] {
  const items: Request[] = [];
  try {
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(prefix)) continue;
      const key = name.slice(prefix.length);
      const [thread, time] = (localStorage.getItem(name) ?? '').split('/');
      const expires = Number(time);
      if (
        importId.test(key) &&
        importId.test(thread) &&
        Number.isSafeInteger(expires) &&
        expires > Date.now()
      )
        items.push({ key, thread, expires });
      else localStorage.removeItem(name);
    }
  } catch {
    // Storage may be disabled. This tab can still finish an import.
  }
  return items;
}

// Watch thread transitions, not the filesystem or the assistant's text.
// A follow-up can supply missing permissions or fix a rejected pair.
export function useRhythmImports(threads?: readonly Thread[]) {
  const [requests, setRequests] = useState(pending);
  const [notice, show] = useState<{ key: string; text: string; failed?: boolean }>();
  const attempted = useRef(new Map<string, number>());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const completed = (event: StorageEvent) => {
      if (!event.key?.startsWith(prefix) || event.newValue !== null) return;
      const key = event.key.slice(prefix.length);
      setRequests((items) => items.filter((r) => r.key !== key));
      window.dispatchEvent(new Event('hive-rhythm-import'));
    };
    window.addEventListener('storage', completed);
    return () => window.removeEventListener('storage', completed);
  }, []);

  function submitted(text: string, thread: string) {
    const key = rhythmRequest(text.trim());
    if (!key) return;
    const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
    try {
      localStorage.setItem(prefix + key, thread + '/' + expires);
    } catch {
      // Keep tracking the submitted turn in memory.
    }
    setRequests((items) => [
      ...items.filter((r) => r.key !== key && r.expires > Date.now()),
      { key, thread, expires },
    ]);
  }

  useEffect(() => {
    if (!threads || busy) return;
    for (const { key, thread, expires } of requests) {
      const t = threads.find((item) => item.id === thread);
      if (
        !t ||
        t.retired ||
        t.status !== 'idle' ||
        expires <= Date.now() ||
        attempted.current.get(key) === t.updated
      )
        continue;
      attempted.current.set(key, t.updated);
      setBusy(true);
      void import('./importSong')
        .then(({ importSong }) => importSong(thread, key))
        .then((result) => {
          if (result === 'waiting') return;
          try {
            localStorage.removeItem(prefix + key);
          } catch {
            // The library checks the key before importing again.
          }
          setRequests((items) => items.filter((r) => r.key !== key));
          if (result !== 'saved')
            show({ key, text: result.title + ' is ready in Rooftop Rhythm → My videos.' });
        })
        .catch((error) => {
          const reason =
            error?.constructor === Error ? error.message : 'Check the local files and try again.';
          show({
            key: key + '-' + t.updated,
            failed: true,
            text: 'Rooftop Rhythm couldn’t import the song. ' + reason + ' You can also use Add files.',
          });
        })
        .finally(() => setBusy(false));
      break;
    }
  }, [threads, requests, busy]);

  return { submitted, notice, dismiss: () => show(undefined) };
}
