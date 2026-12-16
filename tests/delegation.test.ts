import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Reviewer } from '../packages/contracts/src/index.ts';
import { delegationInstruction, parseDelegation, delegationTurn } from '../packages/core/src/delegation.ts';

const nonce = randomUUID();
const accountId = randomUUID();
const roster: Reviewer[] = [
  { provider: 'codex', accountId, model: 'model-a', focus: 'Inspect "data"' },
  { provider: 'claude', focus: 'Check docs' },
  { provider: 'claude', focus: 'Implement', after: 1 },
  { provider: 'codex', focus: 'Verify', after: 3 },
];
const prefix = 'HIVE_DELEGATE ' + nonce + ' ';
const request = (entries: unknown) => prefix + JSON.stringify(entries);
const first = { slot: 1, brief: 'Inspect' };
const valid = request([first]);
function reject(answer: string, team = roster) {
  assert.throws(() => parseDelegation(answer, team, nonce), { message: 'Invalid Hive delegation request.' });
}

test('instructions list only public slot data and reserve the identifier for the directive', () => {
  const instruction = delegationInstruction(roster, nonce);
  assert.ok(!instruction.includes(accountId));
  assert.equal(instruction.split(nonce).length, 2);
  assert.ok(instruction.includes(prefix));
  assert.ok(instruction.includes('"after":1'));
  assert.ok(instruction.includes('"model":"model-a"'));
  assert.ok(instruction.includes('"provider":"claude"'));
  assert.ok(instruction.includes(JSON.stringify(roster[0].focus)));
});

test('solo replies and valid delegation with sparse, unordered slots', () => {
  assert.equal(parseDelegation('Finished independently.', roster, nonce), null);
  assert.deepEqual(parseDelegation(valid, roster, nonce), [first]);
  const last = { slot: 4, brief: 'Check "result": {ok}' };
  const plan = request([last, { brief: '  Implement  ', slot: 3 }, first]);
  assert.deepEqual(parseDelegation('My plan\r\n' + plan + '\r\n', roster, nonce), [
    first,
    { slot: 3, brief: 'Implement' },
    last,
  ]);
});

test('malformed or quoted attempts fail without echoing the reply', () => {
  for (const answer of [
    'HIVE_DELEGATE',
    valid.toLowerCase(),
    valid.replace(nonce, randomUUID()),
    ' ' + valid,
    '> ' + valid,
    'Prose ' + valid,
    '```json\n' + valid + '\n```',
    '~~~~\n' + valid,
    valid + '\n' + valid,
    valid + '\nmore',
    valid + '\n\n',
    prefix + '[broken]',
    prefix + '[' + ' '.repeat(32000) + JSON.stringify(first) + ']',
  ])
    reject(answer);
});

test('only exact slot and brief fields are accepted, including in raw JSON', () => {
  reject(prefix + '[{"slot":2,"slot":1,"brief":"Inspect"}]');
  reject(prefix + '[{"slot":1,"brief":"Other","br\\u0069ef":"Inspect"}]');
  reject(prefix + '[{"slot":1.00000000000000001,"brief":"Inspect"}]');
  for (const key of ['accountId', 'provider', 'model', 'after', '__proto__'])
    reject(request([{ ...first, [key]: 'override' }]));
  for (const entries of [null, first, [], [null], [{}], [{ slot: 1 }], [{ brief: 'Inspect' }]])
    reject(request(entries));
  for (const slot of [0, -1, 1.5, '1', null, 5]) reject(request([{ ...first, slot }]));
});

test('require unique slots, distinct normalized briefs and every prerequisite', () => {
  reject(request([first, { slot: 1, brief: 'Other' }]));
  reject(
    request([
      { slot: 1, brief: 'Read docs' },
      { slot: 2, brief: '  ＲEAD   docs ' },
    ]),
  );
  reject(
    request([
      { slot: 4, brief: 'Verify' },
      { slot: 3, brief: 'Implement' },
    ]),
  );
  reject(request([first, { slot: 4, brief: 'Verify' }]));
});

test('briefs must be bounded single lines without control or directional characters', () => {
  for (const brief of [
    null,
    1,
    '',
    ' ',
    'a'.repeat(501),
    'a\nb',
    'a\r',
    '\tb',
    'a\u2028b',
    'a\u202eb',
    nonce,
  ])
    reject(request([{ slot: 1, brief }]));
  const limit = { slot: 1, brief: 'a'.repeat(500) };
  assert.deepEqual(parseDelegation(request([limit]), roster, nonce), [limit]);
});

test('allow at most 32 tasks even with a larger roster', () => {
  const team = Array<Reviewer>(33).fill(roster[0]);
  const entries = team.map((_, i) => ({ slot: i + 1, brief: 'Check ' + i }));
  reject(request(entries), team);
  const allowed = entries.slice(0, 32);
  assert.deepEqual(parseDelegation(request(allowed), team, nonce), allowed);
});

test('a streamed directive is hidden until a matching final provider result confirms it', () => {
  const selection = delegationTurn(roster, nonce);
  const answer = 'Checking.\n' + valid;
  assert.equal(
    [...answer].map((c) => selection.visible(c)).join('') + selection.visible('', true),
    'Checking.\n',
  );
  selection.onFinalText(valid);
  assert.deepEqual(selection.finish(), [first]);
  for (const final of ['', 'No team', request([{ slot: 2, brief: 'Docs' }]), '~~~\n' + valid]) {
    const draft = delegationTurn(roster, nonce);
    draft.visible(answer);
    draft.onFinalText(final);
    assert.throws(() => draft.finish(), /Invalid Hive delegation/);
  }
  const solo = delegationTurn(roster, nonce);
  assert.equal(solo.visible('Hello HI') + solo.visible('VE', true), 'Hello HIVE');
  assert.equal(solo.finish(), null);
});
