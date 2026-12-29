import React from 'react';
import type { MascotId } from '@openchamber/mascots';

import { useChatSurfaceMode } from '@/components/chat/useChatSurfaceMode';
import { replyUiBlockProgram, mayHoldUiBlock } from '@/components/chat/uiBlocks/taggedBlocks';
import { useLeadReplyBlocks } from '@/components/chat/uiBlocks/useLeadReplyBlocks';
import { useOnDemandValue } from '@/hooks/useOnDemandComponent';
import { useVoiceSeat } from '@/hooks/useVoiceSeat';
import { reportReadingFailed, usePlayMessageTTS } from '@/hooks/useMessageTTS';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { isLeadProjection } from '@/lib/leadConversation';
import { mascotLines } from '@/lib/mascot/lines';
import { mascotModesAvailable } from '@/lib/mascot/presence';
import { createReadingVoice, readingAudio } from '@/lib/mascot/readingVoice';
import { resolveMascot } from '@/lib/mascot/resolveMascot';
import type { UiBlockReader } from '@/lib/mascot/scene';
import { createSceneDirector, EMPTY_SCENE } from '@/lib/mascot/sceneDirector';
import { createSpeechPlayer, type SpeechPlayer, type SpeechSnapshot } from '@/lib/mascot/speechPlayer';
import { currentTurn, type Turn } from '@/lib/mascot/turn';
import type { ChatPresence, MascotScene } from '@/lib/mascot/types';
import { useMascotVoiceOwner } from '@/lib/mascot/voiceOwner';
import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import type { FormRequest, PermissionRequest, SessionStatus } from '@/lib/opencode/model';
import { useConversationOwner } from '@/lib/voice/conversation';
import type { VoicePublications } from '@/lib/voice/conversationSpeech';
import { unlockSpeechAudio } from '@/lib/voice/speechOutput';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionPartsForMessages, useSessionSelector } from '@/sync/sync-context';

interface ColumnMascotInput {
    pinned: boolean;
    visible: boolean;
    sessionId: string | null;
    directory: string | undefined;
    ready: boolean;
    records: LatestReplyRecord[];
    streamingMessageId: string | null;
    published?: VoicePublications;
    status: SessionStatus;
    working: boolean;
    permissions: readonly PermissionRequest[];
    forms: readonly FormRequest[];
}

interface ColumnMascot {
    presence: ChatPresence;
    mascot: MascotId | null;
    scene: MascotScene;
    turn: Turn;
    player: SpeechPlayer;
}

const NO_IDS: readonly string[] = [];

const loadBlockQuestions = async () => {
    const { parseUiBlock, blockQuestions, buttonCardTitles } = await import('@/components/chat/uiBlocks/catalog');
    return (code: string, meta: string | null | undefined): string[] => {
        const parsed = parseUiBlock(replyUiBlockProgram(code, meta), true, true);
        if (parsed.kind !== 'ready') return [];
        const questions = blockQuestions(parsed.root);
        return questions.length > 0 ? questions : buttonCardTitles(parsed.root);
    };
};
const keepSilent = () => undefined;

const useUiBlockReader = (needed: boolean, directory: string | undefined): UiBlockReader | undefined => {
    const fence = useLeadReplyBlocks(needed, directory);
    const questions = useOnDemandValue(needed, loadBlockQuestions, keepSilent);
    return React.useMemo(() => fence && questions ? { fence, questions } : undefined, [fence, questions]);
};

const useVoiceUnlock = (wanted: boolean): boolean => {
    const [unlocked, setUnlocked] = React.useState(() => navigator.userActivation?.hasBeenActive !== false);
    React.useEffect(() => {
        if (!wanted) return;
        const events = ['pointerdown', 'keydown'] as const;
        const stopListening = () => {
            for (const name of events) window.removeEventListener(name, unlock, true);
        };
        const unlock = () => {
            stopListening();
            unlockSpeechAudio();
            setUnlocked(true);
        };
        for (const name of events) window.addEventListener(name, unlock, true);
        return stopListening;
    }, [wanted]);
    return unlocked;
};

export const useColumnMascot = ({
    pinned, visible, sessionId, directory, ready, records, streamingMessageId, published, status, working, permissions, forms,
}: ColumnMascotInput): ColumnMascot => {
    const { t } = useI18n();
    const { isMobile } = useDeviceInfo();
    const miniChat = useChatSurfaceMode() === 'mini-chat';
    const classicOnly = pinned || miniChat || isMobile || !mascotModesAvailable();
    const preferred = useUIStore((state) => state.chatPresence);
    const defaultMascot = useUIStore((state) => state.defaultMascot);
    const voiceWanted = useUIStore((state) => state.mascotVoice);
    const providerId = useConfigStore((state) => state.currentProviderId);
    const modelId = useConfigStore((state) => state.currentModelId);
    const conversing = useConversationOwner((state) => state.owner !== null);
    const subagent = useSessionSelector(sessionId, directory, (session) => Boolean(session?.parentID));

    const mascot = classicOnly || preferred === 'classic' ? null : resolveMascot(providerId, modelId, defaultMascot);
    const presence: ChatPresence = mascot ? preferred : 'classic';
    const sceneKey = mascot && visible ? sessionId : null;
    const director = React.useMemo(() => sceneKey ? createSceneDirector() : null, [sceneKey]);

    const liveIds = React.useMemo(
        () => director && streamingMessageId ? [streamingMessageId] : NO_IDS,
        [director, streamingMessageId],
    );
    const liveParts = React.useDeferredValue(useSessionPartsForMessages(liveIds, directory));
    const live = React.useMemo(() => records.map((record) => {
        const parts = liveParts[record.info.id];
        return parts?.length && !isLeadProjection(record.info) ? { ...record, parts } : record;
    }), [records, liveParts]);

    const turn = React.useMemo(() => currentTurn(live), [live]);
    const holdsBlocks = React.useMemo(() => director !== null && turn.records.some((record) => (
        record.parts.some((part) => part.type === 'text' && mayHoldUiBlock(part.text))
    )), [director, turn]);
    const blocks = useUiBlockReader(holdsBlocks, directory);
    const quiet = subagent && presence !== 'stage';
    const lines = React.useMemo(() => mascotLines(t, presence === 'stage'), [t, presence]);

    const scene = React.useMemo(
        () => director && ready
            ? director({ records: live, published, status, working, permissions, forms, quiet, lines, blocks })
            : EMPTY_SCENE,
        [director, ready, live, published, status, working, permissions, forms, quiet, lines, blocks],
    );

    const play = usePlayMessageTTS();
    const playRef = React.useRef(play);
    playRef.current = play;
    const failureReportedRef = React.useRef(false);
    const [player] = React.useState(() => createSpeechPlayer({ audio: readingAudio }));
    const [voice] = React.useState(() => createReadingVoice(
        (...reading) => playRef.current(...reading),
        (error) => {
            if (failureReportedRef.current) return;
            failureReportedRef.current = true;
            reportReadingFailed(error);
        },
    ));

    const unlocked = useVoiceUnlock(voiceWanted && director !== null);
    const voiced = director !== null && voiceWanted && !conversing;
    const seated = useVoiceSeat(voiced && unlocked && !subagent ? sceneKey : null);

    React.useLayoutEffect(() => () => player.reset(), [player, director]);
    React.useLayoutEffect(() => {
        if (!voiced) return;
        useMascotVoiceOwner.setState({ readsReplies: true });
        return () => useMascotVoiceOwner.setState({ readsReplies: false });
    }, [voiced]);
    React.useEffect(() => {
        player.setVoice(seated ? voice : null);
    }, [player, voice, seated]);
    React.useEffect(() => {
        if (director && ready) player.load(scene.beats);
    }, [player, director, ready, scene]);

    return { presence, mascot, scene, turn, player };
};

export const useSpeechSnapshot = (player: SpeechPlayer): SpeechSnapshot =>
    React.useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
