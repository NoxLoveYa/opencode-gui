import fs from 'node:fs';
import path from 'node:path';

export const createUpdateReleaseMarks = ({ userDataPath, appVersion, state, readChannel }) => {
  const key = (version) => `${appVersion}:${state.updaterChannel}:${version}`;
  const mark = (name) => {
    const file = () => path.join(userDataPath(), name);
    return {
      has: (version) => {
        try {
          return fs.readFileSync(file(), 'utf8') === key(version);
        } catch { return false; }
      },
      save: (version) => fs.writeFileSync(file(), key(version)),
    };
  };
  const isSelected = (version) => state.pendingUpdate?.downloaded === true && state.pendingUpdate.version === version
    && readChannel() === state.updaterChannel;

  const deferred = mark('deferred-update');
  const unready = mark('unready-update');
  const preparedBy = (stage) => ({
    stage: stage.stage,
    discard: stage.discard,
    isSelected: (release) => isSelected(release.version),
    wasUnready: (release) => unready.has(release.version),
    saveUnready: (release) => unready.save(release.version),
  });

  return { deferred, isSelected, preparedBy };
};
