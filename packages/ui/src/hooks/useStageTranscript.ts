import React from 'react';

import { peekMessageFocus, subscribeMessageFocus } from '@/lib/router/messageFocus';
import { useUIStore } from '@/stores/useUIStore';
import { afterDelay } from '@/lib/timing/afterDelay';
import type { useChatTimelineController } from '@/components/chat/hooks/useChatTimelineController';

type TimelineController = ReturnType<typeof useChatTimelineController>;

type Scroll = TimelineController['scrollToMessage'];

const shownAfter = (scroll: Scroll, reveal: () => void): Scroll => async (id, options) => {
    const arrived = await scroll(id, options);
    if (arrived) reveal();
    return arrived;
};

export const useRevealingScroll = (scroll: Scroll, reveal: () => void): Scroll => React.useMemo(() => shownAfter(scroll, reveal), [scroll, reveal]);

export const useRevealingController = (controller: TimelineController, reveal: () => void): TimelineController => React.useMemo(() => {
    return { ...controller, scrollToMessage: shownAfter(controller.scrollToMessage, reveal), scrollToTurn: shownAfter(controller.scrollToTurn, reveal) };
}, [controller, reveal]);

export const useStagePresence = (standsOnStage: boolean, onStage: (onStage: boolean) => void): void => {
    React.useLayoutEffect(() => {
        if (!standsOnStage) return;
        onStage(true);
        return () => onStage(false);
    }, [standsOnStage, onStage]);
};

const COVER_LIMIT_MS = 5000;

export const useStageCover = (awaited: boolean, onStage: (onStage: boolean) => void): void => {
    const [overdue, setOverdue] = React.useState(false);
    React.useEffect(() => (awaited ? afterDelay(COVER_LIMIT_MS, () => setOverdue(true)) : undefined), [awaited]);
    useStagePresence(awaited && !overdue, onStage);
};

export const useStageTranscript = ({ sessionId, draft, searching, selecting, closeSearch }: {
    sessionId: string | null;
    draft: boolean;
    searching: boolean;
    selecting: boolean;
    closeSearch: () => void;
}) => {
    const [stage, setStage] = React.useState({ on: false, opened: false, wanted: false, sessionId });
    const railOpen = useUIStore((state) => state.isPromptNavigatorPanelOpen);
    const wanted = stage.on && (searching || selecting || railOpen);
    if (stage.sessionId !== sessionId) setStage({ on: stage.on, opened: false, wanted: false, sessionId });
    else if (wanted !== stage.wanted) setStage({ ...stage, wanted, opened: wanted || stage.opened });

    const onStage = React.useCallback((on: boolean) => setStage((current) => ({ ...current, on, opened: false })), []);
    const show = React.useCallback(() => setStage((current) => current.on ? { ...current, opened: true } : current), []);
    const hide = React.useCallback(() => {
        closeSearch();
        setStage((current) => ({ ...current, opened: false }));
    }, [closeSearch]);

    React.useEffect(() => {
        const reveal = () => {
            if (peekMessageFocus(sessionId)?.messageId) show();
        };
        reveal();
        return subscribeMessageFocus(reveal);
    }, [sessionId, show, stage.on]);

    return { on: stage.on, open: stage.on && stage.opened && !draft, onStage, show, hide };
};
