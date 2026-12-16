import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCodex } from '../packages/providers/src/codex.ts';
import {
  codexContext,
  claudeContext,
  codexTurnUsage,
  claudeTurnUsage,
  codexWindows,
  claudeWindows,
} from '../packages/providers/src/usage.ts';
import type { ProviderUsage } from '../packages/providers/src/types.ts';
import type { startProcess } from '../packages/providers/src/process.ts';

const sample = (inputTokens: number, outputTokens: number, cachedInputTokens: number) => ({
  inputTokens,
  outputTokens,
  cachedInputTokens,
  reasoningOutputTokens: 1,
});
test('context uses the latest call, and never guesses an unknown model capacity', () => {
  assert.equal(codexContext({ last: sample(200, 30, 100) }), undefined);
  assert.equal(codexContext({ last: { totalTokens: -1 }, modelContextWindow: 1000 }), undefined);
  const usage = {
    input_tokens: 70,
    output_tokens: 20,
    cache_read_input_tokens: 800,
    cache_creation_input_tokens: 10,
  };
  const models = { lead: { contextWindow: 1000 }, child: { contextWindow: 500 } };
  assert.deepEqual(claudeContext(usage, 'lead', models)?.context, { used: 900, limit: 1000, model: 'lead' });
  assert.deepEqual(claudeContext(usage, 'other', models)?.context, { used: 900, model: 'other' });
  assert.equal(claudeContext({ ...usage, input_tokens: -1 }, 'lead', models), undefined);
});

const old = { total: sample(12000, 1100, 10000), last: sample(100, 12, 60) };
const next = { total: sample(12200, 1130, 10100), last: sample(200, 30, 100) };
test('Codex counts each model call once, excluding tokens already in a resumed thread', () => {
  const read = codexTurnUsage();
  assert.deepEqual(read(old), { type: 'usage', input: 100, output: 12, cached: 60 });
  assert.equal(read(old), undefined);
  assert.deepEqual(read(next), { type: 'usage', input: 300, output: 42, cached: 160 });
  assert.equal(read(old), undefined);
  assert.equal(read({ total: next.total }), undefined);
  assert.equal(read({ total: sample(20000, 9999, 0), last: sample(10, 5, 11) }), undefined);
});

test('Codex merges default and alternate quota buckets without copying credentials or account identifiers', () => {
  const primary = { windowDurationMins: 300, usedPercent: 45.5, resetsAt: 1900000000 };
  const rateLimits = {
    primary,
    secondary: { windowDurationMins: 10080, usedPercent: 0 },
    limitId: 'codex',
    credits: { balance: 'private' },
  };
  assert.deepEqual(
    codexWindows({
      rateLimits,
      accountId: 'private',
      rateLimitsByLimitId: {
        codex: rateLimits,
        spark: { primary },
        'not an id': { primary },
        'sk-private': { primary },
      },
    }),
    [
      { label: '5h', usedPercent: 45.5, resetsAt: 1900000000000 },
      { label: '7d', usedPercent: 0 },
      { label: 'spark 5h', usedPercent: 45.5, resetsAt: 1900000000000 },
    ],
  );
  assert.deepEqual(
    codexWindows({ rateLimits: { primary: { usedPercent: 101 }, secondary: { usedPercent: '5' } } }),
    [],
  );
});

test('Claude result usage counts cache reads and writes as input, deduplicates results and excludes restored model totals', () => {
  const read = claudeTurnUsage();
  const result = {
    type: 'result',
    uuid: 'one',
    usage: {
      input_tokens: 30,
      output_tokens: 14,
      cache_creation_input_tokens: 10,
      cache_creation: { ephemeral_1h_input_tokens: 4, ephemeral_5m_input_tokens: 6 },
      cache_read_input_tokens: 22,
    },
    modelUsage: { opus: { inputTokens: 100000 } },
  };
  assert.equal(read({ ...result, type: 'assistant' }), undefined);
  assert.equal(read({ ...result, parent_tool_use_id: 'child' }), undefined);
  assert.deepEqual(read(result), {
    type: 'usage',
    input: 62,
    output: 14,
    cached: 22,
    cacheWrite: 10,
    cacheWrite1h: 4,
  });
  assert.equal(read(result), undefined);
  assert.deepEqual(read({ ...result, uuid: 'two', is_error: true }), {
    type: 'usage',
    input: 124,
    output: 28,
    cached: 44,
    cacheWrite: 20,
    cacheWrite1h: 8,
  });
  assert.equal(read({ type: 'result', usage: { input_tokens: 5, output_tokens: -1 } }), undefined);
});

test('sparse Claude results retain measured cache reads and writes across steers', () => {
  const read = claudeTurnUsage();
  const result = { type: 'result', usage: { input_tokens: 10, output_tokens: 2 } };
  read(result);
  read({ ...result, usage: { ...result.usage, cache_read_input_tokens: 4, cache_creation_input_tokens: 3 } });
  assert.deepEqual(read(result), { type: 'usage', input: 37, output: 6, cached: 4, cacheWrite: 3 });
});

test('Claude reads fractional utilization and preserves a status without inventing a percentage', () => {
  assert.deepEqual(
    claudeWindows({ rateLimitType: 'seven_day_fable', status: 'allowed', utilization: 0.52 }),
    [{ label: '7d Fable', usedPercent: 52, status: 'allowed' }],
  );
  assert.deepEqual(
    claudeWindows({
      status: 'allowed_warning',
      rateLimitType: 'seven_day_opus',
      utilization: 0.805,
      resetsAt: 1900000000,
      overageStatus: 'rejected',
    }),
    [
      { label: '7d Opus', status: 'allowed_warning', usedPercent: 80.5, resetsAt: 1900000000000 },
      { label: 'Overage', status: 'rejected' },
    ],
  );
  assert.deepEqual(claudeWindows({ status: 'rejected', utilization: 9, rateLimitType: 'unknown' }), [
    { label: 'Account', status: 'rejected' },
  ]);
  assert.deepEqual(claudeWindows({ status: 'sensitive data' }), []);
});

test('Codex uses only its own active turn, and a delayed quota read cannot overwrite a fresh reading', async () => {
  const captured: ProviderUsage[] = [];
  const compactions: string[] = [];
  let pending: unknown;
  const start: typeof startProcess = (_command, _args, { onLine }) => {
    const send = (value: unknown) => onLine(JSON.stringify(value));
    return {
      pid: undefined,
      exited: new Promise(() => {}),
      endInput() {},
      stderrTail: () => '',
      async destroy() {},
      send(value) {
        const { method, id } = value as { method: string; id: number };
        queueMicrotask(() => {
          if (method === 'initialize') send({ id, result: {} });
          if (method === 'thread/resume') {
            send({
              id,
              result: {
                thread: { id: 'ours' },
                model: 'initial-model',
                sandbox: { type: 'readOnly' },
                approvalPolicy: 'untrusted',
                approvalsReviewer: 'user',
              },
            });
            send({
              method: 'thread/tokenUsage/updated',
              params: { threadId: 'ours', turnId: 'prior', tokenUsage: old },
            });
          }
          if (method === 'account/rateLimits/read') pending = id;
          if (method === 'turn/start') {
            const turn = { id: 'active' };
            send({ id, result: { turn } });
            send({ method: 'turn/started', params: { turn, threadId: 'ours' } });
            send({
              method: 'account/rateLimits/updated',
              params: { rateLimits: { primary: { usedPercent: 60 } } },
            });
            send({
              id: pending,
              result: { rateLimits: { primary: { usedPercent: 50 }, secondary: { usedPercent: 80 } } },
            });
            const update = (threadId: string, turnId: string, tokenUsage: unknown) =>
              send({ method: 'thread/tokenUsage/updated', params: { threadId, turnId, tokenUsage } });
            update('ours', 'prior', old);
            update('child', 'active', old);
            update('ours', 'active', old);
            send({ method: 'model/rerouted', params: { threadId: 'ours', toModel: 'next-model' } });
            update('ours', 'active', { ...next, modelContextWindow: 1000 });
            for (const threadId of ['child', 'ours']) {
              for (const method of ['item/started', 'item/completed'])
                send({
                  method,
                  params: { threadId, turnId: 'active', item: { type: 'contextCompaction', id: 'compact' } },
                });
            }
            queueMicrotask(() =>
              queueMicrotask(() =>
                send({
                  method: 'turn/completed',
                  params: { threadId: 'ours', turn: { id: 'active', status: 'completed' } },
                }),
              ),
            );
          }
        });
        return true;
      },
    };
  };
  await runCodex(
    {
      provider: 'codex',
      sessionId: 'ours',
      prompt: 'test',
      cwd: process.cwd(),
      signal: new AbortController().signal,
      onSteer() {},
      approve: async () => false,
      emit: (e) => {
        if (e.type === 'usage') captured.push(e);
        if (e.type === 'status' && e.compaction) compactions.push(e.compaction);
      },
    },
    { root: process.cwd(), contains: () => true },
    start,
  );
  assert.deepEqual(compactions, ['started', 'completed']);
  assert.deepEqual(
    captured.flatMap((e) => e.context ?? []),
    [{ used: 230, limit: 1000 }],
  );
  assert.deepEqual(
    captured.flatMap((e) => e.windows ?? []),
    [
      { label: 'Primary', usedPercent: 60 },
      { label: 'Secondary', usedPercent: 80 },
    ],
  );
  assert.deepEqual(
    captured.filter((e) => e.input !== undefined),
    [{ type: 'usage', model: 'next-model', input: 200, output: 30, cached: 100 }],
  );
});
