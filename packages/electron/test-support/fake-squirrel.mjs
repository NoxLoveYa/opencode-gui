import { EventEmitter } from 'node:events';

export const createFakeSquirrel = ({ domain = 'user', submits = true, finishedJob = false } = {}) => {
  let submittedByThisUpdater = false;
  let job = finishedJob;
  const nativeUpdater = Object.assign(new EventEmitter(), {
    checks: 0,
    checkForUpdates() { this.checks += 1; },
    setFeedURL() { submittedByThisUpdater = false; },
  });
  nativeUpdater.on('update-downloaded', () => {
    if (submittedByThisUpdater || !submits) return;
    submittedByThisUpdater = true;
    job = true;
  });
  return {
    nativeUpdater,
    finishPreparing: () => nativeUpdater.emit('update-downloaded'),
    installsAtExit: () => job,
    job: {
      find: () => (job ? domain : 'none'),
      discard: () => {
        if (!job || domain !== 'user') return false;
        job = false;
        return true;
      },
    },
  };
};
