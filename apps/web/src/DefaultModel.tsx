import { accountLabel } from './accountLabel';
import { Dropdown } from './Dropdown';
import { useState } from 'react';
import type { Account } from '../../../packages/contracts/src/index.ts';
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
  const selected = value ? value.accountId + ':' + value.model : '';
  const saved = available.find((a) => a.id === value?.accountId && a.provider === value.provider);
  const listed = saved && catalogs[saved.id]?.some((m) => m.id === value?.model);
  const loading = available.some((a) => !catalogs[a.id]);
  const save = (key: string) => {
    const account = available.find((a) => key.startsWith(a.id + ':'));
    const model = account && key.slice(account.id.length + 1);
    const next = account && model ? { accountId: account.id, provider: account.provider, model } : undefined;
    try {
      if (next) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
      change(next);
      fail(false);
    } catch {
      fail(true);
    }
  };
  return (
    <div className="setting">
      <label className="setting-line">
        <b>Default model</b>
        <Dropdown
          className="default-model"
          aria-label="Default model"
          value={selected}
          disabled={!available.length && !value}
          onChange={save}
          options={[
            { value: '', label: 'Automatic' },
            ...(value && !listed
              ? [
                  {
                    disabled: true,
                    value: selected,
                    label: modelName(value.model) + ' · ' + (saved?.label ?? 'Account unavailable'),
                  },
                ]
              : []),
            ...available.map((a) => ({
              heading: a,
              options: byCost(catalogs[a.id]?.filter((m) => m.id) ?? []).map((m) => ({
                value: a.id + ':' + m.id,
                label: modelLabel(m),
                summary: modelLabel(m) + ' · ' + accountLabel(a),
              })),
            })),
          ]}
        />
      </label>
      <p>
        {value && !saved
          ? 'Reconnect the saved account or choose another default.'
          : !available.length
            ? 'Connect an account to choose a model.'
            : value
              ? 'Applies to new threads on this device.'
              : 'Uses the default model of your last selected account.'}
      </p>
      {loading ? (
        <small role="status">Checking models…</small>
      ) : available.some((a) => !catalogs[a.id]?.length) ? (
        <small>Reopen Settings to retry loading missing models.</small>
      ) : value && saved && !listed ? (
        <small>This account no longer lists the model.</small>
      ) : null}
      {error && <p role="alert">Could not save the default model on this device.</p>}
    </div>
  );
}
