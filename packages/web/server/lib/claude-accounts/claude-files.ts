import fs from 'node:fs';
import path from 'node:path';

import { ClaudeAccountError, hasErrorCode } from './errors.js';
import { claudeAiOauthSchema, objectSchema, type ClaudeAiOauth, type JsonRecord } from './login.js';

const REFRESH_LOCK_STALE_MS = 60_000;
const CONFIG_LOCK_STALE_MS = 10_000;
const DEFAULT_LOCK_WAIT_MS = 5_000;

const LOCK_POLL_MS = 250;
const LOCK_MAX_ATTEMPTS = 2_000;
const RENAME_BACKOFF_MS = [25, 50, 100, 200];
const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

export type { ClaudeAiOauth, JsonRecord };

const isObject = (value: unknown): value is JsonRecord => objectSchema.safeParse(value).success;
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type JsonFileRead = { state: 'missing' } | { state: 'invalid' } | { state: 'ok'; value: JsonRecord };

const readJsonObject = (file: string): JsonFileRead => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (hasErrorCode(error) && error.code === 'ENOENT') return { state: 'missing' };
    throw error;
  }
  try {
    const value: unknown = JSON.parse(raw.replace(/^﻿/, ''));
    return isObject(value) ? { state: 'ok', value } : { state: 'invalid' };
  } catch {
    return { state: 'invalid' };
  }
};

const loginOf = (blob: JsonRecord): ClaudeAiOauth | null => {
  const parsed = claudeAiOauthSchema.safeParse(blob.claudeAiOauth);
  return parsed.success ? parsed.data : null;
};

interface LockSpec {
  path: string;
  staleMs: number;
}

export interface LockOptions {
  waitMs?: number;
  deadline?: number | undefined;
}

export interface ClaudeFilesOptions {
  configDir: string;
  globalConfigPath: string;
  platform?: NodeJS.Platform;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  rename?: typeof fs.renameSync;
}

export const createClaudeFiles = ({
  configDir,
  globalConfigPath,
  platform = process.platform,
  now = Date.now,
  sleep = defaultSleep,
  rename = fs.renameSync,
}: ClaudeFilesOptions) => {
  const credentialsPath = path.join(configDir, '.credentials.json');

  const acquireDirLock = async (lockPath: string, { staleMs, until }: { staleMs: number; until: number }): Promise<void> => {
    for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt += 1) {
      try {
        fs.mkdirSync(lockPath);
        return;
      } catch (error) {
        const busy = hasErrorCode(error)
          && (error.code === 'EEXIST' || (platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(String(error.code))));
        if (!busy) throw error;
      }
      let modifiedAt: number;
      try {
        modifiedAt = fs.statSync(lockPath).mtimeMs;
      } catch {
        continue;
      }
      if (now() - modifiedAt > staleMs) {
        try { fs.rmdirSync(lockPath); } catch { void 0; }
        continue;
      }
      if (now() >= until) break;
      await sleep(LOCK_POLL_MS);
    }
    throw new ClaudeAccountError('lock-timeout', 'Claude Code is refreshing its login. Try again in a moment.', { status: 409 });
  };

  const releaseDirLock = (lockPath: string) => {
    try { fs.rmdirSync(lockPath); } catch { void 0; }
  };

  const withLocks = async <T>(lockSpecs: LockSpec[], { waitMs = DEFAULT_LOCK_WAIT_MS, deadline }: LockOptions = {}, fn: () => Promise<T> | T): Promise<T> => {
    const until = deadline ?? now() + waitMs;
    const held: string[] = [];
    try {
      for (const spec of lockSpecs) {
        await acquireDirLock(spec.path, { staleMs: spec.staleMs, until });
        held.push(spec.path);
      }
      return await fn();
    } finally {
      for (const lockPath of held.reverse()) releaseDirLock(lockPath);
    }
  };

  const withRefreshLock = async <T>(fn: () => Promise<T> | T, options?: LockOptions): Promise<T> => {
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    const real = fs.realpathSync(configDir);
    return withLocks([
      { path: path.join(configDir, '.oauth_refresh.lock'), staleMs: REFRESH_LOCK_STALE_MS },
      { path: `${real}.lock`, staleMs: REFRESH_LOCK_STALE_MS },
    ], options, fn);
  };

  const withConfigLock = <T>(fn: () => Promise<T> | T, options?: LockOptions): Promise<T> => withLocks([
    { path: `${globalConfigPath}.lock`, staleMs: CONFIG_LOCK_STALE_MS },
  ], options, fn);

  const writeJsonFile = async (file: string, value: JsonRecord, beforeReplace?: () => void): Promise<void> => {
    const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
    const existing = fs.statSync(target, { throwIfNoEntry: false });
    const mode = existing ? existing.mode & 0o7777 : 0o600;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp-${process.pid}-${now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const fd = fs.openSync(tmp, 'wx', mode);
      try {
        fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (platform !== 'win32') fs.chmodSync(tmp, mode);
      for (let attempt = 0; ; attempt += 1) {
        beforeReplace?.();
        try {
          rename(tmp, target);
          break;
        } catch (error) {
          const backoffMs = RENAME_BACKOFF_MS[attempt];
          if (!(hasErrorCode(error) && TRANSIENT_RENAME_CODES.has(String(error.code))) || backoffMs === undefined) {
            throw new ClaudeAccountError('live-write-failed', 'Claude Code is using its login file right now, so it was left unchanged. Try again in a moment.', { status: 409 });
          }
          await sleep(backoffMs);
        }
      }
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    if (existing && fs.statSync(target).mtimeMs === existing.mtimeMs) {
      const bumped = new Date(existing.mtimeMs + 1);
      fs.utimesSync(target, bumped, bumped);
    }
  };

  const readLiveLogin = async (): Promise<{ claudeAiOauth: ClaudeAiOauth; mtimeMs: number } | null> => {
    const file = readJsonObject(credentialsPath);
    const claudeAiOauth = file.state === 'ok' ? loginOf(file.value) : null;
    if (!claudeAiOauth) return null;
    return { claudeAiOauth, mtimeMs: fs.statSync(credentialsPath).mtimeMs };
  };

  const writeLiveLogin = async (claudeAiOauth: ClaudeAiOauth, beforeReplace?: () => void): Promise<void> => {
    const file = readJsonObject(credentialsPath);
    if (file.state === 'invalid') {
      throw new ClaudeAccountError('live-login-unreadable', 'The Claude login file cannot be read, so it was left unchanged.', { status: 409 });
    }
    await writeJsonFile(credentialsPath, Object.assign({}, file.state === 'ok' ? file.value : {}, { claudeAiOauth }), beforeReplace);
  };

  const readOauthAccount = (): JsonRecord | null => {
    const file = readJsonObject(globalConfigPath);
    return file.state === 'ok' && isObject(file.value.oauthAccount) ? file.value.oauthAccount : null;
  };

  const writeOauthAccount = async (oauthAccount: JsonRecord | null): Promise<void> => {
    const file = readJsonObject(globalConfigPath);
    if (file.state === 'invalid') {
      throw new ClaudeAccountError('global-config-unreadable', 'The Claude global config cannot be read, so it was left unchanged.', { status: 409 });
    }
    const next: JsonRecord = Object.assign({}, file.state === 'ok' ? file.value : {});
    if (oauthAccount === null) delete next.oauthAccount;
    else next.oauthAccount = oauthAccount;
    await writeJsonFile(globalConfigPath, next);
  };

  return {
    credentialsPath,
    globalConfigPath,
    withRefreshLock,
    withConfigLock,
    readLiveLogin,
    writeLiveLogin,
    readOauthAccount,
    writeOauthAccount,
  };
};
