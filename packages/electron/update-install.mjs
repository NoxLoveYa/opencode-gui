const UPDATE_INSTALL_GRACE_MS = 15_000;
const SQUIRREL_HANDOFF_TIMEOUT_MS = 30_000;
const UPDATE_SHUTDOWN_TIMEOUT_MS = 40_000;
const HOLD_POLL_MS = 250;

const pause = () => new Promise((resume) => setTimeout(resume, HOLD_POLL_MS));

const toError = (error) => error instanceof Error ? error : new Error(String(error));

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

const stageThenHandOff = async ({ stageUpdate, discardUpdate, stillSelected, stillWanted, ...handoff }) => {
  const { state, systemShutdown, log } = handoff;
  const interrupted = () => {
    if (!stillSelected()) return 'superseded';
    return systemShutdown.isActive() ? 'postponed' : null;
  };
  if (state.quitInProgress) return null;
  const early = state.quitConfirmationPending ? 'postponed' : interrupted();
  if (early) return early;
  try {
    await stageUpdate();
  } catch (error) {
    log.error('[electron] update install failed', error);
    throw toError(error);
  }
  let refusal = null;
  do {
    while (state.quitConfirmationPending) await pause();
    if (state.quitInProgress) return null;
    refusal = await stillWanted?.();
    if (state.quitInProgress) return null;
  } while (!refusal && state.quitConfirmationPending);
  const held = refusal || interrupted();
  if (held) {
    log.info(`[electron] the update is ready, but the restart is on hold reason=${held}`);
    return discardUpdate() ? held : 'installs-on-quit';
  }
  return handOffToInstaller({ ...handoff, staged: true });
};

export const installDownloadedDesktopUpdate = ({
  stageUpdate,
  discardUpdate,
  stillSelected = () => true,
  stillWanted,
  ...handoff
}) => (
  stageUpdate
    ? stageThenHandOff({ stageUpdate, discardUpdate, stillSelected, stillWanted, ...handoff })
    : handOffToInstaller(handoff)
);
