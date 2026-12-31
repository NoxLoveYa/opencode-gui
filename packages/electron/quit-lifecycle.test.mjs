import { describe, expect, test } from 'bun:test';

import {
  OS_SHUTDOWN_QUIT_TIMEOUT_MS,
  PREPARE_FOR_QUIT_TIMEOUT_MS,
  UPDATE_PLAN_LIMIT_MS,
  UPDATE_STAGE_LIMIT_MS,
  createQuitLifecycle,
  raceWithTimeout,
  settleBestEffort,
} from './quit-lifecycle.mjs';
import { createMacUpdateStage } from './mac-update-stage.mjs';
import { createFakeSquirrel } from './test-support/fake-squirrel.mjs';

const createManualClock = (initialMs = 1_000) => {
  let currentMs = initialMs;
  let nextId = 1;
  const timers = new Map();

  const setTimeoutFn = (callback, delayMs) => {
    const id = nextId++;
    timers.set(id, { at: currentMs + Math.max(0, delayMs), callback });
    return { id, unref() {} };
  };

  const clearTimeoutFn = (handle) => {
    if (handle) timers.delete(handle.id);
  };

  const advance = async (deltaMs) => {
    const targetMs = currentMs + deltaMs;
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.at <= targetMs && (!nextEntry || entry.at < nextEntry.at)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      currentMs = nextEntry.at;
      nextEntry.callback();
      await Promise.resolve();
    }
    currentMs = targetMs;
    await Promise.resolve();
  };

  return {
    now: () => currentMs,
    setTimeoutFn,
    clearTimeoutFn,
    advance,
    pendingCount: () => timers.size,
  };
};

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

const createHarness = ({
  prepareForQuit = () => Promise.resolve(),
  systemShutdownActive = false,
  keepRunning = false,
  server = null,
  pendingUpdate = null,
  tryInstallReturn = false,
  relaunchExitCode = 0,
  prepareTimeoutMs = PREPARE_FOR_QUIT_TIMEOUT_MS,
  osShutdownTimeoutMs = OS_SHUTDOWN_QUIT_TIMEOUT_MS,
  preparedUpdate = null,
} = {}) => {
  const clock = createManualClock();
  let shutdownActive = systemShutdownActive;
  const state = {
    quitInProgress: false,
    updateInstallPending: false,
    stopServerOnQuit: false,
    pendingUpdate,
    serverHandle: server,
  };
  const exits = [];
  const warnings = [];
  const infos = [];
  let relaunchCalls = 0;
  let installCalls = 0;
  let quitStartCalls = 0;
  const deferrals = [];
  const events = [];

  const lifecycle = createQuitLifecycle({
    state,
    systemShutdown: { isActive: () => shutdownActive },
    prepareForQuit,
    tryInstallUpdateOnQuit: () => {
      installCalls += 1;
      return tryInstallReturn;
    },
    relaunchApp: () => {
      relaunchCalls += 1;
      return relaunchExitCode;
    },
    exitApp: (code) => {
      events.push('exit');
      exits.push(code);
    },
    quitUpdateCandidate: () => (state.pendingUpdate?.downloaded ? state.pendingUpdate : null),
    keepsServerAfterQuit: () => keepRunning && !state.stopServerOnQuit,
    saveDeferral: (release) => deferrals.push(release.version),
    preparedUpdate,
    onForcedExit: () => events.push('forced-cleanup'),
    onQuitStart: () => {
      quitStartCalls += 1;
    },
    log: {
      info: (...args) => infos.push(args),
      warn: (...args) => warnings.push(args),
      error: (...args) => warnings.push(args),
    },
    prepareTimeoutMs,
    osShutdownTimeoutMs,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  return {
    clock,
    state,
    lifecycle,
    exits,
    deferrals,
    events,
    warnings,
    infos,
    getRelaunchCalls: () => relaunchCalls,
    getInstallCalls: () => installCalls,
    getQuitStartCalls: () => quitStartCalls,
    setSystemShutdown: (active) => { shutdownActive = active; },
  };
};

describe('createQuitLifecycle', () => {
  test('bounds a hung prepareForQuit during in-app restart and still reaches app.exit with relaunch', async () => {
    let rejectLate;
    const hungPrepare = new Promise((_resolve, reject) => { rejectLate = reject; });
    const harness = createHarness({
      prepareForQuit: () => hungPrepare,
      relaunchExitCode: 42,
    });

    const quitting = harness.lifecycle.performConfirmedQuit({ relaunch: true });
    await flushMicrotasks();
    expect(harness.state.quitInProgress).toBe(true);
    expect(harness.exits).toEqual([]);

    await harness.clock.advance(PREPARE_FOR_QUIT_TIMEOUT_MS - 1);
    expect(harness.exits).toEqual([]);

    await harness.clock.advance(1);
    await quitting;

    expect(harness.getRelaunchCalls()).toBe(1);
    expect(harness.exits).toEqual([42]);
    expect(harness.clock.pendingCount()).toBe(0);
    expect(harness.warnings.some((entry) => String(entry[0]).includes('timed out'))).toBe(true);

    rejectLate(new Error('late shutdown error'));
    await flushMicrotasks();
    expect(harness.exits).toEqual([42]);
  });

  test('OS shutdown re-entering during a stuck in-app restart cancels relaunch/install and exits on the short deadline', async () => {
    const harness = createHarness({
      prepareForQuit: () => new Promise(() => {}),
      pendingUpdate: { version: '2.12.0', downloaded: true },
      tryInstallReturn: true,
    });

    const firstQuit = harness.lifecycle.performConfirmedQuit({ relaunch: true });
    await flushMicrotasks();
    expect(harness.exits).toEqual([]);

    await harness.clock.advance(500);
    harness.setSystemShutdown(true);
    const osQuit = harness.lifecycle.performConfirmedQuit({ installOnQuit: false });
    await flushMicrotasks();
    expect(harness.exits).toEqual([]);

    await harness.clock.advance(OS_SHUTDOWN_QUIT_TIMEOUT_MS - 500);
    await Promise.all([firstQuit, osQuit]);

    expect(harness.getRelaunchCalls()).toBe(0);
    expect(harness.getInstallCalls()).toBe(0);
    expect(harness.exits).toEqual([0]);
    expect(harness.clock.pendingCount()).toBe(0);
  });

  test('OS shutdown re-entering after the OS shutdown deadline has already elapsed exits immediately', async () => {
    const harness = createHarness({
      prepareForQuit: () => new Promise(() => {}),
    });

    const firstQuit = harness.lifecycle.performConfirmedQuit({ relaunch: true });
    await flushMicrotasks();
    await harness.clock.advance(OS_SHUTDOWN_QUIT_TIMEOUT_MS + 5_000);
    expect(harness.exits).toEqual([]);

    harness.setSystemShutdown(true);
    const osQuit = harness.lifecycle.performConfirmedQuit({ installOnQuit: false });
    await Promise.all([firstQuit, osQuit]);

    expect(harness.getRelaunchCalls()).toBe(0);
    expect(harness.exits).toEqual([0]);
    expect(harness.clock.pendingCount()).toBe(0);
  });

  test('committed OS shutdown escalates a stuck in-app restart even without before-quit re-entry', async () => {
    const harness = createHarness({
      prepareForQuit: () => new Promise(() => {}),
    });

    const firstQuit = harness.lifecycle.performConfirmedQuit({ relaunch: true });
    await flushMicrotasks();
    await harness.clock.advance(OS_SHUTDOWN_QUIT_TIMEOUT_MS);

    harness.setSystemShutdown(true);
    expect(harness.lifecycle.escalateForSystemShutdown('session-end')).toBe(true);
    await firstQuit;

    expect(harness.getRelaunchCalls()).toBe(0);
    expect(harness.exits).toEqual([0]);
  });

  test('fresh OS shutdown bounds a hung prepareForQuit to the short OS deadline and skips install-on-quit', async () => {
    const harness = createHarness({
      prepareForQuit: () => new Promise(() => {}),
      systemShutdownActive: true,
      pendingUpdate: { version: '2.12.0', downloaded: true },
      tryInstallReturn: true,
    });

    const quitting = harness.lifecycle.performConfirmedQuit({ installOnQuit: true, relaunch: true });
    await flushMicrotasks();
    await harness.clock.advance(OS_SHUTDOWN_QUIT_TIMEOUT_MS - 1);
    expect(harness.exits).toEqual([]);

    await harness.clock.advance(1);
    await quitting;

    expect(harness.getInstallCalls()).toBe(0);
    expect(harness.getRelaunchCalls()).toBe(0);
    expect(harness.exits).toEqual([0]);
  });

  test('OS shutdown overrides a pending update install while normal quit still yields to it', async () => {
    const harness = createHarness({
      prepareForQuit: () => new Promise(() => {}),
    });
    harness.state.updateInstallPending = true;

    await harness.lifecycle.performConfirmedQuit();
    expect(harness.state.quitInProgress).toBe(false);
    expect(harness.state.updateInstallPending).toBe(true);
    expect(harness.exits).toEqual([]);

    harness.setSystemShutdown(true);
    const osQuit = harness.lifecycle.performConfirmedQuit({ installOnQuit: false });
    await flushMicrotasks();
    expect(harness.state.updateInstallPending).toBe(false);
    expect(harness.state.quitInProgress).toBe(true);

    await harness.clock.advance(OS_SHUTDOWN_QUIT_TIMEOUT_MS);
    await osQuit;
    expect(harness.exits).toEqual([0]);
  });

  test('normal healthy restart and quit flush cleanly, preserve relaunch across duplicate non-OS calls, and install downloaded updates on user quit', async () => {
    let finishRestartPrepare;
    const restartHarness = createHarness({
      prepareForQuit: () => new Promise((resolve) => { finishRestartPrepare = resolve; }),
      relaunchExitCode: 0,
    });

    const first = restartHarness.lifecycle.performConfirmedQuit({ relaunch: true });
    await flushMicrotasks();
    const duplicate = restartHarness.lifecycle.performConfirmedQuit();
    await flushMicrotasks();
    expect(restartHarness.getQuitStartCalls()).toBe(1);
    expect(restartHarness.exits).toEqual([]);

    finishRestartPrepare();
    await Promise.all([first, duplicate]);
    expect(restartHarness.getRelaunchCalls()).toBe(1);
    expect(restartHarness.exits).toEqual([0]);
    expect(restartHarness.clock.pendingCount()).toBe(0);

    const updateHarness = createHarness({
      prepareForQuit: () => Promise.resolve(),
      pendingUpdate: { version: '2.12.0', downloaded: true },
      tryInstallReturn: true,
    });
    await updateHarness.lifecycle.performConfirmedQuit({ relaunch: false, installOnQuit: true });
    expect(updateHarness.state.stopServerOnQuit).toBe(true);
    expect(updateHarness.getInstallCalls()).toBe(1);
    expect(updateHarness.exits).toEqual([]);
    expect(updateHarness.clock.pendingCount()).toBe(0);
  });

  test('a quit signal arriving while a restart is stuck escalates and exits without relaunching', async () => {
    const harness = createHarness({
      prepareForQuit: () => new Promise(() => {}),
    });

    const firstQuit = harness.lifecycle.performConfirmedQuit({ relaunch: true });
    await flushMicrotasks();
    await harness.clock.advance(OS_SHUTDOWN_QUIT_TIMEOUT_MS);

    const signalQuit = harness.lifecycle.performConfirmedQuit({ installOnQuit: false, escalateIfInProgress: true });
    await Promise.all([firstQuit, signalQuit]);

    expect(harness.getRelaunchCalls()).toBe(0);
    expect(harness.exits).toEqual([0]);
  });

  test('quitting with a downloaded update leaves a busy or unknown background server running and defers the install', async () => {
    for (const status of ['busy', 'unknown']) {
      const harness = createHarness({
        keepRunning: true,
        server: { getUpdateIdleStatus: async () => ({ state: status }) },
        pendingUpdate: { version: '2.12.0', downloaded: true },
        tryInstallReturn: true,
      });
      await harness.lifecycle.performConfirmedQuit();
      expect(harness.state.stopServerOnQuit).toBe(false);
      expect(harness.getInstallCalls()).toBe(0);
      expect(harness.deferrals).toEqual(['2.12.0']);
      expect(harness.exits).toEqual([0]);
      expect(harness.events).toEqual(['exit']);
    }
  });

  test('an idle background server is replaced, unless another release took over during cleanup', async () => {
    for (const superseded of [false, true]) {
      let finishPrepare;
      const harness = createHarness({
        keepRunning: true,
        server: { getUpdateIdleStatus: async () => ({ state: 'idle' }) },
        prepareForQuit: () => new Promise((resolve) => { finishPrepare = resolve; }),
        pendingUpdate: { version: '2.12.0', downloaded: true },
        tryInstallReturn: true,
      });
      const quitting = harness.lifecycle.performConfirmedQuit();
      while (!finishPrepare) await Promise.resolve();
      expect(harness.state.stopServerOnQuit).toBe(true);
      if (superseded) harness.state.pendingUpdate = { version: '2.12.1', downloaded: true };
      finishPrepare();
      await quitting;
      expect(harness.getInstallCalls()).toBe(superseded ? 0 : 1);
    }
  });

  test('a server that never answers the idle check defers the update and still gets the full cleanup time', async () => {
    const harness = createHarness({
      keepRunning: true,
      server: { getUpdateIdleStatus: () => new Promise(() => {}) },
      prepareForQuit: () => new Promise(() => {}),
      pendingUpdate: { version: '2.12.0', downloaded: true },
    });
    const quitting = harness.lifecycle.performConfirmedQuit();
    await harness.clock.advance(UPDATE_PLAN_LIMIT_MS);
    while (harness.clock.pendingCount() === 0) await Promise.resolve();
    expect(harness.deferrals).toEqual(['2.12.0']);
    await harness.clock.advance(PREPARE_FOR_QUIT_TIMEOUT_MS - 1);
    expect(harness.exits).toEqual([]);
    await harness.clock.advance(1);
    await quitting;
    expect(harness.exits).toEqual([0]);
  });

  test('OS shutdown during a slow idle check starts cleanup at once instead of exiting without it', async () => {
    let prepared = 0;
    const harness = createHarness({
      keepRunning: true,
      server: { getUpdateIdleStatus: () => new Promise(() => {}) },
      prepareForQuit: async () => { prepared += 1; },
      pendingUpdate: { version: '2.12.0', downloaded: true },
    });
    const quitting = harness.lifecycle.performConfirmedQuit();
    await harness.clock.advance(OS_SHUTDOWN_QUIT_TIMEOUT_MS + 1_000);
    harness.setSystemShutdown(true);
    harness.lifecycle.escalateForSystemShutdown('session-end');
    await quitting;
    expect(prepared).toBe(1);
    expect(harness.getInstallCalls()).toBe(0);
    expect(harness.deferrals).toEqual([]);
    expect(harness.events).toEqual(['exit']);
    expect(harness.clock.pendingCount()).toBe(0);
  });

  test('a forced exit runs local cleanup right before exiting', async () => {
    const harness = createHarness({ prepareForQuit: () => new Promise(() => {}), systemShutdownActive: true });
    const quitting = harness.lifecycle.performConfirmedQuit();
    await harness.clock.advance(OS_SHUTDOWN_QUIT_TIMEOUT_MS);
    await quitting;
    expect(harness.events).toEqual(['forced-cleanup', 'exit']);
  });

  test('raceWithTimeout and settleBestEffort bound hung work without losing sibling completion', async () => {
    const clock = createManualClock();
    let timedOut = 0;
    const hung = raceWithTimeout(new Promise(() => {}), 500, {
      onTimeout: () => { timedOut += 1; },
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
    });
    await clock.advance(500);
    expect(await hung).toBeUndefined();
    expect(timedOut).toBe(1);

    const fast = await raceWithTimeout(Promise.resolve('ok'), 500, {
      onTimeout: () => { timedOut += 1; },
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
    });
    expect(fast).toBe('ok');
    expect(clock.pendingCount()).toBe(0);

    const failures = [];
    let siblingDone = false;
    await settleBestEffort([
      Promise.reject(new Error('boom')),
      Promise.resolve().then(() => { siblingDone = true; }),
    ], (reason) => failures.push(reason));
    expect(siblingDone).toBe(true);
    expect(failures).toHaveLength(1);
  });
});

// The macOS update stage in front of a fake Squirrel, as main wires it.
const createMacQuit = ({ idle = () => 'idle', keepRunning = true } = {}) => {
  const squirrel = createFakeSquirrel();
  const stage = createMacUpdateStage({ nativeUpdater: squirrel.nativeUpdater, job: squirrel.job, log: { info() {}, warn() {} } });
  squirrel.nativeUpdater.setFeedURL({ url: 'http://127.0.0.1:1/' });
  const unready = new Set();
  const choice = { selected: true };
  let serverStopped = false;
  const run = { squirrel, stage, unready, choice, serverStopped: () => serverStopped };
  run.quit = (options) => {
    const harness = createHarness({
      keepRunning,
      server: { getUpdateIdleStatus: async () => ({ state: idle() }) },
      pendingUpdate: { version: '2.12.0', downloaded: true },
      tryInstallReturn: true,
      prepareForQuit: async () => { serverStopped = harness.state.stopServerOnQuit || !keepRunning; },
      preparedUpdate: {
        stage: stage.stage,
        discard: stage.discard,
        isSelected: () => choice.selected,
        wasUnready: (release) => unready.has(release.version),
        saveUnready: (release) => unready.add(release.version),
      },
    });
    return { harness, done: harness.lifecycle.performConfirmedQuit(options) };
  };
  return run;
};
const macTurn = async () => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
};

describe('quitting on macOS with a downloaded update', () => {
  test('the server is given up only once macOS has the update ready', async () => {
    const run = createMacQuit();
    const { harness, done } = run.quit();
    await macTurn();
    expect(harness.state.stopServerOnQuit).toBe(false);
    expect(harness.events).toEqual([]);
    run.squirrel.finishPreparing();
    await done;
    expect(run.serverStopped()).toBe(true);
    expect(harness.getInstallCalls()).toBe(1);
    expect(run.squirrel.installsAtExit()).toBe(true);
  });

  test('an update not ready in time is left for the user, and the next quit does not wait for it', async () => {
    const run = createMacQuit();
    const { harness, done } = run.quit();
    await macTurn();
    await harness.clock.advance(UPDATE_STAGE_LIMIT_MS);
    await done;
    expect(run.serverStopped()).toBe(false);
    expect(harness.getInstallCalls()).toBe(0);
    run.squirrel.finishPreparing();
    await macTurn();
    expect(run.squirrel.installsAtExit()).toBe(false);

    const again = run.quit();
    await again.done;
    expect(again.harness.getInstallCalls()).toBe(0);
    expect(run.squirrel.nativeUpdater.checks).toBe(1);
  });

  test('an update macOS refuses leaves the kept server running', async () => {
    const run = createMacQuit();
    const { harness, done } = run.quit();
    await macTurn();
    run.squirrel.nativeUpdater.emit('error', new Error('Code signature did not pass validation'));
    await done;
    expect(run.serverStopped()).toBe(false);
    expect(harness.getInstallCalls()).toBe(0);
    expect(harness.exits).toEqual([0]);
  });

  test('work or another choice arriving while macOS prepares discards it and keeps the server', async () => {
    for (const change of ['busy', 'superseded']) {
      let status = 'idle';
      const run = createMacQuit({ idle: () => status });
      const { harness, done } = run.quit();
      await macTurn();
      if (change === 'busy') status = 'busy';
      else run.choice.selected = false;
      run.squirrel.finishPreparing();
      await done;
      expect(run.serverStopped()).toBe(false);
      expect(harness.getInstallCalls()).toBe(0);
      expect(run.squirrel.installsAtExit()).toBe(false);
      expect(harness.deferrals).toEqual(change === 'busy' ? ['2.12.0'] : []);
    }
  });

  test('an OS shutdown while macOS prepares installs nothing', async () => {
    const run = createMacQuit();
    const { harness, done } = run.quit();
    await macTurn();
    harness.setSystemShutdown(true);
    harness.lifecycle.escalateForSystemShutdown('before-quit');
    await done;
    expect(harness.getInstallCalls()).toBe(0);
    run.squirrel.finishPreparing();
    await macTurn();
    expect(run.squirrel.installsAtExit()).toBe(false);
  });

  test('a restart, a signal or a quit with updates off never installs what macOS already prepared', async () => {
    for (const options of [{ relaunch: true }, { installOnQuit: false }, { candidate: null }]) {
      const run = createMacQuit();
      const prepared = run.stage.stage('2.12.0');
      run.squirrel.finishPreparing();
      await prepared;
      const { harness, done } = run.quit(options);
      await done;
      expect(harness.getInstallCalls()).toBe(0);
      expect(run.squirrel.installsAtExit()).toBe(false);
      expect(harness.exits).toEqual([0]);
    }
  });
});
