import React from 'react';
import type { Message, Part } from '@/lib/opencode/model';
import { useConfigStore } from '@/stores/useConfigStore';
import { useAutomaticReading } from '@/hooks/useAutomaticReading';
import { useAutoReadAloud } from '@/hooks/useAutoReadAloud';
import { useWindowShown } from '@/hooks/useWindowShown';
import { findLatestCompletedReply } from '@/lib/messages/latestReply';
import { useMascotVoiceOwner } from '@/lib/mascot/voiceOwner';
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
    const mascotReadsReplies = useMascotVoiceOwner((state) => currentSessionId !== null && state.readsSession === currentSessionId);
    const characterShown = useMascotVoiceOwner((state) => currentSessionId !== null && state.characterSession === currentSessionId);
    const hiddenCharacter = !useWindowShown(characterShown);
    const playAutoReadAloud = useAutomaticReading(latestCompletedReply?.messageId, hiddenCharacter);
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
