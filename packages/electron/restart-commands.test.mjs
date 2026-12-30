import assert from 'node:assert/strict';
import test from 'node:test';

import { createRestartCommands } from './restart-commands.mjs';
import { createUnsavedPageGuard } from './unsaved-page-guard.mjs';

const harness = ({ downloaded = true, confirm = true, held = null, state: extra = {} } = {}) => {
  const events = [];
  const state = { pendingUpdate: { version: '2.12.0', downloaded }, ...extra };
  const commands = createRestartCommands({
    state,
    confirmUnsaved: async () => { events.push('ask'); return confirm; },
    confirmUnsavedForInstall: async () => { events.push('ask for install'); return confirm; },
    beginInstall: async () => { events.push('install'); return held; },
    performConfirmedQuit: ({ relaunch }) => { events.push(relaunch ? 'relaunch' : 'quit'); },
    schedule: (task) => task(),
  });
  return { commands, events };
};

test('a plain restart relaunches and installs nothing, even with an update downloaded', async () => {
  const run = harness();
  assert.deepEqual(await run.commands.restart(), { status: 'restarting' });
  assert.deepEqual(run.events, ['ask', 'relaunch']);
});

test('a declined restart says so and does nothing', async () => {
  for (const command of ['restart', 'installAndRestart']) {
    const run = harness({ confirm: false });
    assert.deepEqual(await run.commands[command](), { status: 'declined' });
    assert.equal(run.events.includes('install'), false);
    assert.equal(run.events.includes('relaunch'), false);
  }
});

test('restart and install asks before the update is prepared, and answers why it was held', async () => {
  const run = harness({ held: 'installs-on-quit' });
  assert.deepEqual(await run.commands.installAndRestart(), { status: 'installs-on-quit' });
  assert.deepEqual(run.events, ['ask for install', 'install']);
  await assert.rejects(harness({ downloaded: false }).commands.installAndRestart(), /No downloaded update/);
});

test('another device learns that the restart will not happen', async () => {
  for (const held of ['declined', 'postponed', 'superseded', 'installs-on-quit']) {
    await assert.rejects(harness({ held }).commands.installForRemote(), /computer/);
  }
  await harness().commands.installForRemote();
});

test('consent for an install keeps the pages guarded until it happens, and asks only about new ones', async () => {
  const page = () => ({ on: () => {}, isDestroyed: () => false });
  const first = page();
  const second = page();
  const prompts = [];
  const guard = createUnsavedPageGuard({
    getWindows: () => [first, second].map((webContents) => ({ webContents, isDestroyed: () => false, isVisible: () => true })),
    showMessageBox: async (_window, options) => { prompts.push(options.detail); return { response: 0 }; },
  });
  const accepted = new Set();
  const confirm = () => guard.confirmUserExit({
    state: { quitConfirmationPending: false, quitInProgress: false }, shouldCheckRisk: false, accepted,
  });
  guard.set(first, { dirty: true, title: 'First' });
  assert.equal(await confirm(), true);
  assert.equal(guard.has(first), true);
  assert.equal(await confirm(), true);
  assert.equal(prompts.length, 1);

  guard.set(second, { dirty: true, title: 'Second' });
  assert.equal(await confirm(), true);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /Second/);
  assert.doesNotMatch(prompts[1], /First/);
});
