import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SwarmRun, waveDuration, itemKeys, type Upgrade } from '../apps/web/src/rush/SwarmRun.ts';

test('the swarm fires and collects its first upgrade automatically, then waits for a choice', () => {
  const run = new SwarmRun();
  run.start();
  run.step(8);
  assert.equal(run.phase, 'upgrade');
  assert.equal(run.level, 2);
  assert.ok(run.kills >= 3);
  assert.equal(new Set(run.options).size, 3);
  const time = run.elapsed;
  run.step(1, 1, 0);
  run.choose(3);
  assert.equal(run.elapsed, time);
  assert.equal(run.phase, 'upgrade');
  run.choose(0);
  assert.equal(run.phase, 'running');
  run.pause();
  run.step(1, 1, 0);
  assert.equal(run.elapsed, time);
  run.resume();
  run.step(0.1, 1, 1);
  assert.ok(Math.abs(Math.hypot(run.player.x, run.player.y) - run.speed * 0.1) < 0.001);
});

test('every fifth wave holds until its boss falls, adding one helper each wave', () => {
  for (const wave of [5, 10]) {
    const run = fresh();
    run.wave = wave - 1;
    run.waveTime = waveDuration;
    run.step(0.01);
    assert.equal(run.wave, wave);
    assert.equal(run.drones.length, 4);
    const boss = run.boss;
    assert.ok(boss);
    run.choose(0);
    run.waveTime = waveDuration;
    run.step(0.01);
    assert.equal(run.wave, wave);
    boss.hp = 0;
    run.step(0.01);
    assert.equal(run.wave, wave + 1);
    assert.equal(run.drones.length, 5);
  }
});

function fresh(role = 0, random = () => 0) {
  const run = new SwarmRun({ getItem: () => null, setItem: () => {} }, random);
  run.start(0, role);
  return run;
}

function equip(run: SwarmRun, choice: Upgrade) {
  run.phase = 'upgrade';
  run.options = [choice];
  run.choose(0);
}

function firingRange(role: number) {
  const run = fresh(role);
  run.enemies = [50, 80, 150].map((x) => ({ ...run.enemies[0], hp: 50, x, y: 0, speed: 0 }));
  return run;
}

test('classes trade fire rate, health and reach for different attack patterns from the first run', () => {
  const ranger = firingRange(0);
  const courier = firingRange(1);
  const warden = firingRange(2);
  assert.ok(ranger.range > courier.range && courier.range > warden.range);
  assert.ok(ranger.rate < courier.rate);
  assert.equal(courier.hp, ranger.hp - 1);
  courier.step(0.01, 1);
  warden.step(0.01);
  assert.ok(courier.drones[0].cooldown < warden.drones[0].cooldown);
  assert.equal(courier.enemies[1].hp, 50);
  assert.deepEqual(
    warden.enemies.map((e) => e.hp),
    [49, 49, 50],
  );
});

test('wave rewards fill three distinct slots, then bosses can improve worn items once', () => {
  const run = fresh();
  for (let wave = 1; wave <= 15; wave++) {
    run.enemies = [];
    run.waveTime = waveDuration;
    run.step(0.01);
    assert.equal(run.wave, wave + 1);
    assert.equal(run.options.length, 3);
    assert.equal(new Set(run.options).size, 3);
    if (wave <= 3) {
      assert.equal(run.reward, 'item');
      for (const key of run.options) {
        assert.ok(itemKeys.some((item) => item === key));
        assert.equal(run.ranks[key], undefined);
      }
    } else if (wave % 5 === 0) {
      assert.equal(run.reward, 'boost');
      assert.equal(run.ranks[run.options[0]], 1);
    } else assert.equal(run.reward, 'upgrade');
    run.choose(0);
    assert.equal(run.items.length, Math.min(wave, 3));
  }
  assert.deepEqual(
    run.items.map((item) => run.ranks[item]),
    [2, 2, 2],
  );
  run.start();
  assert.deepEqual(run.items, []);
  assert.deepEqual(run.ranks, {});
  assert.equal(run.shield, false);
});

test('late drafts retire capped perks and always have three useful options', () => {
  const run = fresh();
  run.ranks = { speed: 3, heal: 5, pull: 4, crit: 7, reach: 4, salvage: 4 };
  const base = run.rate;
  for (let i = 1; i <= 8; i++) {
    run.xp = run.target;
    run.step(0.01);
    assert.deepEqual(run.options, ['swarm', 'power', 'haste']);
    run.choose(2);
    assert.equal(run.rate, base * (1 + 0.2 * i));
  }
});

test('equipment stacks with movement, critical hits and chained shots', () => {
  const run = firingRange(1);
  for (const item of ['coil', 'lens', 'wings'] as const) equip(run, item);
  run.step(0.01, 1);
  assert.deepEqual(
    run.enemies.map((e) => e.hp),
    [44, 44, 50],
  );
  for (const item of run.items) equip(run, item);
  run.drones[0].cooldown = 0;
  run.step(0.01, 1);
  assert.deepEqual(
    run.enemies.map((e) => e.hp),
    [24, 24, 30],
  );
});

test('reactor counts pickups, scrapper banks fractional XP and crown restores fire rate at rank two', () => {
  const run = firingRange(0);
  const rate = run.rate;
  equip(run, 'crown');
  assert.equal(run.drones.length, 6);
  assert.equal(run.rate, rate * 0.75);
  equip(run, 'crown');
  assert.equal(run.drones.length, 8);
  assert.equal(run.rate, rate);
  equip(run, 'salvage');
  equip(run, 'reactor');
  run.drones = [];
  run.level = 5;
  run.drops = Array.from({ length: 5 }, () => ({ ...run.player, age: 0, value: 1 }));
  run.step(0.01);
  assert.equal(run.xp, 6);
  assert.equal(run.enemies[0].hp, 48);
});

test('warnings freeze during pause, lock in place and hit once unless dodged or shielded', () => {
  for (const action of ['dodge', 'shield', 'wait']) {
    const run = fresh();
    run.level = 100;
    run.enemies = [];
    run.rate = 5;
    run.step(7.1);
    assert.equal(run.strikes.length, 1);
    const warning = { ...run.strikes[0] };
    run.pause();
    run.step(2);
    assert.deepEqual(run.strikes[0], warning);
    run.resume();
    run.enemies = [];
    if (action === 'shield') equip(run, 'shield');
    run.step(1.1, Number(action === 'dodge'));
    assert.equal(run.strikes[0].x, warning.x);
    assert.equal(run.hp, run.max - Number(action === 'wait'));
    assert.equal(run.shield, false);
  }
});

test('seeded runs reward movement even after filling all equipment slots', () => {
  function play(moveUntil: number) {
    let seed = 1;
    const run = fresh(0, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    });
    while (run.phase !== 'over' && run.elapsed < 130) {
      if (run.phase === 'upgrade') {
        const priorities: Upgrade[] = ['coil', 'wings', 'crown', 'shield', 'lens', 'reactor'];
        if (run.hp <= 2) priorities.push('heal');
        if (run.pull < 180) priorities.push('pull');
        priorities.push('power', 'swarm', 'haste', 'crit', 'heal', 'reach', 'salvage', 'speed', 'pull');
        const pick = priorities.find((key) => run.options.includes(key));
        assert.ok(pick);
        run.choose(run.options.indexOf(pick));
      }
      const angle = run.elapsed * 1.4;
      if (run.elapsed < moveUntil) run.step(0.1, Math.cos(angle), Math.sin(angle));
      else run.step(0.1);
    }
    return run;
  }
  const stationary = play(0);
  assert.equal(stationary.phase, 'over');
  assert.ok(stationary.wave < 5);
  const stopped = play(95);
  assert.equal(stopped.items.length, 3);
  assert.equal(stopped.phase, 'over');
  assert.ok(stopped.elapsed > 95);
  assert.equal(play(130).phase, 'running');
});

test('defeats unlock new robots across runs and reloads, even when storage later fails', () => {
  let data = 'invalid';
  const store = {
    getItem: () => data,
    setItem: (_: string, value: string) => {
      data = value;
    },
  };
  const run = new SwarmRun(store);
  run.start(1);
  assert.equal(run.phase, 'ready');
  run.start();
  run.defeated = 24;
  run.enemies.length = 1;
  run.enemies[0].hp = 0;
  run.step(0.01);
  const next = new SwarmRun(store);
  assert.equal(next.defeated, 25);
  store.setItem = () => {
    throw Error('quota');
  };
  next.start(1);
  assert.equal(next.robot, 1);
  next.hp = 1;
  Object.assign(next.enemies[0], next.player, { hp: 100 });
  next.step(0.01);
  assert.equal(next.phase, 'over');
  next.start(1);
  assert.equal(next.hp, next.max);
  assert.equal(next.defeated, 25);
});
