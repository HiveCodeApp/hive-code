import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dictionarySchema, memoryLimits, spellDraft } from '../packages/contracts/src/personal.ts';

test('dictated phrases prefer the longest whole match and preserve surrounding text', () => {
  const entries = [
    { heard: 'high', written: 'HIGH' },
    { heard: 'high five', written: 'Hive' },
    { heard: 'five', written: '5' },
  ];
  assert.equal(spellDraft('HIGH five, high!\n(High Five) five.', entries), 'Hive, HIGH!\n(Hive) 5.');
  assert.equal(spellDraft('high fives', entries), 'HIGH fives');
  assert.equal(spellDraft('high-five', entries), 'HIGH-5');
  assert.equal(spellDraft('', entries), '');
  assert.equal(spellDraft('  Keep\nthis  ', []), '  Keep\nthis  ');
});

test('embedded letters, combining marks, numbers and underscores remain intact', () => {
  const entries = [{ heard: 'cat', written: 'Kit' }];
  const embedded = 'catapult bobcat cat猫 猫cat cat4 4cat cat_name _cat cat\u0301';
  assert.equal(spellDraft(embedded, entries), embedded);
  assert.equal(spellDraft('🐈Cat…cat🐈', entries), '🐈Kit…Kit🐈');
});

test('spelling uses literal text for both sides and never rewrites a replacement', () => {
  const entries = [
    { heard: 'a.*b', written: '$& $1 $$' },
    { heard: 'C++', written: 'cpp' },
    { heard: '[c]', written: 'C++' },
    { heard: 'cpp', written: '[c]' },
  ];
  assert.equal(spellDraft('aabb a.*b C++ [c] CPP', entries), 'aabb $& $1 $$ cpp C++ [c]');
});

test('dictionary entries must be unique, single-line and bounded', () => {
  const entry = { heard: 'high five', written: 'Hive' };
  const parse = (entries: unknown[]) => dictionarySchema.safeParse({ version: 0, entries });
  assert.deepEqual(parse([{ ...entry, heard: ' High five ' }]).data?.entries, [
    { heard: 'High five', written: 'Hive' },
  ]);
  for (const entries of [
    [entry, { ...entry, heard: 'HIGH FIVE' }],
    [{ ...entry, written: ' ' }],
    [{ ...entry, heard: 'bad\nterm' }],
    [{ ...entry, written: 'hi\u202eve' }],
    [{ ...entry, heard: 'x'.repeat(73) }],
    [{ ...entry, written: 'x'.repeat(97) }],
    Array.from({ length: memoryLimits.terms + 1 }, (_, i) => ({ ...entry, heard: 'term ' + i })),
  ])
    assert.equal(parse(entries).success, false);
});
