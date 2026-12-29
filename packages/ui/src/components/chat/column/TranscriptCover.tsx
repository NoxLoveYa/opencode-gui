import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';

export const TranscriptCover: React.FC<{
    state: 'open' | 'closed' | 'notice' | undefined;
    onClose: () => void;
    children: React.ReactNode;
}> = ({ state, onClose, children }) => {
    const { t } = useI18n();
    return (
        <div data-transcript-cover={state ?? ''} inert={state === 'closed'} className="contents">
            {children}
            {state === 'open' ? (
                <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    data-transcript-close=""
                    onClick={onClose}
                    className="transcript-cover__close absolute inset-x-0 top-3 z-20 mx-auto w-fit"
                >
                    <Icon name="arrow-down" className="size-3.5" />
                    {t('mascot.action.closeTranscript')}
                </Button>
            ) : null}
        </div>
    );
};
