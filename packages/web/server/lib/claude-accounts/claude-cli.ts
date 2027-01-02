import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';

import { resolveClaudeCommand } from '../opencode/claude-cli-auth.js';
import { ClaudeAccountError, redactSecrets } from './errors.js';
import { createClaudeFiles, type ClaudeAiOauth, type JsonRecord } from './claude-files.js';
import { stripUiPasswordEnv } from '../ui-auth/password-env.js';

export const LOGIN_TIMEOUT_MS = 10 * 60_000;
const STATUS_TIMEOUT_MS = 15_000;
const TRANSCRIPT_LIMIT = 64 * 1024;
const KILL_GRACE_MS = 3_000;
export const STALE_AFTER_MS = LOGIN_TIMEOUT_MS + 5 * 60_000;
const REMOVE_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

const STRIPPED_ENV = ['CLAUDE_SECURESTORAGE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

const URL_PATTERN = /https:\/\/[^\s"'<>]+/;
const CODE_PROMPT = /paste|enter\s+(?:the\s+)?code|code\s+here/i;

export const buildCliEnv = (baseEnv: NodeJS.ProcessEnv, configDir: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...baseEnv, CLAUDE_CONFIG_DIR: configDir };
  const stripped = new Set(STRIPPED_ENV);
  for (const name of Object.keys(env)) {
    if (stripped.has(name.toUpperCase())) delete env[name];
  }
  stripUiPasswordEnv(env);
  return env;
};

const optionalText = z.string().min(1).nullish().catch(null).transform((value) => value ?? null);
const statusSchema = z.object({
  loggedIn: z.boolean().optional().catch(undefined),
  email: optionalText,
  orgId: optionalText,
  orgName: optionalText,
  subscriptionType: optionalText,
});

export interface CliIdentity {
  email: string | null;
  orgId: string | null;
  orgName: string | null;
  subscriptionType: string | null;
}

export type CliStatus =
  | { state: 'signed-in'; identity: CliIdentity }
  | { state: 'signed-out' }
  | { state: 'error'; reason: 'spawn-failed' | 'timeout' | 'garbage' };

const readCliStatus = ({ spawn, command, env, timeoutMs = STATUS_TIMEOUT_MS }: {
  spawn: typeof nodeSpawn;
  command: string;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}): Promise<CliStatus> => new Promise((resolve) => {
  let output = '';
  let finished = false;
  const finish = (result: CliStatus) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    resolve(result);
  };
  let child: ChildProcess;
  try {
    child = spawn(command, ['auth', 'status', '--json'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    resolve({ state: 'error', reason: 'spawn-failed' });
    return;
  }
  const timer = setTimeout(() => {
    child.kill();
    finish({ state: 'error', reason: 'timeout' });
  }, timeoutMs);
  child.stdout?.on('data', (chunk: Buffer | string) => { output += String(chunk); });
  child.stderr?.on('data', () => {});
  child.on('error', () => finish({ state: 'error', reason: 'spawn-failed' }));
  child.on('close', () => {
    let parsed: ReturnType<typeof statusSchema.safeParse> | null = null;
    try {
      parsed = statusSchema.safeParse(JSON.parse(output.trim()));
    } catch {
      parsed = null;
    }
    if (!parsed?.success) {
      finish({ state: 'error', reason: 'garbage' });
      return;
    }
    const { loggedIn, ...identity } = parsed.data;
    finish(loggedIn === true ? { state: 'signed-in', identity } : { state: 'signed-out' });
  });
});

export interface ClaudeCliOptions {
  dataDir: string;
  spawn?: typeof nodeSpawn;
  resolveCommand?: () => string | null;
  getBaseEnv?: () => NodeJS.ProcessEnv;
  now?: () => number;
}

export interface CapturedLogin {
  claudeAiOauth: ClaudeAiOauth;
  oauthAccount: JsonRecord | null;
  status: Extract<CliStatus, { state: 'signed-in' }>;
}

export type LoginState = 'starting' | 'waiting-browser' | 'waiting-code' | 'verifying' | 'captured' | 'failed' | 'cancelled';

export interface LoginSession {
  snapshot: () => { state: LoginState; url: string | null; error: { code: string; message: string } | null };
  kill: () => void;
  submitCode: (code: string) => boolean;
  cancel: () => void;
  result: Promise<CapturedLogin>;
}

export const createClaudeCli = ({
  dataDir,
  spawn = nodeSpawn,
  resolveCommand = () => resolveClaudeCommand(),
  getBaseEnv = () => process.env,
  now = Date.now,
}: ClaudeCliOptions) => {
  const running = new Set<LoginSession>();

  const commandOrThrow = (): string => {
    const command = resolveCommand();
    if (!command) {
      throw new ClaudeAccountError('claude-not-found', 'Claude Code is not installed on this computer, or is not on the PATH.', { status: 409 });
    }
    return command;
  };

  const startLogin = ({ email }: { email?: string | undefined } = {}): LoginSession => {
    const command = commandOrThrow();
    const tmpRoot = path.join(dataDir, 'claude-accounts');
    fs.mkdirSync(tmpRoot, { recursive: true, mode: 0o700 });
    const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'tmp-'));
    const tmpFiles = createClaudeFiles({ configDir: tmpDir, globalConfigPath: path.join(tmpDir, '.claude.json') });
    const env = buildCliEnv(getBaseEnv(), tmpDir);

    let state: LoginState = 'starting';
    let url: string | null = null;
    let error: { code: string; message: string } | null = null;
    let transcript = '';
    let settled = false;
    let child: ChildProcess | null = null;
    let exited = false;
    let exitedPromise: Promise<unknown> = Promise.resolve();
    let resolveResult: (value: CapturedLogin) => void = () => {};
    let rejectResult: (reason: ClaudeAccountError) => void = () => {};
    const result = new Promise<CapturedLogin>((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });
    result.catch(() => {});

    const cleanup = async () => {
      let graceTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([exitedPromise, new Promise<void>((resolve) => { graceTimer = setTimeout(resolve, KILL_GRACE_MS); })]);
      clearTimeout(graceTimer);
      fs.rmSync(tmpDir, REMOVE_OPTIONS);
      fs.rmSync(`${tmpDir}.lock`, REMOVE_OPTIONS);
    };

    const settle = async (nextState: LoginState, failure: ClaudeAccountError | null, captured?: CapturedLogin): Promise<void> => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(session);
      state = nextState;
      error = failure ? { code: failure.code, message: failure.message } : null;
      try {
        await cleanup();
      } catch { void 0; }
      if (failure) rejectResult(failure);
      else if (captured) resolveResult(captured);
    };

    const stopChild = () => {
      if (child && !exited && !child.killed) child.kill();
    };

    const fail = (code: string, message: string): Promise<void> => {
      stopChild();
      return settle('failed', new ClaudeAccountError(code, message, { status: 409 }));
    };

    const timer = setTimeout(() => {
      void fail('login-timeout', 'The Claude sign-in took too long and was stopped. Start it again.');
    }, LOGIN_TIMEOUT_MS);

    const capture = async (): Promise<void> => {
      state = 'verifying';
      try {
        const identity = await readCliStatus({ spawn, command, env });
        if (identity.state !== 'signed-in') {
          await fail('login-not-captured', 'Claude Code did not report a signed-in account after the sign-in.');
          return;
        }
        const login = await tmpFiles.readLiveLogin();
        const oauthAccount = tmpFiles.readOauthAccount();
        if (!login) {
          await fail('login-not-captured', 'Claude Code finished the sign-in but stored no login.');
          return;
        }
        await settle('captured', null, { claudeAiOauth: login.claudeAiOauth, oauthAccount, status: identity });
      } catch (caught) {
        await fail('login-not-captured', redactSecrets(caught instanceof Error ? caught.message : 'Capturing the login failed.'));
      }
    };

    const onOutput = (chunk: Buffer | string) => {
      transcript = `${transcript}${stripVTControlCharacters(String(chunk))}`.slice(-TRANSCRIPT_LIMIT);
      if (settled || state === 'verifying') return;
      const found = URL_PATTERN.exec(transcript);
      if (found?.[0] && !url) {
        url = found[0];
        state = 'waiting-browser';
      }
      if (url && CODE_PROMPT.test(transcript)) state = 'waiting-code';
    };

    const args = ['auth', 'login', '--claudeai', ...(email ? ['--email', email] : [])];
    const session: LoginSession = {
      snapshot: () => ({ state, url, error }),
      kill: stopChild,
      submitCode: (code: string): boolean => {
        if (settled || (state !== 'waiting-browser' && state !== 'waiting-code') || !child?.stdin?.writable) return false;
        child.stdin.write(`${String(code).trim()}\n`);
        return true;
      },
      cancel: () => {
        if (settled) return;
        stopChild();
        void settle('cancelled', new ClaudeAccountError('login-cancelled', 'The Claude sign-in was cancelled.', { status: 409 }));
      },
      result,
    };
    try {
      child = spawn(command, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      void fail('claude-not-found', 'Claude Code could not be started.');
      return session;
    }
    const spawned = child;
    exitedPromise = new Promise((resolve) => {
      spawned.on('close', resolve);
      spawned.on('error', resolve);
    });
    spawned.stdout?.on('data', onOutput);
    spawned.stderr?.on('data', onOutput);
    spawned.on('error', () => {
      exited = true;
      void fail('claude-not-found', 'Claude Code could not be started.');
    });
    spawned.on('close', (code) => {
      exited = true;
      if (settled) return;
      if (code === 0) void capture();
      else void fail('login-failed', 'The Claude sign-in did not finish.');
    });
    running.add(session);
    return session;
  };

  const stopAll = () => {
    for (const session of running) session.kill();
  };

  const sweepStale = () => {
    const root = path.join(dataDir, 'claude-accounts');
    for (const entry of fs.existsSync(root) ? fs.readdirSync(root) : []) {
      if (!entry.startsWith('tmp-')) continue;
      const target = path.join(root, entry);
      if (now() - fs.statSync(target).mtimeMs > STALE_AFTER_MS) fs.rmSync(target, REMOVE_OPTIONS);
    }
  };

  return { startLogin, stopAll, sweepStale };
};
