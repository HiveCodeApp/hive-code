import assert from 'node:assert/strict';
import test from 'node:test';

const source = new URL('../apps/web/src/rush/stratos/', import.meta.url);
const { yawFor, sensitivityFor, cmPerTurn, yawForDistance } = await import(new URL('mouse.js', source).href);
const { Game, config, RAD } = await import(new URL('simulation.js', source).href);
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);

test('Stratos defaults to Carbon Grid and respects a selected scenic arena', () => {
  assert.equal(config({}).arena, 4);
  assert.equal(config({ arena: 0 }).arena, 0);
  close(config({}).yaw, 0.028);
});

test('hip-fire conversions preserve rotation across sensitivity scales and hardware DPI', () => {
  const yaw = yawFor(0, 0.4);
  close(yaw, 0.028);
  close(cmPerTurn(800, yaw), 40.82142857142857);
  close(cmPerTurn(800, yawFor(1, 1)), 51.95454545454545);
  close(cmPerTurn(800, yawFor(4, 20)), 57.15);
  close(yawForDistance(1600, 57.15), 0.01);
  for (const [profile, sens] of [
    [0, 0.4],
    [1, 14 / 11],
    [2, 140 / 33],
    [3, 0.028],
    [4, 28],
  ]) {
    close(sensitivityFor(profile, yaw), sens);
    close(yawFor(profile, sens), yaw);
    close(cmPerTurn(1600, yawFor(profile, sens / 2)), cmPerTurn(800, yaw));
  }
});

test('locked turns use mouse counts once regardless of event rate, display settings or FOV', () => {
  for (const dpi of [400, 800, 1600]) {
    for (const packets of [1, 10, 1000]) {
      const game = new Game(config({ yaw: yawFor(4, 45), dpi, fov: dpi === 400 ? 65 : 120 }), () => {});
      for (let i = 0; i < packets; i++) game.turn(2000 / packets, 1000 / packets);
      close(game.az, 90 * RAD);
      close(game.el, -45 * RAD);
      game.turn(6000, -1000);
      close(game.az, 0);
      close(game.el, 0);
    }
  }
  const slow = new Game(config({ yaw: yawFor(0, 0.001), invert: true }), () => {});
  slow.turn(-1000, 1000);
  close(slow.az, -0.07 * RAD);
  close(slow.el, 0.07 * RAD);
});
