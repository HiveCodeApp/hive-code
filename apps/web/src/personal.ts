import { apiPath } from './api';
import { useEffect, useState } from 'react';
import type { ModelOption, Snapshot } from '../../../packages/contracts/src/index.ts';
import { dictionarySchema, type ProfileCard } from '../../../packages/contracts/src/personal.ts';
import { taskPreferencesSchema } from '../../../packages/contracts/src/task-preferences.ts';
import { modelLabel } from './modelName';

// Settings text stays out of polling snapshots. Fetch only versioned rules and
// spellings for this project, never memory or specialist instructions.
function useProjectDocument<T>(
  project: string | undefined,
  online: boolean,
  name: 'models' | 'dictionary',
  version: number | undefined,
  parse: (v: unknown) => T,
) {
  const [saved, setSaved] = useState<{ project: string; version: number; value: T }>();
  useEffect(() => {
    if (!project || !version) {
      setSaved(undefined);
      return;
    }
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    let retry: number | undefined;
    let tries = 0;
    let loaded = false;
    function apply(doc: unknown) {
      if (signal.aborted || !doc || typeof doc !== 'object' || !('version' in doc) || doc.version !== version)
        return false;
      setSaved({ project: project!, version: version!, value: parse(doc) });
      loaded = true;
      clearTimeout(retry);
      return true;
    }
    // Reloading the editor at the same revision repairs a failed startup read.
    // Revalidate the data and project even for events from this window.
    const updated = (event: Event) => {
      const change = (event as CustomEvent).detail;
      if (change?.project !== project) return;
      try {
        apply(change.document);
      } catch {
        /* Keep unrecognized changes out of the draft. */
      }
    };
    const event = name === 'models' ? 'hive:task-preferences' : 'hive:dictionary';
    window.addEventListener(event, updated);
    async function load() {
      try {
        const r = await fetch(apiPath('/api/personal/') + name, { signal });
        if (r.ok && apply(await r.json())) return;
      } catch {
        /* Retry a transient startup failure without interrupting typing. */
      }
      if (!signal.aborted && !loaded && tries < 2) retry = window.setTimeout(load, ++tries * 1000);
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(retry);
      window.removeEventListener(event, updated);
    };
  }, [project, version, online, name, parse]);
  return saved && saved.project === project && version === saved.version ? saved.value : undefined;
}
export function useCustomizations(state: Snapshot | undefined, online: boolean) {
  const rules = useProjectDocument(
    state?.project,
    online,
    'models',
    state?.personal?.modelsVersion,
    taskPreferencesSchema.parse,
  );
  const dictionary = useProjectDocument(
    state?.project,
    online,
    'dictionary',
    state?.personal?.dictionaryVersion,
    dictionarySchema.parse,
  );
  return { rules, dictionary };
}

export function specialistOptions(profiles: ProfileCard[], accountId?: string, models?: ModelOption[]) {
  return profiles.map((p) => {
    const pref = p.preference;
    const matched = pref?.model && models?.find((m) => m.id === pref.model);
    const unavailable =
      pref?.accountId && pref.accountId !== accountId
        ? 'Switch to its account first'
        : pref?.model && !matched
          ? 'Needs a model unavailable on this account'
          : '';
    return {
      value: p.id,
      label: p.name,
      disabled: !!unavailable,
      description:
        unavailable ||
        [
          p.access === 'read-only' ? 'Read-only' : p.access === 'ask' ? 'Supervised' : 'Thread settings',
          p.access === 'read-only' || !p.maxAgents
            ? 'Solo'
            : 'Up to ' + p.maxAgents + (p.maxAgents === 1 ? ' agent' : ' agents'),
          matched && 'Use ' + modelLabel(matched),
        ]
          .filter(Boolean)
          .join(' · '),
    };
  });
}
