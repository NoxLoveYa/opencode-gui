import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { createSystemShutdownTracker } from './auto-update.mjs';
import { createMacUpdateStage } from './mac-update-stage.mjs';
import { createFakeSquirrel } from './test-support/fake-squirrel.mjs';
import { installDownloadedDesktopUpdate } from './update-install.mjs';

const noopLog = { info: () => {}, warn: () => {}, error: () => {} };
const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
};

const startInstall = () => {
  let clock = 10_000;
  const window = new EventEmitter();
  const systemShutdown = createSystemShutdownTracker({ platform: 'win32', now: () => clock, log: noopLog });
  systemShutdown.attachWindow(window);
  const installs = Promise.withResolvers();
  let installCalls = 0;
  const autoUpdater = Object.assign(new EventEmitter(), {
    quitAndInstall: () => { installCalls += 1; installs.resolve(); },
  });
  const cleanup = Promise.withResolvers();
  const state = { pendingUpdate: { version: '2.12.0', downloaded: true } };
  const result = installDownloadedDesktopUpdate({
    state,
    systemShutdown,
    autoUpdater,
    log: noopLog,
    shutdownBackgroundServices: () => cleanup.promise,
    isLinuxPackageInstall: () => false,
    performConfirmedQuit: () => {},
  });
  return {
    state, window, cleanup, result, autoUpdater,
    installed: installs.promise,
    installCalls: () => installCalls,
    advance: (ms) => { clock += ms; },
  };
};

test('cleanup finishing between query-session-end and session-end starts no installer and keeps the download', async () => {
  const run = startInstall();
  run.window.emit('query-session-end');
  run.cleanup.resolve();
  await settle();
  assert.equal(run.installCalls(), 0);
  assert.equal(run.state.installingUpdate, undefined);

  run.window.emit('session-end');
  run.state.updateInstallPending = false; // the quit takes over
  assert.equal(await run.result, null);
  assert.equal(run.installCalls(), 0);
  assert.equal(run.state.pendingUpdate.downloaded, true);
  assert.equal(run.autoUpdater.listenerCount('error'), 0);
});

test('a canceled shutdown query only delays the install', async () => {
  const run = startInstall();
  run.window.emit('query-session-end');
  run.cleanup.resolve();
  await settle();
  assert.equal(run.installCalls(), 0);

  run.advance(60_000);
  await run.installed;
  assert.equal(run.installCalls(), 1);
  assert.equal(run.state.installingUpdate, true);
  run.autoUpdater.emit('error', new Error('end of test'));
  await assert.rejects(run.result);
});

// Squirrel.Mac as Electron exposes it, and electron-updater's MacUpdater in front of it: with
// autoInstallOnAppQuit off, quitAndInstall() asks Squirrel.Mac itself when nothing is staged yet.
const startMacInstall = (t, { stillWanted, stillSelected, systemShutdown, squirrel: options } = {}) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const events = [];
  const squirrel = createFakeSquirrel(options);
  const { nativeUpdater } = squirrel;
  let staged = false;
  nativeUpdater.on('update-downloaded', () => { staged = true; });
  const autoUpdater = Object.assign(new EventEmitter(), {
    quitAndInstall: () => {
      if (staged) return void events.push(squirrel.installsAtExit() ? 'install' : 'exit without installing');
      nativeUpdater.on('update-downloaded', () => events.push('install'));
      nativeUpdater.checkForUpdates();
    },
  });
  nativeUpdater.on('error', (error) => autoUpdater.emit('error', error));
  autoUpdater.on('error', () => {}); // main's log listener is always attached
  const state = { pendingUpdate: { version: '2.12.0', downloaded: true } };
  let toldInstallsOnQuit = 0;
  const macStage = createMacUpdateStage({
    nativeUpdater, job: squirrel.job, log: noopLog, onInstallsOnQuit: () => { toldInstallsOnQuit += 1; },
  });
  nativeUpdater.setFeedURL({ url: 'http://127.0.0.1:1/' }); // MacUpdater, once the download is done
  const install = () => {
    const result = installDownloadedDesktopUpdate({
      state,
      systemShutdown: systemShutdown ?? createSystemShutdownTracker({ platform: 'darwin', log: noopLog }),
      autoUpdater,
      log: noopLog,
      shutdownBackgroundServices: async () => { events.push('server stopped'); },
      isLinuxPackageInstall: () => false,
      performConfirmedQuit: ({ relaunch }) => { events.push(relaunch ? 'relaunch' : 'quit'); },
      stageUpdate: () => macStage.stage('2.12.0'),
      discardUpdate: macStage.discard,
      stillSelected,
      stillWanted,
    });
    const settled = { done: false };
    result.then((value) => Object.assign(settled, { done: true, value }), (error) => Object.assign(settled, { done: true, error }));
    return settled;
  };
  const advance = async (ms) => {
    await settle();
    t.mock.timers.tick(ms);
    await settle();
  };
  const flags = () => [state.updateInstallPending, state.installingUpdate, state.quitRequested].map(Boolean);
  return {
    events, state, squirrel, nativeUpdater, autoUpdater, install, advance, flags, macStage,
    told: () => toldInstallsOnQuit,
  };
};

for (const delay of [1_000, 20_000]) {
  test(`an update macOS rejects after ${delay / 1000} s leaves the server running, and can be retried`, async (t) => {
    const run = startMacInstall(t);
    const first = run.install();
    await run.advance(delay);
    assert.equal(first.done, false);
    assert.deepEqual(run.events, []);

    run.nativeUpdater.emit('error', new Error('Code signature did not pass validation'));
    await settle();
    assert.match(first.error?.message, /did not pass validation/);
    assert.deepEqual(run.events, []);
    assert.deepEqual(run.flags(), [false, false, false]);

    run.install();
    await settle();
    assert.equal(run.nativeUpdater.checks, 2);
    run.nativeUpdater.emit('update-downloaded');
    await run.advance(0);
    assert.deepEqual(run.events, ['server stopped', 'install']);
  });
}

test('the server stops only once macOS has the update ready, whatever the update check reports meanwhile', async (t) => {
  const run = startMacInstall(t);
  const result = run.install();
  await run.advance(60_000);
  run.autoUpdater.emit('error', new Error('Unable to check for updates'));
  await settle();
  assert.deepEqual(run.events, []);
  assert.equal(result.done, false);

  run.nativeUpdater.emit('update-downloaded');
  await run.advance(0);
  assert.deepEqual(run.events, ['server stopped', 'install']);
});

test('a macOS that never answers fails without touching the app, and a retry waits for the same answer', async (t) => {
  const run = startMacInstall(t);
  const first = run.install();
  await run.advance(5 * 60_000);
  assert.ok(first.error);
  assert.deepEqual(run.events, []);
  assert.deepEqual(run.flags(), [false, false, false]);

  run.install();
  await settle();
  assert.equal(run.nativeUpdater.checks, 1);
  run.nativeUpdater.emit('update-downloaded');
  await run.advance(0);
  assert.deepEqual(run.events, ['server stopped', 'install']);
});

test('an app macOS does not close after the handoff reports the failure and relaunches', async (t) => {
  const run = startMacInstall(t);
  const result = run.install();
  await settle();
  run.nativeUpdater.emit('update-downloaded');
  await run.advance(0);
  await run.advance(30_000);
  assert.ok(result.error);
  assert.deepEqual(run.events, ['server stopped', 'install', 'relaunch']);
  assert.deepEqual(run.flags(), [false, false, false]);
});

test('a quit while macOS prepares the update leaves the exit to the quit', async (t) => {
  const run = startMacInstall(t);
  const result = run.install();
  await settle();
  run.state.quitConfirmationPending = true;
  run.nativeUpdater.emit('update-downloaded');
  await run.advance(1_000);
  assert.deepEqual(run.events, []);

  run.state.quitInProgress = true;
  run.state.quitConfirmationPending = false;
  await run.advance(1_000);
  assert.equal(result.value, null);
  assert.deepEqual(run.events, []);
});

// Every way the user can take back a restart while macOS prepares it. Nothing may then install at a
// later exit, and a later try has to get a new installer from Squirrel.
for (const [name, expected, backOut] of [
  ['the unsaved edits are kept', 'declined', (change) => { change.refusal = 'declined'; }],
  ['work starts', 'postponed', (change) => { change.refusal = 'postponed'; }],
  ['another release or channel is selected', 'superseded', (change) => { change.selected = false; }],
  ['the OS starts shutting down', 'postponed', (change) => { change.shuttingDown = true; }],
]) {
  test(`when ${name} while macOS prepares, the prepared update is discarded`, async (t) => {
    const change = { refusal: null, selected: true, shuttingDown: false };
    const run = startMacInstall(t, {
      stillWanted: async () => change.refusal,
      stillSelected: () => change.selected,
      systemShutdown: { isActive: () => change.shuttingDown },
    });
    const first = run.install();
    await settle();
    backOut(change);
    run.squirrel.finishPreparing();
    await run.advance(0);
    assert.equal(first.value, expected);
    assert.equal(run.squirrel.installsAtExit(), false);
    assert.deepEqual(run.events, []);
    assert.deepEqual(run.flags(), [false, false, false]);

    Object.assign(change, { refusal: null, selected: true, shuttingDown: false });
    run.install();
    await settle();
    run.squirrel.finishPreparing();
    await run.advance(0);
    assert.deepEqual(run.events, ['server stopped', 'install']);
  });
}

test('a restart already off the table asks macOS to prepare nothing', async (t) => {
  for (const blocked of [{ selected: false }, { shuttingDown: true }, { confirming: true }]) {
    const run = startMacInstall(t, {
      stillSelected: () => blocked.selected !== false,
      systemShutdown: { isActive: () => blocked.shuttingDown === true },
    });
    run.state.quitConfirmationPending = blocked.confirming === true;
    const result = run.install();
    await settle();
    assert.equal(run.nativeUpdater.checks, 0);
    assert.ok(result.value);
    t.mock.timers.reset();
  }
});

test('an update macOS keeps anyway is reported as installing on quit, not dropped silently', async (t) => {
  const run = startMacInstall(t, { stillWanted: async () => 'postponed', squirrel: { domain: 'system' } });
  const result = run.install();
  await settle();
  run.squirrel.finishPreparing();
  await run.advance(0);
  assert.equal(result.value, 'installs-on-quit');
  assert.equal(run.squirrel.installsAtExit(), true);
  assert.deepEqual(run.events, []);
});

for (const domain of ['user', 'system']) {
  test(`an update prepared after the app stopped waiting does not install on its own (${domain} job)`, async (t) => {
    const run = startMacInstall(t, { squirrel: { domain } });
    const result = run.install();
    await run.advance(5 * 60_000);
    assert.ok(result.error);
    run.squirrel.finishPreparing();
    await settle();
    // Only an administrator can remove a system job, so there the user is told instead.
    assert.equal(run.squirrel.installsAtExit(), domain === 'system');
    assert.equal(run.told(), domain === 'system' ? 1 : 0);
  });
}

test('an installer submitted after the job of an earlier install was removed is discarded too', async (t) => {
  const run = startMacInstall(t, { squirrel: { finishedJob: true } });
  const prepared = run.macStage.stage('2.12.0');
  await settle();
  run.macStage.discard();
  run.squirrel.finishPreparing();
  await prepared;
  assert.equal(run.squirrel.installsAtExit(), false);
});

test('a macOS that reports ready but started no installer keeps the server running', async (t) => {
  const run = startMacInstall(t, { squirrel: { submits: false } });
  const result = run.install();
  await settle();
  run.squirrel.finishPreparing();
  await run.advance(0);
  assert.match(result.error?.message, /did not start its installer/);
  assert.deepEqual(run.events, []);
});

test('a newer download is prepared again, not taken for the one macOS already holds', async (t) => {
  const run = startMacInstall(t);
  const first = run.macStage.stage('2.12.0');
  run.nativeUpdater.emit('update-downloaded');
  await first;
  await run.macStage.stage('2.12.0');
  assert.equal(run.nativeUpdater.checks, 1);

  void run.macStage.stage('2.13.0');
  await settle();
  assert.equal(run.nativeUpdater.checks, 2);
});
