import React from 'react';

import { useMarkdownRendererToolPopup } from '@/hooks/useMarkdownRendererToolPopup';
import { useOnDemandComponent } from '@/hooks/useOnDemandComponent';

const loadDialog = () => import('@/components/chat/message/ToolOutputDialog').then((module) => module.default);

export const useStagePopup = () => {
    const { popup, onShowPopup, onPopupOpenChange, discardPopup } = useMarkdownRendererToolPopup(true);
    const ToolOutputDialog = useOnDemandComponent(popup !== null, loadDialog, discardPopup);
    return {
        onShowPopup,
        dialog: ToolOutputDialog && popup
            ? <ToolOutputDialog popup={popup} onOpenChange={onPopupOpenChange} isMobile={false} />
            : null,
    };
};
