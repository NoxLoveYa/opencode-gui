import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { createShipItJob } from './mac-shipit-job.mjs';

const LABEL = 'dev.example.app.ShipIt';

// launchctl over a set of jobs per domain; `sticky` keeps a job that was asked to go.
const fakeSystem = ({ user = [], system = [], sticky = false, plutil = 'dev.example.app\n' } = {}) => {
  const jobs = { user: new Set(user), system: new Set(system) };
  const removedFiles = [];
  const run = (command, args) => {
    if (command === '/usr/bin/plutil') {
      if (plutil === null) throw new Error('not a plist');
      return plutil;
    }
    const [verb, target] = args;
    if (verb === 'list' && jobs.user.has(target)) return '';
    if (verb === 'print' && jobs.system.has(target.replace('system/', ''))) return '';
    if (verb === 'remove' && jobs.user.has(target)) {
      if (!sticky) jobs.user.delete(target);
      return '';
    }
    throw new Error('Could not find service');
  };
  const job = createShipItJob({
    appPath: '/Applications/Example.app',
    env: { CFFIXED_USER_HOME: '/test/home' },
    run,
    remove: (file) => removedFiles.push(file),
    sleep: () => {},
  });
  return { job, jobs, removedFiles };
};

test('discarding removes this app\'s job and request, and nothing of another app', () => {
  const run = fakeSystem({ user: [LABEL, 'dev.other.app.ShipIt'] });
  assert.equal(run.job.find(), 'user');
  assert.equal(run.job.discard(), true);
  assert.deepEqual([...run.jobs.user], ['dev.other.app.ShipIt']);
  assert.deepEqual(run.removedFiles, [path.join('/test/home', 'Library', 'Caches', LABEL, 'ShipItState.plist')]);
  assert.equal(run.job.find(), 'none');
});

test('a job that cannot be removed is reported, and its request is left for it', () => {
  for (const run of [
    fakeSystem({ user: [LABEL], sticky: true }),
    fakeSystem({ system: [LABEL] }),
    fakeSystem(),
    fakeSystem({ user: [LABEL], plutil: null }),
  ]) {
    assert.equal(run.job.discard(), false);
    assert.deepEqual(run.removedFiles, []);
  }
  assert.equal(fakeSystem({ system: [LABEL] }).job.find(), 'system');
  assert.equal(fakeSystem({ plutil: null }).job.find(), 'unknown');
});
