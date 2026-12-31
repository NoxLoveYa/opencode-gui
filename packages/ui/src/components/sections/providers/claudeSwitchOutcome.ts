import { toast } from '@/components/ui';
import type { I18nContextValue } from '@/lib/i18n/react-context';
import { ClaudeAccountsRequestError, fetchClaudeAccounts, hasUnsavedLiveLogin, replaceLiveClaudeLogin } from './claudeAccounts';

type Translate = I18nContextValue['t'];

export const explainClaudeActivateFailure = async (t: Translate): Promise<'unsaved-login' | 'unconfirmed' | null> => {
  try {
    const state = await fetchClaudeAccounts();
    if (state.warnings.some((warning) => warning.code === 'switch-unconfirmed')) {
      toast.error(t('settings.providers.claude.warning.switchUnconfirmed'));
      return 'unconfirmed';
    }
    return hasUnsavedLiveLogin(state) ? 'unsaved-login' : null;
  } catch {
    return null;
  }
};

export const replaceUnsavedClaudeLogin = async (account: { id: string; label: string }, t: Translate): Promise<'switched' | 'still-to-activate' | 'failed'> => {
  try {
    if (!await replaceLiveClaudeLogin(account.id)) return 'still-to-activate';
    toast.success(t('settings.providers.accounts.toast.switched', { account: account.label }));
    return 'switched';
  } catch (error) {
    console.error('Failed to replace the live Claude login:', error);
    const unconfirmed = error instanceof ClaudeAccountsRequestError && error.code === 'switch-unconfirmed';
    toast.error(t(unconfirmed ? 'settings.providers.claude.warning.switchUnconfirmed' : 'settings.providers.accounts.toast.switchFailed'));
    return 'failed';
  }
};
