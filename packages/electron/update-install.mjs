const UPDATE_INSTALL_GRACE_MS = 15_000;
const SQUIRREL_HANDOFF_TIMEOUT_MS = 30_000;
const UPDATE_SHUTDOWN_TIMEOUT_MS = 40_000;
const HOLD_POLL_MS = 250;

const pause = () => new Promise((resume) => setTimeout(resume, HOLD_POLL_MS));

const toError = (error) => error instanceof Error ? error : new Error(String(error));

// Stops the backend and hands control to the platform installer. `staged` says Squirrel.Mac already
// holds the verified update, so the app has to be gone within moments of the handoff.
const handOffToInstaller = ({
  state,
  systemShutdown,
  autoUpdater,
  log,
  shutdownBackgroundServices,
  isLinuxPackageInstall,
  installLinuxPackage,
  readLinuxPackageType,
  performConfirmedQuit,
  staged,
}) => new Promise((resolve, reject) => {
  let settled = false;
  let graceTimer;
  let backendStopped = false;

  state.updateInstallPending = true;

  const rollbackQuitState = () => {
    state.updateInstallPending = false;
    state.quitRequested = false;
    state.installingUpdate = false;
  };

  const fail = (error) => {
    if (settled) return;
    settled = true;
    clearTimeout(graceTimer);
    autoUpdater.off('error', fail);
    rollbackQuitState();
    log.error('[electron] update install failed', error);
    reject(toError(error));
    if (backendStopped) {
      log.info('[electron] relaunching on the current version after the failed install');
      void performConfirmedQuit({ relaunch: true });
    }
  };

  autoUpdater.on('error', fail);

  setImmediate(async () => {
    let shutdownTimer;
    try {
      backendStopped = true;
      await Promise.race([
        shutdownBackgroundServices(),
        new Promise((resolveTimeout) => {
          shutdownTimer = setTimeout(() => {
            log.warn('[electron] background shutdown timed out before update install; continuing');
            resolveTimeout(null);
          }, UPDATE_SHUTDOWN_TIMEOUT_MS);
        }),
      ]);
      if (!settled && systemShutdown.isActive()) log.info('[electron] OS shutdown requested; holding the update install');
      while (!settled && state.updateInstallPending && systemShutdown.isActive()) await pause();
      if (settled) return;
      if (!state.updateInstallPending) {
        settled = true;
        autoUpdater.off('error', fail);
        resolve(null);
        return;
      }
      if (isLinuxPackageInstall()) {
        log.info('[electron] installing the downloaded package');
        autoUpdater.off('error', fail);
        await installLinuxPackage({
          packageType: readLinuxPackageType(),
          file: state.pendingUpdate?.downloadedFile,
          downgrade: state.pendingUpdate?.downgrade === true,
        });
        settled = true;
        resolve(null);
        log.info('[electron] package installed; restarting into the new version');
        state.updateInstallPending = false;
        void performConfirmedQuit({ relaunch: true });
        return;
      }
      graceTimer = setTimeout(() => {
        if (settled) return;
        if (staged) return fail(new Error('OpenChamber did not restart to install the update'));
        settled = true;
        autoUpdater.off('error', fail);
        resolve(null);
      }, staged ? SQUIRREL_HANDOFF_TIMEOUT_MS : UPDATE_INSTALL_GRACE_MS);
      state.quitRequested = true;
      state.installingUpdate = true;
      state.quitConfirmationPending = false;
      autoUpdater.autoRunAppAfterInstall = true;
      log.info('[electron] handing control to the platform installer');
      autoUpdater.quitAndInstall();
      state.updateInstallPending = false;
    } catch (error) {
      fail(error);
    } finally {
      clearTimeout(shutdownTimer);
    }
  });
});

// Squirrel.Mac fetches and verifies the update while the app runs as usual. No quit or install flag
// is set until it is ready, so a rejection or a long wait leaves the app as it was.
const stageThenHandOff = async ({ stageUpdate, stillWanted, ...handoff }) => {
  const { state, systemShutdown, log } = handoff;
  try {
    await stageUpdate();
  } catch (error) {
    log.error('[electron] update install failed', error);
    throw toError(error);
  }
  while (state.quitConfirmationPending || systemShutdown.isActive()) await pause();
  if (state.quitInProgress) return null;
  if (stillWanted && !(await stillWanted())) {
    log.info('[electron] the update is ready, but the restart is on hold');
    return false;
  }
  if (state.quitInProgress) return null;
  return handOffToInstaller({ ...handoff, staged: true });
};

// Resolves `false` when `stillWanted` held the restart back, `null` otherwise. `stageUpdate` exists
// only where Squirrel.Mac installs; elsewhere the handoff starts at once and `stillWanted` is unused.
export const installDownloadedDesktopUpdate = ({ stageUpdate, stillWanted, ...handoff }) => (
  stageUpdate
    ? stageThenHandOff({ stageUpdate, stillWanted, ...handoff })
    : handOffToInstaller(handoff)
);
