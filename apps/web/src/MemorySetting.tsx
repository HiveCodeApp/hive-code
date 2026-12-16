import { apiPath } from './api';
import { startTransition, useEffect, useRef, useState, ViewTransition } from 'react';
import { Download, Plus, RefreshCw } from 'lucide-react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import {
  memoryLimits,
  memoryNames,
  memoryScopes,
  memorySchema,
  type MemoryAction,
  type MemoryBook,
  type MemoryInput,
  type MemoryItem,
  type MemoryScope,
} from '../../../packages/contracts/src/personal.ts';
import { Dropdown } from './Dropdown';
import { RuntimeText } from './RuntimeCheck';
import './memory-setting.css';

const useByScope: Record<MemoryScope, string> = {
  project: 'The model can receive this when you start a local Normal chat in this project.',
  global:
    'Shared across all projects in this Hive home. The model can receive this when you start a local Normal chat.',
  agent: 'Only the selected specialist can use this memory, with its memory setting on.',
  thread: 'Hive can include this in the next message you queue in this thread. Live steering skips it.',
  swarm: 'The lead and its local workers can use this in the next round of the selected Swarm.',
};

type Fields = Omit<MemoryInput, 'scope'>;
const blank: Fields = { text: '', enabled: true, pinned: false };

function change(update: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) update();
  else startTransition(update);
}

function targets(state: Snapshot, scope: MemoryScope) {
  if (scope === 'agent') return (state.personal?.profiles ?? []).map((p) => ({ value: p.id, label: p.name }));
  if (scope !== 'thread' && scope !== 'swarm') return [];
  return state.threads
    .filter(
      (t) =>
        t.provider !== 'demo' &&
        !t.parent &&
        !t.schedule &&
        !t.scratch &&
        !t.retired &&
        !t.transferId &&
        !t.handoff &&
        !t.paired &&
        !t.pairedRound &&
        !t.personal?.skip &&
        (scope !== 'swarm' || t.workingSwarm),
    )
    .map((t) => ({
      value: t.id,
      label: t.title,
      description: t.provider + ' · ' + t.id.slice(0, 8),
    }));
}

function entries(book: MemoryBook | undefined, scope: MemoryScope) {
  return (book?.items ?? [])
    .filter((m) => m.scope === scope)
    .sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
    );
}

function download(book: MemoryBook, scope: MemoryScope) {
  const data = JSON.stringify({ ...book, items: entries(book, scope) }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hive-' + memoryNames[scope].toLowerCase() + '-memories.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MemorySetting({ state }: { state: Snapshot }) {
  const [scope, setScope] = useState<MemoryScope>('project');
  const [book, setBook] = useState<MemoryBook>();
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(true);
  const [confirming, confirm] = useState<'reload' | 'forget'>();
  const [message, notice] = useState('');
  const [error, fail] = useState('');
  const request = useRef<AbortController | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const shared = scope === 'global';
  const latest = shared ? state.personal?.globalVersion : state.personal?.memoryVersion;
  const outdated = !!book && latest !== undefined && latest > book.version;
  const tried = useRef('');
  const available = !shared || !!state.personal?.global;
  const items = entries(book, scope);
  const saved = items.find((m) => m.id === selected);
  const original = saved ?? blank;
  const dirty =
    draft.text !== original.text ||
    draft.target !== original.target ||
    draft.enabled !== original.enabled ||
    draft.pinned !== original.pinned;
  const full = book && book.items.length >= memoryLimits.entries;
  const targeted = scope !== 'project' && !shared;
  const options = targets(state, scope);
  const label = (id: string) => options.find((option) => option.value === id)?.label;
  const missing = !!draft.target && !label(draft.target);
  const canSave =
    !outdated &&
    book &&
    available &&
    dirty &&
    !!draft.text.trim() &&
    (saved || !full) &&
    (!targeted || (draft.target && !missing));

  function select(item?: MemoryItem, status = '') {
    setSelected(item?.id ?? '');
    setDraft(
      item ? { text: item.text, target: item.target, enabled: item.enabled, pinned: item.pinned } : blank,
    );
    confirm(undefined);
    fail('');
    notice(status);
  }

  function switchScope(next: MemoryScope) {
    if (dirty || busy) return;
    change(() => {
      setScope(next);
      // Never display or write the old book while changing storage locations.
      if (shared !== (next === 'global')) {
        setBusy(true);
        setBook(undefined);
        select();
      } else select(entries(book, next)[0]);
    });
  }

  async function sync(action?: MemoryAction, refresh = false) {
    if (request.current || !available) return;
    const controller = (request.current = new AbortController());
    const { signal } = controller;
    setBusy(true);
    confirm(undefined);
    try {
      const response = await fetch(
        shared ? apiPath('/api/personal/global') : apiPath('/api/personal/memory'),
        {
          signal,
          ...(action && {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(action),
          }),
        },
      );
      if (!response.ok) {
        const reason = await response.json().catch(() => undefined);
        if (!signal.aborted)
          fail(
            response.status === 409 && (!reason || reason === 'Settings changed. Reload before saving.')
              ? 'Memories changed. Copy any edits before reloading.'
              : typeof reason === 'string'
                ? reason
                : 'Could not update memories. Try reloading.',
          );
        return;
      }
      const data = memorySchema.parse(await response.json());
      if (signal.aborted) return;
      if (data.items.some((m) => (m.scope === 'global') !== shared)) throw Error();
      const next = entries(data, scope);
      const current =
        action?.kind === 'write' && !action.id
          ? next.find((m) => !items.some((old) => old.id === m.id))
          : next.find((m) => m.id === selected);
      change(() => {
        if (refresh && dirty && (!selected || current)) {
          // Retain an unrelated draft. Never overwrite a newer revision of
          // the same note and never keep a deleted note in the editor.
          if (current?.revision !== saved?.revision)
            fail('Memories changed. Copy any edits before reloading.');
          else setBook(data);
          return;
        }
        setBook(data);
        select(
          current ?? next[0],
          action?.kind === 'write' ? 'Memory saved' : action?.kind === 'forget' ? 'Memory forgotten' : '',
        );
      });
    } catch {
      if (!signal.aborted) fail('Could not confirm the saved memories. Reload to check.');
    } finally {
      if (!signal.aborted) {
        request.current = null;
        change(() => setBusy(false));
      }
    }
  }

  useEffect(() => {
    void sync();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [shared, available]);
  useEffect(() => {
    if (!outdated || busy || !available || request.current) return;
    const key = String(shared) + ':' + latest;
    if (tried.current === key) return;
    tried.current = key;
    void sync(undefined, true);
  }, [outdated, busy, available, latest, shared]);

  function edit(patch: Partial<Fields>) {
    setDraft({ ...draft, ...patch });
    notice('');
    confirm(undefined);
  }

  const reload = confirming === 'reload' ? 'Discard changes and reload' : 'Reload memories';
  function status() {
    if (confirming === 'reload') return 'Reload again to discard your changes.';
    if (confirming === 'forget') return 'Forget this memory? History and backups can keep copies.';
    if (!available) return 'Global memory is unavailable.';
    if (busy) return book ? 'Updating memories…' : 'Loading memories…';
    if (error || message) return error || message;
    if (missing) return 'Target unavailable. You can still export or forget this memory.';
    if (targeted && !options.length)
      return 'No available ' + memoryNames[scope].toLowerCase() + 's in this project.';
    if (dirty) return 'Unsaved changes';
    if (full) return 'Storage full. Forget a memory to add another.';
    return 'Leave out credentials and other secrets.';
  }

  return (
    <fieldset className="workspace-list memory-setting" aria-label="Saved memories" disabled={busy}>
      <div className="workspace-bar">
        <label
          className="workspace-auto"
          data-tip={shared ? 'Across all projects' : 'Includes specialist, thread and Swarm memories'}
        >
          <input
            type="checkbox"
            role="switch"
            checked={book?.enabled ?? false}
            disabled={!book || dirty || !available}
            onChange={(e) =>
              book && void sync({ kind: 'toggle', version: book.version, enabled: e.target.checked })
            }
          />
          <RuntimeText text={shared ? 'Use global memories' : 'Use project memories'} />
        </label>
        <small>
          <RuntimeText text={(book?.items.length ?? 0) + ' / ' + memoryLimits.entries} />
        </small>
        <button
          type="button"
          disabled={!book || !items.length || dirty || !available || outdated}
          data-tip={'Export ' + memoryNames[scope] + ' memories as JSON'}
          onClick={() => book && download(book, scope)}
        >
          <Download size={14} aria-hidden />
          Export memories
        </button>
        <button
          type="button"
          aria-label={reload}
          data-tip={reload}
          disabled={!available}
          onBlur={() => confirm(undefined)}
          onClick={() => (dirty && confirming !== 'reload' ? confirm('reload') : void sync())}
        >
          <RefreshCw size={14} className={busy ? 'spinning' : ''} />
        </button>
      </div>
      <div className="memory-pickers">
        <Dropdown
          aria-label="Memory scope"
          value={scope}
          options={memoryScopes
            .filter((s) => s !== 'global' || state.personal?.global)
            .map((s) => ({ value: s, label: memoryNames[s] }))}
          disabled={dirty || busy}
          onChange={(s) => switchScope(s as MemoryScope)}
        />
        <Dropdown
          aria-label="Saved memory"
          value={selected}
          disabled={busy || dirty || !items.length}
          options={[
            ...(!selected
              ? [{ value: '', label: items.length ? 'New memory' : 'No saved memories', disabled: true }]
              : []),
            ...items.map((m) => ({
              value: m.id,
              label: m.text.replace(/\s+/g, ' ').slice(0, 100),
              description: [
                m.target && (label(m.target) ?? 'Unavailable'),
                m.pinned && 'Pinned',
                m.enabled ? 'Enabled' : 'Off',
                'Revision ' + m.revision,
              ]
                .filter(Boolean)
                .join(' · '),
            })),
          ]}
          onChange={(id) => change(() => select(items.find((m) => m.id === id)))}
        />
        <button
          type="button"
          disabled={!book || dirty || full || !available}
          onClick={() => {
            change(() => select());
            editor.current?.focus();
          }}
        >
          <Plus size={14} aria-hidden />
          New memory
        </button>
      </div>
      <ViewTransition default="memory-fields">
        <div>
          <p className="memory-use" data-shared={shared}>
            {useByScope[scope]}
          </p>
          {targeted && (
            <div className="memory-target">
              <span>{memoryNames[scope]}</span>
              <Dropdown
                aria-label="Memory target"
                disabled={busy || !!saved || !options.length}
                value={draft.target ?? ''}
                options={[
                  ...(!draft.target || missing
                    ? [
                        {
                          value: draft.target ?? '',
                          disabled: true,
                          label: missing
                            ? 'Unavailable · ' + draft.target?.slice(0, 8)
                            : 'Choose a ' + memoryNames[scope].toLowerCase(),
                        },
                      ]
                    : []),
                  ...options,
                ]}
                onChange={(target) => edit({ target })}
              />
            </div>
          )}
          <label className="context-notes">
            <span>
              Memory text
              <small aria-hidden>
                {draft.text.length} / {memoryLimits.text}
              </small>
            </span>
            <textarea
              ref={editor}
              rows={3}
              maxLength={memoryLimits.text}
              value={draft.text}
              aria-label="Memory text"
              disabled={!book || missing || !available}
              placeholder="Remember a preference or decision."
              onChange={(e) => edit({ text: e.target.value })}
            />
          </label>
          <div className="memory-flags">
            <label className="workspace-auto">
              <input
                type="checkbox"
                role="switch"
                checked={draft.enabled}
                disabled={!book || missing || !available}
                onChange={(e) => edit({ enabled: e.target.checked })}
              />
              Enabled
            </label>
            <label className="workspace-auto" data-tip="Consider this memory first when context is limited">
              <input
                type="checkbox"
                role="switch"
                checked={draft.pinned}
                disabled={!book || missing || !available}
                onChange={(e) => edit({ pinned: e.target.checked })}
              />
              Pinned
            </label>
            <small>
              <RuntimeText
                text={
                  saved
                    ? 'You · Settings · Revision ' +
                      saved.revision +
                      ' · ' +
                      new Date(saved.updatedAt).toLocaleDateString()
                    : 'New entry'
                }
              />
            </small>
          </div>
        </div>
      </ViewTransition>
      <div className="context-actions">
        <small role={error && !confirming ? 'alert' : 'status'}>
          <RuntimeText text={status()} />
        </small>
        <button
          type="button"
          disabled={!dirty && (!book || !saved || !available)}
          className={confirming === 'forget' ? 'danger' : undefined}
          onBlur={() => confirm(undefined)}
          onClick={() => {
            if (dirty) change(() => select(saved));
            else if (confirming === 'forget' && book && saved)
              void sync({ kind: 'forget', version: book.version, id: saved.id });
            else confirm('forget');
          }}
        >
          <RuntimeText
            text={dirty ? 'Discard changes' : confirming === 'forget' ? 'Confirm forget' : 'Forget memory'}
          />
        </button>
        <button
          type="button"
          className="gold"
          disabled={!canSave}
          onClick={() =>
            book &&
            canSave &&
            void sync({ kind: 'write', version: book.version, id: saved?.id, value: { scope, ...draft } })
          }
        >
          Save memory
        </button>
      </div>
      <small className="memory-footnote">
        <RuntimeText
          text={
            (state.personal?.context === false
              ? 'Project context is off. Enable it to use memories here.'
              : 'Demos, scheduled runs and paired tasks skip memories.') +
            ' Earlier chats, provider sessions and backups may keep copies.'
          }
        />
      </small>
    </fieldset>
  );
}
