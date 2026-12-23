import { z } from 'zod';

import { CLAUDE_CODE_USER_AGENT, CLAUDE_LIMIT_RESETS_URL, claudeLimitResetsOf, claudeUsagePayloadOf, warnWhenClaudeRefusesClientVersion } from '../../web/server/lib/quota/providers/claude/limit-resets.js';
import { CLAUDE_ACCESS_EXPIRED_ERROR, CLAUDE_SESSION_EXPIRED_ERROR, claudeAccessState } from '../../web/server/lib/quota/providers/claude/auth.js';
import { CODEX_RESET_CREDITS_URL, codexLimitResetFieldsOf, codexLimitResetsOf } from '../../web/server/lib/quota/providers/codex-limit-resets.js';
import { readCodexCliLogin } from '../../web/server/lib/quota/providers/codex-cli.js';
import { codexAccessToken, codexCredentialEntry } from '../../web/server/lib/quota/providers/codex-credential.js';
import { asNonEmptyString } from '../../web/server/lib/quota/utils/transformers.js';
import type { UsageLimitResets } from '../../web/server/lib/quota/utils/contracts.js';
import { CLAUDE_COOLDOWN, LIMIT_RESETS_KEPT_MS, MANUAL_REUSE_MAX_AGE_MS } from '../../web/server/lib/quota/providers/claude/usage-pacing.js';
import { activeCooldown, endRefusals, startCooldown } from '../../web/server/lib/quota/utils/cooldown.js';
import { claudeAccountMarkerOf } from '../../web/server/lib/quota/utils/account-marker.js';
import { findClaudeLogin } from './claudeLogin';
import { cachedClaudeResetList, claudeWindowFullSince, isClaudeReadFresh, rememberClaudeResetList } from './claudeUsageCache';
import { readOpenCodeCredentials } from './opencodeAuth';
import { requestCodexUsage, requestUsageWithDeadline, type UsageResponse } from './usageRequest';

type CodexLogin = { accessToken: string; accountId: string | null | undefined };

const NO_CLAIM_ACCOUNT = '';

const claudeListOf = (limitResets: UsageLimitResets['limitResets']): UsageLimitResets => ({ limitResets, account: NO_CLAIM_ACCOUNT });

const claudeListReads = new Map<string, Promise<UsageLimitResets>>();

const requestClaudeLimitResets = async (accessToken: string, account: string, rateLimited: () => UsageLimitResets): Promise<UsageLimitResets> => {
  const requestedAt = Date.now();
  const response = await requestUsageWithDeadline(CLAUDE_LIMIT_RESETS_URL, {
    method: 'GET',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'anthropic-beta': 'oauth-2025-04-20',
      'User-Agent': CLAUDE_CODE_USER_AGENT,
    },
  });
  if (response.status === 429) {
    startCooldown('claude', accessToken, response, CLAUDE_COOLDOWN);
    return rateLimited();
  }
  if (!response.ok) throw new Error(`API error: ${response.status}`);
  const payload = claudeUsagePayloadOf(await response.json());
  endRefusals('claude', accessToken);
  warnWhenClaudeRefusesClientVersion(payload);
  const limitResets = claudeLimitResetsOf(payload, Date.now());
  rememberClaudeResetList(account, limitResets, requestedAt);
  return claudeListOf(limitResets);
};

const readClaudeLimitResets = async (credential: { accessToken: string; refreshToken: string | null }, refresh: boolean): Promise<UsageLimitResets> => {
  const { accessToken } = credential;
  const account = claudeAccountMarkerOf(credential);
  const kept = cachedClaudeResetList(account);
  if (kept && isClaudeReadFresh(kept.readAt, refresh ? MANUAL_REUSE_MAX_AGE_MS : LIMIT_RESETS_KEPT_MS)
    && !claudeWindowFullSince(account, kept.readAt)) return claudeListOf(kept.limitResets);
  const rateLimited = () => {
    if (!kept) throw new Error('Anthropic is rate limiting requests. Try again in a few minutes.');
    return claudeListOf(kept.limitResets);
  };
  if (activeCooldown('claude', accessToken)) return rateLimited();
  let read = claudeListReads.get(account);
  if (!read) {
    read = requestClaudeLimitResets(accessToken, account, rateLimited).finally(() => claudeListReads.delete(account));
    claudeListReads.set(account, read);
  }
  return read;
};

const codexFieldsOf = async (response: UsageResponse) => codexLimitResetFieldsOf(await response.json());

const readCodexResetCredits = async ({ accessToken, accountId }: CodexLogin) => {
  const headers = new Headers({ Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' });
  if (accountId) headers.set('ChatGPT-Account-Id', accountId);
  const response = await requestUsageWithDeadline(CODEX_RESET_CREDITS_URL, { method: 'GET', redirect: 'error', headers });
  return response.ok ? codexFieldsOf(response) : null;
};

const accessEnforcementRefusalSchema = z.object({ error: z.object({ type: z.literal('rejected_by_access_enforcement') }) });

const isAccessEnforcementRefusal = async (response: UsageResponse) => response.status === 401
  && accessEnforcementRefusalSchema.safeParse(await response.json().catch(() => null)).success;

const readCodexLimitResets = async (stored: CodexLogin): Promise<UsageLimitResets> => {
  let login: CodexLogin = stored;
  let response = await requestCodexUsage(login.accessToken, login.accountId);
  const cliLogin = await isAccessEnforcementRefusal(response) ? readCodexCliLogin() : null;
  if (cliLogin) {
    login = cliLogin;
    response = await requestCodexUsage(login.accessToken, login.accountId);
  }
  if (!response.ok) throw new Error(`API error: ${response.status}`);
  const usage = await codexFieldsOf(response);
  return { limitResets: await codexLimitResetsOf(usage, () => readCodexResetCredits(login)), account: NO_CLAIM_ACCOUNT };
};

export const fetchQuotaLimitResets = async (providerId: string, { refresh = false }: { refresh?: boolean } = {}): Promise<UsageLimitResets> => {
  const auth = await readOpenCodeCredentials();
  if (providerId === 'claude') {
    const { credential } = findClaudeLogin(auth);
    if (!credential) throw new Error('Not configured');
    const access = claudeAccessState(credential);
    if (access !== 'valid') throw new Error(access === 'renewable' ? CLAUDE_ACCESS_EXPIRED_ERROR : CLAUDE_SESSION_EXPIRED_ERROR);
    return readClaudeLimitResets(credential, refresh);
  }
  if (providerId === 'codex') {
    const entry = codexCredentialEntry(auth);
    const accessToken = codexAccessToken(entry);
    if (!accessToken) throw new Error('Not configured');
    return readCodexLimitResets({ accessToken, accountId: asNonEmptyString(entry?.accountId) });
  }
  throw new Error('Unsupported quota provider');
};
