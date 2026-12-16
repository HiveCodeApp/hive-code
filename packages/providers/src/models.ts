import { ask, claudeArgs, claudeInit } from './cli-query.ts';
import { startProcess } from './process.ts';
import { assertIdentifier, dict, effortLevel, list, redact, str, type ProviderName } from './types.ts';

export type ModelChoice = {
  id: string;
  name: string;
  recommended: boolean;
  /** The model a Claude alias such as `fable` runs today, as replies report it. */
  resolved?: string;
  /** The reasoning level Codex gives this model unless a thread says otherwise. */
  effort?: string;
  /** The levels the model accepts, in the provider's order. */
  efforts?: string[];
};
const pageSize = 100;
const maxPages = 10;
const modelId = /^[A-Za-z0-9][.a-zA-Z0-9_:/-]{0,95}$/;

function choice(provider: ProviderName, value: unknown): ModelChoice | undefined {
  const row = dict(value);
  if (!row || (row.hidden !== undefined && row.hidden !== false)) return;
  const key = str(provider === 'codex' ? row.model : row.value);
  // Match the command contract. "default" is a Claude picker option, not a model ID.
  if (!key || !modelId.test(key) || redact(key) !== key) return;
  const useDefault = provider === 'claude' && key === 'default';
  const name = str(row.displayName)?.trim() || (useDefault ? 'Default' : key);
  if (name.length > 120 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name) || redact(name) !== name) return;
  const target = provider === 'claude' ? str(row.resolvedModel) : undefined;
  const resolved = target && target !== key && modelId.test(target) && redact(target) === target;
  const effort = provider === 'codex' ? effortLevel(row.defaultReasoningEffort) : undefined;
  const listed =
    provider === 'codex'
      ? list(row.supportedReasoningEfforts).map((level) => dict(level)?.reasoningEffort)
      : row.supportsEffort === true
        ? list(row.supportedEffortLevels)
        : [];
  const efforts = [...new Set(listed.map(effortLevel).filter((level) => level !== undefined))].slice(0, 12);
  return {
    id: useDefault ? '' : key,
    name,
    recommended: useDefault || row.isDefault === true,
    ...(resolved ? { resolved: target } : {}),
    ...(effort ? { effort } : {}),
    ...(efforts.length ? { efforts } : {}),
  };
}

// Claude lists its default as a row of its own ("Default (recommended)") whose description names
// the model it runs ("Opus 5.5 · For complex work"). That model is the recommended one here, and the
// row is dropped. A default that names no listed model stays, so the catalogue still has one.
function nameClaudeDefault(rows: unknown[], models: Map<string, ModelChoice>) {
  const said = str(rows.map(dict).find((row) => row?.value === 'default')?.description)
    ?.slice(0, 200)
    .toLowerCase();
  if (!said || !models.has('')) return;
  let match: ModelChoice | undefined;
  for (const model of models.values()) {
    const name = model.name.toLowerCase();
    const at = model.id ? said.indexOf(name) : -1;
    if (at < 0 || name.length <= (match?.name.length ?? 0)) continue;
    // "Opus 5" is not the model in "Opus 5.5".
    if (/^[a-z0-9]|^\.\d/.test(said.slice(at + name.length)) || /[a-z0-9]$/.test(said.slice(0, at))) continue;
    match = model;
  }
  if (!match) return;
  models.delete('');
  models.set(match.id, { ...match, recommended: true });
}

// Only the initialization and catalogue requests are sent. No project files, sessions or turns.
export async function discoverModels(
  provider: ProviderName,
  overrides: NodeJS.ProcessEnv,
  signal: AbortSignal,
  start = startProcess,
): Promise<ModelChoice[]> {
  return ask<ModelChoice[]>(
    provider,
    provider === 'codex' ? ['app-server'] : claudeArgs,
    overrides,
    signal,
    start,
    {
      cancelled: 'Model discovery cancelled.',
      timeout: 'Model discovery timed out.',
      failed: 'Could not load models from the CLI.',
    },
    provider === 'codex'
      ? {
          id: 1,
          method: 'initialize',
          params: { clientInfo: { name: 'hive', title: 'Hive', version: '0.1.0' } },
        }
      : claudeInit,
    ({ send, done, fail }) => {
      const models = new Map<string, ModelChoice>();
      const cursors = new Set<string>();
      let expected = 1;
      function page(cursor?: string) {
        send({
          id: ++expected,
          method: 'model/list',
          params: { includeHidden: false, limit: pageSize, cursor },
        });
      }
      function collect(rows: unknown, cursor?: unknown) {
        if (!Array.isArray(rows) || rows.length > pageSize * maxPages) return fail();
        for (const row of rows) {
          const item = choice(provider, row);
          if (item && !models.has(item.id)) models.set(item.id, item);
        }
        if (provider === 'claude') nameClaudeDefault(rows, models);
        if (cursor != null && cursor !== '') {
          if (
            typeof cursor !== 'string' ||
            cursor.length > 4096 ||
            cursors.has(cursor) ||
            cursors.size >= maxPages - 1
          )
            return fail();
          cursors.add(cursor);
          return page(cursor);
        }
        done([...models.values()]);
      }
      return (message) => {
        if (provider === 'claude') {
          const response = dict(message.response);
          if (message.type !== 'control_response' || response?.request_id !== 'hive-init') return;
          if (response.subtype !== 'success') return fail();
          return collect(dict(response.response)?.models);
        }
        if (message.id !== expected || message.method !== undefined) return;
        const result = dict(message.result);
        if (!result || message.error) return fail();
        if (expected === 1) {
          send({ method: 'initialized' });
          return page();
        }
        collect(result.data, result.nextCursor);
      };
    },
  );
}

/**
 * The reasoning level a Claude profile applies to a model when nothing overrides it, or undefined
 * when the model has none. Omit the model for the profile's default. The answer comes from the CLI
 * itself, since the level differs between models and releases. Only the initialization and
 * settings requests are sent. No project files, sessions or turns.
 */
export async function discoverEffort(
  overrides: NodeJS.ProcessEnv,
  signal: AbortSignal,
  model?: string,
  start = startProcess,
): Promise<string | undefined> {
  if (model !== undefined) assertIdentifier('model', model, 'claude');
  return ask<string | undefined>(
    'claude',
    model === undefined ? claudeArgs : [...claudeArgs, '--model', model],
    overrides,
    signal,
    start,
    {
      cancelled: 'Reasoning level check cancelled.',
      timeout: 'Reasoning level check timed out.',
      failed: 'Could not read the reasoning level from the CLI.',
    },
    claudeInit,
    ({ send, done, fail }) =>
      (message) => {
        const response = dict(message.response);
        if (message.type !== 'control_response' || !response) return;
        if (response.request_id === 'hive-init') {
          if (response.subtype !== 'success') return fail();
          return send({
            type: 'control_request',
            request_id: 'hive-settings',
            request: { subtype: 'get_settings' },
          });
        }
        if (response.request_id !== 'hive-settings') return;
        if (response.subtype !== 'success') return fail();
        done(effortLevel(dict(dict(response.response)?.applied)?.effort));
      },
  );
}
