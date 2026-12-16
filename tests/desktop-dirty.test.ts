import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desktopLeave } from '../apps/desktop/src/leave.ts';
import { Updater } from '../apps/desktop/src/updater.ts';

test('only a boolean from the owner can set or clear the unsent work warning', () => {
  const leave = desktopLeave();
  leave.draftsChanged(false, true);
  assert.equal(leave.question(false, false), undefined);
  leave.draftsChanged(true, true);
  const warning = leave.question(false, false);
  assert.ok(warning);
  assert.match(warning.detail, /unsent drafts/);
  assert.match(warning.detail, /awaiting confirmation/);
  assert.equal(warning.defaultId, 0);
  assert.equal(warning.cancelId, 0);
  assert.equal(warning.buttons[0], 'Stay');
  assert.equal(leave.canInstall(false), false);
  // Asking to leave, choosing Stay, or losing the owner during a reload
  // cannot clear a draft that has yet to be restored.
  leave.draftsChanged(false, false);
  for (const value of [undefined, null, 0, 'false', { dirty: false }]) leave.draftsChanged(true, value);
  assert.deepEqual(leave.question(false, false), warning);
  leave.draftsChanged(true, false);
  assert.equal(leave.question(false, false), undefined);
  assert.equal(leave.canInstall(false), true);
  assert.equal(leave.canInstall(true), false);
});

test('one native project decision covers trust, unsent messages, active work and the terminal', () => {
  const leave = desktopLeave();
  const folder = 'example project';
  const trusted = leave.question(false, false, folder);
  assert.ok(trusted);
  assert.equal(trusted.detail, folder);
  assert.equal(trusted.type, 'question');
  assert.deepEqual(trusted.buttons, ['Cancel', 'Open project']);
  leave.draftsChanged(true, true);
  const warning = leave.question(true, true, folder);
  assert.ok(warning);
  assert.equal(warning.type, 'warning');
  assert.deepEqual(warning.buttons, ['Stay', 'Open project']);
  assert.equal(warning.defaultId, 0);
  for (const part of [folder, 'unsent drafts', 'current runs', 'Schedules', 'terminal'])
    assert.ok(warning.detail.includes(part));
  leave.replacedProject();
  assert.deepEqual(leave.question(false, false, folder), trusted);
  assert.match(leave.question(true, false)!.detail, /Schedules/);
  assert.match(leave.question(false, true)!.detail, /terminal/);
  assert.equal(leave.question(false, false), undefined);
});

test('a late draft prevents Windows patch commit and releases the scheduler until the next update', async () => {
  const leave = desktopLeave();
  const patch = { version: '0.2.0', build: 2, digest: 'a'.repeat(64), bytes: 32, source: { url: '' } };
  const actions: string[] = [];
  let draining = false;
  const updater = new Updater(
    1,
    () => ({
      setDraining(value) {
        draining = value;
      },
      readyToRestart: () => draining,
    }),
    async () => {
      actions.push('restart');
    },
    {
      latest: async () => patch,
      download: async () => 'fixture',
      discard: async () => {},
      prepareInstall: async () => {
        actions.push('stage');
        return {
          finished: Promise.resolve(0),
          commit: async () => {
            actions.push('commit');
          },
          cancel: async () => {
            actions.push('cancel');
            return 2;
          },
        };
      },
    },
  );
  const install = () =>
    updater.install({ x: 0, y: 0, width: 900, height: 600, maximized: false, dark: true }, undefined, () =>
      leave.canInstall(false),
    );
  await updater.check();
  updater.begin(patch.build);
  await Promise.resolve();
  leave.draftsChanged(true, true);
  await install();
  assert.deepEqual(actions, []);
  assert.equal(updater.status().phase, 'ready');
  leave.draftsChanged(true, false);
  const staging = install();
  leave.draftsChanged(true, true);
  await staging;
  assert.deepEqual(actions, ['stage', 'cancel']);
  assert.equal(updater.status().phase, 'available');
  assert.equal(draining, false);
  leave.draftsChanged(true, false);
  updater.begin(patch.build);
  await Promise.resolve();
  await install();
  assert.deepEqual(actions, ['stage', 'cancel', 'stage', 'commit', 'restart']);
});
