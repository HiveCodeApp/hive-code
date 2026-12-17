import { useState } from 'react';
import { Check, Search, Sparkles } from 'lucide-react';
import type { Account, ModelOption } from '../../../packages/contracts/src/index.ts';
import { AgentIcon, names } from './Accounts';
import { byCost, modelLabel, modelName } from './modelName';
import { useModelCatalogs } from './Picker';

export type ModelPreference = { accountId: string; provider: Account['provider']; model: string };
const storageKey = 'hive.defaultModel';

export function readDefaultModel(): ModelPreference | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (
      value &&
      typeof value.accountId === 'string' &&
      value.accountId &&
      (value.provider === 'codex' || value.provider === 'claude') &&
      typeof value.model === 'string' &&
      value.model
    )
      return value;
  } catch {
    // Ignore a corrupted or inaccessible preference.
  }
}

type Row = ModelOption & { key: string; provider: Account['provider']; accounts: Account[] };

/**
 * The model new threads start with. Like the chat picker, it lists each model once under its
 * provider: the account that runs it is the one already saved for that provider, if it lists the
 * model, or else the first connected account that does.
 */
export function DefaultModelSetting({
  accounts,
  value,
  change,
}: {
  accounts: Account[];
  value?: ModelPreference;
  change: (value?: ModelPreference) => void;
}) {
  const available = accounts.filter((a) => a.connected && !a.mismatch);
  const catalogs = useModelCatalogs(available.map((a) => a.id).join(','));
  const [error, fail] = useState(false);
  const [search, filter] = useState('');
  const [category, select] = useState<Account['provider'] | 'automatic'>();
  const providers = [...new Set(available.map((a) => a.provider))];
  const saved = available.find((a) => a.id === value?.accountId && a.provider === value.provider);
  const listed = saved && catalogs[saved.id]?.some((m) => m.id === value?.model);
  const loading = available.some((a) => !catalogs[a.id]);

  const models = new Map<string, Row>();
  for (const a of available) {
    for (const option of catalogs[a.id] ?? []) {
      if (!option.id) continue;
      const key = a.provider + ':' + option.id;
      const row = models.get(key) ?? {
        ...option,
        name: modelLabel(option),
        key,
        provider: a.provider,
        accounts: [],
      };
      if (a.id === value?.accountId) row.accounts.unshift(a);
      else row.accounts.push(a);
      models.set(key, row);
    }
  }
  const query = search.toLowerCase().trim();
  const group =
    category === 'automatic' || (category && providers.includes(category))
      ? category
      : value && providers.includes(value.provider)
        ? value.provider
        : value
          ? 'automatic'
          : (providers[0] ?? 'automatic');
  const rows = byCost(
    [...models.values()].filter((m) =>
      query
        ? (names[m.provider] + ' ' + m.name + ' ' + m.id).toLowerCase().includes(query)
        : m.provider === group,
    ),
    (m) => providers.indexOf(m.provider),
  );
  const chosen = value ? value.provider + ':' + value.model : '';

  const save = (row?: Row) => {
    const account = row?.accounts[0];
    const next =
      row && account ? { accountId: account.id, provider: account.provider, model: row.id } : undefined;
    try {
      if (next) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
      change(next);
      fail(false);
    } catch {
      fail(true);
    }
  };
  const browse = (next: Account['provider'] | 'automatic') => {
    select(next);
    filter('');
  };
  const showAutomatic = !query && group === 'automatic';

  return (
    <div className="setting default-model-setting">
      <b className="setting-title">Default model</b>
      <p>
        {value && !saved
          ? 'Reconnect the saved account or choose another default.'
          : !available.length
            ? 'Connect an account to choose a model.'
            : value
              ? 'Applies to new threads on this device.'
              : 'Uses the default model of your last selected account.'}
      </p>
      <div className="picker default-model-picker">
        <section className="model-list" aria-label="Default model">
          <div className="provider-rail" role="group" aria-label="Model categories">
            <button
              aria-label="Automatic"
              data-tip="Automatic"
              aria-pressed={showAutomatic}
              onClick={() => browse('automatic')}
            >
              <Sparkles size={17} />
            </button>
            {providers.map((provider) => (
              <button
                key={provider}
                aria-label={names[provider] + ' models'}
                data-tip={names[provider] + ' models'}
                aria-pressed={!query && group === provider}
                onClick={() => browse(provider)}
              >
                <AgentIcon provider={provider} />
              </button>
            ))}
          </div>
          <div className="model-browser">
            <label>
              <Search size={15} />
              <input
                placeholder="Find a model"
                aria-label="Find a model"
                value={search}
                disabled={!available.length}
                onChange={(e) => filter(e.target.value)}
              />
            </label>
            <div className="catalog" key={query ? 'search' : group}>
              {showAutomatic ? (
                <div className="model-row">
                  <button className="pick-model" aria-pressed={!value} onClick={() => save()}>
                    <Sparkles size={16} className="automatic-icon" />
                    <span>Automatic</span>
                    <Check size={14} />
                  </button>
                </div>
              ) : (
                rows.map((m) => (
                  <div key={m.key} className="model-row">
                    <button
                      className="pick-model"
                      aria-pressed={chosen === m.key}
                      data-tip={m.id}
                      onClick={() => save(m)}
                    >
                      <AgentIcon provider={m.provider} />
                      <span>{m.name}</span>
                      <Check size={14} />
                    </button>
                  </div>
                ))
              )}
              {showAutomatic ? (
                <p>New threads start with the default model of your last selected account.</p>
              ) : loading ? (
                <p role="status">Checking models…</p>
              ) : !rows.length ? (
                <p>
                  {available.length ? 'No matching models.' : 'Connect an account to see available models.'}
                </p>
              ) : null}
              {!loading && !showAutomatic && available.some((a) => !catalogs[a.id]?.length) && (
                <p>Reopen Settings to retry loading missing models.</p>
              )}
            </div>
          </div>
        </section>
      </div>
      {value && saved && !loading && !listed && (
        <small>{modelName(value.model)} is no longer available. Choose another default.</small>
      )}
      {error && <p role="alert">Could not save the default model on this device.</p>}
    </div>
  );
}
