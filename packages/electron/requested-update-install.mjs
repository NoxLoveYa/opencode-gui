import { installsOnQuitText } from './idle-update-locales.mjs';
import { installDownloadedDesktopUpdate } from './update-install.mjs';

export const createRequestedUpdateInstall = ({
  state,
  macStage,
  isSelected,
  unsavedPages,
  confirmUserExit,
  assertReady,
  persistWindow,
  dialog,
  locale,
  log,
  handoff,
}) => {
  const consent = new Set();

  const confirmUnsaved = async (isCurrent) => !unsavedPages.hasAny()
    || confirmUserExit({ checkQuitRisk: false, isCurrent, accepted: consent });

  const tellInstallsOnQuit = () => {
    if (state.quitInProgress) return;
    const { title, body } = installsOnQuitText(locale());
    const options = { type: 'info', title, message: title, detail: body };
    const window = state.mainWindow && !state.mainWindow.isDestroyed() && state.mainWindow.isVisible() ? state.mainWindow : null;
    void Promise.resolve(window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options))
      .catch((error) => log.warn('[electron] could not say that the update installs on quit:', error));
  };

  const install = async ({ stillWanted } = {}) => {
    assertReady();
    if (state.updateInstallPending || state.installingUpdate) return null;
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      try {
        persistWindow(state.mainWindow);
      } catch {
      }
    }
    const { version } = state.pendingUpdate;
    let held;
    try {
      held = await installDownloadedDesktopUpdate({
        ...handoff,
        stageUpdate: macStage ? () => macStage.stage(version) : null,
        discardUpdate: macStage?.discard,
        stillSelected: () => isSelected(version),
        stillWanted,
        state,
        log,
      });
    } catch (error) {
      consent.clear();
      throw error;
    }
    if (held) consent.clear();
    if (held === 'installs-on-quit') tellInstallsOnQuit();
    return held;
  };

  return { confirmUnsaved, install, tellInstallsOnQuit };
};
