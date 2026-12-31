import React from 'react';

import { usePlayMessageTTS, type PlayMessageTTSOptions } from '@/hooks/useMessageTTS';
import { isCurrentReading, stopActiveReading } from '@/lib/voice/activeReading';

export const useAutomaticReading = (messageId: string | undefined, hidden: boolean) => {
    const playReading = usePlayMessageTTS();
    const started = React.useRef<symbol | null>(null);
    React.useEffect(() => {
        if (hidden && started.current && isCurrentReading(started.current)) stopActiveReading();
    }, [hidden]);
    return React.useCallback((text: string, options?: PlayMessageTTSOptions) => (
        playReading(messageId ?? '', text, options, (token) => {
            started.current = token;
        })
    ), [messageId, playReading]);
};
