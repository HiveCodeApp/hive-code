import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { bundledExtensions } from '../packages/extensions/src/bundled.ts';
import { arcadeGames } from '../packages/extensions/src/games.ts';

const rush = new URL('../apps/web/src/rush/', import.meta.url);

test('every bundled game has one entry, a player and a tile', () => {
  const games = arcadeGames.map((entry) => entry.game);
  assert.equal(new Set(games).size, games.length, 'game keys are unique');
  assert.equal(new Set(arcadeGames.map((entry) => entry.id)).size, games.length, 'extension ids are unique');
  for (const game of games) {
    assert.ok(existsSync(new URL(`games/${game}.tsx`, rush)), `apps/web/src/rush/games/${game}.tsx exists`);
    assert.ok(existsSync(new URL(`tiles/${game}.webp`, rush)), `apps/web/src/rush/tiles/${game}.webp exists`);
  }
  const players = readdirSync(new URL('games/', rush))
    .filter((name) => name.endsWith('.tsx'))
    .map((name) => name.slice(0, -'.tsx'.length));
  assert.deepEqual(players.sort(), [...games].sort(), 'every player belongs to a listed game');
  for (const entry of arcadeGames)
    assert.ok(bundledExtensions.some((manifest) => manifest.id === 'hive.' + entry.id));
});
