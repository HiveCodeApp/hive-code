import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextCalendar, validTimeZone, wallInstant } from '../packages/contracts/src/calendar.ts';

test('wall time skips a gap and picks the first copy of a repeated hour', () => {
  const zone = 'America/New_York';
  assert.equal(wallInstant('2026-03-08', 2, 30, zone), undefined);
  assert.equal(wallInstant('2026-03-08', 3, 30, zone), Date.parse('2026-03-08T07:30:00Z'));
  assert.equal(wallInstant('2026-11-01', 1, 30, zone), Date.parse('2026-11-01T05:30:00Z'));
  assert.equal(wallInstant('2011-12-30', 12, 0, 'Pacific/Apia'), undefined);
  assert.equal(wallInstant('2024-02-29', 0, 0, 'Asia/Kathmandu'), Date.parse('2024-02-28T18:15:00Z'));
});

test('wall time refuses normalized dates, malformed input and invalid zones', () => {
  for (const date of ['2023-02-29', '2024-04-31', '2026-13-01', '0000-01-01', '2025-1-2', '', null as never])
    assert.equal(wallInstant(date, 0, 0, 'UTC'), undefined);
  for (const [hour, minute] of [
    [-1, 0],
    [24, 0],
    [0, -1],
    [0, 60],
    [0.5, 30],
    [0, NaN],
  ])
    assert.equal(wallInstant('2026-01-01', hour, minute, 'UTC'), undefined);
  assert.equal(wallInstant('2026-01-01', 0, 0, 'Invalid/Zone'), undefined);
});

function check(zone: string, at: string, expected: string, weekly = false, now = at) {
  const result = nextCalendar(Date.parse(at), Date.parse(now), zone, weekly);
  assert.equal(result, Date.parse(expected), zone + ' from ' + at + ' at ' + now);
}

test('calendar requires a named time zone and a due schedule', () => {
  for (const zone of ['UTC', 'America/New_York', 'Europe/Berlin', 'Etc/GMT+5', 'Asia/Kathmandu'])
    assert.equal(validTimeZone(zone), true);
  for (const zone of ['', 'UTC ', 'Unknown/City', '+05:30', '-0800', undefined as never]) {
    assert.equal(validTimeZone(zone), false);
    assert.throws(() => nextCalendar(1, 1, zone, false));
  }
  for (const [at, now] of [
    [NaN, 10],
    [1, Infinity],
    [1.1, 2],
    [1, 1.1],
    [-1, 2],
    [2, 1],
    [1, 8_640_000_000_000_000],
    [1, 8_640_000_000_000_001],
  ])
    assert.throws(() => nextCalendar(at, now, 'UTC', false));
  assert.throws(() => nextCalendar(1, 1, 'UTC', 'weekly' as never));
});

test('daily and weekly keep the original wall time across DST changes', () => {
  check('America/New_York', '2026-03-07T14:15:43.021Z', '2026-03-08T13:15:43.021Z');
  check('America/New_York', '2026-10-31T13:15:43.021Z', '2026-11-01T14:15:43.021Z');
  check('Europe/Berlin', '2024-03-24T08:00:00Z', '2024-03-31T07:00:00Z', true);
  check('Europe/Berlin', '2024-10-20T07:00:00Z', '2024-10-27T08:00:00Z', true);
});

test('missing wall times skip that date without changing the recurrence phase', () => {
  check('America/New_York', '2026-03-07T07:35:00Z', '2026-03-09T06:35:00Z');
  check('America/New_York', '2026-03-01T07:35:00Z', '2026-03-15T06:35:00Z', true);
  // A half-hour jump and an entire missing date.
  check('Australia/Lord_Howe', '2024-10-04T15:40:00Z', '2024-10-06T15:10:00Z');
  check('Pacific/Apia', '2011-12-29T19:00:00Z', '2011-12-30T19:00:00Z');
});

test('only the first copy of a repeated hour is eligible, even after downtime', () => {
  const zone = 'America/New_York';
  const at = '2026-10-31T05:30:00Z';
  const first = '2026-11-01T05:30:00Z';
  const next = '2026-11-02T06:30:00Z';
  check(zone, at, first);
  check(zone, first, next);
  for (const now of [first, '2026-11-01T06:01:00Z', '2026-11-01T06:30:00Z'])
    check(zone, at, next, false, now);
});

test('calendar covers local midnight, leap day and year boundaries', () => {
  check('Asia/Kathmandu', '2024-02-27T18:15:00Z', '2024-02-28T18:15:00Z');
  check('Asia/Kathmandu', '2024-02-28T18:15:00Z', '2024-02-29T18:15:00Z');
  check('Pacific/Kiritimati', '2024-12-30T10:00:00Z', '2024-12-31T10:00:00Z');
  check('UTC', '2024-02-29T17:22:00Z', '2024-03-07T17:22:00Z', true);
});

test('years offline advance to the next strictly future slot in the same zone', () => {
  const start = '2000-01-03T09:00:00Z'; // Monday at 10:00 Berlin time
  check('Europe/Berlin', start, '2024-07-01T08:00:00Z', true, '2024-07-01T07:59:59.999Z');
  check('Europe/Berlin', start, '2024-07-08T08:00:00Z', true, '2024-07-01T08:00:00Z');
  check('Europe/Berlin', start, '2024-07-02T08:00:00Z', false, '2024-07-01T08:00:00Z');
  check('UTC', '1970-01-01T00:00:00Z', '+100000-01-02T00:00:00Z', false, '+100000-01-01T00:00:00Z');
});
