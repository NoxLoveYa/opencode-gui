import { fetchWithOutboundProxy } from '../../../outbound-proxy.js';

import { createHash } from 'crypto';
import { z } from 'zod';

import { buildResult, reportedNumber } from '../../utils/index.js';
import type { ProviderUsage, QuotaResult } from '../../utils/contracts.js';
import { readOpenCodeCredentials } from '../../../opencode/auth.js';
import { activeCooldown, clearCooldowns, startCooldown } from '../../utils/cooldown.js';
import type { LegacyAuthFile } from '../../../opencode/auth.js';
import { CLAUDE_ACCESS_EXPIRED_ERROR, CLAUDE_HOME_UNREADABLE_ERROR, CLAUDE_SESSION_EXPIRED_ERROR, claudeAccessState, claudeAccountSource, claudeLoginExpiry, findClaudeCredential, isClaudeConnected, readClaudeCredentialContext } from './auth.js';
import type { ClaudeCredential, ClaudeCredentialContext } from './auth.js';
import { toClaudeUsage } from './transforms.js';

export const providerId = 'claude';
export const providerName = 'Claude';

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const OAUTH_BETA_HEADER = 'oauth-2025-04-20';
export const CLAUDE_COOLDOWN = { fallbackMs: 5 * 60 * 1000, maxMs: 60 * 60 * 1000 };
const RATE_LIMITED_ERROR = 'Rate limited. Retrying soon.';
const REQUEST_TIMEOUT_MS = 15_000;
const USAGE_DENIED_ERROR = 'Anthropic does not let this Claude token read usage. A token from `claude setup-token` cannot; a Claude Code sign-in (`/login`) can.';
const ACCOUNT_CHANGED_ERROR = 'Claude usage account changed. Refresh usage again.';

const PANEL_REUSE_MAX_AGE_MS = 3 * 60 * 1000;

type PendingFetch = { context: ClaudeCredentialContext; promise: Promise<QuotaResult> };
let pendingFetch: PendingFetch | null = null;

interface RememberedPayload {
  usage: ProviderUsage;
  planLabel: string | null;
  readAt: number;
  source: 'page' | 'guard';
}

const payloads = new Map<string, RememberedPayload>();

const tokenKeyOf = (accessToken: string) => createHash('sha256').update(accessToken).digest('hex');

const cooldownRemaining = (accessToken: string, at: number) => {
  const cooldown = activeCooldown(providerId, accessToken, at);
  return cooldown ? cooldown.until - at : 0;
};

const MAX_REMEMBERED_PAYLOADS = 16;

const rememberPayload = (accessToken: string, usage: ProviderUsage, planLabel: string | null, readAt: number, source: RememberedPayload['source']) => {
  const key = tokenKeyOf(accessToken);
  payloads.delete(key);
  payloads.set(key, { usage, planLabel, readAt, source });
  for (const oldest of payloads.keys()) {
    if (payloads.size <= MAX_REMEMBERED_PAYLOADS) break;
    payloads.delete(oldest);
  }
};

const freshPayload = (accessToken: string, maxAgeMs: number, at: number, source?: RememberedPayload['source']) => {
  const entry = payloads.get(tokenKeyOf(accessToken));
  return entry && at - entry.readAt < maxAgeMs && (source === undefined || entry.source === source) ? entry : null;
};

const accountOf = (credential: ClaudeCredential) => ({ accountLabel: credential.accountLabel ?? null, ...claudeAccountSource(credential) });

const resultFromPayload = (entry: RememberedPayload, credential: ClaudeCredential) => ({
  ...buildResult({
    providerId,
    providerName,
    ok: true,
    configured: true,
    usage: entry.usage,
    planLabel: credential.planLabel ?? entry.planLabel,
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
    usage: kept?.usage ?? null, planLabel: credential.planLabel ?? kept?.planLabel, ...accountOf(credential),
  });
  return kept ? { ...result, fetchedAt: kept.readAt } : result;
};

export const isConfigured = (auth: LegacyAuthFile) => {
  if (!isClaudeConnected(auth)) return false;
  const context = readClaudeCredentialContext();
  return Boolean(context.configDir || context.error || findClaudeCredential(auth, context));
};

const requestUsage = (
  accessToken: string,
  signal: AbortSignal,
  redirect: RequestRedirect = 'follow',
  fetchImpl: typeof fetch = fetchWithOutboundProxy,
) => fetchImpl(USAGE_URL, {
  method: 'GET',
  redirect,
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'anthropic-beta': OAUTH_BETA_HEADER
  },
  signal
});

type ClaudeUsageOutcome =
  | { kind: 'ok'; usage: ProviderUsage; requestedAt: number }
  | { kind: 'rate-limited'; retryAfterMs: number }
  | { kind: 'expired' }
  | { kind: 'denied' }
  | { kind: 'http'; status: number }
  | { kind: 'invalid' }
  | { kind: 'network'; message: string }
  | { kind: 'timeout' };

const requestClaudeUsage = async (
  accessToken: string,
  { fetchImpl = fetchWithOutboundProxy, now = Date.now }: { fetchImpl?: typeof fetch | undefined; now?: () => number } = {},
): Promise<ClaudeUsageOutcome> => {
  const requestedAt = now();
  let response: Response;
  try {
    response = await requestUsage(accessToken, AbortSignal.timeout(REQUEST_TIMEOUT_MS), 'follow', fetchImpl);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') return { kind: 'timeout' };
    return { kind: 'network', message: error instanceof Error ? error.message : 'Request failed' };
  }

  if (response.status === 429) {
    const at = now();
    const cooldown = startCooldown(providerId, accessToken, response, CLAUDE_COOLDOWN, at);
    return { kind: 'rate-limited', retryAfterMs: Math.max(0, cooldown.until - at) };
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
  const { windows, models } = toClaudeUsage(payload);
  return { kind: 'ok', usage: Object.keys(models).length > 0 ? { windows, models } : { windows }, requestedAt };
};

const legacyAccountWindow = z.looseObject({ utilization: reportedNumber });
const accountAmount = z.looseObject({ amount_minor: reportedNumber.nullish() }).nullish();
const accountQuotaPayload = z.looseObject({
  limits: z.array(z.looseObject({ kind: z.string(), percent: z.unknown() }).refine(({ kind, percent }) =>
    !['session', 'weekly_all', 'weekly_scoped'].includes(kind) || reportedNumber.safeParse(percent).success)).nullish(),
  five_hour: legacyAccountWindow.nullish(),
  seven_day: legacyAccountWindow.nullish(),
  spend: z.looseObject({ enabled: z.boolean(), percent: reportedNumber.nullish(), used: accountAmount, limit: accountAmount }).nullish(),
}).refine((payload) => 'limits' in payload || 'five_hour' in payload || 'seven_day' in payload || 'spend' in payload);

export const readClaudeAccountUsage = async ({ accessToken }: { accessToken: string }, deadline: AbortSignal) => {
  const cooldown = activeCooldown(providerId, accessToken);
  if (cooldown) return { status: 'cooldown', ...cooldown } as const;
  const response = await requestUsage(accessToken, AbortSignal.any([deadline, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]), 'error');
  if (response.status === 401) return { status: 'expired' } as const;
  if (response.status === 403) return { status: 'unsupported' } as const;
  if (response.status === 429) return { status: 'cooldown', ...startCooldown(providerId, accessToken, response, CLAUDE_COOLDOWN) } as const;
  if (!response.ok) return { status: 'transient' } as const;
  const payload = accountQuotaPayload.safeParse(await response.json());
  if (!payload.success) return { status: 'transient' } as const;
  const usage = toClaudeUsage(payload.data);
  if (payload.data.spend?.enabled && !usage.windows.extra_usage) return { status: 'transient' } as const;
  return { status: 'fresh', usage, planLabel: null } as const;
};

const fetchQuotaUncoalesced = async (context: ClaudeCredentialContext, isCurrent: () => boolean) => {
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

  const recent = freshPayload(credential.accessToken, PANEL_REUSE_MAX_AGE_MS, Date.now(), 'guard');
  if (recent) return resultFromPayload(recent, credential);

  if (cooldownRemaining(credential.accessToken, Date.now()) > 0) {
    return cachedResultFor(credential) ?? failure(RATE_LIMITED_ERROR);
  }

  const outcome = await requestClaudeUsage(credential.accessToken);
  if (!isCurrent()) return failure(ACCOUNT_CHANGED_ERROR);

  switch (outcome.kind) {
    case 'ok':
      rememberPayload(credential.accessToken, outcome.usage, credential.planLabel, outcome.requestedAt, 'page');
      return {
        ...buildResult({
          providerId,
          providerName,
          ok: true,
          configured: true,
          usage: outcome.usage,
          planLabel: credential.planLabel,
          ...accountOf(credential),
        }),
        fetchedAt: outcome.requestedAt,
      };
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

export const fetchQuota = () => {
  const context = readClaudeCredentialContext();
  if (pendingFetch && sameSelection(pendingFetch.context, context)) return pendingFetch.promise;

  const selection = selectionOf(context);
  const isCurrent = () => pendingFetch === pending && sameSelection(readClaudeCredentialContext(), context);
  const pending: PendingFetch = {
    context,
    promise: fetchQuotaUncoalesced(context, isCurrent)
      .then((result): QuotaResult => {
        const current = readClaudeCredentialContext();
        if (result.error === ACCOUNT_CHANGED_ERROR || !sameSelection(current, context)) {
          return { ...failure(ACCOUNT_CHANGED_ERROR), selection: selectionOf(current) };
        }
        return { ...result, selection };
      })
      .finally(() => {
        if (pendingFetch === pending) pendingFetch = null;
      }),
  };
  pendingFetch = pending;
  return pending.promise;
};

export type ClaudeTokenUsageResult =
  | { ok: true; usage: ProviderUsage }
  | { ok: false; errorKind: 'expired' | 'network' | 'http' | 'invalid' }
  | { ok: false; errorKind: 'rate-limited'; retryAfterMs: number };

export interface ClaudeTokenUsageOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxAgeMs?: number;
}

export const fetchClaudeUsageForToken = async (
  credential: { accessToken: string; expiresAt?: number | null | undefined },
  { fetchImpl, now = Date.now, maxAgeMs = 0 }: ClaudeTokenUsageOptions = {},
): Promise<ClaudeTokenUsageResult> => {
  const { accessToken, expiresAt } = credential;
  if (expiresAt !== undefined && expiresAt !== null && Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt <= now()) {
    return { ok: false, errorKind: 'expired' };
  }
  const recent = freshPayload(accessToken, maxAgeMs, now());
  if (recent) return { ok: true, usage: recent.usage };
  const coolingDownMs = cooldownRemaining(accessToken, now());
  if (coolingDownMs > 0) return { ok: false, errorKind: 'rate-limited', retryAfterMs: coolingDownMs };
  const outcome = await requestClaudeUsage(accessToken, { fetchImpl, now });
  switch (outcome.kind) {
    case 'ok':
      rememberPayload(accessToken, outcome.usage, null, outcome.requestedAt, 'guard');
      return { ok: true, usage: outcome.usage };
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
  payloads.clear();
  clearCooldowns(providerId);
  pendingFetch = null;
};

export const resetClaudeQuotaCache = () => {
  payloads.clear();
  clearCooldowns(providerId);
  pendingFetch = null;
};
