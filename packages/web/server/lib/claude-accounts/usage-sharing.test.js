import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchQuota, forgetClaudeUsage } from '../quota/providers/claude/index.js';
import { listClaudeLimitResets, resetClaudeLimitResetClaims } from '../quota/providers/claude/limit-reset-claim.js';
import { configureOpenCodeCredentials } from '../opencode/auth.js';
import { configureClaudeCredentialEnvironment } from '../quota/providers/claude/auth.js';
import { createClaudeAccountsRuntime } from './runtime.js';
import { createClaudeAccountStore } from './store.js';

// One hour of every reader of one Claude login against a stubbed Anthropic, on a fake clock.
// `SIM_REPORT=1` prints the counts, `SIM_SWEEP=1` also runs the slow sweep of rate-limit lengths.

const platform = process.platform === 'darwin' ? 'linux' : process.platform;
const START = Date.parse('2030-01-01T00:00:00Z');
const STEP_MS = 10_000;
const MINUTE = 60_000;

let root;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-usage-sharing-'));
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  configureOpenCodeCredentials(null);
  configureClaudeCredentialEnvironment(() => process.env);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});

const login = (name) => ({
  accessToken: `sk-ant-oat01-${name}-access`,
  refreshToken: `sk-ant-ort01-${name}-refresh`,
  expiresAt: START + 8 * 60 * MINUTE,
  subscriptionType: 'max',
});
const account = (name) => ({ accountUuid: `acc-${name}`, organizationUuid: `org-${name}`, emailAddress: `${name}@example.com`, organizationName: `Org ${name}` });

const windowOf = (kind, percent, hours) => ({ kind, percent, resets_at: new Date(START + hours * 60 * MINUTE).toISOString(), scope: null });

let runs = 0;

/**
 * `percent`: the live account's 5-hour usage. `limited(name, elapsedMs)`: whether Anthropic answers 429.
 * `sectionEveryMs`: how often someone opens the Work Status usage section, which reads the limit resets.
 */
const simulate = async ({ percent, limited = () => false, minutes = 60, sectionEveryMs = 0 }) => {
  forgetClaudeUsage();
  resetClaudeLimitResetClaims();
  vi.setSystemTime(START);
  const dir = path.join(root, `run-${runs += 1}`);
  const homeDir = path.join(dir, 'home');
  const dataDir = path.join(dir, 'data');
  const configDir = path.join(homeDir, '.claude');
  fs.mkdirSync(configDir, { recursive: true });
  // The login Claude Code holds, so a switch by the guard moves the panel to the next token too.
  configureClaudeCredentialEnvironment(() => ({ CLAUDE_CONFIG_DIR: configDir }));
  configureOpenCodeCredentials({ list: async () => [
    { id: 'connected', integrationID: 'claude-agent', active: true, value: { type: 'oauth', methodID: 'test', access: '', refresh: '', expires: 0 } },
  ] });
  fs.writeFileSync(path.join(configDir, '.credentials.json'), JSON.stringify({ claudeAiOauth: login('a') }));
  fs.writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({ oauthAccount: account('a') }));

  const counts = { requests: 0, usage: 0, resetsList: 0, rateLimited: 0, liveRateLimited: 0, unprotected: 0, switches: 0, guardFailures: 0 };
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const name = /-oat01-(\w+)-access/.exec(new Headers(init.headers).get('authorization'))[1];
    counts.requests += 1;
    counts[String(url).includes('cedar_ember') ? 'resetsList' : 'usage'] += 1;
    if (limited(name, Date.now() - START)) {
      counts.rateLimited += 1;
      if (name === 'a') counts.liveRateLimited += 1;
      return new Response('{}', { status: 429, headers: { 'retry-after': '0' } });
    }
    return new Response(JSON.stringify({ limits: [windowOf('session', name === 'a' ? percent : 10, 5), windowOf('weekly_all', 10, 48)] }));
  }));

  const rows = ['a', 'b', 'c'].map((name, index) => ({ id: `crd_${name}`, label: name, active: index === 0 }));
  let guardTimer = null;
  const runtime = createClaudeAccountsRuntime({
    dataDir,
    homeDir,
    platform,
    isManagedOpenCode: () => true,
    getLaunchEnv: () => ({}),
    getOpenCodeClient: () => ({
      credential: {
        list: async () => rows.map((row) => ({ ...row, integrationID: 'claude-agent', value: { type: 'external' } })),
        activate: async ({ credentialID }) => { for (const row of rows) row.active = row.id === credentialID; },
      },
    }),
    getDefaultDirectory: () => '/work',
    isEnterpriseMode: () => false,
    logger: { info: () => {}, warn: (message) => { if (message.includes('could not read the live account')) counts.guardFailures += 1; } },
    readSettings: async () => ({ claudeUsageGuardEnabled: true, claudeUsageGuardFiveHour: 90, claudeUsageGuardWeekly: 80 }),
    broadcastUiEvent: ({ properties }) => {
      if (properties.kind === 'unprotected') counts.unprotected += 1;
      if (properties.kind === 'switched') counts.switches += 1;
    },
    timers: {
      setTimer: (callback, ms) => {
        guardTimer = { callback, at: Date.now() + ms };
        return guardTimer;
      },
      clearTimer: () => { guardTimer = null; },
    },
  });
  const store = createClaudeAccountStore({ dataDir, platform });
  for (const name of ['a', 'b', 'c']) store.saveAccount(`crd_${name}`, { claudeAiOauth: login(name), oauthAccount: account(name) });

  // The scheduler arms its next timer when a round ends, which is how the test knows it did.
  const roundEnded = async () => {
    const deadline = performance.now() + 10_000;
    while (!guardTimer) {
      if (performance.now() > deadline) throw new Error('the usage guard round did not end');
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const busy = () => runtime.usageScheduler.noteStatus('ses_1', 'busy');

  for (let elapsed = 0; elapsed < minutes * MINUTE; elapsed += STEP_MS) {
    vi.setSystemTime(START + elapsed);
    const work = [];
    // The first `busy` starts the guard's first round; later ones only keep the session alive.
    if (elapsed % MINUTE === 0) {
      busy();
      if (elapsed === 0) work.push(roundEnded());
    }
    if (guardTimer && guardTimer.at <= Date.now()) {
      const { callback } = guardTimer;
      guardTimer = null;
      callback();
      work.push(roundEnded());
    }
    // Two windows poll the panel every 3 minutes, and an agent's quota watch reads every minute.
    if (elapsed % (3 * MINUTE) === 0) work.push(fetchQuota());
    if (elapsed % (3 * MINUTE) === 90_000) work.push(fetchQuota());
    if (elapsed % MINUTE === 30_000) work.push(fetchQuota());
    if (sectionEveryMs && elapsed % sectionEveryMs === 0) work.push(listClaudeLimitResets().catch(() => null));
    await Promise.all(work);
  }
  runtime.stopUsageGuard();
  return counts;
};

const report = (name, counts) => {
  if (process.env.SIM_REPORT) process.stdout.write(`${name}: ${JSON.stringify(counts)}\n`);
};

/** Every token answers 429 from minute 5 for ten minutes. */
const tenMinuteLimit = (_name, elapsed) => elapsed >= 5 * MINUTE && elapsed < 15 * MINUTE;

describe('one hour of every reader of one Claude login', () => {
  it('far below the threshold, sends one request per reading however many read', async () => {
    const counts = await simulate({ percent: 10 });
    report('far', counts);

    expect(counts.usage).toBeLessThanOrEqual(30);
    expect(counts).toMatchObject({ unprotected: 0, switches: 0 });
  });

  it('near the threshold, asks about once a minute', async () => {
    const counts = await simulate({ percent: 87 });
    report('near', counts);

    expect(counts.usage).toBeLessThanOrEqual(61);
    expect(counts).toMatchObject({ unprotected: 0, switches: 0 });
  });

  it('pauses every reader while Anthropic rate limits, and recovers', async () => {
    const counts = await simulate({ percent: 10, limited: tenMinuteLimit });
    report('429 far', counts);

    // Refused at minutes 0, 1, 3 and 7 of the limit, then not asked again until minute 15,
    // except for the guard's one check before it warns or switches.
    expect(counts.liveRateLimited).toBe(5);
    expect(counts.guardFailures).toBeLessThanOrEqual(4);
    expect(counts.unprotected).toBeLessThanOrEqual(1);
    // The fail-safe still moves off a login it has not been able to read, once.
    expect(counts.switches).toBeLessThanOrEqual(1);
  });

  it('pauses the same way near the threshold', async () => {
    const counts = await simulate({ percent: 87, limited: tenMinuteLimit });
    report('429 near', counts);

    expect(counts.liveRateLimited).toBe(5);
    expect(counts.unprotected).toBeLessThanOrEqual(1);
    expect(counts.switches).toBeLessThanOrEqual(1);
  });

  it('reads the limit resets list four times an hour, however often the section opens', async () => {
    const counts = await simulate({ percent: 10, sectionEveryMs: 2 * MINUTE });
    report('section', counts);

    expect(counts.resetsList).toBe(4);
  });
});

describe.runIf(process.env.SIM_SWEEP)('sweep of rate-limit lengths', () => {
  it('counts the unprotected announcements and switches each one causes', async () => {
    const rows = [];
    for (const scope of ['all', 'live']) {
      for (const percent of [10, 87]) {
        for (let length = 1; length <= 20; length += 1) {
          const total = { unprotected: 0, switches: 0, requests: 0, runs: 0 };
          // Four starting points, since the answer depends on where in the reading cycle the limit begins.
          for (const startSeconds of [300, 340, 370, 420]) {
            const from = startSeconds * 1000;
            const counts = await simulate({
              percent,
              minutes: 45,
              limited: (name, elapsed) => (scope === 'all' || name === 'a') && elapsed >= from && elapsed < from + length * MINUTE,
            });
            total.unprotected += counts.unprotected;
            total.switches += counts.switches;
            total.requests += counts.requests;
            total.runs += 1;
          }
          rows.push(`SWEEP ${scope} percent=${percent} minutes=${length} unprotected=${total.unprotected} switches=${total.switches} requests=${total.requests}`);
        }
      }
    }
    process.stdout.write(`${rows.join('\n')}\n`);
  }, 540_000);
});
