import React from 'react';
import { flushSync } from 'react-dom';

import { registerComposerInsetReader } from '@/components/chat/composer/state/composerInsetReaders';
import { holdDockClearance, watchPanelClearance } from '@/components/chat/composer/state/floatingPanelStack';
import { useI18n } from '@/lib/i18n';
import { dockedHeight, mascotRoom, NO_ROOM, type MascotRoom } from '@/lib/mascot/mascotRoom';
import { useUIStore } from '@/stores/useUIStore';

const COLUMN_REM = { default: 48, wider: 64, full: Number.POSITIVE_INFINITY } as const;
const MOST_COMPOSER_REM = 64;
const SIDE_ROOM = '--chat-side-room';

const composerBox = (column: HTMLElement) =>
    column.querySelector<HTMLElement>('[data-composer-slot] [data-chat-input="true"]');

interface MeasuredRoom {
    room: MascotRoom;
    panel: number;
}

export const useMascotRoom = (
    layerRef: React.RefObject<HTMLElement | null>,
    { draft, expanded, speaking }: { draft: boolean; expanded: boolean; speaking: boolean },
): MeasuredRoom => {
    const { direction } = useI18n();
    const chatWidth = useUIStore((state) => state.chatWidth);
    const [room, setRoom] = React.useState(NO_ROOM);
    const [panel, setPanel] = React.useState(0);

    React.useLayoutEffect(() => {
        const column = layerRef.current?.parentElement;
        return column ? watchPanelClearance(column, setPanel) : undefined;
    }, [layerRef]);

    React.useLayoutEffect(() => {
        const column = layerRef.current?.parentElement;
        if (!column) return;
        const composer = draft ? composerBox(column) : null;
        let shown = '';
        const measure = () => {
            const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            const next = mascotRoom({
                width: column.clientWidth,
                height: column.clientHeight,
                column: COLUMN_REM[chatWidth] * rem,
                composerColumn: Math.min(COLUMN_REM[chatWidth], MOST_COMPOSER_REM) * rem,
                rtl: direction === 'rtl',
                draft,
                expanded,
                panel,
                composerTop: composer ? composer.getBoundingClientRect().top - column.getBoundingClientRect().top : null,
            });
            const key = JSON.stringify(next);
            if (key === shown) return;
            shown = key;
            column.style.setProperty(SIDE_ROOM, `${next.sideRoom}px`);
            column.dataset.mascotRoom = next.kind;
            setRoom(next);
        };
        measure();
        const observer = globalThis.ResizeObserver ? new ResizeObserver(() => flushSync(measure)) : null;
        observer?.observe(column);
        if (composer) observer?.observe(composer);
        return () => observer?.disconnect();
    }, [layerRef, draft, expanded, chatWidth, direction, panel]);

    React.useLayoutEffect(() => {
        const column = layerRef.current?.parentElement;
        const release = registerComposerInsetReader(layerRef.current);
        return () => {
            release?.();
            column?.style.removeProperty(SIDE_ROOM);
            column?.removeAttribute('data-mascot-room');
        };
    }, [layerRef]);

    const docked = dockedHeight(room, speaking);
    React.useLayoutEffect(() => {
        const column = layerRef.current?.parentElement;
        if (!column || docked === 0) return;
        column.dataset.mascotDocked = '';
        const release = holdDockClearance(column, docked);
        return () => {
            column.removeAttribute('data-mascot-docked');
            release();
        };
    }, [layerRef, docked]);

    return { room, panel };
};