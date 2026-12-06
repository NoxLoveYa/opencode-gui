import { fetchWithOutboundProxy } from '../../../outbound-proxy.js';

import { createHash } from 'crypto';

import { buildResult } from '../../utils/index.js';
import type { ProviderUsage, QuotaResult } from '../../utils/contracts.js';
import { readOpenCodeCredentials } from '../../../opencode/auth.js';
import type { LegacyAuthFile } from '../../../opencode/auth.js';
import { findClaudeCredential, isClaudeConnected, readClaudeCredentialContext } from './auth.js';
import type { ClaudeCredentialContext } from './auth.js';
import { toClaudeUsage } from './transforms.js';

export const providerId = 'claude';
export const providerName = 'Claude';

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const OAUTH_BETA_HEADER = 'oauth-2025-04-20';
const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_COOLDOWN_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;
const SESSION_EXPIRED_ERROR = 'Claude session expired. Open Claude Code to sign in again.';
const USAGE_DENIED_ERROR = 'Anthropic does not let this Claude token read usage. A token from `claude setup-token` cannot; a Claude Code sign-in (`/login`) can.';
const ACCOUNT_CHANGED_ERROR = 'Claude usage account changed. Refresh usage again.';

const PANEL_REUSE_MAX_AGE_MS = 3 * 60 * 1000;

type PendingFetch = { context: ClaudeCredentialContext; promise: Promise<QuotaResult> };
let pendingFetch: PendingFetch | null = null;

const cooldowns = new Map<string, number>();

interface RememberedPayload {
  usage: ProviderUsage;
  planLabel: string | null;
  readAt: number;
  source: 'page' | 'guard';
}

const payloads = new Map<string, RememberedPayload>();

const tokenKeyOf = (accessToken: string) => createHash('sha256').update(accessToken).digest('hex');

const cooldownRemaining = (accessToken: string, at: number) => Math.max(0, (cooldowns.get(tokenKeyOf(accessToken)) ?? 0) - at);

const startCooldown = (accessToken: string, at: number, durationMs: number) => {
  for (const [key, until] of cooldowns) {
    if (until <= at) cooldowns.delete(key);
  }
  cooldowns.set(tokenKeyOf(accessToken), at + durationMs);
};

const rememberPayload = (accessToken: string, usage: ProviderUsage, planLabel: string | null, readAt: number, at: number, source: RememberedPayload['source']) => {
  for (const [key, entry] of payloads) {
    if (at - entry.readAt > MAX_COOLDOWN_MS) payloads.delete(key);
  }
  payloads.set(tokenKeyOf(accessToken), { usage, planLabel, readAt, source });
};

const freshPayload = (accessToken: string, maxAgeMs: number, at: number, source?: RememberedPayload['source']) => {
  const entry = payloads.get(tokenKeyOf(accessToken));
  return entry && at - entry.readAt < maxAgeMs && (source === undefined || entry.source === source) ? entry : null;
};

const cooldownFromHeader = (response: Response, now: () => number = Date.now) => {
  const raw = response.headers.get('retry-after');
  const retryAfter = raw ? Number(raw) : Number.NaN;
  if (Number.isFinite(retryAfter) && retryAfter >= 0) {
    return Math.min(retryAfter * 1000, MAX_COOLDOWN_MS);
  }
  const retryAt = raw ? Date.parse(raw) : Number.NaN;
  if (Number.isFinite(retryAt) && retryAt > now()) {
    return Math.min(retryAt - now(), MAX_COOLDOWN_MS);
  }
  return DEFAULT_COOLDOWN_MS;
};

const resultFromPayload = (entry: RememberedPayload, planLabel: string | null) => buildResult({
  providerId,
  providerName,
  ok: true,
  configured: true,
  usage: entry.usage,
  planLabel: planLabel ?? entry.planLabel
});

const cachedResultFor = (accessToken: string, planLabel: string | null) => {
  const entry = payloads.get(tokenKeyOf(accessToken));
  return entry ? resultFromPayload(entry, planLabel) : null;
};

const failure = (error: string, { configured = true } = {}) =>
  buildResult({ providerId, providerName, ok: false, configured, error });

export const isConfigured = (auth: LegacyAuthFile) => {
  if (!isClaudeConnected(auth)) return false;
  const context = readClaudeCredentialContext();
  return Boolean(context.configDir || context.error || findClaudeCredential(auth, context));
};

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
    response = await fetchImpl(USAGE_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, 'anthropic-beta': OAUTH_BETA_HEADER },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') return { kind: 'timeout' };
    return { kind: 'network', message: error instanceof Error ? error.message : 'Request failed' };
  }

  if (response.status === 429) {
    const retryAfterMs = cooldownFromHeader(response, now);
    startCooldown(accessToken, now(), retryAfterMs);
    return { kind: 'rate-limited', retryAfterMs };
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
    if (context.configDir) return failure('Claude usage is unavailable for CLAUDE_CONFIG_DIR. Sign in to Claude Code using that directory.');
    return failure('Not configured', { configured: false });
  }
  if (!isCurrent()) return failure(ACCOUNT_CHANGED_ERROR);

  const expiresAt = credential.expiresAt;
  if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt <= Date.now()) {
    return failure(SESSION_EXPIRED_ERROR);
  }

  const recent = freshPayload(credential.accessToken, PANEL_REUSE_MAX_AGE_MS, Date.now(), 'guard');
  if (recent) return resultFromPayload(recent, credential.planLabel);

  if (cooldownRemaining(credential.accessToken, Date.now()) > 0) {
    return cachedResultFor(credential.accessToken, credential.planLabel)
      ?? failure('Rate limited. Retrying soon.');
  }

  const outcome = await requestClaudeUsage(credential.accessToken);
  if (!isCurrent()) return failure(ACCOUNT_CHANGED_ERROR);

  switch (outcome.kind) {
    case 'ok':
      rememberPayload(credential.accessToken, outcome.usage, credential.planLabel, outcome.requestedAt, Date.now(), 'page');
      return buildResult({
        providerId,
        providerName,
        ok: true,
        configured: true,
        usage: outcome.usage,
        planLabel: credential.planLabel
      });
    case 'rate-limited':
      return cachedResultFor(credential.accessToken, credential.planLabel)
        ?? failure('Rate limited. Retrying soon.');
    case 'expired':
      return failure(SESSION_EXPIRED_ERROR);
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
      rememberPayload(accessToken, outcome.usage, null, outcome.requestedAt, now(), 'guard');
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

export const resetClaudeQuotaCache = () => {
  payloads.clear();
  cooldowns.clear();
  pendingFetch = null;
};
