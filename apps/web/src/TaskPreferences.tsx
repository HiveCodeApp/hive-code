import { apiPath } from './api';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ModelOption, Snapshot } from '../../../packages/contracts/src/index.ts';
import {
  taskKindLabels,
  taskKinds,
  taskPreferenceLimits as limits,
  taskPreferencesSchema,
  type TaskKind,
  type TaskPreferences,
} from '../../../packages/contracts/src/task-preferences.ts';
import { names } from './Accounts';
import { Dropdown } from './Dropdown';
import { byCost, modelLabel, modelName } from './modelName';
import { useModelCatalogs } from './Picker';
import { RuntimeText } from './RuntimeCheck';
import './task-preferences.css';

const endpoint = apiPath('/api/personal/models');
type Rule = TaskPreferences['rules'][number];
type Draft = Partial<{ enabled: boolean; model: string; words: string }>;
const hint = 'One phrase per line';

export function TaskPreferencesSetting({ state }: { state: Snapshot }) {
  const accounts = state.accounts.filter((a) => a.connected && !a.mismatch);
  const catalogs = useModelCatalogs(state.checkingAccounts ? '' : accounts.map((a) => a.id).join(','));
  const [saved, setSaved] = useState<TaskPreferences>();
  const [provider, setProvider] = useState<Rule['provider']>(accounts[0]?.provider ?? 'codex');
  const [kind, setKind] = useState<TaskKind>('code');
  const [draft, setDraft] = useState<Draft>({});
  const [previous, setPrevious] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [deleting, setDeleting] = useState(false);
  const here = state.checkingAccounts ? [] : accounts.filter((a) => a.provider === provider);
  const loading = state.checkingAccounts || here.some((a) => !catalogs[a.id]);
  const models = new Map<string, ModelOption>();
  for (const account of here) {
    for (const option of catalogs[account.id] ?? []) {
      if (option.id && !models.has(option.id)) models.set(option.id, option);
    }
  }
  const rules = saved?.rules ?? [];
  const matches = (rule: Rule) => rule.provider === provider && rule.kind === kind;
  const current = rules.find(matches);
  const enabled = draft.enabled ?? saved?.enabled ?? false;
  const model = draft.model ?? current?.model ?? '';
  const storedWords = current?.keywords?.join('\n') ?? '';
  const words = draft.words ?? storedWords;
  const keywords = words
    .split('\n')
    .map((word) => word.trim())
    .filter(Boolean);
  const invalid = keywords.length > limits.keywords || keywords.some((word) => word.length > limits.keyword);
  const editing = model !== (current?.model ?? '') || words !== storedWords;
  const dirty = !!saved && (editing || enabled !== saved.enabled);
  const listed = models.has(model);
  const missing = loading ? 'Checking models…' : 'Unavailable';

  function edit(patch: Draft) {
    setDraft({ ...draft, ...patch });
    setMessage('');
    setDeleting(false);
  }

  function select(nextProvider: Rule['provider'], nextKind: TaskKind, changes: Draft, next = rules) {
    const target = next.find((rule) => rule.provider === nextProvider && rule.kind === nextKind);
    const nextWords = changes.words ?? target?.keywords?.join('\n') ?? '';
    if (nextWords !== words && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      setPrevious(words || hint);
    setProvider(nextProvider);
    setKind(nextKind);
    setDraft(changes);
    setMessage('');
    setDeleting(false);
  }

  async function sync(action: 'load' | 'save' | 'delete', signal?: AbortSignal) {
    setBusy(true);
    setDeleting(false);
    try {
      const next = [...rules];
      if (action === 'delete' && current) next.splice(next.indexOf(current), 1);
      if (action === 'save' && editing) {
        const rule = { provider, kind, model, ...(keywords.length && { keywords }) };
        next[current ? next.indexOf(current) : next.length] = rule;
      }
      let response = await fetch(
        endpoint,
        action === 'load'
          ? { signal }
          : {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ version: saved?.version, enabled, rules: next }),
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
      if (!response.ok) throw Error();
      const data = taskPreferencesSchema.parse(await response.json());
      if (signal?.aborted) return;
      setSaved(data);
      window.dispatchEvent(
        new CustomEvent('hive:task-preferences', { detail: { project: state.project, document: data } }),
      );
      if (conflict) {
        // Rebase only edited fields. Never resubmit an edit or deletion without another click.
        const latest = data.rules.find(matches);
        select(
          provider,
          kind,
          {
            ...(enabled !== saved?.enabled && { enabled }),
            ...(editing && (!latest || model !== current?.model) && { model }),
            ...(words !== storedWords && { words }),
          },
          data.rules,
        );
        setMessage('Preferences changed elsewhere. Review them before trying again.');
        return;
      }
      const first = action === 'load' && !saved ? data.rules[0] : undefined;
      select(first?.provider ?? provider, first?.kind ?? kind, {}, data.rules);
      setMessage(action === 'save' ? 'Preferences saved' : action === 'delete' ? 'Rule deleted' : '');
    } catch {
      if (!signal?.aborted)
        setMessage(
          saved
            ? 'Could not confirm the change. Try again.'
            : 'Could not load preferences. Retry with Reload.',
        );
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void sync('load', controller.signal);
    return () => controller.abort();
  }, []);

  function status() {
    if (deleting) return 'Delete this model rule?';
    if (message) return message;
    if (invalid) return `Use up to ${limits.keywords} phrases of ${limits.keyword} characters each.`;
    if (loading) return 'Checking models…';
    if (!here.length) return 'Connect a ' + names[provider] + ' account to choose a model.';
    if (!models.size) return 'No models found. Reopen Settings to retry.';
    if (model && !listed) return 'This model is unavailable. Choose another or delete the rule.';
    if (dirty) return 'Save changes before closing Settings.';
    return 'Matching keywords take priority over the task type.';
  }

  return (
    <fieldset className="workspace-list task-preferences" aria-label="Task preferences" disabled={busy}>
      <div className="workspace-bar">
        <label className="workspace-auto">
          <input
            type="checkbox"
            role="switch"
            checked={enabled}
            disabled={!saved || (!accounts.length && !rules.length && !enabled)}
            onChange={(event) => edit({ enabled: event.target.checked })}
          />
          Suggest models for new chats
        </label>
        <button
          type="button"
          aria-label="Reload task preferences"
          data-tip="Reload task preferences"
          disabled={dirty}
          onClick={() => void sync('load')}
        >
          <RefreshCw size={14} className={busy ? 'spinning' : ''} />
        </button>
      </div>
      <p>
        Hive preselects an available model for new Normal chats on your current account. Your manual choice or
        saved default always wins.
      </p>
      <div className="task-preference-fields">
        <label>
          Provider
          <Dropdown
            aria-label="Model provider"
            value={provider}
            disabled={!saved || editing}
            onChange={(value) => select(value as Rule['provider'], kind, { enabled: draft.enabled })}
            options={(['codex', 'claude'] as const).map((value) => ({
              value,
              label: names[value],
              description: rules
                .filter((rule) => rule.provider === value)
                .map((rule) => taskKindLabels[rule.kind])
                .join(', '),
            }))}
          />
        </label>
        <label>
          Task type
          <Dropdown
            aria-label="Task type"
            value={kind}
            disabled={!saved || editing}
            onChange={(value) => select(provider, value as TaskKind, { enabled: draft.enabled })}
            options={taskKinds.map((value) => {
              const rule = rules.find((r) => r.provider === provider && r.kind === value);
              return { value, label: taskKindLabels[value], description: rule && modelName(rule.model) };
            })}
          />
        </label>
        <label>
          Preferred model
          <Dropdown
            aria-label="Preferred model"
            value={model}
            disabled={!saved || !models.size}
            onChange={(value) => edit({ model: value })}
            options={[
              ...(!listed
                ? [
                    {
                      value: model,
                      label: model
                        ? modelName(model) + ' · ' + missing
                        : models.size
                          ? 'Choose a model'
                          : missing,
                      disabled: true,
                    },
                  ]
                : []),
              ...byCost([...models.values()]).map((option) => ({
                value: option.id,
                label: modelLabel(option),
                description: option.id,
              })),
            ]}
          />
        </label>
      </div>
      <label className="context-notes">
        <span>
          Keywords <small>Optional · up to {limits.keywords}</small>
        </span>
        <span className="task-words">
          {previous && (
            <span key={previous} aria-hidden onAnimationEnd={() => setPrevious(undefined)}>
              {previous}
            </span>
          )}
          <textarea
            aria-label="Keywords"
            aria-invalid={invalid}
            rows={2}
            value={words}
            disabled={!listed}
            placeholder={hint}
            maxLength={(limits.keyword + 1) * limits.keywords}
            onChange={(event) =>
              edit({ words: event.target.value.replace(/(?!\n)[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ') })
            }
          />
        </span>
      </label>
      <div className="context-actions">
        <small role="status">
          <RuntimeText text={status()} />
        </small>
        <button
          type="button"
          disabled={!dirty && !current}
          data-danger={deleting}
          onBlur={() => setDeleting(false)}
          onClick={() => {
            if (dirty) select(provider, kind, {});
            else if (deleting) void sync('delete');
            else setDeleting(true);
          }}
        >
          <RuntimeText text={dirty ? 'Discard changes' : deleting ? 'Confirm delete' : 'Delete rule'} />
        </button>
        <button
          type="button"
          className="gold"
          disabled={!dirty || invalid || (editing && !listed)}
          onClick={() => void sync('save')}
        >
          Save preferences
        </button>
      </div>
    </fieldset>
  );
}
