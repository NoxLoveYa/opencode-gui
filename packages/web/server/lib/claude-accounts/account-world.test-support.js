/**
 * The world the Claude account model test runs in: a fake OpenCode (the credential rows of 2.6.7,
 * with a fault for any call) and fake Claude login files in a temporary folder, around the real
 * accounts runtime, limit failover, the plugin it generates and the extension account code. Time is
 * virtual, so a reply is late exactly when a test releases it late.
 */
import fsPromises from 'node:fs/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { vi } from 'vitest';

import { createProviderAccounts } from '../guests/provider-accounts.js';
import { reportSchema } from '../limit-failover/policy.js';
import { createLimitFailoverRuntime } from '../limit-failover/runtime.js';
import { createClaudeFiles } from './claude-files.js';
import { createClaudeAccountsRuntime } from './runtime.js';
import { createClaudeAccountStore } from './store.js';

const platform = process.platform === 'darwin' ? 'linux' : process.platform;
const CALLBACK = 'http://openchamber.test/api/openchamber/limit-failover';
const OPENCODE = 'http://opencode.test';

export const login = (name, expiresAt = 9_000_000_000_000) => ({
  accessToken: `sk-ant-oat01-${name}`,
  refreshToken: `sk-ant-ort01-${name}`,
  expiresAt,
  subscriptionType: 'max',
});
export const identity = (name) => ({ accountUuid: `acc-${name}`, organizationUuid: `org-${name}`, emailAddress: `${name}@example.com` });
export const rowOf = (name) => `crd_${name}`;

const never = () => new Promise(() => {});
const turn = () => new Promise((resolve) => setImmediate(resolve));

export const flush = async () => {
  for (let index = 0; index < 4; index += 1) await turn();
};

/** Virtual time, `AbortSignal.timeout` included. */
export const useVirtualTime = () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: Date.now() });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController();
    // oxlint-disable-next-line openchamber/no-real-waits-in-tests -- a timer of the fake clock
    setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms);
    return controller.signal;
  });
};

/** Runs timers until `done`; false when nothing is left that could make it so. */
export const runUntil = async (done) => {
  for (let index = 0; index < 600; index += 1) {
    await flush();
    if (done()) return true;
    if (vi.getTimerCount() === 0) return false;
    await vi.advanceTimersToNextTimerAsync();
  }
  return false;
};

/**
 * Faults for an OpenCode call: `fail` (refused), `lost` (done, reply lost), `hang` (never done, never
 * answered), `late` and `slow` (held until the test releases it: after every deadline, or before any).
 */
export const createOpenCode = () => {
  const rows = ['a', 'b', 'c'].map((name, index) => ({ id: rowOf(name), label: name.toUpperCase(), active: index === 0 }));
  const world = { rows, calls: 0, faults: new Map(), held: [], onCall: new Map(), listeners: new Set(), creates: [] };

  const activeId = () => rows.find((row) => row.active)?.id ?? null;
  const switched = (credentialID) => {
    for (const listener of world.listeners) listener({ payload: { type: 'credential.switched', data: { integrationID: 'claude-agent', credentialID } }, translated: () => [] });
  };
  const select = (id) => {
    if (activeId() === id || !rows.some((row) => row.id === id)) return;
    for (const row of rows) row.active = row.id === id;
    switched(id);
  };
  const insert = ({ id, label, activate }) => {
    if (rows.some((row) => row.id === id)) throw new Error('409 conflict');
    const becomesActive = activate !== false || rows.length === 0;
    rows.push({ id, label: label ?? id, active: false });
    if (becomesActive) select(id);
  };

  const call = (apply) => {
    world.calls += 1;
    const number = world.calls;
    const fault = world.faults.get(number);
    world.onCall.get(number)?.();
    if (fault === 'fail') return Promise.reject(new Error('transport'));
    if (fault === 'lost') {
      apply();
      return Promise.reject(new Error('socket closed'));
    }
    if (fault === 'hang') return never();
    if (fault === 'late' || fault === 'slow') {
      return new Promise((resolve, reject) => {
        world.held.push({
          kind: fault,
          release: () => {
            try {
              resolve(apply());
            } catch (error) {
              reject(error);
            }
          },
          drop: () => reject(new Error('OpenCode stopped')),
        });
      });
    }
    try {
      return Promise.resolve(apply());
    } catch (error) {
      return Promise.reject(error);
    }
  };

  let externalRows = 0;
  world.api = {
    list: () => call(() => rows.map((row) => ({ ...row, integrationID: 'claude-agent', value: { type: 'external', methodID: 'claude-login' } }))),
    activate: (credentialID) => call(() => select(credentialID)),
    create: (input) => call(() => insert(input)),
    external: (label) => call(() => {
      externalRows += 1;
      insert({ id: `crd_external${externalRows}`, label, activate: true });
    }),
    remove: (credentialID) => call(() => {
      const index = rows.findIndex((row) => row.id === credentialID);
      if (index < 0) return;
      const [removed] = rows.splice(index, 1);
      if (removed.active && rows.length > 0) select(rows.at(-1).id);
    }),
  };
  world.client = {
    credential: {
      list: () => world.api.list(),
      activate: ({ credentialID }) => world.api.activate(credentialID),
      create: (input) => world.api.create(input),
      remove: ({ credentialID }) => world.api.remove(credentialID),
    },
    integration: { connect: { external: ({ label }) => world.api.external(label) } },
  };
  world.activeId = activeId;
  world.select = select;
  world.releaseHeld = (kind) => {
    const due = world.held.filter((entry) => entry.kind === kind);
    world.held = world.held.filter((entry) => entry.kind !== kind);
    for (const entry of due) entry.release();
  };
  return world;
};

let pluginModule = null;
export const loadPlugin = async () => {
  if (pluginModule) return pluginModule;
  const directory = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'claude-model-plugin-'));
  const runtime = createLimitFailoverRuntime({ fsPromises, path, instanceDir: directory, readSettings: async () => null, authorizeRequest: () => true });
  const materialized = await runtime.materializePlugin();
  pluginModule = (await import(pathToFileURL(path.join(materialized, 'index.js')).href)).default;
  await fsPromises.rm(directory, { recursive: true, force: true });
  return pluginModule;
};

export const createWorld = async (plugin, { saved = ['a', 'b', 'c'], live = 'a', getDefaultDirectory = () => '/work' } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-model-'));
  const homeDir = path.join(root, 'home');
  const dataDir = path.join(root, 'data');
  const configDir = path.join(homeDir, '.claude');
  const credentialsPath = path.join(configDir, '.credentials.json');
  fs.mkdirSync(configDir, { recursive: true });

  const store = createClaudeAccountStore({ dataDir, platform });
  for (const name of saved) store.saveAccount(rowOf(name), { claudeAiOauth: login(name), oauthAccount: identity(name) });
  if (live) {
    fs.writeFileSync(credentialsPath, JSON.stringify({ claudeAiOauth: login(live) }));
    fs.writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({ oauthAccount: identity(live) }));
  }

  const openCode = createOpenCode();
  const world = {
    openCode,
    store,
    events: [],
    writes: [],
    /** Announced successes and finished switches that did not match the row and the login at that moment. */
    falseClaims: [],
    settings: {},
    nextCapture: null,
    overAccount: null,
    renameFails: false,
    server: null,
  };

  const liveName = () => {
    try {
      return JSON.parse(fs.readFileSync(credentialsPath, 'utf8')).claudeAiOauth.accessToken.replace('sk-ant-oat01-', '');
    } catch {
      return null;
    }
  };
  const accountOfRow = (credentialId) => store.readLogin(credentialId)?.oauthAccount?.accountUuid.replace('acc-', '') ?? null;
  const agrees = () => {
    const name = liveName();
    const active = openCode.activeId();
    if (!name || !active) return true;
    const held = accountOfRow(active);
    if (held) return held === name;
    return !Object.keys(store.readIndex().accounts).some((id) => accountOfRow(id) === name);
  };
  const claim = (what, credentialId) => {
    // A row removed while it was being switched to is the removal's news, not a claim about the row.
    if (!openCode.rows.some((row) => row.id === credentialId)) return;
    if (openCode.activeId() === credentialId && liveName() === accountOfRow(credentialId)) return;
    world.falseClaims.push(`${what} said ${credentialId}, row ${openCode.activeId()}, login ${liveName()}`);
  };
  const rowLabelled = (label) => openCode.rows.find((row) => row.label === label)?.id;
  const onEvent = (event) => {
    world.events.push(event);
    if (event.type === 'openchamber:limit-failover' && event.properties.kind === 'account') claim('failover', rowLabelled(event.properties.toAccount));
    if (event.type === 'openchamber:claude-usage-guard' && event.properties.kind === 'switched') claim('usage guard', rowLabelled(event.properties.toAccount));
  };

  const startServer = () => {
    const server = { dead: false, hubStops: [] };
    const guarded = (run) => (...args) => (server.dead ? never() : run(...args));
    // A stopped process writes no file, and the lock it held is given up.
    const assertRunning = () => {
      if (server.dead) throw new Error('OpenChamber stopped');
    };
    const client = {
      credential: {
        list: guarded(openCode.client.credential.list),
        activate: guarded(openCode.client.credential.activate),
        create: guarded(openCode.client.credential.create),
        remove: guarded(openCode.client.credential.remove),
      },
      integration: { connect: { external: guarded(openCode.client.integration.connect.external) } },
    };
    server.accounts = createClaudeAccountsRuntime({
      dataDir,
      homeDir,
      platform,
      isManagedOpenCode: () => true,
      getLaunchEnv: () => ({}),
      getOpenCodeClient: () => client,
      getDefaultDirectory,
      isEnterpriseMode: () => false,
      readSettings: async () => world.settings,
      logger: { warn: () => {} },
      broadcastUiEvent: (event) => { if (!server.dead) onEvent(event); },
      fetchSavedUsage: async ({ accessToken }) => ({
        ok: true,
        readAt: Date.now(),
        usage: { windows: { '5h': { usedPercent: accessToken.endsWith(`-${world.overAccount}`) ? 99 : 1, resetAt: null } } },
      }),
      createFiles: (options) => {
        const files = createClaudeFiles({
          ...options,
          rename: (from, to) => {
            if (world.renameFails && to.endsWith('.credentials.json')) throw Object.assign(new Error('busy'), { code: 'EIO' });
            fs.renameSync(from, to);
          },
        });
        return {
          ...files,
          withRefreshLock: (...args) => (server.dead ? never() : files.withRefreshLock(...args)),
          writeOauthAccount: (account) => {
            assertRunning();
            return files.writeOauthAccount(account);
          },
          writeLiveLogin: async (blob, beforeReplace) => {
            assertRunning();
            await files.writeLiveLogin(blob, beforeReplace);
            world.writes.push(blob.accessToken.replace('sk-ant-oat01-', ''));
          },
        };
      },
      cli: {
        startLogin: () => ({ result: Promise.resolve(world.nextCapture), snapshot: () => ({ state: 'captured' }), submitCode: () => false, cancel: () => {} }),
        status: vi.fn(),
        stopAll: () => {},
        sweepStale: () => {},
      },
    });
    server.failover = createLimitFailoverRuntime({
      fsPromises,
      path,
      instanceDir: root,
      claudeAccounts: server.accounts.failover,
      readSettings: async () => ({ accountSwitchProviders: ['claude-agent'] }),
      authorizeRequest: () => true,
      broadcastUiEvent: (event) => { if (!server.dead) onEvent(event); },
    });
    server.extensions = createProviderAccounts({
      buildOpenCodeUrl: (route) => `${OPENCODE}${route}`,
      getOpenCodeAuthHeaders: () => ({}),
      getDefaultDirectory: async () => getDefaultDirectory(),
      getAccountWrites: () => server.failover,
    });
    server.accounts.watchSessions({
      subscribeEvent: (listener) => {
        openCode.listeners.add(listener);
        const stop = () => openCode.listeners.delete(listener);
        server.hubStops.push(stop);
        return stop;
      },
    });
    return server;
  };

  const stopServer = () => {
    world.server.dead = true;
    world.server.accounts.stopUsageGuard();
    for (const stop of world.server.hubStops) stop();
  };

  const answerCallback = async (url, init) => {
    const server = world.server;
    if (server.dead) return never();
    const body = JSON.parse(init.body);
    if (url.endsWith('/settle')) {
      const settled = server.failover.settle(body.ticket, body.applied, body.borrowed);
      return { ok: true, json: async () => ({ settled }) };
    }
    const decision = await server.failover.decide(reportSchema.parse(body), () => init.signal.aborted);
    if (init.signal.aborted && decision.ticket) server.failover.settle(decision.ticket, false);
    return { ok: true, json: async () => decision };
  };

  const answerOpenCode = async (url, init) => {
    const { pathname } = new URL(url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const json = (data) => new Response(JSON.stringify({ location: { directory: '/work' }, data }), { headers: { 'content-type': 'application/json' } });
    if (pathname === '/api/plugin') return json([{ id: 'plugin' }]);
    if (pathname === '/api/provider') return json([{ id: 'claude-agent', name: 'Claude', integrationID: 'claude-agent' }]);
    if (pathname === '/api/credential' && method === 'GET') return json(await openCode.api.list());
    const activation = /^\/api\/credential\/([^/]+)\/activate$/.exec(pathname);
    if (activation) {
      await openCode.api.activate(decodeURIComponent(activation[1]));
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected OpenCode request ${method} ${pathname}`);
  };

  vi.stubGlobal('fetch', (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const answer = url.startsWith(CALLBACK) ? answerCallback(url, init) : answerOpenCode(url, init);
    if (!init?.signal) return answer;
    return Promise.race([answer, new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))]);
  });

  let retryHook = null;
  const loadRetryHook = async () => {
    const stopped = () => never();
    let alive = true;
    const connections = () => openCode.rows.map((row) => ({ type: 'credential', id: row.id, label: row.label }));
    await plugin.setup({
      session: {
        hook: async (name, callback) => { if (name === 'retry') retryHook = { run: callback, stop: () => { alive = false; } }; },
        get: async () => ({ metadata: {} }),
        switchModel: async () => {},
      },
      provider: { get: async () => ({ data: { id: 'claude-agent', integrationID: 'claude-agent' } }) },
      integration: {
        get: async () => ({ data: { connections: connections() } }),
        connection: {
          active: async () => connections().find((entry) => entry.id === openCode.activeId()),
          resolve: async () => undefined,
        },
      },
      credential: { activate: ({ credentialID }) => (alive ? openCode.api.activate(credentialID) : stopped()) },
    });
  };

  let sessions = 0;
  // What a restarted server was doing is gone with it.
  const track = (run) => {
    const server = world.server;
    let finished = false;
    void Promise.resolve().then(run).catch(() => {}).finally(() => { finished = true; });
    return () => finished || server.dead;
  };
  const signIn = (capture, options) => {
    const server = world.server;
    let loginId = null;
    let refused = false;
    world.nextCapture = capture;
    void server.accounts.startLogin(options).then((started) => { loginId = started.loginId; }).catch(() => { refused = true; });
    let finished = false;
    return () => {
      // A finished sign-in is forgotten after a while, so the answer is kept.
      if (!finished && loginId) finished = ['done', 'failed', 'cancelled'].includes(server.accounts.getLogin(loginId).state);
      return finished || refused || server.dead;
    };
  };
  const switchOp = (row, run) => () => track(async () => {
    const outcome = await run();
    if (outcome?.activated === false) return;
    claim('a finished switch', row);
  });

  /** Every operation answers a function that says whether it has finished. */
  world.operations = {
    useA: switchOp(rowOf('a'), () => world.server.accounts.switchForUser(rowOf('a'))),
    useB: switchOp(rowOf('b'), () => world.server.accounts.switchForUser(rowOf('b'))),
    replaceB: switchOp(rowOf('b'), () => world.server.accounts.replaceLive(rowOf('b'))),
    extensionC: switchOp(rowOf('c'), async () => {
      const result = await world.server.extensions.activate({ providerId: 'claude-agent', accountId: rowOf('c') }, async () => true);
      return result?.status === 'activated' ? result : { activated: false };
    }),
    add: () => signIn({ claudeAiOauth: login('n'), oauthAccount: identity('n') }, {}),
    signInSame: () => signIn({ claudeAiOauth: login('a', 9_100_000_000_000), oauthAccount: identity('a') }, { credentialId: rowOf('a') }),
    signInOther: () => signIn({ claudeAiOauth: login('z'), oauthAccount: identity('z') }, { credentialId: rowOf('a') }),
    guard: () => track(async () => {
      world.overAccount = liveName();
      world.settings = { claudeUsageGuardEnabled: true, claudeUsageGuardFiveHour: 90 };
      world.server.accounts.invalidateSettings();
      try {
        await world.server.accounts.usageGuard.tick();
      } finally {
        world.settings = {};
        world.server.accounts.invalidateSettings();
      }
    }),
    failover: () => {
      sessions += 1;
      const sessionID = `ses_${sessions}`;
      return track(async () => {
        if (!retryHook) await loadRetryHook();
        await retryHook.run({
          sessionID,
          agent: 'build',
          model: { providerID: 'claude-agent', id: 'claude' },
          error: { type: 'provider.quota', message: 'usage limit', retryAfterMs: 90_000 },
          attempt: 1,
          decision: { retry: false },
        });
      });
    },
    settle: () => track(async () => {
      await world.server.accounts.settleSwitch?.();
      await world.server.accounts.getState();
    }),
    removeA: () => track(async () => {
      if (!await world.server.accounts.isClaudeRow(rowOf('a'))) return;
      // The proxy forwards the removal; a client gives up on it eventually.
      const signal = AbortSignal.timeout(30_000);
      await Promise.race([openCode.api.remove(rowOf('a')), new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
      await world.server.accounts.forgetAccount(rowOf('a'));
    }),
    restartApp: () => {
      stopServer();
      world.server = startServer();
      return track(() => world.server.accounts.syncLive());
    },
    restartOpenCode: () => {
      for (const entry of openCode.held.splice(0)) entry.drop();
      retryHook?.stop();
      retryHook = null;
      return () => true;
    },
  };

  world.liveName = liveName;
  world.agrees = agrees;
  world.holdClaudeLock = () => {
    const lock = path.join(configDir, '.oauth_refresh.lock');
    fs.mkdirSync(lock);
    const now = new Date(Date.now());
    fs.utimesSync(lock, now, now);
    // Claude Code keeps touching its lock while it holds it.
    // oxlint-disable-next-line openchamber/no-real-waits-in-tests -- a timer of the fake clock
    const touch = setInterval(() => { const at = new Date(Date.now()); fs.utimesSync(lock, at, at); }, 1_000);
    return () => {
      clearInterval(touch);
      fs.rmSync(lock, { recursive: true, force: true });
    };
  };
  /** A Claude session starts working: the moment the user would be billed. */
  world.sessionStarts = async () => {
    sessions += 1;
    world.server.accounts.usageScheduler.noteStatus(`busy_${sessions}`, 'busy');
    await flush();
    await vi.advanceTimersByTimeAsync(1);
    world.server.accounts.usageScheduler.noteStatus(`busy_${sessions}`, 'idle');
    await flush();
  };
  world.restartServer = () => {
    stopServer();
    world.server = startServer();
  };
  world.close = () => {
    stopServer();
    vi.clearAllTimers();
    vi.unstubAllGlobals();
    fs.rmSync(root, { recursive: true, force: true });
  };
  world.server = startServer();
  return world;
};
