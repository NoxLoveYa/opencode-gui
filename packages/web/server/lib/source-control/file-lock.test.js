import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { withSourceControlFileLock, withSourceControlFileLockSync } from './file-lock.js';
import { storageProcess } from './storage-process.test-support.js';

const directories = [];
const children = [];
const setup = async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'source-control-lock-'));
  directories.push(directory);
  return path.join(directory, 'snapshot.json.lock');
};
afterEach(async () => {
  await Promise.all(children.splice(0).map((child) => child.stop()));
  await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

it.runIf(process.platform === 'win32')('takes the lock once Windows has finished deleting the previous one, and gives up on a lasting refusal', async () => {
  const lockPath = await setup();
  const refuse = (times) => {
    let left = times;
    const check = (file) => {
      if (file === lockPath && left-- > 0) throw Object.assign(new Error('delete pending'), { code: 'EPERM' });
    };
    return {
      fsImpl: { ...fs, open: async (file, ...rest) => { check(file); return fs.open(file, ...rest); } },
      fsSyncImpl: { ...fsSync, openSync: (file, ...rest) => { check(file); return fsSync.openSync(file, ...rest); } },
    };
  };
  await expect(withSourceControlFileLock(lockPath, () => 'held', { fsImpl: refuse(3).fsImpl })).resolves.toBe('held');
  expect(withSourceControlFileLockSync(lockPath, () => 'held', { fsImpl: refuse(3).fsSyncImpl })).toBe('held');
  await expect(withSourceControlFileLock(lockPath, () => 'held', { fsImpl: refuse(Infinity).fsImpl })).rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_FAILED' });
  expect(() => withSourceControlFileLockSync(lockPath, () => 'held', { fsImpl: refuse(Infinity).fsSyncImpl })).toThrow(expect.objectContaining({ code: 'SOURCE_CONTROL_LOCK_FAILED' }));
});

it('releases the lock after a transient unlink failure', async () => {
  const lockPath = await setup();
  let failures = 1;
  const fsImpl = { ...fs, unlink: async (file) => {
    if (file === lockPath && failures-- > 0) throw Object.assign(new Error('busy'), { code: 'EPERM' });
    return fs.unlink(file);
  } };
  await withSourceControlFileLock(lockPath, () => {}, { fsImpl });
  await expect(withSourceControlFileLock(lockPath, () => 'next', { waitMs: 0 })).resolves.toBe('next');
});

it('a live owner whose release stayed refused does not block the next contender', async () => {
  const lockPath = await setup();
  const fsImpl = { ...fs, unlink: async () => { throw Object.assign(new Error('busy'), { code: 'EPERM' }); } };
  await expect(withSourceControlFileLock(lockPath, () => {}, { fsImpl })).rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_FAILED' });
  await fs.access(lockPath);
  await expect(withSourceControlFileLock(lockPath, () => 'next', { waitMs: 25 })).resolves.toBe('next');
  await expect(fs.stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('creates mode 0600 with unique identity and releases after success or operation failure', async () => {
  const lockPath = await setup();
  const nonces = [];
  for (const fail of [false, true, false]) {
    const operation = withSourceControlFileLock(lockPath, async () => {
      nonces.push(await fs.readFile(lockPath, 'utf8'));
      expect((await fs.stat(lockPath)).mode & 0o777).toBe(0o600);
      if (fail) throw new Error('operation failed');
      return 7;
    });
    if (fail) await expect(operation).rejects.toThrow('operation failed');
    else await expect(operation).resolves.toBe(7);
    await expect(fs.stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  }
  expect(new Set(nonces).size).toBe(3);
});

it.each(['', '{malformed', '{"pid":999999999,"at":1}'])('waits on a fresh lock it cannot attribute, and reclaims it once it is old', async (content) => {
  const lockPath = await setup();
  await fs.writeFile(lockPath, content, { mode: 0o600 });
  await expect(withSourceControlFileLock(lockPath, () => { throw new Error('must not run'); }, { waitMs: 25 }))
    .rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY', status: 503 });
  expect(await fs.readFile(lockPath, 'utf8')).toBe(content);
  // Older than any writer could still be inside it: nobody is coming back for it.
  await fs.utimes(lockPath, new Date(0), new Date(0));
  await expect(withSourceControlFileLock(lockPath, () => 1, { waitMs: 25 })).resolves.toBe(1);
  await expect(fs.stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('waits on a lock held by a live process on this machine', async () => {
  const lockPath = await setup();
  await fs.writeFile(lockPath, JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now() }), { mode: 0o600 });
  await fs.utimes(lockPath, new Date(0), new Date(0));
  await expect(withSourceControlFileLock(lockPath, () => 1, { waitMs: 25 })).rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY' });
});

it('reclaims the lock of a process that died holding it', async () => {
  const lockPath = await setup();
  const owner = await storageProcess('lock', lockPath);
  children.push(owner);
  owner.call('hold-lock');
  await expect.poll(() => owner.events.some((event) => event.event === 'locked')).toBe(true);
  expect(JSON.parse(await fs.readFile(lockPath, 'utf8'))).toMatchObject({ host: os.hostname(), pid: expect.any(Number) });
  await owner.stop();
  await expect(withSourceControlFileLock(lockPath, () => 1, { waitMs: 25 })).resolves.toBe(1);
  await expect(fs.stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('takes over an old lock whose process id now belongs to another process, never one whose owner still runs', async () => {
  const lockPath = await setup();
  const owner = await storageProcess('lock', lockPath);
  children.push(owner);
  owner.call('hold-lock');
  await expect.poll(() => owner.events.some((event) => event.event === 'locked')).toBe(true);
  await expect.poll(async () => JSON.parse(await fs.readFile(lockPath, 'utf8')).start, { timeout: 10_000 }).toEqual(expect.any(String));
  const record = JSON.parse(await fs.readFile(lockPath, 'utf8'));
  await fs.utimes(lockPath, new Date(0), new Date(0));
  await expect(withSourceControlFileLock(lockPath, () => { throw new Error('must not run'); }, { waitMs: 25 }))
    .rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY' });

  await fs.writeFile(lockPath, JSON.stringify({ ...record, start: `${record.start}0` }));
  await fs.utimes(lockPath, new Date(0), new Date(0));
  await expect(withSourceControlFileLock(lockPath, () => 1, { waitMs: 10_000 })).resolves.toBe(1);

  await fs.writeFile(lockPath, JSON.stringify({ ...record, start: `${record.start}1` }));
  await fs.utimes(lockPath, new Date(0), new Date(0));
  await expect(withSourceControlFileLock(lockPath, () => 1, { waitMs: 0 })).rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY' });
  await expect.poll(() => withSourceControlFileLock(lockPath, () => 1, { waitMs: 0 }).catch(() => 0), { timeout: 10_000 }).toBe(1);
});

it('a synchronous contender takes over a reused process id on a later attempt', async () => {
  const lockPath = await setup();
  await fs.writeFile(lockPath, JSON.stringify({ pid: process.pid, start: 'another process', host: os.hostname(), at: 1 }), { mode: 0o600 });
  await fs.utimes(lockPath, new Date(0), new Date(0));
  expect(() => withSourceControlFileLockSync(lockPath, () => 1, { waitMs: 0 })).toThrow(expect.objectContaining({ code: 'SOURCE_CONTROL_LOCK_BUSY' }));
  await expect.poll(() => {
    try {
      return withSourceControlFileLockSync(lockPath, () => 1, { waitMs: 0 });
    } catch {
      return 0;
    }
  }, { timeout: 10_000 }).toBe(1);
});

// Two waiters judged the same dead lock; the faster one already replaced it
// with its own by the time the slower one gets to remove what it judged.
it('never reclaims a lock created after the abandoned one it inspected', async () => {
  const lockPath = await setup();
  await fs.writeFile(lockPath, '{"pid":999999999,"at":1}', { mode: 0o600 });
  await fs.utimes(lockPath, new Date(0), new Date(0));
  const fresh = JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now() });
  let swapped = false;
  const fsImpl = {
    ...fs,
    open: async (target, flags, mode) => {
      if (target === lockPath && flags === 'r' && !swapped) {
        swapped = true;
        await fs.rename(lockPath, `${lockPath}.dead`);
        await fs.writeFile(lockPath, fresh, { mode: 0o600 });
      }
      return fs.open(target, flags, mode);
    },
  };

  await expect(withSourceControlFileLock(lockPath, () => { throw new Error('must not run'); }, { fsImpl, waitMs: 25 }))
    .rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY' });
  expect(await fs.readFile(lockPath, 'utf8')).toBe(fresh);
  await expect(fs.stat(`${lockPath}.guard`)).rejects.toMatchObject({ code: 'ENOENT' });
});

// The window the guard closes: a waiter that removes a dead lock must not be
// able to remove the live lock another waiter took in the meantime.
it('does not reclaim while another waiter holds the reclaim guard, and clears a guard left by a dead waiter', async () => {
  const lockPath = await setup();
  const guard = `${lockPath}.guard`;
  await fs.writeFile(lockPath, '{"pid":999999999,"at":1}', { mode: 0o600 });
  await fs.utimes(lockPath, new Date(0), new Date(0));
  await fs.writeFile(guard, '', { mode: 0o600 });

  await expect(withSourceControlFileLock(lockPath, () => { throw new Error('must not run'); }, { waitMs: 25 }))
    .rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY' });
  expect(await fs.readFile(lockPath, 'utf8')).toBe('{"pid":999999999,"at":1}');

  await fs.utimes(guard, new Date(0), new Date(0));
  await expect(withSourceControlFileLock(lockPath, () => 1, { waitMs: 25 })).resolves.toBe(1);
  await expect(fs.stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(fs.stat(guard)).rejects.toMatchObject({ code: 'ENOENT' });
});

// A waiter that stalls between judging a dead lock and removing it.
const stalledReclaimer = async (waitMs) => {
  const lockPath = await setup();
  await fs.writeFile(lockPath, '{"pid":999999999,"at":1}', { mode: 0o600 });
  await fs.utimes(lockPath, new Date(0), new Date(0));
  const stalled = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let first = true;
  const fsImpl = { ...fs, lstat: async (target, options) => {
    const stats = await fs.lstat(target, options);
    if (target === lockPath && first) {
      first = false;
      stalled.resolve();
      await resume.promise;
    }
    return stats;
  } };
  const done = withSourceControlFileLock(lockPath, () => 'stalled', { fsImpl, waitMs });
  await stalled.promise;
  return { lockPath, done, resume: resume.resolve };
};

it('leaves the guard of a running waiter alone, even once it looks old', async () => {
  const { lockPath, done, resume } = await stalledReclaimer(10_000);
  const minuteAgo = new Date(Date.now() - 60_000);
  await fs.utimes(`${lockPath}.guard`, minuteAgo, minuteAgo);

  await expect(withSourceControlFileLock(lockPath, () => { throw new Error('must not run'); }, { waitMs: 25 }))
    .rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY' });
  resume();
  await expect(done).resolves.toBe('stalled');
});

it('a waiter whose guard was taken over removes nothing', async () => {
  const { lockPath, done, resume } = await stalledReclaimer(500);
  await fs.utimes(`${lockPath}.guard`, new Date(0), new Date(0));
  const entered = Promise.withResolvers();
  const leave = Promise.withResolvers();
  const next = withSourceControlFileLock(lockPath, async () => { entered.resolve(); await leave.promise; });
  await entered.promise;
  const held = await fs.readFile(lockPath, 'utf8');

  resume();
  await expect(done).rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY' });
  expect(await fs.readFile(lockPath, 'utf8')).toBe(held);
  leave.resolve();
  await next;
});

it('gives up at its deadline when a stale guard cannot be removed', async () => {
  const lockPath = await setup();
  await fs.writeFile(lockPath, '{"pid":999999999,"at":1}', { mode: 0o600 });
  await fs.utimes(lockPath, new Date(0), new Date(0));
  await fs.mkdir(`${lockPath}.guard`);
  await fs.utimes(`${lockPath}.guard`, new Date(0), new Date(0));

  await expect(withSourceControlFileLock(lockPath, () => { throw new Error('must not run'); }, { waitMs: 25 }))
    .rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_BUSY' });
});

it('never releases a replacement identity', async () => {
  const lockPath = await setup();
  await expect(withSourceControlFileLock(lockPath, async () => {
    await fs.rename(lockPath, `${lockPath}.original`);
    await fs.writeFile(lockPath, 'replacement');
  })).rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_FAILED', status: 500 });
  expect(await fs.readFile(lockPath, 'utf8')).toBe('replacement');
});

it('cleans its own partial initialization failure and reports acquisition I/O failures', async () => {
  const lockPath = await setup();
  const fsImpl = { ...fs, open: async (...args) => {
    const handle = await fs.open(...args);
    handle.writeFile = async () => { throw new Error('write failed'); };
    return handle;
  } };
  await expect(withSourceControlFileLock(lockPath, () => 1, { fsImpl }))
    .rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_FAILED', status: 500 });
  await expect(fs.stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(withSourceControlFileLock(lockPath, () => 1, { fsImpl: { ...fs, open: async () => { throw new Error('unavailable'); } } }))
    .rejects.toMatchObject({ code: 'SOURCE_CONTROL_LOCK_FAILED', status: 500 });
  await expect(withSourceControlFileLock(lockPath, () => 1)).resolves.toBe(1);
});
