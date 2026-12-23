import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const credential = vi.fn();
const context = vi.fn();
const connected = vi.fn();

vi.mock('../../../opencode/auth.js', () => ({ readOpenCodeCredentials: async () => ({}) }));
vi.mock('./auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  findClaudeCredential: () => credential(),
  isClaudeConnected: () => connected(),
  readClaudeCredentialContext: () => context(),
}));

import { setOutboundProxyUrl } from '../../../outbound-proxy.js';
import { startCooldown } from '../../utils/cooldown.js';
import { CLAUDE_COOLDOWN } from './usage-pacing.js';
import { fetchClaudeUsageForToken, fetchQuota, forgetClaudeUsage, isConfigured } from './index.js';

const CREDENTIAL = {
  accessToken: 'access-a',
  refreshToken: 'refresh-a',
  expiresAt: Date.now() + 3_600_000,
  planLabel: 'max',
  source: 'keychain',
};

const PAYLOAD = {
  limits: [
    { kind: 'session', percent: 5, resets_at: '2026-08-14T19:10:00Z', scope: null },
    { kind: 'weekly_all', percent: 4, resets_at: '2026-08-20T15:00:00Z', scope: null },
  ],
};

const jsonResponse = (body) => ({
  ok: true,
  status: 200,
  headers: new Headers(),
  json: async () => body,
});

const realTimeout = AbortSignal.timeout.bind(AbortSignal);

// A request Anthropic never answers: it settles only when its signal aborts.
const hangingFetch = () => vi.fn((_url, init) => new Promise((_resolve, reject) => {
  init.signal.addEventListener('abort', () => reject(init.signal.reason));
}));

const errorResponse = (status, headers = {}) => ({
  ok: false,
  status,
  headers: new Headers(headers),
  json: async () => ({}),
});

beforeEach(() => {
  forgetClaudeUsage();
  credential.mockReturnValue(CREDENTIAL);
  context.mockReturnValue({ configDir: null, error: null });
  connected.mockReturnValue(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Moves the clock only: the panel polls every 3 minutes and reuses a payload under 2.5 minutes old. */
const clock = () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  return { advance: (ms) => vi.setSystemTime(Date.now() + ms) };
};
const PANEL_INTERVAL_MS = 3 * 60_000;
const REUSE_MS = 150_000;

describe('Claude quota provider', () => {
  it('reports not configured when no credential source has a token', async () => {
    credential.mockReturnValue(null);

    expect(isConfigured({})).toBe(false);
    const result = await fetchQuota();
    expect(result.configured).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.usage).toBeNull();
  });

  it('stays hidden while no Claude provider is connected, whatever the Claude home says', async () => {
    connected.mockReturnValue(false);
    credential.mockClear();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const selection of [
      { configDir: null, error: null },
      { configDir: '/selected', error: null },
      { configDir: null, error: 'Cannot read Claude usage environment settings.' },
    ]) {
      context.mockReturnValue(selection);
      expect(isConfigured({})).toBe(false);
      expect(await fetchQuota()).toMatchObject({ ok: false, configured: false, usage: null });
    }
    expect(credential).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns windows and the plan label from the credential', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(PAYLOAD)));

    const result = await fetchQuota();

    expect(result.ok).toBe(true);
    expect(result.planLabel).toBe('max');
    expect(result.usage.windows['5h'].usedPercent).toBe(5);
    expect(result.accountSource).toBe('claude-code');
    expect(result.accountLabel).toBeUndefined();
  });

  it('keeps a selected but unavailable home visible without showing another account', async () => {
    context.mockReturnValue({ configDir: '/selected', error: null });
    credential.mockReturnValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(isConfigured({})).toBe(true);
    const result = await fetchQuota();
    expect(result).toMatchObject({ ok: false, configured: true, usage: null });
    expect(result.error).toContain('CLAUDE_CONFIG_DIR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports unreadable Settings without using credentials or hiding Claude', async () => {
    context.mockReturnValue({ configDir: null, error: 'Cannot read Claude usage environment settings.' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(isConfigured({})).toBe(true);
    expect(await fetchQuota()).toMatchObject({ ok: false, configured: true, usage: null, error: 'Cannot read Claude usage environment settings.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not join or cache an old home request after selection changes', async () => {
    let releaseOld;
    const fetchMock = vi.fn().mockReturnValueOnce(new Promise(resolve => { releaseOld = resolve; }))
      .mockResolvedValueOnce(jsonResponse({ limits: [{ kind: 'session', percent: 70 }] }))
      .mockResolvedValueOnce(errorResponse(429));
    vi.stubGlobal('fetch', fetchMock);
    const oldRequest = fetchQuota();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    context.mockReturnValue({ configDir: '/selected', error: null });
    credential.mockReturnValue({ ...CREDENTIAL, accessToken: 'access-b' });
    const newRequest = fetchQuota();
    releaseOld(jsonResponse(PAYLOAD));
    const [oldResult, newResult] = await Promise.all([oldRequest, newRequest]);
    expect(newResult.usage.windows['5h'].usedPercent).toBe(70);
    expect(oldResult.ok).toBe(false);
    expect((await fetchQuota()).usage.windows['5h'].usedPercent).toBe(70);
  });

  it('drops a pending read when the home changes even if nothing starts a replacement read', async () => {
    let release;
    const fetchMock = vi.fn().mockReturnValueOnce(new Promise(resolve => { release = resolve; }))
      .mockResolvedValueOnce(errorResponse(429));
    vi.stubGlobal('fetch', fetchMock);
    const before = await (async () => {
      const pending = fetchQuota();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      context.mockReturnValue({ configDir: '/unavailable', error: null });
      release(jsonResponse({ limits: [{ kind: 'session', percent: 71 }] }));
      return pending;
    })();
    expect(before).toMatchObject({ ok: false, usage: null });
    context.mockReturnValue({ configDir: null, error: null });
    // Nothing from the abandoned read was cached for a later rate-limited answer.
    expect(await fetchQuota()).toMatchObject({ ok: false, usage: null });
  });

  it('answers a failed old-home read with the account change and the current revision', async () => {
    let fail;
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; })));
    const pending = fetchQuota();
    await vi.waitFor(() => expect(fail).toBeDefined());
    context.mockReturnValue({ configDir: '/b', error: null });
    credential.mockReturnValue(null);
    const current = (await fetchQuota()).selection;
    fail(new Error('socket hang up'));
    expect(await pending).toMatchObject({ ok: false, configured: true, error: 'Claude usage account changed. Refresh usage again.', selection: current });
  });

  it('tags every result with a selection revision that changes only with the home', async () => {
    credential.mockReturnValue(null);
    const first = await fetchQuota();
    const again = await fetchQuota();
    context.mockReturnValue({ configDir: '/selected', error: null });
    const other = await fetchQuota();
    expect(first.selection).toMatch(/^[0-9a-f]{16}$/);
    expect(again.selection).toBe(first.selection);
    expect(other.selection).not.toBe(first.selection);
    expect(other.selection).not.toContain('selected');
  });

  it('reads usage without the Claude Code identity and without asking for limit resets', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      ...PAYLOAD,
      cedar_ember: { eligible: true, grants: [{ resets_left: 2, ends_at: '2999-01-01T00:00:00Z', clears: ['seven_day'], paused: false }] },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchQuota();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.anthropic.com/api/oauth/usage');
    expect(new Headers(init.headers).get('user-agent')).toBeNull();
    expect(result.ok).toBe(true);
    expect(Object.keys(result.usage).sort()).not.toContain('limitResets');
  });

  it('coalesces concurrent refreshes into one Anthropic request', async () => {
    let resolveResponse;
    const fetchMock = vi.fn().mockReturnValue(new Promise((resolve) => {
      resolveResponse = resolve;
    }));
    vi.stubGlobal('fetch', fetchMock);

    const first = fetchQuota();
    const second = fetchQuota();
    resolveResponse(jsonResponse(PAYLOAD));

    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(firstResult.ok).toBe(true);
    expect(secondResult.ok).toBe(true);
  });

  it('keeps serving the last good values while Anthropic rate limits', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(PAYLOAD))
      .mockResolvedValueOnce(errorResponse(429, { 'retry-after': '120' }));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();

    await fetchQuota();
    time.advance(PANEL_INTERVAL_MS);
    const rateLimited = await fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(rateLimited.ok).toBe(true);
    expect(rateLimited.usage.windows['5h'].usedPercent).toBe(5);
  });

  it('does not call Anthropic again while the rate-limit cooldown is active', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(PAYLOAD))
      .mockResolvedValue(errorResponse(429));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();

    await fetchQuota();
    time.advance(PANEL_INTERVAL_MS);
    await fetchQuota();
    time.advance(59_999);
    const cooling = await fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cooling.ok).toBe(true);
  });

  it('pauses a login answered Retry-After: 0 for a minute, then asks again', async () => {
    const fresh = { limits: [{ kind: 'session', percent: 40, resets_at: '2026-08-14T19:10:00Z', scope: null }] };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(PAYLOAD))
      .mockResolvedValueOnce(errorResponse(429, { 'retry-after': '0' }))
      .mockResolvedValueOnce(jsonResponse(fresh));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();

    await fetchQuota();
    time.advance(PANEL_INTERVAL_MS);
    const rateLimited = await fetchQuota();
    time.advance(59_999);
    await fetchQuota();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    time.advance(1);
    const next = await fetchQuota();

    expect(rateLimited.usage.windows['5h'].usedPercent).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(next.usage.windows['5h'].usedPercent).toBe(40);
  });

  it('never shows one account cached values after the credential changes', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(PAYLOAD))
      .mockResolvedValueOnce(errorResponse(429));
    vi.stubGlobal('fetch', fetchMock);

    await fetchQuota();
    credential.mockReturnValue({ ...CREDENTIAL, accessToken: 'access-b', refreshToken: 'refresh-b', planLabel: null });
    const afterSwitch = await fetchQuota();

    expect(afterSwitch.ok).toBe(false);
    expect(afterSwitch.usage).toBeNull();
  });

  it('retries with the new credential after a rate limit even when no usage was cached', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(errorResponse(429))
      .mockResolvedValueOnce(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);

    const limited = await fetchQuota();
    expect(limited.ok).toBe(false);

    credential.mockReturnValue({ ...CREDENTIAL, accessToken: 'access-b', refreshToken: 'refresh-b' });
    const afterSwitch = await fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(afterSwitch.ok).toBe(true);
  });

  it('keeps the last numbers, with their read time, when the access token expires and the login can renew it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();
    const read = await fetchQuota();
    time.advance(1_000);
    credential.mockReturnValue({ ...CREDENTIAL, expiresAt: Date.now() - 1_000 });

    const result = await fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, configured: true, fetchedAt: read.fetchedAt, error: 'Claude access token expired. Send a Claude message to renew it.' });
    expect(result.usage.windows['5h'].usedPercent).toBe(5);
    expect(result.loginExpired).toBeUndefined();
  });

  it('dates numbers kept through a rate limit by the read they came from, also once the token expires', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(PAYLOAD)).mockResolvedValue(errorResponse(429)));
    const readAt = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(readAt);
    try {
      await fetchQuota();
      clock.mockReturnValue(readAt + 60_000);
      expect(await fetchQuota()).toMatchObject({ ok: true, fetchedAt: readAt });
      clock.mockReturnValue(readAt + 120_000);
      expect(await fetchQuota()).toMatchObject({ ok: true, fetchedAt: readAt });
      credential.mockReturnValue({ ...CREDENTIAL, expiresAt: readAt + 90_000 });
      expect(await fetchQuota()).toMatchObject({ ok: false, fetchedAt: readAt, usage: { windows: { '5h': { usedPercent: 5 } } } });
    } finally {
      clock.mockRestore();
    }
  });

  it('says a renewable expired token needs a Claude message when nothing was read yet', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    credential.mockReturnValue({ ...CREDENTIAL, expiresAt: Date.now() - 1_000 });

    const result = await fetchQuota();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, configured: true, usage: null, error: 'Claude access token expired. Send a Claude message to renew it.' });
    expect(result.loginExpired).toBeUndefined();
  });

  it('reports the login as expired when nothing can renew the token', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    credential.mockReturnValue({ ...CREDENTIAL, refreshToken: null, expiresAt: Date.now() - 1_000 });

    const result = await fetchQuota();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, configured: true, loginExpired: 'claude-code', accountSource: 'claude-code' });
    expect(result.error).toContain('Claude Code');
  });

  it('reports the login as expired when Anthropic refuses the token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(401)));

    const result = await fetchQuota();

    expect(result).toMatchObject({ ok: false, configured: true, loginExpired: 'claude-code' });
    expect(result.error).toContain('Claude Code');
  });

  it('names the OpenCode Anthropic login when that is the one refused', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(401)));
    credential.mockReturnValue({ ...CREDENTIAL, source: 'opencode-auth' });

    expect(await fetchQuota()).toMatchObject({ ok: false, configured: true, loginExpired: 'opencode' });
  });

  it('does not offer the default sign-in for a login in an explicit Claude home', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(401)));
    context.mockReturnValue({ configDir: '/work/claude-home', error: null });

    const result = await fetchQuota();

    expect(result).toMatchObject({ ok: false, configured: true });
    expect(result.loginExpired).toBeUndefined();
  });

  it('leaves an environment token refused by Anthropic a plain failure, since Providers cannot replace it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(401)));
    credential.mockReturnValue({ ...CREDENTIAL, refreshToken: null, expiresAt: null, source: 'env' });

    const result = await fetchQuota();

    expect(result).toMatchObject({ ok: false, configured: true });
    expect(result.loginExpired).toBeUndefined();
  });

  it('tells a token without usage access apart from an expired session', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(403)));

    const result = await fetchQuota();

    expect(result.ok).toBe(false);
    expect(result.configured).toBe(true);
    expect(result.error).not.toContain('expired');
    expect(result.error).toContain('claude setup-token');
  });

  it('surfaces a network failure instead of an empty successful result', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('socket hang up')));

    const result = await fetchQuota();

    expect(result.ok).toBe(false);
    expect(result.usage).toBeNull();
    expect(result.error).toBe('socket hang up');
  });

  it('gives up on a usage request Anthropic never answers, and the next refresh asks again', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(5));
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);

    try {
      const result = await fetchQuota();

      expect(timeout).toHaveBeenCalledWith(15_000);
      expect(result.ok).toBe(false);
      expect(result.configured).toBe(true);
      expect(result.error).toBe('Request timed out');

      await fetchQuota();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      timeout.mockRestore();
    }
  });
});

describe('usage of a saved login', () => {
  const saved = { accessToken: 'access-saved', expiresAt: Date.now() + 3_600_000 };

  it('reads the windows with that token and leaves the payload and cooldown of other tokens alone', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));

    const result = await fetchClaudeUsageForToken(saved, { fetchImpl: fetchMock });

    expect(result).toMatchObject({ ok: true, usage: { windows: { '5h': { usedPercent: 5 }, '7d': { usedPercent: 4 } } } });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer access-saved');

    // The live reader still has its own state: a fetch for the saved login cached nothing for it.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(429)));
    expect((await fetchQuota()).ok).toBe(false);
  });

  it('does not ask Anthropic with an expired token, and never refreshes it', async () => {
    const fetchMock = vi.fn();

    const result = await fetchClaudeUsageForToken({ ...saved, refreshToken: 'refresh-saved', expiresAt: Date.now() - 1 }, { fetchImpl: fetchMock });

    expect(result).toEqual({ ok: false, errorKind: 'expired' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives both usage requests a timeout, so a hung connection ends', async () => {
    const live = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', live);
    await fetchQuota();
    expect(live.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);

    const savedFetch = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    await fetchClaudeUsageForToken(saved, { fetchImpl: savedFetch });
    expect(savedFetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('sends the request through the outbound proxy when no fetch is given, as the panel does', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);
    // Node cannot scope a proxy to one request; the Bun branch of the real proxy fetch is the one that shows in `init.proxy`.
    Object.defineProperty(process.versions, 'bun', { value: '1.0.0', configurable: true });
    setOutboundProxyUrl('http://proxy.test:8080');
    try {
      expect((await fetchClaudeUsageForToken(saved)).ok).toBe(true);
    } finally {
      setOutboundProxyUrl(undefined);
      delete process.versions.bun;
    }

    expect(fetchMock.mock.calls[0][1].proxy).toBe('http://proxy.test:8080');
  });

  it('names a rate limit with its delay, a refused token, a server error and a network failure', async () => {
    // A token that was rate-limited cools down, so each answer is read with a token of its own.
    const answer = (name, response) => fetchClaudeUsageForToken({ ...saved, accessToken: `access-${name}` }, { fetchImpl: vi.fn().mockResolvedValue(response) });

    expect(await answer('limited', errorResponse(429, { 'retry-after': '90' }))).toEqual({ ok: false, errorKind: 'rate-limited', retryAfterMs: 90_000 });
    expect(await answer('refused', errorResponse(401))).toEqual({ ok: false, errorKind: 'expired' });
    expect(await answer('broken', errorResponse(500))).toEqual({ ok: false, errorKind: 'http' });
    expect(await fetchClaudeUsageForToken(saved, { fetchImpl: vi.fn().mockRejectedValue(new Error('x')) })).toEqual({ ok: false, errorKind: 'network' });
  });
});

describe('the payload shared by the readers of one access token', () => {
  const token = { accessToken: CREDENTIAL.accessToken, expiresAt: Date.now() + 3_600_000 };

  it('serves fetchQuota with no request while a payload the usage guard fetched is under 2.5 minutes old, and asks again once it is older', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();

    expect((await fetchClaudeUsageForToken(token, { fetchImpl: fetchMock })).ok).toBe(true);
    time.advance(REUSE_MS - 1);
    const reused = await fetchQuota();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reused.ok).toBe(true);
    expect(reused.usage.windows['5h'].usedPercent).toBe(5);

    time.advance(1);
    await fetchQuota();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('serves the panel its own payload again under 2.5 minutes, dated by the request that made it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();

    const read = await fetchQuota();
    time.advance(REUSE_MS - 1);
    expect((await fetchQuota()).fetchedAt).toBe(read.fetchedAt);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    time.advance(1);
    expect((await fetchQuota()).fetchedAt).toBe(read.fetchedAt + REUSE_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks for a person only once the payload is 30 seconds old, and never during a pause', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();

    await fetchQuota();
    time.advance(29_999);
    await fetchQuota({ refresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    time.advance(1);
    fetchMock.mockResolvedValue(errorResponse(429));
    await fetchQuota({ refresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    time.advance(59_999);
    const paused = await fetchQuota({ refresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(paused.ok).toBe(true);
  });

  it('sends one request when the usage guard and the panel read at the same time', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);

    const [guard, panel] = await Promise.all([fetchClaudeUsageForToken(token), fetchQuota()]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(guard).toMatchObject({ ok: true, readAt: panel.fetchedAt });
    expect(panel.ok).toBe(true);
  });

  it('reads again for a caller whose request a limit reset overtook, and keeps only the second answer', async () => {
    const after = { limits: [{ kind: 'session', percent: 0, resets_at: '2026-08-14T19:10:00Z', scope: null }] };
    let answer;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }))
      .mockResolvedValue(jsonResponse(after));
    vi.stubGlobal('fetch', fetchMock);

    const pending = fetchClaudeUsageForToken(token);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    forgetClaudeUsage();
    answer(jsonResponse(PAYLOAD));

    expect(await pending).toMatchObject({ ok: true, usage: { windows: { '5h': { usedPercent: 0 } } } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await fetchQuota()).usage.windows['5h'].usedPercent).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('takes the payload the usage guard fetched, so the panel sends nothing of its own while the guard reads', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ limits: [{ kind: 'session', percent: 61, resets_at: '2026-08-14T19:10:00Z', scope: null }] }));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();

    expect((await fetchClaudeUsageForToken(token, { fetchImpl: fetchMock })).ok).toBe(true);
    time.advance(60_000);
    const panel = await fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(panel.usage.windows['5h'].usedPercent).toBe(61);
    expect(panel.planLabel).toBe('max');
  });

  it('gives fetchClaudeUsageForToken a payload only for the age it asks for, and by default always asks', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    const time = clock();

    await fetchClaudeUsageForToken(token, { fetchImpl });
    await fetchClaudeUsageForToken(token, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    time.advance(100_000);
    expect((await fetchClaudeUsageForToken(token, { fetchImpl, maxAgeMs: 120_000 })).ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await fetchClaudeUsageForToken(token, { fetchImpl, maxAgeMs: 100_000 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('is written by fetchQuota too, for fetchClaudeUsageForToken to reuse', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(PAYLOAD)));
    await fetchQuota();
    const fetchImpl = vi.fn();

    const result = await fetchClaudeUsageForToken(token, { fetchImpl, maxAgeMs: PANEL_INTERVAL_MS });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, usage: { windows: { '5h': { usedPercent: 5 } } } });
  });

  it('is never shared across tokens', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(PAYLOAD))
      .mockResolvedValue(errorResponse(429));
    vi.stubGlobal('fetch', fetchMock);
    await fetchQuota();

    // The reader of another token gets nothing of the first token's numbers, not even from a cooldown fallback.
    const otherFetch = vi.fn().mockResolvedValue(errorResponse(500));
    const other = await fetchClaudeUsageForToken({ accessToken: 'access-other', expiresAt: Date.now() + 3_600_000 }, { fetchImpl: otherFetch, maxAgeMs: PANEL_INTERVAL_MS });
    expect(other).toEqual({ ok: false, errorKind: 'http' });
    expect(otherFetch).toHaveBeenCalledTimes(1);

    credential.mockReturnValue({ ...CREDENTIAL, accessToken: 'access-b', refreshToken: 'refresh-b', planLabel: null });
    const afterSwitch = await fetchQuota();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(afterSwitch.ok).toBe(false);
    expect(afterSwitch.usage).toBeNull();
  });

  it('of the live token stays after an hour, however many other accounts the usage guard reads meanwhile', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();
    const read = await fetchQuota();
    time.advance(61 * 60_000);
    await fetchClaudeUsageForToken({ accessToken: 'access-later', expiresAt: Date.now() + 3_600_000 }, { fetchImpl: vi.fn().mockResolvedValue(jsonResponse(PAYLOAD)) });
    credential.mockReturnValue({ ...CREDENTIAL, expiresAt: Date.now() - 1_000 });

    const result = await fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, fetchedAt: read.fetchedAt, error: 'Claude access token expired. Send a Claude message to renew it.' });
    expect(result.usage.windows['5h'].usedPercent).toBe(5);
  });

  it('keeps only the newest 16 tokens', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(PAYLOAD)));
    const time = clock();
    await fetchQuota();
    for (let n = 0; n < 16; n += 1) {
      time.advance(1_000);
      await fetchClaudeUsageForToken({ accessToken: `access-${n}`, expiresAt: Date.now() + 3_600_000 }, { fetchImpl: vi.fn().mockResolvedValue(jsonResponse(PAYLOAD)) });
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(429)));

    expect((await fetchQuota()).ok).toBe(false);
  });
});

describe('the rate-limit cooldown of one access token', () => {
  const token = { accessToken: CREDENTIAL.accessToken, expiresAt: Date.now() + 3_600_000 };

  it('answers a token that fetchQuota saw rate-limited without a request, with the time left', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(429, { 'retry-after': '300' })));
    await fetchQuota();
    const fetchImpl = vi.fn();

    const result = await fetchClaudeUsageForToken(token, { fetchImpl, now: () => Date.now() + 100_000 });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.errorKind).toBe('rate-limited');
    expect(result.retryAfterMs).toBeGreaterThan(190_000);
    expect(result.retryAfterMs).toBeLessThanOrEqual(200_000);
  });

  it('lets fetchQuota serve its cached payload, with no request, while fetchClaudeUsageForToken saw the token rate-limited', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(PAYLOAD))
      .mockResolvedValue(errorResponse(500));
    vi.stubGlobal('fetch', fetchMock);
    await fetchQuota();
    await fetchClaudeUsageForToken(token, { fetchImpl: vi.fn().mockResolvedValue(errorResponse(429, { 'retry-after': '120' })) });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const cached = await fetchQuota();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cached.ok).toBe(true);
    expect(cached.usage.windows['5h'].usedPercent).toBe(5);
  });

  it('is started by the 429 of fetchClaudeUsageForToken itself, and asks again once it ended', async () => {
    let at = 1_000_000;
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(errorResponse(429, { 'retry-after': '60' }))
      .mockResolvedValueOnce(jsonResponse(PAYLOAD));
    const read = () => fetchClaudeUsageForToken({ accessToken: 'access-timed', expiresAt: at + 3_600_000 }, { fetchImpl, now: () => at });

    expect(await read()).toEqual({ ok: false, errorKind: 'rate-limited', retryAfterMs: 60_000 });
    at += 20_000;
    expect(await read()).toEqual({ ok: false, errorKind: 'rate-limited', retryAfterMs: 40_000 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    at += 40_000;
    expect((await read()).ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('reads an HTTP-date Retry-After against the clock it was given', async () => {
    const at = Date.parse('2030-01-01T00:00:00Z');
    const fetchImpl = vi.fn().mockResolvedValue(errorResponse(429, { 'retry-after': 'Tue, 01 Jan 2030 00:02:00 GMT' }));

    const result = await fetchClaudeUsageForToken({ accessToken: 'access-dated', expiresAt: at + 3_600_000 }, { fetchImpl, now: () => at });

    expect(result).toEqual({ ok: false, errorKind: 'rate-limited', retryAfterMs: 120_000 });
  });

  it('belongs to the token: another token is not held back', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorResponse(429)));
    await fetchQuota();
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));

    const result = await fetchClaudeUsageForToken({ accessToken: 'access-other', expiresAt: Date.now() + 3_600_000 }, { fetchImpl });

    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('the pause after Anthropic refuses a token', () => {
  const tokenOf = (name) => ({ accessToken: `access-${name}`, expiresAt: Date.now() + 8 * 3_600_000 });
  const manualClock = () => {
    let at = Date.now();
    return { now: () => at, advance: (ms) => { at += ms; } };
  };

  it('grows 1, 2, 4, 8 and then 10 minutes for refusals in a row, and starts over after a good read', async () => {
    const time = manualClock();
    const fetchImpl = vi.fn().mockResolvedValue(errorResponse(429, { 'retry-after': '0' }));
    const read = () => fetchClaudeUsageForToken(tokenOf('row'), { fetchImpl, now: time.now });

    const minutes = [];
    for (let refusal = 0; refusal < 6; refusal += 1) {
      const { retryAfterMs } = await read();
      minutes.push(retryAfterMs / 60_000);
      time.advance(retryAfterMs);
    }
    expect(minutes).toEqual([1, 2, 4, 8, 10, 10]);

    fetchImpl.mockResolvedValueOnce(jsonResponse(PAYLOAD));
    expect((await read()).ok).toBe(true);
    expect((await read()).retryAfterMs).toBe(60_000);
  });

  it('takes a longer valid Retry-After up to an hour, and its own wait for a shorter or unreadable one', async () => {
    const waits = {};
    for (const retryAfter of ['90', '30', '86400', 'soon', '']) {
      const fetchImpl = vi.fn().mockResolvedValue(errorResponse(429, { 'retry-after': retryAfter }));
      waits[retryAfter] = (await fetchClaudeUsageForToken(tokenOf(retryAfter || 'none'), { fetchImpl, now: () => 1_000 })).retryAfterMs;
    }

    expect(waits).toEqual({ 90: 90_000, 30: 60_000, 86400: 3_600_000, soon: 60_000, '': 60_000 });
  });

  it('is lifted, with the row of refusals, by a used limit reset', async () => {
    const time = manualClock();
    const fetchImpl = vi.fn().mockResolvedValue(errorResponse(429));
    const read = () => fetchClaudeUsageForToken(tokenOf('claimed'), { fetchImpl, now: time.now });
    await read();
    time.advance(60_000);
    expect((await read()).retryAfterMs).toBe(120_000);

    forgetClaudeUsage();

    expect((await read()).retryAfterMs).toBe(60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});

describe('a read that a limit reset, a longer pause or a clock change overtakes', () => {
  const token = { accessToken: CREDENTIAL.accessToken, expiresAt: Date.now() + 3_600_000 };
  const AFTER_RESET = { limits: [{ kind: 'session', percent: 0, resets_at: '2026-08-14T19:10:00Z', scope: null }] };

  /** A request that stays unanswered until the test answers it. */
  const held = () => {
    let answer;
    const promise = new Promise((resolve) => { answer = resolve; });
    return { respond: () => promise, answer: (response) => answer(response) };
  };

  it('never lets a late answer from before a limit reset replace the newer reading', async () => {
    const before = held();
    const retry = held();
    const fetchImpl = vi.fn()
      .mockImplementationOnce(before.respond)
      .mockResolvedValueOnce(jsonResponse(AFTER_RESET))
      .mockImplementationOnce(retry.respond);
    const read = (options) => fetchClaudeUsageForToken(token, { fetchImpl, ...options });

    const overtaken = read();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    forgetClaudeUsage();
    await read();
    before.answer(jsonResponse(PAYLOAD));
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));

    expect(await read({ maxAgeMs: 60_000 })).toMatchObject({ ok: true, usage: { windows: { '5h': { usedPercent: 0 } } } });
    retry.answer(jsonResponse(AFTER_RESET));
    await overtaken;
  });

  it('ignores a 429 for a request sent before a limit reset', async () => {
    const before = held();
    const fetchImpl = vi.fn()
      .mockImplementationOnce(before.respond)
      .mockResolvedValueOnce(errorResponse(500))
      .mockResolvedValue(jsonResponse(PAYLOAD));
    const read = () => fetchClaudeUsageForToken(token, { fetchImpl });

    const overtaken = read();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    forgetClaudeUsage();
    before.answer(errorResponse(429, { 'retry-after': '600' }));

    expect(await overtaken).toEqual({ ok: false, errorKind: 'http' });
    expect(await read()).toMatchObject({ ok: true });
  });

  it('answers a panel read the reset overtook with the reading taken after it', async () => {
    const before = held();
    const fetchMock = vi.fn().mockImplementationOnce(before.respond).mockResolvedValue(jsonResponse(AFTER_RESET));
    vi.stubGlobal('fetch', fetchMock);

    const pending = fetchQuota();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    forgetClaudeUsage();
    before.answer(jsonResponse(PAYLOAD));

    expect(await pending).toMatchObject({ ok: true, usage: { windows: { '5h': { usedPercent: 0 } } } });
  });

  it('ends its own pause after a good direct check, and keeps a Retry-After that arrived while it ran', async () => {
    let longerPause = false;
    let refuse = true;
    const fetchImpl = vi.fn(async () => {
      if (refuse) return errorResponse(429);
      // The reset list of the same token is refused with a longer wait while this read runs.
      if (longerPause) startCooldown('claude', token.accessToken, errorResponse(429, { 'retry-after': '600' }), CLAUDE_COOLDOWN);
      return jsonResponse(PAYLOAD);
    });
    const read = (options) => fetchClaudeUsageForToken(token, { fetchImpl, ...options });

    await read();
    refuse = false;
    await read({ ignorePause: true });
    expect(await read()).toMatchObject({ ok: true });

    refuse = true;
    await read();
    refuse = false;
    longerPause = true;
    await read({ ignorePause: true });
    expect(await read()).toMatchObject({ ok: false, errorKind: 'rate-limited' });
  });

  it('asks again when the clock was set back, whatever time the kept reading carries', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);
    const time = clock();
    await fetchQuota();

    time.advance(-60 * 60_000);
    await fetchQuota({ refresh: true });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
