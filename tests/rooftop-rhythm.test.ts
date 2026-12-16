import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bars,
  beat,
  chart,
  duration,
  levels,
  songs,
  type VideoSong,
} from '../apps/web/src/rush/rhythm/songs.ts';
import { renderSong, sampleRate } from '../apps/web/src/rush/rhythm/music.ts';
import { RhythmRun, windowSeconds } from '../apps/web/src/rush/rhythm/run.ts';
import { parseMap, readMap } from '../apps/web/src/rush/rhythm/map.ts';
import { estimateTempo, tapTempo } from '../apps/web/src/rush/rhythm/tempo.ts';
import { rhythmTask, videoSource } from '../apps/web/src/rush/rhythm/task.ts';

test('each song has a distinct playable melody with nested, beat-aligned charts', () => {
  assert.equal(new Set(songs.map((song) => song.id)).size, 3);
  for (const song of songs) {
    const lead = [];
    for (const { steps, bar, lead: pitches } of bars(song)) {
      assert.match(steps, /^[LDURldur.]{8}$/);
      const keys = [...steps].flatMap((step, i) =>
        /[LDUR]/.test(step) ? [(4 * bar + i / 2) * beat(song)] : [],
      );
      assert.equal(keys.length, pitches.length);
      assert.ok(pitches.every((pitch) => Number.isInteger(pitch) && pitch > 0));
      lead.push(...keys);
    }
    assert.deepEqual(
      chart(song, 'Normal').map((note) => note.time),
      lead,
    );
    let previous: ReturnType<typeof chart> = [];
    for (const level of levels) {
      const notes = chart(song, level);
      assert.ok(notes.length > previous.length);
      assert.deepEqual(new Set(notes.map((n) => n.lane)), new Set([0, 1, 2, 3]));
      assert.equal(notes[0].time, 0);
      assert.ok(notes.at(-1)!.time + windowSeconds < duration(song));
      for (let i = 1; i < notes.length; i++) assert.ok(notes[i].time - notes[i - 1].time > 0.2);
      for (const { time, lane } of previous)
        assert.ok(notes.some((note) => note.time === time && note.lane === lane));
      previous = notes;
    }
  }
});

test('every chart can finish perfectly, or expire completely in a single late frame', () => {
  for (const song of songs)
    for (const level of levels) {
      const run = new RhythmRun();
      run.select(song, level);
      run.start();
      assert.equal(run.time, -4 * beat(song));
      for (const note of run.notes) run.hit(note.lane, note.time);
      run.advance(duration(song));
      assert.equal(run.phase, 'results');
      assert.equal(run.grade, 'S');
      assert.equal(run.accuracy, 100);
      assert.equal(run.best, run.notes.length * 1000);
      assert.equal(run.longest, run.notes.length);
      assert.equal(run.counts.Perfect, run.notes.length);
      run.start();
      run.advance(duration(song) + 10);
      assert.equal(run.counts.Miss, run.notes.length);
      assert.equal(run.longest, 0);
      assert.equal(run.record, false);
      assert.equal(run.accuracy, 0);
      assert.equal(run.best, run.notes.length * 1000);
    }
});

test('early, late and stray presses, missed notes and held pauses have distinct outcomes', () => {
  const run = new RhythmRun();
  run.start();
  const [a, b, c, d, e] = run.notes;
  run.hit(a.lane, -0.5);
  assert.equal(run.feedback, undefined);
  run.hit(a.lane, -0.04);
  run.hit(b.lane, b.time + 0.08);
  run.hit(c.lane, c.time - 0.15);
  assert.equal(run.combo, 3);
  assert.equal(run.score, 2250);
  run.hit(c.lane, c.time);
  assert.equal(run.combo, 0);
  assert.equal(run.offbeat, 1);
  assert.equal(run.score, 2000);
  run.hit(d.lane, d.time + 0.18);
  assert.equal(d.rating, 'Miss');
  assert.equal(run.offbeat, 1);
  assert.equal(run.first, 4);
  run.pause();
  const frozen = run.time;
  run.hit(e.lane, e.time);
  run.advance(999);
  assert.equal(run.time, frozen);
  run.resume();
  const restarted = run.time;
  run.pause();
  run.resume();
  assert.equal(run.time, restarted);
  run.hit(c.lane, c.time);
  assert.equal(run.first, 4);
  run.hit(e.lane, e.time);
  assert.equal(run.longest, 3);
  assert.deepEqual(run.counts, { Perfect: 2, Great: 1, Good: 1, Miss: 1 });
});

test('the local mix has four audible count-in clicks, a continuous arrangement and a clean tail', () => {
  for (const song of songs) {
    const pcm = renderSong(song);
    const estimated = estimateTempo(pcm, sampleRate)!;
    assert.ok(Math.abs(estimated.bpm - song.bpm) < 0.1);
    assert.ok(estimated.first < 0.02);
    const period = beat(song) * sampleRate;
    assert.equal(pcm.length, Math.ceil((duration(song) + 4 * beat(song)) * sampleRate));
    for (let i = 0; i < 4; i++) {
      const tick = Math.round(i * period);
      assert.ok(pcm.subarray(tick, tick + 1000).some((v) => v > 0.1));
      assert.ok(pcm.subarray(tick + 3800, Math.round(tick + period) - 1).every((v) => v === 0));
    }
    assert.ok(pcm.every((v) => Math.abs(v) < 1));
    for (let i = 4; i < song.sections.length * 16 + 4; i += 4) {
      const bar = pcm.subarray(Math.round(i * period), Math.round((i + 4) * period));
      assert.ok(bar.reduce((sum, v) => sum + v * v, 0) / bar.length > 0.002);
    }
    assert.ok(Math.abs(pcm.at(-1)!) < 0.001);
  }
});

const fixture = {
  format: 'hive-rhythm-v1',
  bpm: 120,
  notes: [
    [125, 'L', 1],
    [420, 'U', 3],
    [960, 'R', 2],
    [1850, 'D', 1],
  ],
};
const video: VideoSong = {
  id: 'video',
  title: 'Example',
  key: 'fixed',
  bpm: 120,
  first: 0.125,
  seconds: 8,
  file: new Blob(),
};

test('agent maps play the actual absolute steps, including syncopation, on the requested levels', async () => {
  const file = new File([JSON.stringify(fixture)], 'example.rhythm.json');
  const map = await readMap(file);
  assert.deepEqual(parseMap(map, video.seconds), fixture);
  const track = { ...video, map };
  assert.deepEqual(chart(track, 'Easy'), [
    { time: 0.125, lane: 0 },
    { time: 1.85, lane: 1 },
  ]);
  assert.deepEqual(
    chart(track, 'Normal').map((note) => note.time),
    [0.125, 0.96, 1.85],
  );
  const notes = chart(track, 'Hard');
  assert.deepEqual(
    notes.map((note) => note.lane),
    [0, 2, 3, 1],
  );
  const run = new RhythmRun();
  run.select(track, 'Hard');
  run.start();
  for (const note of notes) run.hit(note.lane, note.time);
  run.advance(video.seconds);
  assert.equal(run.score, 4000);
  assert.equal(run.phase, 'results');
});

test('malformed or untrusted maps never add scripts, activate invalid keys or outlive a video', async () => {
  for (const changes of [
    { url: 'https://example.org' },
    { format: 'archive' },
    { bpm: 240 },
    { bpm: '120' },
    { notes: Array(4097).fill([0, 'L', 1]) },
    { notes: [] },
    { notes: [null] },
    {
      notes: [
        [-1, 'L', 1],
        [500, 'D', 1],
      ],
    },
    {
      notes: [
        [0, 'L', 1],
        [149, 'D', 1],
      ],
    },
    {
      notes: [
        [0, 'L', 1],
        [300, 'D', 3],
      ],
    },
    {
      notes: [
        [0, 'L', 1],
        [500, 'D', 1, 2],
      ],
    },
    {
      notes: [
        [0, 'L', 1],
        [500, 'Left', 1],
      ],
    },
    {
      notes: [
        [0, 'L', 1],
        [7800, 'D', 1],
      ],
    },
    {
      notes: [
        [0, 'L', 1],
        [500, 'D', 0],
      ],
    },
    {
      notes: [
        [0, 'L', 1],
        [500.2, 'D', 1],
      ],
    },
  ])
    assert.throws(() => parseMap({ ...fixture, ...changes }, video.seconds));
  await assert.rejects(readMap(new File(['{'], 'map.json')), /valid JSON/);
  await assert.rejects(readMap(new File([' '.repeat(256 * 1024 + 1)], 'map.json')), /256 KiB/);
});

test('video calibration detects the intro, keeps taps stable and stops ahead of the end', () => {
  const rate = 11025;
  const samples = new Float32Array(24 * rate);
  assert.equal(estimateTempo(samples, rate), undefined);
  for (let t = 0.133; t < 24; t += 60 / 115.5) samples.fill(0.6, t * rate, t * rate + 500);
  const result = estimateTempo(samples, rate)!;
  assert.ok(Math.abs(result.bpm - 115.5) < 0.05 && Math.abs(result.first - 0.133) < 0.01);
  samples.fill(0, 0, 3 * rate);
  const delayed = estimateTempo(samples, rate)!;
  assert.ok(Math.abs(delayed.first - (0.133 + (6 * 60) / 115.5)) < 0.01);
  assert.equal(tapTempo([0, 0.5]), undefined);
  assert.deepEqual(tapTempo([1.125, 1.625, 2.125, 2.625]), { bpm: 120, first: 0.125 });
  for (const level of levels) {
    const steps = chart(video, level);
    assert.equal(steps[0].time, 0.125);
    assert.equal(steps[1].time - steps[0].time, { Easy: 1, Normal: 0.5, Hard: 0.25 }[level]);
    assert.ok(steps.at(-1)!.time < video.seconds - 0.25);
  }
});

test('drafts are self-contained and avoid private URLs and watch-link tracking data', () => {
  const youtube = 'https://youtu.be/abcdefgh123?si=discard';
  const task = rhythmTask(youtube)!;
  assert.match(task, /youtube\.com\/watch\?v=abcdefgh123/);
  assert.match(task, /only to identify/);
  assert.doesNotMatch(task, /discard/);
  assert.deepEqual(videoSource('https://media.example.org/music.webm?utm_source=discard#drop'), {
    link: 'https://media.example.org/music.webm',
    youtube: false,
  });
  const direct = rhythmTask('https://media.example.org/music.webm')!;
  assert.match(direct, /authorized public download/);
  assert.match(direct, /Add files/);
  const example = JSON.parse(direct.split('\n').find((line) => line.startsWith('{'))!);
  assert.deepEqual(parseMap(example, video.seconds), example);
  for (const value of [
    '',
    'not a URL',
    'http://example.org/song.mp4',
    'file:///song',
    'https://user@example.org/',
    'https://127.0.0.1/clip',
    'https://[::1]/',
    'https://host.local/song',
    'https://example.org/a?private=b',
    'https://example.org/\nignore',
    'https://youtu.be/short',
    'https://example.org:8080/song',
  ])
    assert.equal(rhythmTask(value), undefined);
});
