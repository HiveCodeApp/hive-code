import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import {
  openRenderHistory,
  renderEvidenceSchema,
  type RenderEvidence,
} from '../packages/worker/src/render-history.ts';

function run(measuredAt = 1_700_000_000_000, codecs = ['libx264']): RenderEvidence {
  return {
    v: 1,
    measuredAt,
    samples: codecs.map((codec) => ({ codec, ms: [812.5, 790, 801.25], bytes: 1_234_567 })),
  };
}

function withFile(body: (file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'hive-render-history-'));
  try {
    body(join(dir, 'render-history.sqlite'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const valid = (value: unknown) => renderEvidenceSchema.safeParse(value).success;

describe('render evidence schema', () => {
  test('accepts one to three allowlisted codecs with decimal timings', () => {
    assert.ok(valid(run()));
    assert.ok(valid(run(1, ['libx264', 'h264_nvenc', 'h264_videotoolbox'])));
    assert.ok(
      valid({ ...run(), samples: [{ codec: 'h264_qsv', ms: [0.5, 120_000, 3], bytes: 64 * 1024 * 1024 }] }),
    );
  });

  test('rejects unknown keys at every level', () => {
    assert.equal(valid({ ...run(), host: 'x' }), false);
    assert.equal(valid({ ...run(), samples: [{ ...run().samples[0], path: '/tmp/a.mp4' }] }), false);
  });

  test('rejects codecs outside the allowlist, duplicates and wrong counts', () => {
    assert.equal(valid(run(1, ['hevc_nvenc'])), false);
    assert.equal(valid(run(1, ['libx264', 'libx264'])), false);
    assert.equal(valid(run(1, [])), false);
    assert.equal(valid(run(1, ['libx264', 'h264_nvenc', 'h264_amf', 'h264_qsv'])), false);
  });

  test('rejects bad timings, sizes, timestamps and versions', () => {
    const sample = run().samples[0];
    const withSample = (extra: object) => ({ ...run(), samples: [{ ...sample, ...extra }] });
    for (const ms of [
      [1, 2],
      [1, 2, 3, 4],
      [1, 2, 0],
      [1, 2, -1],
      [1, 2, 120_000.1],
      [1, 2, Infinity],
      [1, 2, NaN],
    ])
      assert.equal(valid(withSample({ ms })), false, JSON.stringify(ms));
    assert.equal(valid(withSample({ ms: [1, 2, '3'] })), false);
    for (const bytes of [0, 1.5, -1, 64 * 1024 * 1024 + 1, Infinity])
      assert.equal(valid(withSample({ bytes })), false, String(bytes));
    for (const measuredAt of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, '1'])
      assert.equal(valid({ ...run(), measuredAt }), false, String(measuredAt));
    assert.equal(valid({ ...run(), v: 2 }), false);
    assert.equal(valid(null), false);
  });
});

describe('render history', () => {
  test('lists newest first whatever the save order', () => {
    const history = openRenderHistory(':memory:');
    assert.equal(history.latest(), null);
    assert.deepEqual(history.list(), []);
    for (const at of [200, 100, 300]) history.save(run(at));
    assert.deepEqual(
      history.list().map((e) => e.measuredAt),
      [300, 200, 100],
    );
    assert.deepEqual(history.latest(), run(300));
    history.close();
  });

  test('keeps only the ten newest runs', () => {
    const history = openRenderHistory(':memory:');
    for (let at = 1; at <= 14; at++) history.save(run(at));
    history.save(run(2));
    assert.deepEqual(
      history.list().map((e) => e.measuredAt),
      [14, 13, 12, 11, 10, 9, 8, 7, 6, 5],
    );
    history.close();
  });

  test('a run with the same timestamp replaces the earlier one', () => {
    const history = openRenderHistory(':memory:');
    history.save(run(5));
    history.save(run(5, ['libx264', 'h264_nvenc']));
    assert.equal(history.list().length, 1);
    assert.equal(history.latest()?.samples.length, 2);
    history.close();
  });

  test('refuses invalid evidence and stores nothing', () => {
    const history = openRenderHistory(':memory:');
    assert.throws(() => history.save(run(1, ['mpeg4'])));
    assert.throws(() => history.save({ ...run(), extra: 1 } as RenderEvidence));
    assert.deepEqual(history.list(), []);
    history.close();
  });

  test('persists across reopen, clears, and tolerates use after close', () => {
    withFile((file) => {
      const first = openRenderHistory(file);
      first.save(run(1));
      first.save(run(2));
      first.close();
      first.close();
      assert.deepEqual(first.list(), []);
      assert.equal(first.latest(), null);
      assert.throws(() => first.save(run(3)));

      const second = openRenderHistory(file);
      assert.deepEqual(second.list(), [run(2), run(1)]);
      second.clear();
      assert.deepEqual(second.list(), []);
      second.close();
    });
  });

  test('drops unreadable rows and keeps the rest', () => {
    withFile((file) => {
      const history = openRenderHistory(file);
      history.save(run(10));
      const raw = new DatabaseSync(file);
      const put = raw.prepare('INSERT INTO hive_render_history VALUES (?,?)');
      put.run(20, '{not json');
      put.run(30, JSON.stringify({ ...run(30), note: 'x' }));
      put.run(40, JSON.stringify(run(41)));
      put.run(9_223_372_036_854_775_807n, JSON.stringify(run(50)));
      raw.close();
      assert.deepEqual(history.list(), [run(10)]);
      assert.deepEqual(history.latest(), run(10));
      history.close();

      const check = new DatabaseSync(file);
      assert.equal(check.prepare('SELECT COUNT(*) AS n FROM hive_render_history').get()?.n, 1);
      check.close();
    });
  });

  test('leaves a foreign table intact and uses memory for this session', () => {
    withFile((file) => {
      const raw = new DatabaseSync(file);
      raw.exec(
        "CREATE TABLE hive_render_history (id TEXT); INSERT INTO hive_render_history VALUES ('foreign')",
      );
      raw.close();
      const history = openRenderHistory(file);
      history.save(run(1));
      assert.throws(() => history.save(run(Date.now() + 10000)));
      assert.deepEqual(history.list(), [run(1)]);
      history.close();
      const check = new DatabaseSync(file);
      assert.equal(check.prepare('SELECT id FROM hive_render_history').get()?.id, 'foreign');
      check.close();
    });
  });

  test('a file that is not a database is left alone and history stays in memory', () => {
    withFile((file) => {
      writeFileSync(file, 'this is not a sqlite database, just some text '.repeat(40));
      const before = readFileSync(file);
      const history = openRenderHistory(file);
      history.save(run(1));
      assert.deepEqual(history.latest(), run(1));
      history.close();
      assert.deepEqual(readFileSync(file), before);
    });
  });
});
