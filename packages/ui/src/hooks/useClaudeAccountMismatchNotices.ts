import React from 'react';

import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { subscribeOpenchamberEvents } from '@/lib/openchamberEvents';

const TOAST_ID = 'claude-account-mismatch';

export const useClaudeAccountMismatchNotices = (): void => {
  const { t } = useI18n();

  React.useEffect(() => subscribeOpenchamberEvents((event) => {
    if (event.type !== 'claude-account-mismatch') return;
    const message = event.liveAccount === null
      ? t('settings.providers.claude.mismatch.toast.unsaved', { account: event.selectedAccount })
      : t('settings.providers.claude.mismatch.toast.other', { account: event.selectedAccount, live: event.liveAccount });
    toast.warning(message, { id: TOAST_ID, duration: 20_000 });
  }), [t]);
};
