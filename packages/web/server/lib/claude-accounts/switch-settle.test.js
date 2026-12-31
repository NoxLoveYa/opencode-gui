/**
 * Claude's login file and OpenCode's active row are two writes. However a switch goes (refused,
 * reply lost, OpenCode silent, server restarted, limit failover moving at the same time), they
 * end up on the same account.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createLimitFailoverRuntime } from '../limit-failover/runtime.js';
import { createAccountQueue } from '../shared/account-queue.js';
import { createClaudeAccountsRuntime } from './runtime.js';
import { createClaudeAccountStore } from './store.js';

const platform = process.platform === 'darwin' ? 'linux' : process.platform;

let root;
let homeDir;
let dataDir;
let configDir;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-settle-'));
  homeDir = path.join(root, 'home');
  dataDir = path.join(root, 'data');
  configDir = path.join(homeDir, '.claude');
  fs.mkdirSync(configDir, { recursive: true });
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

const login = (name) => ({ accessToken: `sk-ant-oat01-${name}`, refreshToken: `sk-ant-ort01-${name}`, expiresAt: 9_000_000_000_000, subscriptionType: 'max' });
const identity = (name) => ({ accountUuid: `acc-${name}`, organizationUuid: `org-${name}`, emailAddress: `${name}@example.com` });
const writeLive = (name) => {
  fs.writeFileSync(path.join(configDir, '.credentials.json'), JSON.stringify({ claudeAiOauth: login(name) }));
  fs.writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({ oauthAccount: identity(name) }));
};
const liveAccount = () => JSON.parse(fs.readFileSync(path.join(configDir, '.credentials.json'), 'utf8')).claudeAiOauth.accessToken.replace('sk-ant-oat01-', '');

const never = () => new Promise(() => {});

/** OpenCode: three Claude rows, and faults for the next activation or listing. */
const createOpenCode = () => {
  const rows = ['a', 'b', 'c'].map((name) => ({ id: `crd_${name}`, label: name, active: name === 'a' }));
  const fault = { activate: null, list: null };
  let reached = () => {};
  const makeActive = (id) => { for (const row of rows) row.active = row.id === id; };
  const client = {
    credential: {
      list: vi.fn(async () => {
        if (fault.list === 'fail') throw new Error('transport');
        if (fault.list === 'hang') await never();
        return rows.map((row) => ({ ...row, integrationID: 'claude-agent' }));
      }),
      activate: vi.fn(async ({ credentialID }) => {
        const mode = fault.activate;
        fault.activate = null;
        if (mode === 'refuse') throw new Error('400');
        if (mode === 'hang-before') { reached(); await never(); }
        if (mode === 'silent') { fault.list = 'fail'; await never(); }
        makeActive(credentialID);
        if (mode === 'silent-applied') { fault.list = 'fail'; await never(); }
        if (mode === 'lost') throw new Error('socket closed');
        if (mode === 'hang-after') { reached(); await never(); }
      }),
      remove: vi.fn(),
    },
    integration: {
      connect: {
        external: vi.fn(async ({ label }) => {
          rows.push({ id: 'crd_new', label, active: false });
          makeActive('crd_new');
        }),
      },
    },
  };
  return {
    client,
    fault,
    makeActive,
    activeAccount: () => rows.find((row) => row.active).id.replace('crd_', ''),
    whenStuck: () => new Promise((resolve) => { reached = resolve; }),
  };
};

/** One running server: its accounts and its failover share a queue. Calling it again is a restart. */
const startServer = (openCode, { openCodeTimeoutMs, fetchSavedUsage, settings = null, signedIn } = {}) => {
  const queue = createAccountQueue();
  let joined = () => {};
  const runtime = createClaudeAccountsRuntime({
    accountQueue: (task, holdAfter) => { joined(); return queue(task, holdAfter); },
    dataDir,
    homeDir,
    platform,
    openCodeTimeoutMs,
    fetchSavedUsage,
    readSettings: async () => settings,
    isManagedOpenCode: () => true,
    getLaunchEnv: () => ({}),
    getOpenCodeClient: () => openCode.client,
    getDefaultDirectory: () => '/work',
    isEnterpriseMode: () => false,
    logger: { warn: vi.fn() },
    cli: {
      startLogin: () => ({ result: Promise.resolve(signedIn), snapshot: () => ({ state: 'captured' }), submitCode: () => false, cancel: () => {} }),
      status: vi.fn(),
    },
  });
  const failover = createLimitFailoverRuntime({
    path,
    instanceDir: root,
    claudeAccounts: runtime.failover,
    readSettings: async () => ({ accountSwitchProviders: ['claude-agent'] }),
    authorizeRequest: () => true,
  });
  // Resolves when the next write takes its place in the queue.
  const nextInQueue = () => new Promise((resolve) => { joined = resolve; });
  return { runtime, failover, nextInQueue };
};

const setup = ({ live = 'a', ...options } = {}) => {
  const store = createClaudeAccountStore({ dataDir, platform });
  for (const name of ['a', 'b', 'c']) store.saveAccount(`crd_${name}`, { claudeAiOauth: login(name), oauthAccount: identity(name) });
  writeLive(live);
  const openCode = createOpenCode();
  return { store, openCode, ...startServer(openCode, options) };
};

const state = (openCode) => ({ row: openCode.activeAccount(), login: liveAccount() });
const limitReport = () => ({
  sessionID: 'ses_1',
  providerID: 'claude-agent',
  modelID: 'model',
  error: { type: 'provider.quota', message: 'usage limit reached' },
  proposed: { retry: false },
  credentials: ['a', 'b', 'c'].map((name) => ({ id: `crd_${name}`, label: name })),
  activeCredentialID: 'crd_a',
});

describe('Replace anyway', () => {
  it('moves the login and the row in one request, keeping a backup of the unsaved login', async () => {
    const { runtime, openCode } = setup({ live: 'x' });

    await runtime.replaceLive('crd_b');

    expect(state(openCode)).toEqual({ row: 'b', login: 'b' });
    expect(fs.readdirSync(path.join(dataDir, 'claude-accounts', 'backups'))).toHaveLength(1);
  });

  it('puts the unsaved login back when OpenCode refuses the account', async () => {
    const { runtime, openCode } = setup({ live: 'x' });
    openCode.fault.activate = 'refuse';

    await expect(runtime.replaceLive('crd_b')).rejects.toMatchObject({ code: 'activate-failed' });

    expect(state(openCode)).toEqual({ row: 'a', login: 'x' });
  });
});

describe('an activation whose outcome is unclear', () => {
  it('is a success when OpenCode took the account and only the reply was lost', async () => {
    const { runtime, openCode } = setup();
    openCode.fault.activate = 'lost';

    await runtime.switchForUser('crd_b');

    expect(state(openCode)).toEqual({ row: 'b', login: 'b' });
  });

  it.each([['silent', 'a'], ['silent-applied', 'b']])('keeps the picked login, says so, and settles on the next read (%s)', async (mode, account) => {
    const { runtime, openCode } = setup({ openCodeTimeoutMs: 100 });
    openCode.fault.activate = mode;

    await expect(runtime.switchForUser('crd_b')).rejects.toMatchObject({ code: 'switch-unconfirmed' });
    expect(liveAccount()).toBe('b');
    expect((await runtime.getState()).warnings).toContainEqual({ code: 'switch-unconfirmed', credentialId: 'crd_b' });

    openCode.fault.list = null;
    await runtime.settleSwitch();

    expect(state(openCode)).toEqual({ row: account, login: account });
  });
});

describe('a server that stops in the middle of a switch', () => {
  it.each([
    ['before OpenCode took the account', 'hang-before', 'a', 'switchForUser'],
    ['after OpenCode took the account', 'hang-after', 'b', 'switchForUser'],
    ['during Replace, before OpenCode took the account', 'hang-before', 'a', 'replaceLive'],
  ])('settles the login at the next start: %s', async (_name, mode, account, operation) => {
    const unsaved = operation === 'replaceLive';
    const { runtime, openCode } = setup(unsaved ? { live: 'x' } : {});
    openCode.fault.activate = mode;
    const stuck = openCode.whenStuck();
    void runtime[operation]('crd_b');
    await stuck;

    await startServer(openCode).runtime.syncLive();

    expect(state(openCode)).toEqual({ row: account, login: unsaved ? 'x' : account });
  });
});

describe('a switch while limit failover is moving the account', () => {
  /** Failover has moved the login to b and holds the queue while its plugin activates the row. */
  const midFailover = async (options) => {
    const server = setup(options);
    const decision = await server.failover.decide(limitReport());
    expect(decision).toMatchObject({ action: 'use-credential', credentialID: 'crd_b' });
    return { ...server, ticket: decision.ticket };
  };

  it.each(['switchForUser', 'replaceLive'])('waits for it, then applies (%s)', async (operation) => {
    const { runtime, failover, openCode, ticket, nextInQueue } = await midFailover();
    const queued = nextInQueue();
    const picked = runtime[operation]('crd_c');
    // Work that skips the queue finishes first instead.
    await Promise.race([queued, picked]);

    // The plugin's own write, after anything that did not wait.
    openCode.makeActive('crd_b');
    failover.settle(ticket, true);
    await picked;

    expect(state(openCode)).toEqual({ row: 'c', login: 'c' });
  });

  it('makes the usage guard wait for it too', async () => {
    const over = { usage: { windows: { '5h': { usedPercent: 99, resetAt: null } } }, ok: true, readAt: Date.now() };
    const under = { usage: { windows: { '5h': { usedPercent: 1, resetAt: null } } }, ok: true, readAt: Date.now() };
    const { runtime, failover, openCode, ticket, nextInQueue } = await midFailover({
      settings: { claudeUsageGuardEnabled: true, claudeUsageGuardFiveHour: 90 },
      fetchSavedUsage: async ({ accessToken }) => (accessToken.endsWith('-b') ? over : under),
    });
    const queued = nextInQueue();
    const round = runtime.usageGuard.tick();
    await Promise.race([queued, round]);
    openCode.makeActive('crd_b');
    failover.settle(ticket, true);
    await round;

    expect(state(openCode).row).toBe(state(openCode).login);
    expect(state(openCode).login).not.toBe('b');
  });

  it('moves the login again when it goes back to an account it used a moment ago', async () => {
    const { runtime, failover, openCode, ticket } = await midFailover();
    openCode.makeActive('crd_b');
    failover.settle(ticket, true);
    await runtime.switchForUser('crd_a');

    const again = await failover.decide({ ...limitReport(), sessionID: 'ses_2' });
    openCode.makeActive(again.credentialID);
    failover.settle(again.ticket, true);

    expect(state(openCode)).toEqual({ row: 'b', login: 'b' });
  });

  it('keeps a new sign-in away from the accounts until it is done', async () => {
    const { runtime, failover, openCode, ticket, nextInQueue } = await midFailover({ signedIn: { claudeAiOauth: login('n'), oauthAccount: identity('n') } });
    const queued = nextInQueue();
    const { loginId } = await runtime.startLogin({});
    const done = vi.waitFor(() => expect(runtime.getLogin(loginId).state).toBe('done'));
    await Promise.race([queued, done]);
    expect(openCode.client.integration.connect.external).not.toHaveBeenCalled();

    openCode.makeActive('crd_b');
    failover.settle(ticket, true);
    await done;

    expect(state(openCode)).toEqual({ row: 'b', login: 'b' });
  });

  it.each([
    ['OpenCode did not take the account', false, 'a'],
    ['OpenCode took it but the plugin reported a failure', true, 'b'],
  ])('puts the login on the row OpenCode has: %s', async (_name, activated, account) => {
    const { runtime, failover, openCode, ticket } = await midFailover();
    if (activated) openCode.makeActive('crd_b');

    failover.settle(ticket, false);
    await failover.withAccountWrite(async () => {});
    // Waits for any login copy still under way.
    await runtime.syncLive();

    expect(state(openCode)).toEqual({ row: account, login: account });
  });

  it.each([[false, 'a'], [true, 'b']])('does so when the plugin never reports (activated: %s)', async (activated, account) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { failover, openCode } = await midFailover();
    if (activated) openCode.makeActive('crd_b');

    await vi.advanceTimersByTimeAsync(20_000);
    await failover.withAccountWrite(async () => {});

    expect(state(openCode)).toEqual({ row: account, login: account });
  });
});

describe('an OpenCode that stops answering', () => {
  it('holds the account queue for a bounded time only', async () => {
    const { runtime, openCode } = setup({ openCodeTimeoutMs: 100 });
    openCode.fault.list = 'hang';
    await expect(runtime.switchForUser('crd_b')).rejects.toMatchObject({ code: 'opencode-unreachable' });

    openCode.fault.list = null;
    await runtime.switchForUser('crd_c');

    expect(state(openCode)).toEqual({ row: 'c', login: 'c' });
  });

  it('does not queue a switch whose client has already left', async () => {
    const { runtime, openCode } = setup();
    openCode.fault.list = 'hang';
    void runtime.switchForUser('crd_c').catch(() => {});

    await runtime.switchForUser('crd_b', { cancelled: AbortSignal.abort() });

    expect(state(openCode)).toEqual({ row: 'a', login: 'a' });
  });
});
