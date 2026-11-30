import fs from 'node:fs';
import path from 'node:path';

const WINDOWS_REPLACE_ATTEMPTS = 6;
const WINDOWS_REPLACE_BACKOFF_MS = 25;

export type DurableFsPromises = Pick<
  typeof fs.promises,
  'open' | 'chmod' | 'realpath' | 'lstat' | 'readlink' | 'mkdir' | 'rename' | 'copyFile' | 'rm' | 'link'
>;
export type DurableSyncFs = Pick<
  typeof fs,
  'openSync' | 'writeFileSync' | 'fsyncSync' | 'closeSync' | 'chmodSync' | 'renameSync' | 'copyFileSync' | 'rmSync' | 'realpathSync' | 'lstatSync' | 'readlinkSync' | 'mkdirSync'
>;
type FsPromises = DurableFsPromises;
type SyncFs = DurableSyncFs;

const hasErrorCode = (value: unknown): value is { code?: unknown } => value !== null && typeof value === 'object';
const hasCode = (error: unknown, code: string): error is { code: string } => hasErrorCode(error) && error.code === code;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const isTransientWindowsReplaceError = (error: unknown, platform: NodeJS.Platform): error is { code: string } => (
  platform === 'win32' && (hasCode(error, 'EPERM') || hasCode(error, 'EACCES') || hasCode(error, 'EBUSY'))
);

const temporaryPathFor = (filePath: string): string => (
  `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
);

const UNSUPPORTED_CHMOD_CODES = new Set(['EPERM', 'ENOTSUP', 'EINVAL', 'ENOSYS']);

const isUnsupportedChmod = (error: unknown): error is { code: string } => hasErrorCode(error) && UNSUPPORTED_CHMOD_CODES.has(String(error.code));

const chmodBestEffort = async (fsPromises: FsPromises, file: string, mode: number): Promise<void> => {
  try {
    await fsPromises.chmod(file, mode);
  } catch (error) {
    if (!isUnsupportedChmod(error)) throw error;
  }
};

const chmodBestEffortSync = (fsImpl: SyncFs, file: string, mode: number): void => {
  try {
    fsImpl.chmodSync(file, mode);
  } catch (error) {
    if (!isUnsupportedChmod(error)) throw error;
  }
};

const resolveLinkTarget = async (fsPromises: FsPromises, filePath: string): Promise<string> => {
  try {
    return await fsPromises.realpath(filePath);
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
  }
  const stat = await fsPromises.lstat(filePath).catch(() => null);
  if (!stat?.isSymbolicLink()) return filePath;
  const target = path.resolve(path.dirname(filePath), await fsPromises.readlink(filePath));
  await fsPromises.mkdir(path.dirname(target), { recursive: true });
  return target;
};

const resolveLinkTargetSync = (fsImpl: SyncFs, filePath: string): string => {
  try {
    return fsImpl.realpathSync(filePath);
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
  }
  if (!fsImpl.lstatSync(filePath, { throwIfNoEntry: false })?.isSymbolicLink()) return filePath;
  const target = path.resolve(path.dirname(filePath), fsImpl.readlinkSync(filePath));
  fsImpl.mkdirSync(path.dirname(target), { recursive: true });
  return target;
};

const writeSynced = async (fsPromises: FsPromises, filePath: string, data: string | Uint8Array, mode: number | undefined, flags = 'w'): Promise<void> => {
  const handle = await fsPromises.open(filePath, flags, mode);
  try {
    await handle.writeFile(data, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
};

const syncExistingFile = async (fsPromises: FsPromises, filePath: string): Promise<void> => {
  const handle = await fsPromises.open(filePath, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
};

const syncDirectory = async (fsPromises: FsPromises, directory: string, platform: NodeJS.Platform): Promise<void> => {
  if (platform === 'win32') return;
  try {
    const handle = await fsPromises.open(directory, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    void 0;
  }
};

const replaceFile = async (fsPromises: FsPromises, tmp: string, target: string, platform: NodeJS.Platform, wait: (ms: number) => Promise<void>): Promise<void> => {
  const maxAttempts = platform === 'win32' ? WINDOWS_REPLACE_ATTEMPTS : 1;

  for (let attempt = 1; ; attempt += 1) {
    try {
      await fsPromises.rename(tmp, target);
      return;
    } catch (error) {
      if (!isTransientWindowsReplaceError(error, platform)) throw error;
      if (attempt >= maxAttempts) break;
      await wait(WINDOWS_REPLACE_BACKOFF_MS * attempt);
    }
  }

  try {
    await fsPromises.copyFile(tmp, target);
    await syncExistingFile(fsPromises, target).catch((error) => {
      if (!isTransientWindowsReplaceError(error, platform)) throw error;
    });
  } finally {
    await fsPromises.rm(tmp, { force: true }).catch(() => {});
  }
};

const createFileFromTemp = async (fsPromises: FsPromises, tmp: string, target: string, data: string | Uint8Array, mode: number | undefined): Promise<boolean> => {
  try {
    await fsPromises.link(tmp, target);
    return true;
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false;
  }
  try {
    await writeSynced(fsPromises, target, data, mode, 'wx');
    return true;
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false;
    throw error;
  }
};

export interface DurableWriteSyncOptions {
  mode?: number | undefined;
  followSymlinks?: boolean | undefined;
  fs?: SyncFs | undefined;
  platform?: NodeJS.Platform | undefined;
}

export interface DurableWriteOptions {
  mode?: number | undefined;
  createOnly?: boolean | undefined;
  followSymlinks?: boolean | undefined;
  fsPromises?: FsPromises | undefined;
  platform?: NodeJS.Platform | undefined;
  wait?: ((ms: number) => Promise<void>) | undefined;
}

export const writeFileDurable = async (filePath: string, data: string | Uint8Array, options: DurableWriteOptions = {}): Promise<boolean> => {
  const {
    mode,
    createOnly = false,
    followSymlinks = false,
    fsPromises = fs.promises,
    platform = process.platform,
    wait = sleep,
  } = options;
  const target = followSymlinks ? await resolveLinkTarget(fsPromises, filePath) : filePath;
  const tmp = temporaryPathFor(target);
  try {
    await writeSynced(fsPromises, tmp, data, mode, 'wx');
    if (mode !== undefined && platform !== 'win32') await chmodBestEffort(fsPromises, tmp, mode);
    if (createOnly) {
      const created = await createFileFromTemp(fsPromises, tmp, target, data, mode);
      await fsPromises.rm(tmp, { force: true }).catch(() => {});
      if (!created) return false;
    } else {
      await replaceFile(fsPromises, tmp, target, platform, wait);
    }
    await syncDirectory(fsPromises, path.dirname(target), platform);
    return true;
  } catch (error) {
    await fsPromises.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
};

const syncDirectoryFd = (fsImpl: SyncFs, directory: string, platform: NodeJS.Platform): void => {
  if (platform === 'win32') return;
  try {
    const fd = fsImpl.openSync(directory, 'r');
    try {
      fsImpl.fsyncSync(fd);
    } finally {
      fsImpl.closeSync(fd);
    }
  } catch {
    void 0;
  }
};

export const writeFileDurableSync = (filePath: string, data: string | Uint8Array, options: DurableWriteSyncOptions = {}): void => {
  const { mode, followSymlinks = false, fs: fsImpl = fs, platform = process.platform } = options;
  const target = followSymlinks ? resolveLinkTargetSync(fsImpl, filePath) : filePath;
  const tmp = temporaryPathFor(target);
  try {
    const fd = fsImpl.openSync(tmp, 'wx', mode);
    try {
      fsImpl.writeFileSync(fd, data, 'utf8');
      fsImpl.fsyncSync(fd);
    } finally {
      fsImpl.closeSync(fd);
    }
    if (mode !== undefined && platform !== 'win32') chmodBestEffortSync(fsImpl, tmp, mode);
    try {
      fsImpl.renameSync(tmp, target);
    } catch (error) {
      if (!isTransientWindowsReplaceError(error, platform)) throw error;
      fsImpl.copyFileSync(tmp, target);
      try {
        const fd = fsImpl.openSync(target, 'r+');
        try {
          fsImpl.fsyncSync(fd);
        } finally {
          fsImpl.closeSync(fd);
        }
      } catch (flushError) {
        if (!isTransientWindowsReplaceError(flushError, platform)) throw flushError;
      }
      try { fsImpl.rmSync(tmp, { force: true }); } catch { void 0; }
    }
    syncDirectoryFd(fsImpl, path.dirname(target), platform);
  } catch (error) {
    try { fsImpl.rmSync(tmp, { force: true }); } catch { void 0; }
    throw error;
  }
};
