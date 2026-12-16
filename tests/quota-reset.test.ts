import assert from 'node:assert/strict';
import test from 'node:test';
import type { AccountUsage, Thread, UsageWindow, Work } from '../packages/contracts/src/index.ts';
import { quotaReset, quotaStillBlocked } from '../packages/contracts/src/quota-reset.ts';

const now = Date.UTC(2026, 11, 14, 8);
const day = 86400000;
const soon = now + 60000;
const later = now + 5 * day;
const accountId = 'work';
const head: Work = {
  id: 'first',
  kind: 'chat',
  prompt: 'Run tests',
  at: now - 2 * day,
  quotaRetry: { accountId, provider: 'codex' },
};
const blocked: Thread = {
  id: 'thread',
  title: 'Test',
  children: [],
  messages: [],
  status: 'blocked',
  provider: 'codex',
  accountId,
  queue: [head],
  created: head.at,
  updated: now,
};
const hourly: UsageWindow = { label: '5h', usedPercent: 100, updatedAt: now - 1000, resetsAt: soon };
const weekly: UsageWindow = { label: '7d', status: 'rejected', updatedAt: now, resetsAt: later };
const usage = (...windows: UsageWindow[]): AccountUsage => ({
  accountId,
  provider: 'codex',
  days: [],
  windows,
});

test('quota reset uses only explicit exhaustion and waits for every applicable window', () => {
  const cases: [string, UsageWindow[], number | undefined][] = [
    ['none', [], undefined],
    ['full', [hourly], soon],
    ['rejected without a percentage', [weekly], later],
    ['both', [weekly, hourly], later],
    ['reverse order', [hourly, weekly], later],
    ['unknown delay', [hourly, { ...weekly, resetsAt: undefined }], undefined],
    ['not exhausted', [{ ...hourly, usedPercent: 99.99, status: 'allowed_warning' }], undefined],
    ['reset alone', [{ ...weekly, status: undefined }], undefined],
    ['allowed bucket', [hourly, { ...weekly, status: 'allowed' }], soon],
    ['overage only', [{ ...weekly, label: '7d Overage' }], undefined],
    ['paid credits', [{ ...weekly, label: 'paid_credits' }], undefined],
    ['no paid fallback', [hourly, { ...weekly, label: 'Overage' }], soon],
    ['already reset', [{ ...hourly, resetsAt: now }], undefined],
    ['one already reset', [{ ...hourly, resetsAt: now - 1 }, weekly], later],
    ['future report', [{ ...weekly, updatedAt: now + 1 }], undefined],
    ['stale', [{ ...weekly, updatedAt: now - day }], undefined],
    ['stale later reset', [hourly, { ...weekly, updatedAt: now - day }], undefined],
    ['just fresh', [{ ...weekly, updatedAt: now - day + 1 }], later],
    ['stale unknown', [hourly, { ...weekly, updatedAt: now - day, resetsAt: undefined }], soon],
    ['invalid reset', [hourly, { ...weekly, resetsAt: NaN }], undefined],
    ['out of range', [{ ...weekly, resetsAt: 8640000000000001 }], undefined],
    ['fractional timestamp', [{ ...weekly, resetsAt: later + 0.5 }], undefined],
  ];
  for (const [label, windows, expected] of cases)
    assert.equal(quotaReset(blocked, [usage(...windows)], now), expected, label);
  assert.equal(quotaReset(blocked, [usage(hourly)], NaN), undefined);
  const recent = { ...blocked, queue: [{ ...head, at: now }] };
  assert.equal(quotaReset(recent, [usage(hourly)], now), undefined, 'older than this request');
  assert.equal(quotaReset(recent, [usage(weekly)], now), later, 'same instant as request');
});

test('only the profile and provider of the blocked head may suggest a reset', () => {
  const other = { ...usage(weekly), accountId: 'personal' };
  const claude: AccountUsage = { ...usage(weekly), provider: 'claude' };
  const records = [other, claude, usage(hourly)];
  assert.equal(quotaReset(blocked, records, now), soon);
  assert.equal(quotaReset(blocked, [other, claude], now), undefined);
  const cases: [string, Partial<Thread>][] = [
    ['profile switched', { accountId: 'personal' }],
    ['provider switched', { provider: 'claude' }],
    ['missing account', { accountId: undefined }],
    ['demo', { provider: 'demo' }],
    ['resumed', { status: 'queued' }],
    ['asleep', { status: 'sleeping' }],
    ['stopped', { status: 'stopped' }],
    ['empty queue', { queue: [] }],
    ['different head', { queue: [{ ...head, quotaRetry: undefined }, head] }],
    ['legacy retry', { queue: [{ ...head, quotaRetry: {} }] }],
    [
      'unrelated context',
      { queue: [{ ...head, quotaRetry: { context: { accountId, provider: 'codex', version: 1 } } }] },
    ],
  ];
  for (const [label, patch] of cases)
    assert.equal(quotaReset({ ...blocked, ...patch }, records, now), undefined, label);

  const retry: Work = { ...head, quotaRetry: { accountId, provider: 'claude' } };
  const thread: Thread = { ...blocked, provider: 'claude', queue: [retry, head] };
  assert.equal(quotaReset(thread, records, now), later);
});

test('the one requested wake stays blocked on new exhaustion, even without a known reset', () => {
  const thread: Thread = { ...blocked, status: 'sleeping', wakeAt: soon };
  assert.equal(quotaStillBlocked(thread, [usage(hourly)], soon - 1), true);
  assert.equal(quotaStillBlocked(thread, [usage(hourly)], soon), false);
  assert.equal(quotaStillBlocked(thread, [usage(hourly, weekly)], soon), true);
  assert.equal(quotaStillBlocked(thread, [usage({ ...weekly, resetsAt: undefined })], soon), true);
  assert.equal(quotaStillBlocked(thread, [usage({ ...weekly, status: 'allowed' })], soon), false);
  assert.equal(quotaStillBlocked({ ...thread, accountId: 'personal' }, [usage(hourly)], soon), true);
});
