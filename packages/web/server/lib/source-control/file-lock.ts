import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { readProcessInstance } from '../scheduled-tasks/process-instance.js';
import { hasSourceControlErrorCode, hasSourceControlStringCode, isSourceControlInteger, isSourceControlString } from './input-guards.js';
import type { BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';

export interface SourceControlFileLockOptions {
  fsImpl?: typeof fs;
  waitMs?: number;
}

export interface SourceControlFileLockSyncOptions {
  fsImpl?: typeof fsSync;
  waitMs?: number;
}

const STALE_LOCK_MS = 5 * 60_000;
const VERIFY_OWNER_AFTER_MS = 5_000;

const lockError = (lockPath: string, busy: boolean, cause?: ErrorOptions['cause']) => Object.assign(new Error(
  `Source control lock ${path.basename(lockPath)} ${busy ? 'is busy' : 'failed'}. Retry in a moment.`,
  { cause },
), { code: busy ? 'SOURCE_CONTROL_LOCK_BUSY' : 'SOURCE_CONTROL_LOCK_FAILED', status: busy ? 503 : 500 });

const validateWait = (waitMs: number) => {
  if (!Number.isSafeInteger(waitMs) || waitMs < 0) throw new TypeError('Invalid source control lock wait');
};

let ownStart: string | undefined;
let ownStartRead: Promise<void> | undefined;
const readOwnStart = () => ownStartRead ??= Promise.resolve()
  .then(() => readProcessInstance(process.pid))
  .then((start) => { ownStart = start ?? undefined; })
  .catch((error) => console.warn('[source-control] This process has no start identity. A lock it leaves behind is judged by its process id alone.', error));

const ownerRecord = () => `${JSON.stringify({ pid: process.pid, start: ownStart, host: os.hostname(), at: Date.now(), nonce: randomUUID() })}\n`;

const processAlive = (pid: number) => {
  try { process.kill(pid, 0); return true; }
  catch (error) { return hasSourceControlErrorCode(error) && error.code === 'EPERM'; }
};

const isLocalLockOwner = (value: unknown): value is { pid: number; host: string; start?: unknown } =>
  value !== null && typeof value === 'object' && 'pid' in value && 'host' in value
  && isSourceControlInteger(value.pid) && value.pid > 0 && value.host === os.hostname();

const RELEASED_RECORD = '{"released":true}\n';

const isReleased = (value: unknown): value is { released: true } => value !== null && typeof value === 'object' && 'released' in value && value.released === true;

const isAbandoned = (content: string, mtimeMs: number, now = Date.now()) => {
  let owner: unknown;
  try {
    owner = JSON.parse(String(content));
  } catch {
    return now - mtimeMs > STALE_LOCK_MS;
  }
  if (isReleased(owner)) return true;
  if (isLocalLockOwner(owner)) return !processAlive(owner.pid);
  return now - mtimeMs > STALE_LOCK_MS;
};

const ownerToVerify = (content: string, mtimeMs: number) => {
  if (Date.now() - mtimeMs <= VERIFY_OWNER_AFTER_MS) return null;
  let owner: unknown;
  try {
    owner = JSON.parse(content);
  } catch {
    return null;
  }
  return isLocalLockOwner(owner) && isSourceControlString(owner.start) ? { pid: owner.pid, start: owner.start } : null;
};

const isPidReused = ({ pid, start }: { pid: number; start: string }) => Promise.resolve()
  .then(() => readProcessInstance(pid))
  .then((current) => current !== start, () => false);

const reusedRecords = new Set<string>();
const verifying = new Set<string>();

const verifyInBackground = (content: string, owner: { pid: number; start: string }, confirmedLive?: Set<string>) => {
  if (verifying.has(content)) return;
  verifying.add(content);
  void isPidReused(owner).then((reused) => {
    if (reused) reusedRecords.add(content);
    else confirmedLive?.add(content);
    verifying.delete(content);
  });
};

const judgeReclaimable = (content: string, mtimeMs: number, confirmedLive?: Set<string>) => {
  if (isAbandoned(content, mtimeMs) || reusedRecords.delete(content)) return true;
  const owner = confirmedLive?.has(content) ? null : ownerToVerify(content, mtimeMs);
  if (owner) verifyInBackground(content, owner, confirmedLive);
  return false;
};

const sleepSync = (milliseconds: number) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
};

const ignoreFailureSync = (operation: () => void) => {
  try { operation(); } catch { return; }
};

const closeLock = async (lockPath: string, handle: FileHandle) => {
  try { await handle.close(); }
  catch (error) { throw lockError(lockPath, false, error); }
};

const closeLockSync = (fsImpl: typeof fsSync, lockPath: string, handle: number) => {
  try { fsImpl.closeSync(handle); }
  catch (error) { throw lockError(lockPath, false, error); }
};

const RELEASE_ATTEMPTS = 6;
const TRANSIENT_UNLINK_CODES = new Set<unknown>(['EPERM', 'EACCES', 'EBUSY']);

const REFUSED_OPEN_ATTEMPTS = 50;
const DELETE_PENDING_CODES = process.platform === 'win32' ? TRANSIENT_UNLINK_CODES : new Set<unknown>();

const unlinkReleased = async (fsImpl: typeof fs, lockPath: string, owned: Pick<BigIntStats, 'dev' | 'ino'>) => {
  for (let attempt = 1; ; attempt += 1) {
    const current = await fsImpl.lstat(lockPath, { bigint: true });
    if (owned.dev !== current.dev || owned.ino !== current.ino) throw lockError(lockPath, false);
    try {
      await fsImpl.unlink(lockPath);
      return;
    } catch (error) {
      if (!hasSourceControlErrorCode(error) || !TRANSIENT_UNLINK_CODES.has(error.code) || attempt === RELEASE_ATTEMPTS) throw error;
      await delay(25 * attempt);
    }
  }
};

const markReleased = async (handle: FileHandle) => {
  await handle.truncate(0);
  await handle.write(RELEASED_RECORD, 0, 'utf8');
};

const releaseLock = async (fsImpl: typeof fs, lockPath: string, handle: FileHandle) => {
  try {
    const owned = await handle.stat({ bigint: true });
    await unlinkReleased(fsImpl, lockPath, owned);
  } catch (error) {
    await markReleased(handle).catch(() => {});
    throw lockError(lockPath, false, error);
  } finally {
    await closeLock(lockPath, handle);
  }
};

const releaseLockSync = (fsImpl: typeof fsSync, lockPath: string, handle: number) => {
  try {
    const owned = fsImpl.fstatSync(handle, { bigint: true });
    const current = fsImpl.lstatSync(lockPath, { bigint: true });
    if (owned.dev !== current.dev || owned.ino !== current.ino) throw lockError(lockPath, false);
    fsImpl.unlinkSync(lockPath);
  } catch (error) {
    ignoreFailureSync(() => {
      fsImpl.ftruncateSync(handle, 0);
      fsImpl.writeSync(handle, RELEASED_RECORD, 0, 'utf8');
    });
    throw lockError(lockPath, false, error);
  } finally {
    closeLockSync(fsImpl, lockPath, handle);
  }
};


const GUARD_STALE_MS = 10_000;
const guardPath = (lockPath: string) => `${lockPath}.guard`;
const sameFile = (left: Pick<BigIntStats, 'dev' | 'ino'>, right: Pick<BigIntStats, 'dev' | 'ino'>) => left.dev === right.dev && left.ino === right.ino;

const isGuardAbandoned = (content: string, mtimeMs: number) => {
  const age = Date.now() - mtimeMs;
  if (age <= GUARD_STALE_MS) return false;
  if (age > STALE_LOCK_MS) return true;
  let owner: unknown;
  try {
    owner = JSON.parse(content);
  } catch {
    return true;
  }
  return !isLocalLockOwner(owner) || !processAlive(owner.pid);
};

async function withReclaimGuard(fsImpl: typeof fs, lockPath: string, deadline: number, operation: (ownsGuard: () => Promise<boolean>) => Promise<boolean>) {
  const guard = guardPath(lockPath);
  let handle;
  while (!handle) {
    try {
      handle = await fsImpl.open(guard, 'wx', 0o600);
    } catch (error) {
      if (!hasSourceControlErrorCode(error) || error.code !== 'EEXIST') return false;
      try {
        const stats = await fsImpl.lstat(guard, { bigint: true });
        const content = await fsImpl.readFile(guard, 'utf8').catch(() => '');
        if (isGuardAbandoned(content, Number(stats.mtimeMs)) && sameFile(stats, await fsImpl.lstat(guard, { bigint: true }))) {
          const cleared = await fsImpl.unlink(guard).then(() => true, () => false);
          if (cleared) continue;
        }
      } catch {
        continue;
      }
      if (performance.now() >= deadline) return false;
      await delay(2);
    }
  }
  const owned = handle;
  const ownsGuard = async () => {
    try {
      return sameFile(await owned.stat({ bigint: true }), await fsImpl.lstat(guard, { bigint: true }));
    } catch {
      return false;
    }
  };
  try {
    await owned.writeFile(ownerRecord(), 'utf8').catch(() => {});
    return await operation(ownsGuard);
  } finally {
    if (await ownsGuard()) await fsImpl.unlink(guard).catch(() => {});
    await owned.close().catch(() => {});
  }
}

function withReclaimGuardSync(fsImpl: typeof fsSync, lockPath: string, deadline: number, operation: (ownsGuard: () => boolean) => boolean) {
  const guard = guardPath(lockPath);
  let handle: number | undefined;
  while (handle === undefined) {
    try {
      handle = fsImpl.openSync(guard, 'wx', 0o600);
    } catch (error) {
      if (!hasSourceControlErrorCode(error) || error.code !== 'EEXIST') return false;
      try {
        const stats = fsImpl.lstatSync(guard, { bigint: true });
        let content = '';
        ignoreFailureSync(() => { content = fsImpl.readFileSync(guard, 'utf8'); });
        if (isGuardAbandoned(content, Number(stats.mtimeMs)) && sameFile(stats, fsImpl.lstatSync(guard, { bigint: true }))) {
          fsImpl.unlinkSync(guard);
          continue;
        }
      } catch (failure) {
        if (hasSourceControlErrorCode(failure) && failure.code === 'ENOENT') continue;
      }
      if (performance.now() >= deadline) return false;
      sleepSync(2);
    }
  }
  const acquired = handle;
  const ownsGuard = () => {
    try {
      return sameFile(fsImpl.fstatSync(acquired, { bigint: true }), fsImpl.lstatSync(guard, { bigint: true }));
    } catch {
      return false;
    }
  };
  try {
    ignoreFailureSync(() => fsImpl.writeFileSync(acquired, ownerRecord(), 'utf8'));
    return operation(ownsGuard);
  } finally {
    if (ownsGuard()) ignoreFailureSync(() => fsImpl.unlinkSync(guard));
    ignoreFailureSync(() => fsImpl.closeSync(acquired));
  }
}

async function reclaimAbandoned(fsImpl: typeof fs, lockPath: string, confirmedLive: Set<string>, ownsGuard: () => Promise<boolean>) {
  let handle;
  try { handle = await fsImpl.open(lockPath, 'r'); } catch { return false; }
  try {
    const stats = await handle.stat({ bigint: true });
    if (!stats.isFile()) return false;
    const content = await handle.readFile('utf8');
    if (!judgeReclaimable(content, Number(stats.mtimeMs), confirmedLive)) return false;
    const current = await fsImpl.lstat(lockPath, { bigint: true });
    if (!sameFile(current, stats) || !await ownsGuard()) return false;
    await fsImpl.unlink(lockPath);
    return true;
  } catch {
    return false;
  } finally {
    await handle.close().catch(() => {});
  }
}

function reclaimAbandonedSync(fsImpl: typeof fsSync, lockPath: string, ownsGuard: () => boolean) {
  let handle;
  try { handle = fsImpl.openSync(lockPath, 'r'); } catch { return false; }
  try {
    const stats = fsImpl.fstatSync(handle, { bigint: true });
    if (!stats.isFile()) return false;
    const content = fsImpl.readFileSync(handle, 'utf8');
    if (!judgeReclaimable(content, Number(stats.mtimeMs))) return false;
    const current = fsImpl.lstatSync(lockPath, { bigint: true });
    if (!sameFile(current, stats) || !ownsGuard()) return false;
    fsImpl.unlinkSync(lockPath);
    return true;
  } catch {
    return false;
  } finally {
    ignoreFailureSync(() => fsImpl.closeSync(handle));
  }
}

export async function withSourceControlFileLock<Result>(lockPath: string, operation: () => Result | Promise<Result>, { fsImpl = fs, waitMs = 2_000 }: SourceControlFileLockOptions = {}) {
  validateWait(waitMs);
  const deadline = performance.now() + waitMs;
  const confirmedLive = new Set<string>();
  let handle: FileHandle | undefined;
  let reclaimed = false;
  let refusedOpens = 0;
  try {
    await fsImpl.mkdir(path.dirname(lockPath), { recursive: true });
    while (!handle) {
      try {
        handle = await fsImpl.open(lockPath, 'wx', 0o600);
      } catch (error) {
        if (hasSourceControlErrorCode(error) && DELETE_PENDING_CODES.has(error.code) && ++refusedOpens < REFUSED_OPEN_ATTEMPTS && performance.now() < deadline) {
          await delay(5);
          continue;
        }
        if (!hasSourceControlErrorCode(error) || error.code !== 'EEXIST') throw lockError(lockPath, false, error);
        if (!reclaimed) {
          reclaimed = await withReclaimGuard(fsImpl, lockPath, deadline, (ownsGuard) => reclaimAbandoned(fsImpl, lockPath, confirmedLive, ownsGuard));
          if (reclaimed) continue;
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw lockError(lockPath, true, error);
        await delay(Math.min(20, remaining));
      }
    }
  } catch (error) {
    if (hasSourceControlStringCode(error) && error.code.startsWith('SOURCE_CONTROL_LOCK_')) throw error;
    throw lockError(lockPath, false, error);
  }

  const owned = handle;
  let held = true;
  try {
    try {
      await owned.writeFile(ownerRecord(), 'utf8');
    } catch (error) {
      throw lockError(lockPath, false, error);
    }
    if (!ownStart) void readOwnStart().then(async () => { if (held && ownStart) await owned.write(ownerRecord(), 0, 'utf8'); }).catch(() => {});
    return await operation();
  } finally {
    held = false;
    await releaseLock(fsImpl, lockPath, owned);
  }
}


export function withSourceControlFileLockSync<Result>(lockPath: string, operation: () => Result, { fsImpl = fsSync, waitMs = 2_000 }: SourceControlFileLockSyncOptions = {}) {
  validateWait(waitMs);
  void readOwnStart();
  const deadline = performance.now() + waitMs;
  let handle;
  let reclaimed = false;
  let refusedOpens = 0;
  try {
    fsImpl.mkdirSync(path.dirname(lockPath), { recursive: true });
    while (handle === undefined) {
      try {
        handle = fsImpl.openSync(lockPath, 'wx', 0o600);
      } catch (error) {
        if (hasSourceControlErrorCode(error) && DELETE_PENDING_CODES.has(error.code) && ++refusedOpens < REFUSED_OPEN_ATTEMPTS && performance.now() < deadline) {
          sleepSync(5);
          continue;
        }
        if (!hasSourceControlErrorCode(error) || error.code !== 'EEXIST') throw lockError(lockPath, false, error);
        if (!reclaimed) {
          reclaimed = withReclaimGuardSync(fsImpl, lockPath, deadline, (ownsGuard) => reclaimAbandonedSync(fsImpl, lockPath, ownsGuard));
          if (reclaimed) continue;
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw lockError(lockPath, true, error);
        sleepSync(Math.min(20, remaining));
      }
    }
  } catch (error) {
    if (hasSourceControlStringCode(error) && error.code.startsWith('SOURCE_CONTROL_LOCK_')) throw error;
    throw lockError(lockPath, false, error);
  }

  try {
    try {
      fsImpl.writeFileSync(handle, ownerRecord(), 'utf8');
    } catch (error) {
      throw lockError(lockPath, false, error);
    }
    return operation();
  } finally {
    releaseLockSync(fsImpl, lockPath, handle);
  }
}
