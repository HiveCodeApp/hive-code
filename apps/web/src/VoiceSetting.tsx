import { apiPath } from './api';
import { useEffect, useRef, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import { dictionarySchema, memoryLimits, type Dictionary } from '../../../packages/contracts/src/personal.ts';
import { Dropdown } from './Dropdown';
import { savePlaybackVoice, usePlaybackVoice } from './ReadAloud';
import { RuntimeText } from './RuntimeCheck';
import './voice-setting.css';
import { finishAfterPause } from './Dictation';

function PlaybackSetting() {
  const { key, voices } = usePlaybackVoice(true);
  const [failed, setFailed] = useState(false);
  const list = [...voices];
  const first =
    list.find(([, v]) => v.default) ?? list.find(([, v]) => v.lang === navigator.language) ?? list[0];
  const selected = key || first?.[0] || '';
  const change = (next: string) => setFailed(!savePlaybackVoice(next));
  const status = failed
    ? 'Could not save this voice on this device. Try again.'
    : !voices.size
      ? 'No local voices available on this device.'
      : !voices.has(selected)
        ? 'Choose another local voice to resume playback.'
        : 'Use Read aloud on a reply to play it on this device. Playback never starts automatically.';
  return (
    <div className="workspace-list playback-setting">
      <div className="workspace-bar">
        <label className="workspace-auto">
          <input
            type="checkbox"
            role="switch"
            checked={!!key}
            disabled={!key && !voices.size}
            onChange={(event) => change(event.target.checked ? selected : '')}
          />
          Read replies aloud
        </label>
        <Dropdown
          aria-label="Playback voice"
          disabled={!key || !voices.size}
          value={selected}
          onChange={change}
          options={[
            ...(!voices.has(selected)
              ? [{ value: selected, label: 'Voice unavailable', disabled: true }]
              : []),
            ...list.map(([value, voice]) => ({ value, label: voice.name + ' · ' + voice.lang })),
          ]}
        />
      </div>
      <p role="status">
        <RuntimeText text={status} />
      </p>
    </div>
  );
}

const endpoint = apiPath('/api/personal/dictionary');
type Entry = Dictionary['entries'][number];
const blank: Entry = { heard: '', written: '' };
const fields = {
  heard: { label: 'Heard', hint: 'high five', limit: 72 },
  written: { label: 'Written', hint: 'Hive', limit: 96 },
};

function DictionarySetting({ project }: { project: string }) {
  const [saved, setSaved] = useState<Dictionary>();
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState(blank);
  const [previous, setPrevious] = useState<Entry>();
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [deleting, setDeleting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const session = useRef<AbortController>(undefined);
  const entries = saved?.entries ?? [];
  const current = entries.find((entry) => entry.heard === selected) ?? blank;
  const dirty = draft.heard !== current.heard || draft.written !== current.written;
  const heard = draft.heard.trim();
  const written = draft.written.trim();
  const duplicate = entries.some(
    (entry) => entry !== current && entry.heard.toLowerCase() === heard.toLowerCase(),
  );
  const full = entries.length >= memoryLimits.terms;

  function select(entry: Entry, status = '') {
    if (entry !== draft && !matchMedia('(prefers-reduced-motion: reduce)').matches) setPrevious(draft);
    setSelected(entry.heard);
    setDraft(entry);
    setDeleting(false);
    setMessage(status);
  }

  async function sync(action: 'load' | 'save' | 'delete') {
    const signal = session.current?.signal;
    setBusy(true);
    setDeleting(false);
    try {
      const next = [...entries];
      if (action === 'save') next[selected ? entries.indexOf(current) : entries.length] = { heard, written };
      if (action === 'delete') next.splice(entries.indexOf(current), 1);
      let response = await fetch(
        endpoint,
        action === 'load'
          ? { signal }
          : {
              signal,
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ version: saved?.version, entries: next }),
            },
      );
      const conflict = response.status === 409 && action !== 'load';
      if (conflict) {
        const reason = await response.json().catch(() => undefined);
        if (typeof reason === 'string' && !reason.includes('changed')) {
          if (!signal?.aborted) setMessage(reason);
          return;
        }
        response = await fetch(endpoint, { signal });
      }
      if (!response.ok) {
        if (!signal?.aborted)
          setMessage(
            response.status === 400
              ? 'Check the spelling and leave out credentials.'
              : 'Could not reach the dictionary. Try again.',
          );
        return;
      }
      const data = dictionarySchema.parse(await response.json());
      if (signal?.aborted) return;
      setSaved(data);
      window.dispatchEvent(new CustomEvent('hive:dictionary', { detail: { project, document: data } }));
      const target = data.entries.find(
        (entry) => entry.heard === (action === 'save' && !conflict ? heard : selected),
      );
      if (conflict && dirty) {
        setSelected(target?.heard ?? '');
        setMessage('Dictionary changed elsewhere. Review your spelling before saving again.');
        return;
      }
      select(
        target ?? data.entries[0] ?? blank,
        conflict
          ? 'Dictionary changed elsewhere. Review the latest spellings.'
          : action === 'save'
            ? 'Spelling saved'
            : action === 'delete'
              ? 'Spelling deleted'
              : '',
      );
    } catch {
      if (!signal?.aborted) setMessage('Could not reach the dictionary. Try again.');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    void sync('load');
    return () => controller.abort();
  }, []);

  const status = deleting
    ? 'Delete this spelling?'
    : message ||
      (duplicate
        ? 'This phrase already has a spelling.'
        : dirty
          ? 'Save changes before closing Settings.'
          : full
            ? 'Delete a spelling to add another.'
            : 'Use words or phrases. Leave out credentials.');

  return (
    <fieldset className="workspace-list voice-dictionary" aria-label="Project dictionary" disabled={busy}>
      <b>Project dictionary</b>
      <p>Correct words in dictated drafts for this project. You can edit the text before sending.</p>
      <div className="workspace-bar">
        <Dropdown
          aria-label="Dictionary entries"
          value={selected}
          disabled={!entries.length || dirty}
          onChange={(value) => select(entries.find((entry) => entry.heard === value)!)}
          options={[
            ...(!selected
              ? [{ value: '', label: entries.length ? 'New spelling' : 'No saved spellings', disabled: true }]
              : []),
            ...entries.map((entry) => ({
              value: entry.heard,
              label: entry.heard,
              description: entry.written,
              summary: entry.heard + ' → ' + entry.written,
            })),
          ]}
        />
        <small>
          <RuntimeText text={entries.length + ' / ' + memoryLimits.terms} />
        </small>
        <button
          type="button"
          className="new-spelling"
          disabled={!saved || dirty || full}
          onClick={() => {
            select(blank);
            input.current?.focus();
          }}
        >
          <Plus size={14} aria-hidden />
          New spelling
        </button>
        <button
          type="button"
          aria-label="Reload dictionary"
          data-tip="Reload dictionary"
          disabled={dirty}
          onClick={() => void sync('load')}
        >
          <RefreshCw size={14} className={busy ? 'spinning' : ''} />
        </button>
      </div>
      <div className="voice-spellings">
        {(['heard', 'written'] as const).map((field) => (
          <label key={field}>
            {fields[field].label}
            <span className="voice-term">
              {previous && (
                <span key={previous[field]} aria-hidden onAnimationEnd={() => setPrevious(undefined)}>
                  {previous[field] || fields[field].hint}
                </span>
              )}
              <input
                ref={field === 'heard' ? input : undefined}
                aria-label={fields[field].label}
                aria-invalid={field === 'heard' && duplicate}
                placeholder={fields[field].hint}
                maxLength={fields[field].limit}
                autoComplete="off"
                disabled={!saved}
                value={draft[field]}
                onChange={(event) => {
                  const value = event.target.value.replace(/[\p{Cc}\p{Cf}\p{Surrogate}\u2028\u2029]/gu, ' ');
                  setDraft({ ...draft, [field]: value });
                  setDeleting(false);
                  setMessage('');
                }}
              />
            </span>
          </label>
        ))}
      </div>
      <div className="context-actions">
        <small role="status">
          <RuntimeText text={status} />
        </small>
        <button
          type="button"
          data-danger={deleting}
          disabled={!selected && !dirty}
          onBlur={() => setDeleting(false)}
          onClick={() => {
            if (dirty) select(current);
            else if (deleting) void sync('delete');
            else setDeleting(true);
          }}
        >
          <RuntimeText text={dirty ? 'Discard changes' : deleting ? 'Confirm delete' : 'Delete spelling'} />
        </button>
        <button
          type="button"
          className="gold"
          disabled={!saved || !dirty || !heard || !written || duplicate || (!selected && full)}
          onClick={() => void sync('save')}
        >
          Save spelling
        </button>
      </div>
    </fieldset>
  );
}

export function VoiceSetting({ state }: { state: Snapshot }) {
  const [pause, setPause] = useState(finishAfterPause);
  const [failed, fail] = useState(false);
  return (
    <div className="voice-settings">
      <div className="workspace-list pause-setting">
        <label className="workspace-auto">
          <input
            type="checkbox"
            role="switch"
            checked={pause}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              try {
                localStorage.setItem('hive.voice.pause', checked ? 'yes' : 'no');
                setPause(checked);
                fail(false);
              } catch {
                fail(true);
              }
            }}
          />
          Finish after a pause
        </label>
        <p>
          <RuntimeText
            text={
              failed
                ? 'Could not save the recording preference.'
                : 'Stop after about two seconds of silence and keep the text as a draft. Tap or hold Ctrl / ⌘ + Shift + D to dictate.'
            }
          />
        </p>
      </div>
      <PlaybackSetting />
      {!state.scratchWorkspace && <DictionarySetting project={state.project} />}
    </div>
  );
}
