import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isRecord, isString } from '../shared/guards.js';
import { stripUiPasswordEnv } from '../ui-auth/password-env.js';

export interface ClaudeCliAuthOptions {
  spawnSyncFn?: typeof spawnSync;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

const readStatus = (spawnSyncFn: typeof spawnSync, command: string, env: NodeJS.ProcessEnv) => spawnSyncFn(command, ['auth', 'status', '--json'], {
  encoding: 'utf8',
  timeout: 6000,
  env,
  windowsHide: true,
});

const resolveFromLoginShell = (spawnSyncFn: typeof spawnSync, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => {
  if (platform === 'win32') {
    const result = spawnSyncFn('where', ['claude'], {
      encoding: 'utf8',
      timeout: 6000,
      env,
      windowsHide: true,
    });
    return `${result.stdout || ''}`.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || null;
  }

  const shell = env.SHELL || '/bin/zsh';
  const result = spawnSyncFn(shell, ['-lic', 'command -v claude'], {
    encoding: 'utf8',
    timeout: 6000,
    env,
    windowsHide: true,
  });
  return `${result.stdout || ''}`.trim().split(/\s+/).pop() || null;
};

const WINDOWS_PACKAGE_EXECUTABLE = ['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'];

const findOnPath = (env: NodeJS.ProcessEnv, existsSync: (candidate: string) => boolean, platform: NodeJS.Platform) => {
  const flavor = platform === 'win32' ? path.win32 : path.posix;
  for (const directory of `${env.PATH || env.Path || ''}`.split(flavor.delimiter).filter(Boolean)) {
    const candidate = flavor.join(directory, 'claude');
    if (existsSync(candidate)) return candidate;
  }
  return null;
};

export const resolveClaudeCommand = ({
  spawnSyncFn = spawnSync,
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
} = {}) => {
  if (platform === 'win32') {
    for (const name of ['claude.exe', 'claude']) {
      const result = spawnSyncFn('where', [name], {
        encoding: 'utf8',
        timeout: 6000,
        env,
        windowsHide: true,
        cwd: env.SystemRoot || env.windir || 'C:\\Windows',
      });
      const candidates = `${result?.stdout || ''}`.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      for (const candidate of candidates) {
        if (/\.exe$/i.test(candidate)) return candidate;
        const packaged = path.win32.join(path.win32.dirname(candidate), ...WINDOWS_PACKAGE_EXECUTABLE);
        if (existsSync(packaged)) return packaged;
      }
    }
    return null;
  }
  return findOnPath(env, existsSync, platform) ?? resolveFromLoginShell(spawnSyncFn, env, platform);
};

export const getClaudeCliAuthStatus = ({
  spawnSyncFn = spawnSync,
  env = process.env,
  platform = process.platform,
}: ClaudeCliAuthOptions = {}) => {
  const childEnv = { ...env };
  delete childEnv.ANTHROPIC_API_KEY;
  delete childEnv.ANTHROPIC_AUTH_TOKEN;
  delete childEnv.CLAUDE_CODE_OAUTH_TOKEN;
  stripUiPasswordEnv(childEnv);

  try {
    let result = readStatus(spawnSyncFn, 'claude', childEnv);
    if (!`${result.stdout || ''}`.trim() && result.error) {
      const resolved = resolveFromLoginShell(spawnSyncFn, childEnv, platform);
      if (resolved) result = readStatus(spawnSyncFn, resolved, childEnv);
    }
    const output = `${result.stdout || ''}`.trim();
    if (!output && result.error && 'code' in result.error && result.error.code === 'ENOENT') return { connected: false, reason: 'not-installed' };
    if (!output) return { connected: false, reason: 'empty-status' };
    const parsed: unknown = JSON.parse(output);
    const payload = isRecord(parsed) ? parsed : undefined;
    if (payload?.loggedIn !== true && payload?.loggedIn !== false) return { connected: false, reason: 'empty-status' };
    if (payload.loggedIn && isString(payload.email) && /^[^\s@]+@[^\s@]+$/.test(payload.email)) {
      return { connected: true, reason: 'logged-in', account: payload.email.toLowerCase() };
    }
    return {
      connected: payload?.loggedIn === true,
      reason: payload?.loggedIn === true ? 'logged-in' : 'logged-out',
    };
  } catch {
    return {
      connected: false,
      reason: 'invalid-status',
    };
  }
};
