// external: https://github.com/Squirrel/Squirrel.Mac/blob/fffea30e4a339a7f7d69a3391314b72548d209bd/Squirrel/SQRLShipItLauncher.m
// Squirrel has no call to take a prepared update back. It installs through the launchd job <bundle id>.ShipIt,
// submitted to the system domain for an app the user cannot write, and removes that job before the next submit.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LAUNCHCTL_TIMEOUT_MS = 5_000;
const REMOVAL_POLLS = 40;
const REMOVAL_POLL_MS = 50;

const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

export const createShipItJob = ({
  appPath,
  env = process.env,
  run = execFileSync,
  remove = fs.rmSync,
  sleep = sleepSync,
}) => {
  let bundleId = null;
  const readBundleId = () => {
    bundleId ??= String(run('/usr/bin/plutil', [
      '-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(appPath, 'Contents', 'Info.plist'),
    ], { encoding: 'utf8', timeout: LAUNCHCTL_TIMEOUT_MS })).trim();
    if (!bundleId) throw new Error('The app has no bundle identifier');
    return bundleId;
  };
  const label = () => `${readBundleId()}.ShipIt`;

  const launchctl = (args) => {
    try {
      run('/bin/launchctl', args, { stdio: 'ignore', timeout: LAUNCHCTL_TIMEOUT_MS });
      return true;
    } catch {
      return false;
    }
  };
  const inUserDomain = () => launchctl(['list', label()]);

  const find = () => {
    try {
      if (inUserDomain()) return 'user';
      return launchctl(['print', `system/${label()}`]) ? 'system' : 'none';
    } catch {
      return 'unknown';
    }
  };

  const discard = () => {
    try {
      if (!inUserDomain()) return false;
      launchctl(['remove', label()]);
      for (let poll = 0; inUserDomain(); poll += 1) {
        if (poll === REMOVAL_POLLS) return false;
        sleep(REMOVAL_POLL_MS);
      }
    } catch {
      return false;
    }
    try {
      const home = env.CFFIXED_USER_HOME || os.userInfo().homedir;
      remove(path.join(home, 'Library', 'Caches', label(), 'ShipItState.plist'), { force: true });
    } catch {
    }
    return true;
  };

  return { find, discard };
};
