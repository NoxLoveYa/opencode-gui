// external: https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.12/packages/electron-updater/src/MacUpdater.ts
// With autoInstallOnAppQuit off, MacUpdater asks Squirrel.Mac to fetch the update only inside quitAndInstall().
// external: https://github.com/Squirrel/Squirrel.Mac/blob/fffea30e4a339a7f7d69a3391314b72548d209bd/Squirrel/SQRLUpdater.m
// A ready update starts ShipIt, which installs at the next exit, and one check runs at a time. One
// SQRLUpdater starts ShipIt only once, and setFeedURL() makes a new one.

import path from 'node:path';

import { createShipItJob } from './mac-shipit-job.mjs';

const MAC_UPDATE_STAGE_TIMEOUT_MS = 5 * 60_000;

export const createMacUpdateStage = ({
  nativeUpdater,
  job = createShipItJob({ appPath: path.resolve(process.execPath, '../../..') }),
  log,
  onInstallsOnQuit = () => {},
  timeoutMs = MAC_UPDATE_STAGE_TIMEOUT_MS,
}) => {
  let staged = null;
  let pending = null;
  let waiters = 0;
  let feed = null;
  let updaterSpent = false;

  const setFeedURL = nativeUpdater.setFeedURL.bind(nativeUpdater);
  nativeUpdater.setFeedURL = (options) => {
    feed = options;
    updaterSpent = false;
    setFeedURL(options);
  };

  const removeJob = () => {
    const removed = job.discard();
    if (removed) updaterSpent = true;
    return removed;
  };

  const discard = () => {
    if (pending) {
      pending.abandoned = true;
      if (removeJob()) pending.removed = true;
    }
    if (!staged) return true;
    if (!removeJob()) {
      log.warn(`[electron] could not discard the prepared update version=${staged}; macOS installs it at the next exit`);
      return false;
    }
    log.info(`[electron] discarded the prepared update version=${staged}`);
    staged = null;
    return true;
  };

  const start = (version) => {
    staged = null;
    const answer = Promise.withResolvers();
    answer.promise.catch(() => {});
    const request = { version, promise: answer.promise, abandoned: false, removed: false };
    const finish = (error) => {
      nativeUpdater.off('update-downloaded', onStaged);
      nativeUpdater.off('update-not-available', onNothing);
      nativeUpdater.off('error', finish);
      pending = null;
      const failure = error ?? (job.find() !== 'none' ? null : new Error(request.removed
        ? 'The prepared update was set aside. Try again.'
        : 'macOS did not start its installer. Restart OpenChamber and try again.'));
      if (failure) {
        log.warn(`[electron] macOS refused the update version=${version}:`, failure.message || failure);
        answer.reject(failure);
        return;
      }
      staged = version;
      log.info(`[electron] macOS has the update ready to install version=${version}`);
      if ((request.abandoned || waiters === 0) && !discard()) onInstallsOnQuit();
      answer.resolve();
    };
    const onStaged = () => finish();
    const onNothing = () => finish(new Error('macOS found no update to install'));
    nativeUpdater.on('update-downloaded', onStaged);
    nativeUpdater.on('update-not-available', onNothing);
    nativeUpdater.on('error', finish);
    pending = request;
    log.info(`[electron] asking macOS to prepare the update version=${version}`);
    try {
      if (updaterSpent && feed) nativeUpdater.setFeedURL(feed);
      nativeUpdater.checkForUpdates();
    } catch (error) {
      finish(error);
    }
    return answer.promise;
  };

  const stage = async (version) => {
    let expired = false;
    let timer;
    const tooLate = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        expired = true;
        reject(new Error('macOS has not finished preparing the update. Try again in a moment.'));
      }, timeoutMs);
    });
    const ready = async () => {
      while (pending && pending.version !== version) await pending.promise.catch(() => {});
      if (expired || staged === version) return;
      if (!pending) return start(version);
      pending.abandoned = false;
      await pending.promise;
    };
    waiters += 1;
    try {
      await Promise.race([ready(), tooLate]);
    } finally {
      waiters -= 1;
      clearTimeout(timer);
    }
  };

  return {
    stage,
    discard,
    isReady: (version) => staged === version,
    isStaging: () => pending !== null,
  };
};
