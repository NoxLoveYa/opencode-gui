import { fetchWithOutboundProxy } from '../../../outbound-proxy.js';

import { createHash } from 'crypto';
import { z } from 'zod';

import { buildResult, reportedNumber } from '../../utils/index.js';
import type { ProviderUsage, QuotaResult } from '../../utils/contracts.js';
import { readOpenCodeCredentials } from '../../../opencode/auth.js';
import { activeCooldown, clearCooldowns, endCooldown, endRefusals, startCooldown } from '../../utils/cooldown.js';
import { rememberNewest } from '../../utils/remember-newest.js';
import type { Cooldown } from '../../utils/cooldown.js';
import type { LegacyAuthFile } from '../../../opencode/auth.js';
import { CLAUDE_ACCESS_EXPIRED_ERROR, CLAUDE_HOME_UNREADABLE_ERROR, CLAUDE_SESSION_EXPIRED_ERROR, claudeAccessState, claudeAccountSource, claudeLoginExpiry, findClaudeCredential, isClaudeConnected, readClaudeCredentialContext } from './auth.js';
import type { ClaudeCredential, ClaudeCredentialContext } from './auth.js';
import { CLAUDE_COOLDOWN, MANUAL_REUSE_MAX_AGE_MS, PANEL_REUSE_MAX_AGE_MS } from './usage-pacing.js';
import { toClaudeUsage } from './transforms.js';

export const providerId = 'claude';
export const providerName = 'Claude';

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const OAUTH_BETA_HEADER = 'oauth-2025-04-20';
const RATE_LIMITED_ERROR = 'Rate limited. Retrying soon.';
const REQUEST_TIMEOUT_MS = 15_000;
const USAGE_DENIED_ERROR = 'Anthropic does not let this Claude token read usage. A token from `claude setup-token` cannot; a Claude Code sign-in (`/login`) can.';
const ACCOUNT_CHANGED_ERROR = 'Claude usage account changed. Refresh usage again.';

interface RememberedPayload {
  usage: ProviderUsage;
  readAt: number;
  complete: boolean;
}

const payloads = new Map<string, RememberedPayload>();
let epoch = 0;

export const claudeUsageEpoch = () => epoch;

const tokenKeyOf = (accessToken: string) => createHash('sha256').update(accessToken).digest('hex');

const cooldownRemaining = (accessToken: string, at: number) => {
  const cooldown = activeCooldown(providerId, accessToken, at);
  return cooldown ? cooldown.until - at : 0;
};

const freshPayload = (accessToken: string, maxAgeMs: number, at: number) => {
  const entry = payloads.get(tokenKeyOf(accessToken));
  // A reading dated after now means the clock was set back; its age is unknown.
  return entry && entry.readAt <= at && at - entry.readAt < maxAgeMs ? entry : null;
};

export const claudeWindowFullSince = (accessToken: string, since: number) => {
  const entry = payloads.get(tokenKeyOf(accessToken));
  if (!entry || entry.readAt <= since) return false;
  const windows = [entry.usage.windows, ...Object.values(entry.usage.models ?? {}).map((model) => model?.windows ?? {})];
  return windows.some((group) => Object.values(group).some((window) => (window?.usedPercent ?? 0) >= 100));
};

const accountOf = (credential: ClaudeCredential) => ({ accountLabel: credential.accountLabel ?? null, ...claudeAccountSource(credential) });

const resultFromPayload = (entry: Pick<RememberedPayload, 'usage' | 'readAt'>, credential: ClaudeCredential) => ({
  ...buildResult({
    providerId,
    providerName,
    ok: true,
    configured: true,
    usage: entry.usage,
    planLabel: credential.planLabel,
    ...accountOf(credential),
  }),
  fetchedAt: entry.readAt,
});

const cachedResultFor = (credential: ClaudeCredential) => {
  const entry = payloads.get(tokenKeyOf(credential.accessToken));
  return entry ? resultFromPayload(entry, credential) : null;
};

const failure = (error: string, { configured = true } = {}) =>
  buildResult({ providerId, providerName, ok: false, configured, error });

const loginExpired = (credential: ClaudeCredential, context: ClaudeCredentialContext) => ({ ...failure(CLAUDE_SESSION_EXPIRED_ERROR), ...claudeLoginExpiry(credential, context) });

const accessExpired = (credential: ClaudeCredential) => {
  const kept = payloads.get(tokenKeyOf(credential.accessToken));
  const result = buildResult({
    providerId, providerName, ok: false, configured: true, error: CLAUDE_ACCESS_EXPIRED_ERROR,
    usage: kept?.usage ?? null, planLabel: credential.planLabel, ...accountOf(credential),
  });
  return kept ? { ...result, fetchedAt: kept.readAt } : result;
};

export const isConfigured = (auth: LegacyAuthFile) => {
  if (!isClaudeConnected(auth)) return false;
  const context = readClaudeCredentialContext();
  return Boolean(context.configDir || context.error || findClaudeCredential(auth, context));
};

const requestUsage = (accessToken: string, fetchImpl: typeof fetch) => fetchImpl(USAGE_URL, {
  method: 'GET',
  redirect: 'error',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'anthropic-beta': OAUTH_BETA_HEADER
  },
  signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
});

const legacyAccountWindow = z.looseObject({ utilization: reportedNumber });
const accountAmount = z.looseObject({ amount_minor: reportedNumber.nullish() }).nullish();
const accountQuotaPayload = z.looseObject({
  limits: z.array(z.looseObject({ kind: z.string(), percent: z.unknown() }).refine(({ kind, percent }) =>
    !['session', 'weekly_all', 'weekly_scoped'].includes(kind) || reportedNumber.safeParse(percent).success)).nullish(),
  five_hour: legacyAccountWindow.nullish(),
  seven_day: legacyAccountWindow.nullish(),
  spend: z.looseObject({ enabled: z.boolean(), percent: reportedNumber.nullish(), used: accountAmount, limit: accountAmount }).nullish(),
}).refine((payload) => 'limits' in payload || 'five_hour' in payload || 'seven_day' in payload || 'spend' in payload);

type ClaudeUsageOutcome =
  | { kind: 'ok'; usage: ProviderUsage; requestedAt: number; complete: boolean }
  | { kind: 'rate-limited'; retryAfterMs: number; cooldown: Cooldown }
  | { kind: 'expired' }
  | { kind: 'denied' }
  | { kind: 'http'; status: number }
  | { kind: 'invalid' }
  | { kind: 'network'; message: string }
  | { kind: 'timeout' };

interface ReadOptions {
  fetchImpl?: typeof fetch | undefined;
  now?: () => number;
}

const requestClaudeUsage = async (
  accessToken: string,
  { fetchImpl = fetchWithOutboundProxy, now = Date.now }: ReadOptions,
): Promise<ClaudeUsageOutcome> => {
  const requestedAt = now();
  const startedIn = epoch;
  let response: Response;
  try {
    response = await requestUsage(accessToken, fetchImpl);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') return { kind: 'timeout' };
    return { kind: 'network', message: error instanceof Error ? error.message : 'Request failed' };
  }

  if (response.status === 429) {
    const at = now();
    const cooldown = startedIn === epoch
      ? startCooldown(providerId, accessToken, response, CLAUDE_COOLDOWN, at)
      : { until: at, retryAt: undefined };
    return { kind: 'rate-limited', retryAfterMs: Math.max(0, cooldown.until - at), cooldown };
  }
  if (response.status === 401) return { kind: 'expired' };
  if (response.status === 403) return { kind: 'denied' };
  if (!response.ok) return { kind: 'http', status: response.status };

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    return error instanceof DOMException && error.name === 'TimeoutError' ? { kind: 'timeout' } : { kind: 'invalid' };
  }
  if (startedIn === epoch) endRefusals(providerId, accessToken);
  const { windows, models } = toClaudeUsage(payload);
  const strict = accountQuotaPayload.safeParse(payload);
  return {
    kind: 'ok',
    usage: Object.keys(models).length > 0 ? { windows, models } : { windows },
    requestedAt,
    complete: strict.success && !(strict.data.spend?.enabled && !windows.extra_usage),
  };
};

type UsageRead = { keepers: Array<() => boolean>; outcome: Promise<ClaudeUsageOutcome> };
const usageReads = new Map<string, UsageRead>();

const joinUsageRead = (accessToken: string, options: ReadOptions, keep: () => boolean) => {
  const key = tokenKeyOf(accessToken);
  const running = usageReads.get(key);
  if (running) {
    running.keepers.push(keep);
    return running.outcome;
  }
  const startedIn = epoch;
  const keepers = [keep];
  const read: UsageRead = {
    keepers,
    outcome: requestClaudeUsage(accessToken, options)
      .then((outcome) => {
        if (outcome.kind === 'ok' && startedIn === epoch && keepers.some((wanted) => wanted())) {
          rememberNewest(payloads, key, { usage: outcome.usage, readAt: outcome.requestedAt, complete: outcome.complete });
        }
        return outcome;
      })
      .finally(() => {
        if (usageReads.get(key) === read) usageReads.delete(key);
      }),
  };
  usageReads.set(key, read);
  return read.outcome;
};

const readUsageShared = async (accessToken: string, options: ReadOptions = {}, keep: () => boolean = () => true) => {
  for (;;) {
    const startedIn = epoch;
    const outcome = await joinUsageRead(accessToken, options, keep);
    if (startedIn === epoch || !keep()) return outcome;
  }
};

const abandonedAt = (deadline: AbortSignal) => new Promise<never>((_resolve, reject) => {
  if (deadline.aborted) reject(deadline.reason);
  else deadline.addEventListener('abort', () => reject(deadline.reason), { once: true });
});

export const readClaudeAccountUsage = async ({ accessToken }: { accessToken: string }, deadline: AbortSignal, refresh = false) => {
  const fresh = (usage: ProviderUsage, fetchedAt: number) => ({ status: 'fresh', usage, planLabel: null, fetchedAt, shared: true } as const);
  const recent = freshPayload(accessToken, refresh ? MANUAL_REUSE_MAX_AGE_MS : PANEL_REUSE_MAX_AGE_MS, Date.now());
  if (recent?.complete) return fresh(recent.usage, recent.readAt);
  const paused = (cooldown: Cooldown) => {
    const kept = payloads.get(tokenKeyOf(accessToken));
    return { status: 'cooldown', ...cooldown, shared: true, kept: kept?.complete ? { usage: kept.usage, planLabel: null, fetchedAt: kept.readAt } : null } as const;
  };
  const cooldown = activeCooldown(providerId, accessToken);
  if (cooldown) return paused(cooldown);
  const outcome = await Promise.race([readUsageShared(accessToken, {}, () => !deadline.aborted), abandonedAt(deadline)]);
  switch (outcome.kind) {
    case 'ok':
      return outcome.complete ? fresh(outcome.usage, outcome.requestedAt) : { status: 'transient' } as const;
    case 'rate-limited':
      return paused(outcome.cooldown);
    case 'expired':
      return { status: 'expired' } as const;
    case 'denied':
      return { status: 'unsupported' } as const;
    default:
      return { status: 'transient' } as const;
  }
};

const fetchQuotaFor = async (context: ClaudeCredentialContext, isCurrent: () => boolean, refresh: boolean) => {
  let auth;
  try {
    auth = await readOpenCodeCredentials();
  } catch (error) {
    return failure(error instanceof Error ? error.message : 'Request failed');
  }
  if (!isClaudeConnected(auth)) return failure('Not configured', { configured: false });
  if (context.error) return failure(context.error);
  const credential = findClaudeCredential(auth, context);
  if (!credential) {
    if (context.configDir) return failure(CLAUDE_HOME_UNREADABLE_ERROR);
    return failure('Not configured', { configured: false });
  }
  if (!isCurrent()) return failure(ACCOUNT_CHANGED_ERROR);

  const access = claudeAccessState(credential);
  if (access === 'renewable') return accessExpired(credential);
  if (access === 'login-expired') return loginExpired(credential, context);

  const recent = freshPayload(credential.accessToken, refresh ? MANUAL_REUSE_MAX_AGE_MS : PANEL_REUSE_MAX_AGE_MS, Date.now());
  if (recent) return resultFromPayload(recent, credential);

  if (cooldownRemaining(credential.accessToken, Date.now()) > 0) {
    return cachedResultFor(credential) ?? failure(RATE_LIMITED_ERROR);
  }

  const outcome = await readUsageShared(credential.accessToken, {}, isCurrent);
  if (!isCurrent()) return failure(ACCOUNT_CHANGED_ERROR);

  switch (outcome.kind) {
    case 'ok':
      return resultFromPayload({ usage: outcome.usage, readAt: outcome.requestedAt }, credential);
    case 'rate-limited':
      return cachedResultFor(credential) ?? failure(RATE_LIMITED_ERROR);
    case 'expired':
      return loginExpired(credential, context);
    case 'denied':
      return failure(USAGE_DENIED_ERROR);
    case 'http':
      return failure(`API error: ${outcome.status}`);
    case 'invalid':
      return failure('Unexpected response from Anthropic');
    case 'timeout':
      return failure('Request timed out');
    case 'network':
      return failure(outcome.message);
  }
};

const sameSelection = (a: ClaudeCredentialContext, b: ClaudeCredentialContext) =>
  a.configDir === b.configDir && a.error === b.error;

const selectionOf = (context: ClaudeCredentialContext) =>
  createHash('sha256').update(JSON.stringify([context.configDir, context.error])).digest('hex').slice(0, 16);

export const fetchQuota = async ({ refresh = false }: { refresh?: boolean | undefined } = {}): Promise<QuotaResult> => {
  const context = readClaudeCredentialContext();
  const isCurrent = () => sameSelection(readClaudeCredentialContext(), context);
  const result = await fetchQuotaFor(context, isCurrent, refresh);
  const current = readClaudeCredentialContext();
  if (result.error === ACCOUNT_CHANGED_ERROR || !sameSelection(current, context)) {
    return { ...failure(ACCOUNT_CHANGED_ERROR), selection: selectionOf(current) };
  }
  return { ...result, selection: selectionOf(context) };
};

export type ClaudeTokenUsageResult =
  | { ok: true; usage: ProviderUsage; readAt: number }
  | { ok: false; errorKind: 'expired' | 'network' | 'http' | 'invalid' }
  | { ok: false; errorKind: 'rate-limited'; retryAfterMs: number };

export interface ClaudeTokenUsageOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxAgeMs?: number;
  ignorePause?: boolean;
}

export const fetchClaudeUsageForToken = async (
  credential: { accessToken: string; expiresAt?: number | null | undefined },
  { fetchImpl, now = Date.now, maxAgeMs = 0, ignorePause = false }: ClaudeTokenUsageOptions = {},
): Promise<ClaudeTokenUsageResult> => {
  const { accessToken, expiresAt } = credential;
  if (expiresAt !== undefined && expiresAt !== null && Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt <= now()) {
    return { ok: false, errorKind: 'expired' };
  }
  const recent = freshPayload(accessToken, maxAgeMs, now());
  if (recent) return { ok: true, usage: recent.usage, readAt: recent.readAt };
  const at = now();
  const cooldown = activeCooldown(providerId, accessToken, at);
  if (cooldown && (!ignorePause || (cooldown.askedUntil ?? at) > at)) {
    return { ok: false, errorKind: 'rate-limited', retryAfterMs: cooldown.until - at };
  }
  const outcome = await readUsageShared(accessToken, { fetchImpl, now });
  switch (outcome.kind) {
    case 'ok':
      // Another request may have got a Retry-After while this one ran.
      if (ignorePause && (activeCooldown(providerId, accessToken, now())?.askedUntil ?? 0) <= now()) endCooldown(providerId, accessToken);
      return { ok: true, usage: outcome.usage, readAt: outcome.requestedAt };
    case 'rate-limited':
      return { ok: false, errorKind: 'rate-limited', retryAfterMs: outcome.retryAfterMs };
    case 'expired':
    case 'denied':
      return { ok: false, errorKind: 'expired' };
    case 'http':
      return { ok: false, errorKind: 'http' };
    case 'invalid':
      return { ok: false, errorKind: 'invalid' };
    case 'network':
    case 'timeout':
      return { ok: false, errorKind: 'network' };
  }
};

export const forgetClaudeUsage = () => {
  epoch += 1;
  payloads.clear();
  usageReads.clear();
  clearCooldowns(providerId);
};
