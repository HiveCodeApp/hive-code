import assert from 'node:assert/strict';
import test from 'node:test';

const source = new URL('../apps/web/src/rush/aim/', import.meta.url);
const { yawFor, sensitivityFor, cmPerTurn, yawForDistance } = await import(new URL('mouse.js', source).href);
const { Game, config, RAD, cameraFocal } = await import(new URL('simulation.js', source).href);
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);

test('Aim Relay defaults to Carbon Grid and respects a selected scenic arena', () => {
  assert.equal(config({}).arena, 4);
  assert.equal(config({ arena: 0 }).arena, 0);
  close(config({}).yaw, 0.028);
});

test('game FOV conventions keep the reference axis on resize and arrows are opt-in', () => {
  assert.equal(config({}).indicators, false);
  assert.equal(config({ indicators: true }).indicators, true);
  for (const width of [960, 1920, 2560]) {
    for (const [fovAxis, span] of [width, 1080, 1440, 1920].entries()) {
      const c = config({ fovAxis, fov: 59.75 });
      close(cameraFocal(c, width, 1080), span / (2 * Math.tan((59.75 * RAD) / 2)));
    }
  }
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
      for (let i = 0; i < packets; i++) game.turn(400 / packets, 200 / packets);
      close(game.az, 18 * RAD);
      close(game.el, -9 * RAD);
      game.turn(-400, -200);
      close(game.az, 0);
      close(game.el, 0);
    }
  }
  const slow = new Game(config({ yaw: yawFor(0, 0.001), invert: true }), () => {});
  slow.turn(-1000, 1000);
  close(slow.az, -0.07 * RAD);
  close(slow.el, 0.07 * RAD);
});

test('fast flicks stop at the drill edges and reverse immediately in every scenario', () => {
  for (let mode = 0; mode < 24; mode++) {
    for (const spread of [0.45, 1.5]) {
      const game = new Game(config({ mode, spread, size: 0.4, yaw: 0.1 }), () => {});
      game.turn(1e6, -1e6);
      const { az, el } = game;
      assert.ok(az > 0 && az < 55 * RAD && el > 0 && el < 30 * RAD);
      game.turn(4000, -4000);
      close(game.az, az);
      close(game.el, el);
      game.turn(-1, 1);
      close(game.az, az - 0.1 * RAD);
      close(game.el, el - 0.1 * RAD);
      game.turn(-1e6, 1e6);
      close(game.az, -az);
      close(game.el, -el);
      for (let i = 0; i < 100; i++) {
        game.advance(0.1);
        for (const { x, y, z } of game.orbs) {
          assert.ok(Math.atan2(Math.abs(x), z) <= az, 'horizontal reach in drill ' + mode);
          assert.ok(Math.atan2(Math.abs(y), Math.hypot(x, z)) <= el, 'vertical reach in drill ' + mode);
        }
      }
    }
  }
});
