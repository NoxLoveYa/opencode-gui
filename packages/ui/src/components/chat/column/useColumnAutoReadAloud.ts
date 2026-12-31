import React from 'react';
import type { Message, Part } from '@/lib/opencode/model';
import { useConfigStore } from '@/stores/useConfigStore';
import { usePlayMessageTTS, type PlayMessageTTSOptions } from '@/hooks/useMessageTTS';
import { useAutoReadAloud } from '@/hooks/useAutoReadAloud';
import { useWindowShown } from '@/hooks/useWindowShown';
import { findLatestCompletedReply } from '@/lib/messages/latestReply';
import { useMascotVoiceOwner } from '@/lib/mascot/voiceOwner';
import { isCurrentReading, stopActiveReading } from '@/lib/voice/activeReading';
import type { Conversation } from '@/lib/voice/conversation';

export const useColumnAutoReadAloud = ({
    conversation,
    pinned,
    currentSessionKey,
    currentSessionId,
    ready,
    sessionIsWorking,
    sessionStatusType,
    sessionMessages,
    olderCompletedReplyIds,
}: {
    conversation?: Conversation | null;
    pinned: boolean;
    currentSessionKey: string | null;
    currentSessionId: string | null;
    ready: boolean;
    sessionIsWorking: boolean;
    sessionStatusType: string | undefined;
    sessionMessages: Array<{ info: Message; parts: Part[] }>;
    olderCompletedReplyIds: Parameters<typeof useAutoReadAloud>[0]['olderCompletedReplyIds'];
}): void => {
    const latestCompletedReply = React.useMemo(
        () => findLatestCompletedReply(sessionMessages),
        [sessionMessages],
    );
    const autoReadAloudEnabled = useConfigStore((state) => state.autoReadAloudEnabled);
    const playReading = usePlayMessageTTS();
    // The reading this hook started, to tell it from one the user started under the same message.
    const automaticReading = React.useRef<symbol | null>(null);
    const playAutoReadAloud = React.useCallback((text: string, options?: PlayMessageTTSOptions) => (
        playReading(latestCompletedReply?.messageId ?? '', text, options, (token) => {
            automaticReading.current = token;
        })
    ), [latestCompletedReply?.messageId, playReading]);
    const mascotReadsReplies = useMascotVoiceOwner((state) => currentSessionId !== null && state.readsSession === currentSessionId);
    const characterShown = useMascotVoiceOwner((state) => currentSessionId !== null && state.characterSession === currentSessionId);
    const hiddenCharacter = !useWindowShown(characterShown);
    React.useEffect(() => {
        if (hiddenCharacter && automaticReading.current && isCurrentReading(automaticReading.current)) stopActiveReading();
    }, [hiddenCharacter]);
    const sessionIsActive = sessionIsWorking
        || sessionStatusType === 'busy'
        || sessionStatusType === 'retry';
    useAutoReadAloud({
        sessionKey: currentSessionKey ?? '',
        ready,
        sessionIsActive,
        reply: latestCompletedReply,
        history: sessionMessages,
        olderCompletedReplyIds,
        enabled: autoReadAloudEnabled && !pinned && !conversation && !mascotReadsReplies && !hiddenCharacter,
        play: playAutoReadAloud,
    });
};
