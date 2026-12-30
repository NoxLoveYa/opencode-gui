// electron-updater's MacUpdater downloads an update and serves it to Squirrel.Mac from a loopback
// proxy, but with autoInstallOnAppQuit off it asks Squirrel.Mac to fetch and verify it only inside
// quitAndInstall(). Asking here, while the app runs as usual, lets a slow or rejected update cost
// nothing: nothing is stopped until Squirrel.Mac reports the update ready.
// external: https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.12/packages/electron-updater/src/MacUpdater.ts
//
// Staging commits to installing. Once Squirrel.Mac reports an update ready, its installer (ShipIt)
// waits for this app to exit and installs then, however the app ends. Stage only what the user asked
// to install.
// external: https://github.com/Squirrel/Squirrel.Mac/blob/fffea30e4a339a7f7d69a3391314b72548d209bd/Squirrel/SQRLUpdater.m

export const MAC_UPDATE_STAGE_TIMEOUT_MS = 5 * 60_000;

export const createMacUpdateStage = ({ nativeUpdater, log, timeoutMs = MAC_UPDATE_STAGE_TIMEOUT_MS }) => {
  let staged = null;
  let pending = null;

  const start = (version) => {
    // A new check discards what Squirrel.Mac had staged before.
    staged = null;
    const answer = Promise.withResolvers();
    answer.promise.catch(() => {});
    const finish = (error) => {
      nativeUpdater.off('update-downloaded', onStaged);
      nativeUpdater.off('update-not-available', onNothing);
      nativeUpdater.off('error', finish);
      pending = null;
      if (error) {
        log.warn(`[electron] macOS refused the update version=${version}:`, error.message || error);
        answer.reject(error);
        return;
      }
      staged = version;
      log.info(`[electron] macOS has the update ready to install version=${version}`);
      answer.resolve();
    };
    const onStaged = () => finish();
    const onNothing = () => finish(new Error('macOS found no update to install'));
    nativeUpdater.on('update-downloaded', onStaged);
    nativeUpdater.on('update-not-available', onNothing);
    nativeUpdater.on('error', finish);
    pending = { version, promise: answer.promise };
    log.info(`[electron] asking macOS to prepare the update version=${version}`);
    try {
      nativeUpdater.checkForUpdates();
    } catch (error) {
      finish(error);
    }
    return answer.promise;
  };

  // Resolves once Squirrel.Mac can install `version`. A caller that gives up leaves the check
  // running, because Squirrel.Mac runs one at a time: the next caller waits for the same answer.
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
      await (pending?.promise ?? start(version));
    };
    try {
      await Promise.race([ready(), tooLate]);
    } finally {
      clearTimeout(timer);
    }
  };

  return { stage, isStaging: () => pending !== null };
};
