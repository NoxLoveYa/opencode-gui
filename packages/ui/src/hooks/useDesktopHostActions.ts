import React from 'react';
import { toast } from '@/components/ui';
import type { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { confirmUnidentifiedLink } from '@/lib/connectLinkHeadersConfirm';
import { isDesktopShell } from '@/lib/desktop';
import { hostActionFailureKey, runPendingDesktopHostActions } from '@/lib/desktopHostActions';
import { useI18n } from '@/lib/i18n';

export const useDesktopHostActions = (confirm: ReturnType<typeof useConfirmDialog>['confirm']) => {
  const { t } = useI18n();

  React.useEffect(() => {
    if (!isDesktopShell()) return;
    const run = () => {
      void runPendingDesktopHostActions(
        (failure) => toast.error(t(hostActionFailureKey[failure])),
        (payload) => confirmUnidentifiedLink(payload, confirm, t),
      );
    };
    window.addEventListener('openchamber:host-actions-ready', run);
    run();
    return () => window.removeEventListener('openchamber:host-actions-ready', run);
  }, [confirm, t]);
};
