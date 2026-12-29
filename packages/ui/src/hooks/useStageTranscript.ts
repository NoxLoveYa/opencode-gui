import React from 'react';

import { isIMECompositionEvent } from '@/lib/ime';
import { peekMessageFocus, subscribeMessageFocus } from '@/lib/router/messageFocus';
import { onNextPaint } from '@/lib/timing/onNextPaint';
import { useUIStore } from '@/stores/useUIStore';
import { hasOpenDropdown } from '@/hooks/keyboard-shortcut-dom';
import type { useChatTimelineController } from '@/components/chat/hooks/useChatTimelineController';
import { hasBlockingChatOverlay, shouldIgnoreChatNavigationTarget } from '@/components/chat/column/chatKeyboardNavigation';

type TimelineController = ReturnType<typeof useChatTimelineController>;

const REST_AT_END_MS = 350;
const WRITES = 'input, select, textarea, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]';
const COMPOSER = '[data-chat-input="true"]';

const elementOf = (target: EventTarget | null): Element | null => target instanceof Element ? target : null;

const scrollsItself = (target: Element | null, root: HTMLElement): boolean => {
    for (let element = target; element && element !== root; element = element.parentElement) {
        if (element.scrollHeight <= element.clientHeight + 1) continue;
        const { overflowY } = getComputedStyle(element);
        if (overflowY === 'auto' || overflowY === 'scroll') return true;
    }
    return false;
};

const atEnd = (scroller: HTMLElement) => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2;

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

export const useStageGestures = ({ rootRef, scrollRef, active, open, show, hide, previousTurn }: {
    rootRef: React.RefObject<HTMLElement | null>;
    scrollRef: React.RefObject<HTMLElement | null>;
    active: boolean;
    open: boolean;
    show: () => void;
    hide: () => void;
    previousTurn: () => void;
}): void => {
    const previousTurnRef = React.useRef(previousTurn);
    previousTurnRef.current = previousTurn;

    React.useEffect(() => {
        const root = rootRef.current;
        if (!active || !root) return;
        let scrolledAt = 0;
        const onScroll = () => { scrolledAt = performance.now(); };
        const onWheel = (event: WheelEvent) => {
            if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
            const scroller = scrollRef.current;
            if (!open) {
                if (event.deltaY < 0 && !scrollsItself(elementOf(event.target), root)) show();
                return;
            }
            if (event.deltaY <= 0 || !scroller || !atEnd(scroller)) return;
            const target = elementOf(event.target);
            const elsewhere = target && !scroller.contains(target) && scrollsItself(target, root);
            if (!elsewhere && performance.now() - scrolledAt > REST_AT_END_MS) hide();
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || isIMECompositionEvent(event) || hasBlockingChatOverlay() || hasOpenDropdown()) return;
            const target = elementOf(event.target);
            if (open) {
                if (event.key !== 'Escape' || (target?.closest(WRITES) && !target.closest(COMPOSER))) return;
                event.preventDefault();
                hide();
                return;
            }
            if (event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (event.key === 'PageUp' && !event.altKey && !target?.closest(WRITES)) {
                event.preventDefault();
                show();
            } else if (event.key === 'ArrowUp' && event.altKey && !shouldIgnoreChatNavigationTarget(target)) {
                event.preventDefault();
                show();
                previousTurnRef.current();
            }
        };
        const scroller = scrollRef.current;
        root.addEventListener('wheel', onWheel, { passive: true });
        scroller?.addEventListener('scroll', onScroll, { passive: true });
        document.addEventListener('keydown', onKeyDown);
        return () => {
            root.removeEventListener('wheel', onWheel);
            scroller?.removeEventListener('scroll', onScroll);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [active, open, show, hide, rootRef, scrollRef]);

    React.useLayoutEffect(() => {
        const root = rootRef.current;
        if (!active || !open || !root) return;
        const before = document.activeElement;
        const fromStage = before === document.body || Boolean(before?.closest('.mascot-layer'));
        if (fromStage) scrollRef.current?.focus({ preventScroll: true });
        return () => {
            const inTranscript = document.activeElement === document.body
                || Boolean(document.activeElement?.closest('[data-transcript-cover]'));
            if (!fromStage || !inTranscript) return;
            onNextPaint(() => root.querySelector<HTMLElement>('[data-stage-transcript]')?.focus({ preventScroll: true }));
        };
    }, [active, open, rootRef, scrollRef]);
};
