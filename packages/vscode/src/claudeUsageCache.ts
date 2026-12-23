import type { UsageLimitReset } from '../../web/server/lib/quota/utils/contracts.js';
import { clearCooldowns } from '../../web/server/lib/quota/utils/cooldown.js';
import type { ProviderUsage } from './quotaProviders';

let usageRead: { account: string; usage: ProviderUsage; fetchedAt: number } | null = null;
const resetLists = new Map<string, { limitResets: UsageLimitReset[]; readAt: number }>();

export const rememberClaudeUsage = (account: string, usage: ProviderUsage, fetchedAt: number) => {
  usageRead = { account, usage, fetchedAt };
};

export const cachedClaudeUsage = (account: string) =>
  usageRead?.account === account ? { usage: usageRead.usage, fetchedAt: usageRead.fetchedAt } : null;

export const claudeWindowFullSince = (account: string, since: number) => {
  const read = cachedClaudeUsage(account);
  if (!read || read.fetchedAt <= since) return false;
  const groups = [read.usage.windows, ...Object.values(read.usage.models ?? {}).map((model) => model.windows)];
  return groups.some((group) => Object.values(group).some((window) => (window.usedPercent ?? 0) >= 100));
};

export const rememberClaudeResetList = (account: string, limitResets: UsageLimitReset[], readAt: number) => {
  resetLists.set(account, { limitResets, readAt });
};

export const cachedClaudeResetList = (account: string) => {
  const list = resetLists.get(account);
  if (!list) return null;
  const now = Date.now();
  return { limitResets: list.limitResets.filter(({ expiresAt }) => expiresAt === null || expiresAt > now), readAt: list.readAt };
};

export const forgetClaudeUsage = () => {
  usageRead = null;
  resetLists.clear();
  clearCooldowns('claude');
};
