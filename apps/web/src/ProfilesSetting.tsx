import { apiPath } from './api';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import {
  memoryLimits,
  profileAction,
  profileInput,
  specialistBookSchema,
  type PersonalProfile,
  type ProfileAction,
  type ProfileInput,
  type SpecialistBook,
} from '../../../packages/contracts/src/personal.ts';
import { accountOption, Dropdown } from './Dropdown';
import { byCost, modelLabel, modelName } from './modelName';
import { useModelCatalogs } from './Picker';
import { RuntimeText } from './RuntimeCheck';
import './profiles-setting.css';

const empty: ProfileInput = {
  name: '',
  instructions: '',
  skills: '',
  access: 'ask',
  maxAgents: 0,
  memory: true,
  enabled: true,
};
const fields = {
  name: { label: 'Specialist name', hint: 'Release reviewer', limit: 48 },
  instructions: {
    label: 'Instructions',
    hint: 'Flag breaking changes and cite affected files.',
    limit: 1200,
  },
  skills: { label: 'Skills (optional)', hint: 'Describe preferred methods or checks.', limit: 500 },
};
const policy = [
  { value: 'ask', label: 'Ask first' },
  { value: 'read-only', label: 'Read only' },
  { value: 'inherit', label: 'Use thread settings' },
];

// Only the editable fields go back to the server. Hive owns the revision and history.
function editable(profile?: PersonalProfile): ProfileInput {
  if (!profile) return empty;
  const { name, instructions, skills, access, maxAgents, memory, enabled, preference } = profile;
  return { name, instructions, skills, access, maxAgents, memory, enabled, preference };
}

export function ProfilesSetting({ state }: { state: Snapshot }) {
  const [book, setBook] = useState<SpecialistBook>();
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState(empty);
  const [previous, setPrevious] = useState<ProfileInput>();
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [stale, setStale] = useState(false);
  const [confirming, setConfirming] = useState<'reload' | 'forget'>();
  const nameInput = useRef<HTMLInputElement>(null);
  const items = book?.items ?? [];
  const current = items.find((item) => item.id === selected);
  const dirty = JSON.stringify(draft) !== JSON.stringify(editable(current));
  const full = items.length >= memoryLimits.profiles;
  const duplicate = items.some(
    (item) => item !== current && item.name.toLowerCase() === draft.name.trim().toLowerCase(),
  );
  const parsed = profileInput.safeParse({ ...draft, skills: draft.skills.trim() });
  const accounts = state.accounts.filter((a) => a.connected && a.verified && !a.mismatch);
  const preference = draft.preference;
  const account = accounts.find((a) => a.id === preference?.accountId && a.provider === preference.provider);
  const catalogs = useModelCatalogs(account?.id ?? '');
  const catalog = account && catalogs[account.id];
  const models = byCost(
    (catalog ?? []).filter(
      (m) => m.id && profileInput.shape.preference.safeParse({ ...preference, model: m.id }).success,
    ),
  );
  const missingModel = !!preference?.model && !models.some((m) => m.id === preference.model);
  const unavailable = (!!preference && !account) || missingModel;

  function select(profile?: PersonalProfile, status = '') {
    const next = editable(profile);
    if (
      JSON.stringify(next) !== JSON.stringify(draft) &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      setPrevious(draft);
    setSelected(profile?.id ?? '');
    setDraft(next);
    setConfirming(undefined);
    setMessage(status);
  }

  function edit(patch: Partial<ProfileInput>) {
    setConfirming(undefined);
    setMessage('');
    setDraft({ ...draft, ...patch });
  }

  async function sync(action?: ProfileAction, signal?: AbortSignal) {
    setBusy(true);
    setConfirming(undefined);
    try {
      const response = await fetch(
        apiPath('/api/personal/specialists'),
        action
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(profileAction.parse(action)),
            }
          : { signal },
      );
      const body: unknown = await response.json();
      if (signal?.aborted) return;
      if (!response.ok) {
        if (response.status === 409 && (typeof body !== 'string' || /changed|reload|stale/i.test(body)))
          setStale(true);
        setMessage(typeof body === 'string' ? body : 'Reload specialists and try again.');
        return;
      }
      const data = specialistBookSchema.parse(body);
      setBook(data);
      setStale(false);
      const target = data.items.find((item) =>
        action?.kind === 'write' && !action.id ? item.name === action.value.name : item.id === selected,
      );
      select(
        target ?? data.items[0],
        action?.kind === 'write' ? 'Profile saved' : action?.kind === 'forget' ? 'Profile forgotten' : '',
      );
      if (action) window.dispatchEvent(new Event('hive:specialists'));
    } catch {
      if (!signal?.aborted) setMessage('Could not reach Hive. Reload to check what was saved.');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void sync(undefined, controller.signal);
    return () => controller.abort();
  }, []);

  function field(key: keyof typeof fields) {
    const { label, hint, limit } = fields[key];
    const props = {
      'aria-label': label,
      placeholder: hint,
      maxLength: limit,
      disabled: !book,
      value: draft[key],
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        edit({ [key]: event.target.value }),
    };
    return (
      <label className="profile-field">
        {label}
        <span className="profile-entry">
          {previous && (
            <span key={previous[key]} aria-hidden onAnimationEnd={() => setPrevious(undefined)}>
              {previous[key] || hint}
            </span>
          )}
          {key === 'name' ? (
            <input {...props} ref={nameInput} autoComplete="off" aria-invalid={duplicate} />
          ) : (
            <textarea {...props} rows={3} />
          )}
        </span>
      </label>
    );
  }

  const issue =
    (stale && 'Specialists changed. Reload before saving.') ||
    (duplicate && 'Choose a unique specialist name.') ||
    (preference && !account && 'Reconnect the saved account or update the match.') ||
    (missingModel && (!catalog ? 'Checking models…' : 'Update the model match to save.')) ||
    ((!Number.isInteger(draft.maxAgents) || draft.maxAgents < 0 || draft.maxAgents > 32) &&
      'Use a whole number from 0 to 32.');
  const status =
    confirming === 'reload'
      ? 'Reload again to discard unsaved changes.'
      : confirming === 'forget'
        ? 'Forget this profile and its notes? Chats and backups keep their copies.'
        : issue ||
          message ||
          (dirty
            ? parsed.success
              ? 'Save changes before closing Settings.'
              : 'Check the name and instructions.'
            : full
              ? 'Remove a profile to add another.'
              : 'Keep credentials out of profiles.');
  const reload = confirming === 'reload' ? 'Discard edits and reload profiles' : 'Reload profiles';
  const placeholder = book
    ? items.length
      ? 'New specialist'
      : 'No saved specialists'
    : busy
      ? 'Loading…'
      : 'Unavailable';
  const matchHint = !accounts.length
    ? 'Connect and verify an account to set a match.'
    : catalog && !models.length
      ? 'No models are listed for this account. You can still match the account alone.'
      : 'The composer must match any account and model you choose here.';

  return (
    <fieldset className="workspace-list profiles-setting" aria-label="Saved specialists" disabled={busy}>
      <p>Save specialists for this project. Choose one from the book in the composer.</p>
      <div className="workspace-bar">
        <Dropdown
          aria-label="Saved specialists"
          value={selected}
          disabled={busy || dirty || !items.length}
          onChange={(id) => select(items.find((item) => item.id === id))}
          options={[
            ...(!selected ? [{ value: '', label: placeholder, disabled: true }] : []),
            ...items.map((item) => ({
              value: item.id,
              label: item.name + (item.enabled ? '' : ' · Disabled'),
              description: 'Revision ' + item.revision,
            })),
          ]}
        />
        <small>
          <RuntimeText text={items.length + ' / ' + memoryLimits.profiles} />
        </small>
        <button
          type="button"
          className="profile-new"
          disabled={!book || dirty || full || stale}
          onClick={() => {
            select();
            nameInput.current?.focus();
          }}
        >
          <Plus size={14} aria-hidden />
          New specialist
        </button>
        <button
          type="button"
          aria-label={reload}
          data-tip={reload}
          onBlur={() => setConfirming(undefined)}
          onClick={() => {
            if (dirty && confirming !== 'reload') setConfirming('reload');
            else void sync();
          }}
        >
          <RefreshCw size={14} className={busy ? 'spinning' : ''} aria-hidden />
        </button>
      </div>
      <div className="profile-name">
        {field('name')}
        <label className="workspace-auto">
          <input
            type="checkbox"
            role="switch"
            checked={draft.enabled}
            disabled={!book}
            onChange={(event) => edit({ enabled: event.target.checked })}
          />
          Enabled
        </label>
      </div>
      <div className="profile-pair">
        {field('instructions')}
        {field('skills')}
      </div>
      <div className="profile-policy">
        <label className="profile-field">
          Tool access
          <Dropdown
            aria-label="Tool access"
            value={draft.access}
            disabled={!book || busy}
            options={policy}
            onChange={(value) =>
              edit({
                access: value as ProfileInput['access'],
                ...(value === 'read-only' && { maxAgents: 0 }),
              })
            }
          />
        </label>
        <label className="profile-field">
          Max agents
          <span className="profile-entry">
            {previous && <span aria-hidden>{Number.isFinite(previous.maxAgents) && previous.maxAgents}</span>}
            <input
              type="number"
              min={0}
              max={32}
              step={1}
              disabled={!book || draft.access === 'read-only'}
              value={Number.isNaN(draft.maxAgents) ? '' : draft.maxAgents}
              onChange={(event) => edit({ maxAgents: event.target.valueAsNumber })}
            />
          </span>
        </label>
        <label className="workspace-auto">
          <input
            type="checkbox"
            role="switch"
            checked={draft.memory}
            disabled={!book}
            onChange={(event) => edit({ memory: event.target.checked })}
          />
          Include specialist notes
        </label>
      </div>
      <small className="profile-team-hint">
        <RuntimeText
          text={
            draft.access === 'read-only'
              ? 'Read-only specialists work solo.'
              : 'Zero keeps this specialist solo. Higher limits apply only when you request a Hive team.'
          }
        />
      </small>
      <div className="profile-pair">
        <label className="profile-field">
          Account match
          <Dropdown
            aria-label="Account match"
            disabled={!book || busy || (!accounts.length && !preference)}
            value={preference?.accountId ?? ''}
            options={[
              { value: '', label: 'Any account' },
              ...(preference && !account
                ? [{ value: preference.accountId, label: 'Account unavailable', disabled: true }]
                : []),
              ...accounts.map(accountOption),
            ]}
            onChange={(id) => {
              const chosen = accounts.find((a) => a.id === id);
              edit({ preference: chosen && { provider: chosen.provider, accountId: chosen.id } });
            }}
          />
        </label>
        <label className="profile-field">
          Model match
          <Dropdown
            aria-label="Model match"
            disabled={!book || busy || !account || (!models.length && !preference?.model)}
            value={preference?.model ?? ''}
            options={[
              { value: '', label: account && !catalog ? 'Loading models…' : 'Any model' },
              ...(missingModel && preference?.model
                ? [{ value: preference.model, label: modelName(preference.model), disabled: true }]
                : []),
              ...models.map((m) => ({ value: m.id, label: modelLabel(m) })),
            ]}
            onChange={(model) => {
              if (account && preference) edit({ preference: { ...preference, model: model || undefined } });
            }}
          />
        </label>
      </div>
      <small className="profile-match-hint">
        <RuntimeText text={matchHint} />
      </small>
      <div className="context-actions">
        <small role="status">
          <RuntimeText text={status} />
        </small>
        <button
          type="button"
          disabled={!dirty && (!current || stale)}
          data-danger={confirming === 'forget'}
          onBlur={() => setConfirming(undefined)}
          onClick={() => {
            if (dirty) select(current);
            else if (confirming === 'forget' && current && book)
              void sync({ kind: 'forget', version: book.version, id: current.id });
            else setConfirming('forget');
          }}
        >
          <RuntimeText
            text={dirty ? 'Discard edits' : confirming === 'forget' ? 'Confirm removal' : 'Forget profile'}
          />
        </button>
        <button
          type="button"
          className="gold"
          disabled={
            !book || !dirty || !parsed.success || duplicate || stale || unavailable || (!current && full)
          }
          onClick={() => {
            if (book && parsed.success)
              void sync({ kind: 'write', version: book.version, id: current?.id, value: parsed.data });
          }}
        >
          Save profile
        </button>
      </div>
    </fieldset>
  );
}
