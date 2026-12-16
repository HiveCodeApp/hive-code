import { apiPath } from './api';
import { useEffect, useRef, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import {
  agentLibraryLimits as limits,
  type AgentLibrary,
} from '../../../packages/contracts/src/agent-library.ts';
import { Dropdown } from './Dropdown';
import { RuntimeText } from './RuntimeCheck';
import './agent-library.css';

type Role = AgentLibrary['roles'][number];
const empty: Role = { name: '', focus: '' };
const fields = {
  name: { label: 'Role name', hint: 'Accessibility reviewer' },
  focus: { label: 'Assignment', hint: 'Check keyboard navigation and focus order.' },
};

export function AgentLibrarySetting() {
  const [library, setLibrary] = useState<AgentLibrary>();
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState(empty);
  const [previous, setPrevious] = useState<Role>();
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState<'reload' | 'delete'>();
  const nameInput = useRef<HTMLInputElement>(null);
  const roles = library?.roles ?? [];
  const current = roles.find((role) => role.name === selected) ?? empty;
  const dirty = draft.name !== current.name || draft.focus !== current.focus;
  const name = draft.name.trim();
  const focus = draft.focus.trim();
  const duplicate = roles.some((role) => role !== current && role.name.toLowerCase() === name.toLowerCase());
  const full = roles.length >= limits.roles;

  function select(role: Role, status = '') {
    const changed = role.name !== draft.name || role.focus !== draft.focus;
    if (changed && !matchMedia('(prefers-reduced-motion: reduce)').matches) setPrevious(draft);
    setSelected(role.name);
    setDraft(role);
    setConfirming(undefined);
    setMessage(status);
  }

  async function sync(action: 'load' | 'save' | 'delete', signal?: AbortSignal) {
    setBusy(true);
    setConfirming(undefined);
    try {
      const index = selected ? roles.indexOf(current) : roles.length;
      const next = [...roles];
      if (action === 'save') next[index] = { name, focus };
      if (action === 'delete') next.splice(index, 1);
      const response = await fetch(
        apiPath('/api/agent-library'),
        action === 'load'
          ? { signal }
          : {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ version: library?.version, roles: next }),
            },
      );
      if (!response.ok) {
        const error = await response.json();
        if (!signal?.aborted)
          setMessage(typeof error === 'string' ? error : 'Reload the agent library and try again.');
        return;
      }
      const data: AgentLibrary = await response.json();
      if (signal?.aborted) return;
      setLibrary(data);
      const target = action === 'save' ? name : selected;
      select(
        data.roles.find((role) => role.name === target) ?? data.roles[0] ?? empty,
        action === 'save' ? 'Role saved' : action === 'delete' ? 'Role deleted' : '',
      );
      window.dispatchEvent(new CustomEvent('hive:agent-library', { detail: data.roles }));
    } catch {
      if (!signal?.aborted) setMessage('Could not reach Hive. Reload the agent library.');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void sync('load', controller.signal);
    return () => controller.abort();
  }, []);

  const reload = confirming === 'reload' ? 'Discard changes and reload' : 'Reload agent library';
  const placeholder = library
    ? roles.length
      ? 'New role'
      : 'No saved roles'
    : busy
      ? 'Loading roles…'
      : 'Roles unavailable';
  const status =
    confirming === 'reload'
      ? 'Reload again to discard unsaved changes.'
      : confirming === 'delete'
        ? 'Delete this role from the project?'
        : message ||
          (duplicate
            ? 'Role names must be unique.'
            : dirty
              ? 'Save changes before closing Settings.'
              : full
                ? 'Library full · Delete a role to add another.'
                : 'Keep secrets out of saved roles.');

  return (
    <fieldset className="workspace-list agent-library" aria-label="Agent library" disabled={busy}>
      <p>Reuse assignment text in Swarm, Zerg and Review.</p>
      <div className="workspace-bar">
        <Dropdown
          aria-label="Saved roles"
          value={selected}
          disabled={busy || dirty || !roles.length}
          onChange={(value) => select(roles.find((role) => role.name === value)!)}
          options={[
            ...(!selected ? [{ value: '', label: placeholder, disabled: true }] : []),
            ...roles.map((role) => ({ value: role.name, label: role.name })),
          ]}
        />
        <small>
          <RuntimeText text={roles.length + ' / ' + limits.roles} />
        </small>
        <button
          type="button"
          className="new-role"
          disabled={!library || dirty || full}
          onClick={() => {
            select(empty);
            nameInput.current?.focus();
          }}
        >
          <Plus size={14} aria-hidden />
          New role
        </button>
        <button
          type="button"
          aria-label={reload}
          data-tip={reload}
          onBlur={() => setConfirming(undefined)}
          onClick={() => {
            if (dirty && confirming !== 'reload') setConfirming('reload');
            else void sync('load');
          }}
        >
          <RefreshCw size={14} className={busy ? 'spinning' : ''} />
        </button>
      </div>
      <div className="role-fields">
        {(['name', 'focus'] as const).map((key) => (
          <label key={key}>
            {fields[key].label}
            <span className="role-input">
              {previous && (
                <span key={previous[key]} aria-hidden onAnimationEnd={() => setPrevious(undefined)}>
                  {previous[key] || fields[key].hint}
                </span>
              )}
              <input
                ref={key === 'name' ? nameInput : undefined}
                disabled={!library}
                aria-label={fields[key].label}
                aria-invalid={key === 'name' && duplicate}
                placeholder={fields[key].hint}
                maxLength={limits[key]}
                autoComplete="off"
                value={draft[key]}
                onChange={(event) => {
                  const line = event.target.value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ');
                  setDraft({ ...draft, [key]: line });
                  setMessage('');
                  setConfirming(undefined);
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
          disabled={!selected && !dirty}
          data-danger={confirming === 'delete'}
          onBlur={() => setConfirming(undefined)}
          onClick={() => {
            if (dirty) select(current);
            else if (confirming === 'delete') void sync('delete');
            else setConfirming('delete');
          }}
        >
          <RuntimeText
            text={dirty ? 'Discard changes' : confirming === 'delete' ? 'Confirm delete' : 'Delete role'}
          />
        </button>
        <button
          type="button"
          className="gold"
          disabled={!library || !dirty || !name || !focus || duplicate || (!selected && full)}
          onClick={() => void sync('save')}
        >
          Save role
        </button>
      </div>
    </fieldset>
  );
}
