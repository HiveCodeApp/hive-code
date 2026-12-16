import assert from 'node:assert/strict';
import test from 'node:test';
import { body, cast, distance, heading, orb, waypoint } from '../apps/web/src/rush/vault/board.ts';
import { fuse, VaultRun, type Controls } from '../apps/web/src/rush/vault/run.ts';
import { height, vaults, width, type Chassis, type Point } from '../apps/web/src/rush/vault/vaults.ts';

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b);
function advance(game: VaultRun, seconds: number, ...input: Controls[]) {
  for (let frame = 0; frame < Math.round(seconds * 60); frame++) game.advance(1 / 60, input);
}

function setup(pair = false, level = 0) {
  const game = new VaultRun(() => 0.5);
  game.start(pair, level);
  const pilot = game.tanks.find((t) => t.seat === 0)!;
  const rivals = game.tanks.filter((t) => t.seat < 0);
  return { game, pilot, rivals };
}

test('every vault has distinct spawns, a reachable coin and a route to every rival after mining', () => {
  assert.equal(vaults.length, 20);
  assert.equal(new Set(vaults.map((v) => v.name)).size, vaults.length);
  for (const vault of vaults) {
    const { spawns, blocks, coin, name } = vault;
    const places = [...spawns, ...blocks, coin];
    const index = (p: Point) => Math.floor(p.y) * width + Math.floor(p.x);
    assert.ok(
      spawns.every((s) => s.kind),
      name,
    );
    assert.equal(spawns.filter((s) => s.kind === 'blue').length, 1, name);
    assert.equal(spawns.filter((s) => s.kind === 'violet').length, 1, name);
    assert.ok(spawns.length >= 3);
    assert.equal(new Set(places.map(index)).size, places.length, name);
    assert.ok(
      places.every((p) => p.x > 0 && p.x < width && p.y > 0 && p.y < height),
      name,
    );
    const fixed = blocks.filter((b) => b.kind !== '+');
    const start = spawns.find((s) => s.kind === 'blue')!;
    for (const destination of [...spawns, coin]) {
      let p: Point = start;
      for (let i = 0; i < width * height && distance(p, destination); i++) {
        const next = waypoint(fixed, p, destination);
        assert.equal(distance(p, next), 1, name);
        assert.ok(!fixed.some((b) => distance(next, b) < 1), name);
        p = next;
      }
      assert.equal(distance(p, destination), 0, name);
    }
  }
});

test('a bank reflects on one axis, corner contact flips both, and pits only block movement', () => {
  const center = { x: 2.5, y: 3.5 };
  const wall = cast([{ x: 5.5, y: 3.5, kind: '#' }], center, 0);
  close(wall.x, 5 - orb);
  close(Math.cos(wall.turn), -1);
  const corner = cast([], { x: 1, y: 1 }, (-3 * Math.PI) / 4);
  close(corner.turn, Math.PI / 4);
  const { game, pilot } = setup();
  game.blocks = [{ x: 4.5, y: 3.5, kind: 'o' }];
  close(cast(game.blocks, pilot, 0).x, width - orb);
  advance(game, 0.8, { x: 1 });
  close(pilot.x, 4.5 - body - 0.42);
});

test('drive and aim are independent and simulation timing is stable at the economical frame rate', () => {
  const a = setup(),
    b = setup();
  // Give each shot a clear lane so a wall cannot retire it mid-sample.
  a.game.blocks = [];
  b.game.blocks = [];
  const input = [{ x: 1, y: 1, angle: -0.3, fire: true }];
  for (let i = 0; i < 18; i++) a.game.advance(1 / 20, input);
  for (let i = 0; i < 54; i++) b.game.advance(1 / 60, input);
  assert.deepEqual(a.pilot, b.pilot);
  assert.deepEqual(a.game.shots, b.game.shots);
  assert.ok(a.pilot.x > 4 && a.pilot.y > 5);
  close(a.pilot.aim, -0.3);
  assert.equal(a.game.shots.length, 5);
  const before = JSON.stringify(a.game);
  a.game.paused = true;
  advance(a.game, 1, { y: -1, mine: true });
  a.game.paused = false;
  assert.equal(JSON.stringify(a.game), before);
});

function duel(kind: Chassis, gap = 12) {
  const level = vaults.findIndex((v) => v.spawns.some((s) => s.kind === kind));
  const { game, pilot, rivals } = setup(false, level);
  const rival = rivals.find((t) => t.kind === kind)!;
  game.phase = 'play';
  game.tanks = [pilot, rival];
  game.blocks = [];
  Object.assign(pilot, { x: 3, y: 5 });
  Object.assign(rival, {
    x: 3 + gap,
    y: 5,
    aim: Math.PI,
    target: Math.PI,
    steer: Math.PI,
    thinkAfter: 5,
    dropAfter: 0,
    fireAfter: 0,
  });
  return { game, pilot, rival };
}

test('both players and early rivals send ordinary shots five blocks per second', () => {
  const { game } = setup(true);
  game.advance(1 / 60, [{ fire: true }, { fire: true }]);
  const starts = game.shots.map((s) => ({ x: s.x, y: s.y }));
  advance(game, 1);
  assert.equal(game.shots.length, 2);
  for (const [i, shot] of game.shots.entries()) {
    close(distance(shot, starts[i]), 5);
    assert.equal(shot.bounces, 1);
  }
  advance(game, 1.7);
  assert.equal(game.enemies, 2);
  advance(game, 0.15);
  assert.equal(game.phase, 'clear');
  for (const kind of ['guard', 'rover', 'miner'] as const) {
    const { game } = duel(kind);
    advance(game, 0.1);
    const start = { ...game.shots[0] };
    advance(game, 1);
    close(distance(start, game.shots[0]), 5);
    assert.equal(start.kind, 'shell');
    assert.equal(start.bounces, 1);
  }
});

test('fast rivals telegraph their shot, then fly straight or bank twice', () => {
  for (const kind of ['dash', 'banker'] as const) {
    const { game, pilot, rival } = duel(kind);
    // A square-on bank would come straight back into the stationary shooter.
    rival.target = rival.aim = Math.PI - 0.1;
    advance(game, 0.2);
    assert.ok(rival.charge > 0);
    assert.equal(game.shots.length, 0);
    const aim = rival.aim;
    pilot.y -= 3;
    rival.target = Math.PI / 2;
    advance(game, 0.2);
    const shot = game.shots[0];
    close(shot.angle, aim);
    assert.equal(shot.kind, kind === 'dash' ? 'dart' : 'bank');
    assert.equal(shot.bounces, kind === 'dash' ? 0 : 2);
    const start = { ...shot };
    advance(game, 1);
    close(distance(shot, start), kind === 'dash' ? 9.5 : 8.5);
    rival.fireAfter = 99;
    advance(game, 1);
    if (kind === 'dash') assert.equal(game.shots.length, 0);
    else {
      assert.equal(shot.bounces, 1);
      assert.ok(shot.x > 0 && shot.banked);
      advance(game, 2.3);
      assert.equal(shot.bounces, 0);
      assert.ok(game.shots.includes(shot));
    }
  }
});

test('miners combine a bouncing shot with a mine, and later aces drop mines during a close pass', () => {
  const first = (kind: Chassis) => vaults.findIndex((v) => v.spawns.some((s) => s.kind === kind)) + 1;
  assert.deepEqual([first('miner'), first('dash'), first('banker'), first('ace')], [5, 6, 9, 15]);
  for (const kind of ['miner', 'ace'] as const) {
    const { game, rival } = duel(kind, 4.5);
    advance(game, 0.4);
    assert.equal(game.mines[0].owner, rival);
    assert.equal(game.shots[0].owner, rival);
    assert.equal(game.shots[0].kind, kind === 'miner' ? 'shell' : 'dart');
  }
  const far = duel('ace');
  advance(far.game, 0.4);
  assert.equal(far.game.mines.length, 0);
});

test('a banker uses an open block face around cover and holds fire behind a sealed divider', () => {
  const { game, rival } = duel('banker');
  rival.thinkAfter = 0;
  game.blocks = [2.5, 4.5, 5.5].map((y) => ({ x: 9.5, y, kind: '#' }));
  advance(game, 1.35);
  assert.equal(game.shots.length, 1);
  assert.ok(game.shots[0].banked && game.shots[0].x < 9 && game.shots[0].y > 3);
  advance(game, 0.9);
  assert.equal(game.phase, 'lost');
  assert.ok(rival.alive);
  const sealed = duel('banker');
  sealed.rival.thinkAfter = 0;
  sealed.game.blocks = Array.from({ length: height }, (_, i) => ({ x: 9.5, y: i + 0.5, kind: '#' }));
  advance(sealed.game, 4);
  assert.equal(sealed.rival.fireAfter, 0);
  assert.equal(sealed.game.shots.length, 0);
});

test('five shots and two mines can be active per player and incoming shots cancel each other', () => {
  const { game, rivals } = setup(true);
  advance(game, 0.78, { angle: 0, fire: true, mine: true }, { angle: 0, fire: true, mine: true });
  assert.equal(game.shots.length, 10);
  assert.equal(game.mines.length, 4);
  const other = setup();
  other.rivals[0].fireAfter = 0;
  other.game.advance(1 / 60, [{ fire: true }]);
  assert.equal(other.game.shots.length, 2);
  advance(other.game, 1.2);
  assert.equal(other.game.shots.length, 2);
  advance(other.game, 0.25);
  assert.equal(other.game.shots.length, 0);
  assert.equal(other.game.enemies, rivals.length);
  assert.ok(other.pilot.alive);
});

test('banking off a rail scores double and a returning orb can end a life', () => {
  const { game, pilot, rivals } = setup();
  game.blocks = [];
  const mirror = { x: rivals[0].x, y: 2 * orb - rivals[0].y };
  game.advance(1 / 60, [{ aim: mirror, fire: true }]);
  advance(game, 3.15);
  assert.equal(game.score, 200);
  assert.equal(game.banked, 1);
  assert.equal(rivals[0].alive, false);
  game.advance(1 / 60, [{ angle: Math.PI, fire: true }]);
  advance(game, 0.85);
  assert.ok(!pilot.alive);
  assert.equal(game.lives, 2);
  advance(game, 2);
  assert.equal(game.enemies, 1);
  assert.equal(game.level, 0);
  assert.equal(game.shots.length, 0);
  assert.equal(game.score, 200);
});

test('mines respond to proximity, break only cork blocks and can chain into another mine', () => {
  const { game, pilot, rivals } = setup();
  game.blocks = [
    { x: 2.5, y: 2.5, kind: '#' },
    { x: 3.5, y: 3.5, kind: '+' },
    { x: 3.5, y: 5.5, kind: 'o' },
    { x: 12.5, y: 4.5, kind: '+' },
  ];
  game.advance(1 / 60, [{ mine: true }]);
  advance(game, 0.4, { y: 1 });
  game.advance(1 / 60, [{ mine: true }]);
  advance(game, 0.55, { y: 1 });
  assert.equal(game.mines.length, 2);
  assert.ok(game.mines.every((m) => m.armed && m.left > 4));
  Object.assign(rivals[0], { x: 2.5, y: 3.5 });
  advance(game, 0.44);
  assert.equal(game.mines.length, 1);
  assert.equal(game.score, 300);
  advance(game, 0.12);
  assert.equal(game.mines.length, 0);
  assert.ok(pilot.alive);
  assert.deepEqual(
    game.blocks.map((b) => b.kind),
    ['#', 'o', '+'],
  );
});

test('a mine can be shot before arming and expires under a stationary owner', () => {
  const { game, pilot } = setup();
  game.advance(1 / 60, [{ mine: true }]);
  advance(game, 0.7, { x: 1 });
  game.advance(1 / 60, [{ aim: game.mines[0], fire: true }]);
  advance(game, 0.32);
  assert.equal(game.mines.length, 0);
  assert.ok(pilot.alive);
  const idle = setup();
  for (const t of idle.rivals) t.fireAfter = 50;
  idle.game.advance(1 / 60, [{ mine: true }]);
  advance(idle.game, fuse);
  assert.equal(idle.game.lives, 2);
  assert.equal(idle.game.phase, 'lost');
});

test('three coins mint one life and the same coin cannot be collected again on retry', () => {
  const { game, pilot } = setup();
  game.coins = 2;
  Object.assign(pilot, vaults[0].coin);
  game.advance(1 / 60, [{ mine: true }]);
  assert.equal(game.lives, 4);
  assert.equal(game.coins, 0);
  assert.ok(game.collected);
  game.mines[0].left = 0;
  advance(game, 2);
  assert.equal(game.lives, 3);
  assert.ok(game.collected);
  Object.assign(
    game.tanks.find((t) => t.seat === 0)!,
    vaults[0].coin,
  );
  advance(game, 0.1, { x: -1 });
  assert.equal(game.coins, 0);
});

test('a surviving partner can clear the vault and the other pilot rejoins in the next one', () => {
  const { game, pilot, rivals } = setup(true);
  const partner = game.tanks.find((t) => t.seat === 1)!;
  game.advance(1 / 60, [{ fire: true }, { aim: pilot, fire: true }]);
  advance(game, 0.45);
  assert.ok(!pilot.alive && partner.alive);
  assert.equal(game.lives, 3);
  assert.equal(game.phase, 'play');
  game.advance(1 / 60, [{}, { aim: rivals[1], fire: true }]);
  advance(game, 2.9);
  assert.equal(game.phase, 'clear');
  assert.deepEqual(game.knockouts, [1, 1]);
  assert.equal(game.score, 200);
  advance(game, 1.95);
  assert.equal(game.level, 1);
  assert.equal(game.tanks.filter((t) => t.alive && t.seat >= 0).length, 2);
  assert.equal(game.lives, 3);
  assert.equal(game.unlocked, 1);
});

test('a held shot cannot leak across the end of a mission in a slow frame', () => {
  const { game } = setup(true);
  game.advance(1 / 60, [{ fire: true }, { fire: true }]);
  advance(game, 2.9);
  assert.equal(game.phase, 'clear');
  const before = game.tanks;
  for (let i = 0; i < 12 && game.tanks === before; i++) game.advance(0.2, [{ fire: true, mine: true }]);
  assert.equal(game.phase, 'ready');
  assert.equal(game.level, 1);
  assert.equal(game.shots.length + game.mines.length, 0);
});

test('runs end, replay cleanly, and remember separate high scores and unlocked missions', (t) => {
  const values = new Map<string, string>();
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const { game, pilot, rivals } = setup(false, vaults.length - 1);
  for (const r of rivals.slice(1)) r.alive = false;
  Object.assign(rivals[0], { x: pilot.x - 2, y: pilot.y });
  game.advance(1 / 60, [{ angle: heading(pilot, rivals[0]), fire: true }]);
  advance(game, 2.5);
  assert.equal(game.phase, 'won');
  assert.equal(game.score, 100);
  const fresh = new VaultRun();
  assert.deepEqual(fresh.best, [100, 0]);
  assert.equal(fresh.unlocked, vaults.length - 1);
  game.start(false);
  assert.equal(game.lives, 3);
  for (let i = 0; i < 3; i++) {
    game.advance(1 / 60, [{ angle: Math.PI, fire: true }]);
    advance(game, 2.72);
  }
  assert.equal(game.phase, 'over');
  assert.equal(game.lives, 0);
  assert.equal(game.score, 0);
  assert.equal(game.best[0], 100);
  game.start(true);
  assert.equal(game.phase, 'ready');
  assert.equal(game.level, 0);
  assert.equal(game.effects.length + game.shots.length + game.mines.length, 0);
});
