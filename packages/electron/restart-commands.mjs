
const REMOTE_REFUSALS = {
  declined: 'The restart was declined on the computer OpenChamber runs on.',
  postponed: 'The restart was put off on the computer OpenChamber runs on. Try again.',
  superseded: 'Another update was chosen on the computer OpenChamber runs on. Try again.',
  'installs-on-quit': 'The update installs the next time OpenChamber quits on the computer it runs on.',
};

export const createRestartCommands = ({
  state,
  confirmUnsaved,
  confirmUnsavedForInstall,
  beginInstall,
  performConfirmedQuit,
  schedule = setImmediate,
}) => {
  const installing = () => state.updateInstallPending || state.installingUpdate;

  const installAndRestart = async () => {
    if (installing()) return { status: 'restarting' };
    if (!state.pendingUpdate?.downloaded) throw new Error('No downloaded update');
    if (!(await confirmUnsavedForInstall())) return { status: 'declined' };
    return { status: await beginInstall() ?? 'restarting' };
  };

  return {
    installAndRestart,
    installForRemote: async () => {
      const { status } = await installAndRestart();
      if (status !== 'restarting') throw new Error(REMOTE_REFUSALS[status] ?? REMOTE_REFUSALS.postponed);
    },
    restart: async () => {
      if (installing()) return { status: 'restarting' };
      if (!(await confirmUnsaved())) return { status: 'declined' };
      schedule(() => {
        void performConfirmedQuit({ relaunch: true });
      });
      return { status: 'restarting' };
    },
  };
};
