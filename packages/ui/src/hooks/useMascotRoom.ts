import React from 'react';
import { flushSync } from 'react-dom';

import { registerComposerInsetReader } from '@/components/chat/composer/state/composerInsetReaders';
import { holdDockClearance, watchPanelClearance } from '@/components/chat/composer/state/floatingPanelStack';
import { useI18n } from '@/lib/i18n';
import { dockedHeight, mascotRoom, NO_ROOM, type MascotRoom } from '@/lib/mascot/mascotRoom';
import type { StageList } from '@/lib/mascot/stageRoom';
import { useUIStore } from '@/stores/useUIStore';

const COLUMN_REM = { default: 48, wider: 64, full: Number.POSITIVE_INFINITY } as const;
const MOST_COMPOSER_REM = 64;
const SIDE_ROOM = '--chat-side-room';

const composerBox = (column: HTMLElement) =>
    column.querySelector<HTMLElement>('[data-composer-slot] [data-chat-input="true"]');

const sceneWidth = (column: HTMLElement, frame: Element | null, rtl: boolean): number => {
    if (!frame) return column.clientWidth;
    const own = column.getBoundingClientRect();
    const whole = frame.getBoundingClientRect();
    return Math.round(rtl ? own.right - whole.left : whole.right - own.left);
};

interface MeasuredRoom {
    room: MascotRoom;
    panel: number;
}

export const useMascotRoom = (
    layerRef: React.RefObject<HTMLElement | null>,
    { draft, expanded, speaking, stage }: {
        draft: boolean;
        expanded: boolean;
        speaking: boolean;
        stage: { board: boolean; list: StageList } | null;
    },
): MeasuredRoom => {
    const { direction } = useI18n();
    const chatWidth = useUIStore((state) => state.chatWidth);
    const [room, setRoom] = React.useState(NO_ROOM);
    const [panel, setPanel] = React.useState(0);
    const stagePresent = stage !== null;
    const stageBoard = stage?.board ?? false;
    const stageList = stage?.list ?? 'none';

    React.useLayoutEffect(() => {
        const column = layerRef.current?.parentElement;
        return column ? watchPanelClearance(column, setPanel) : undefined;
    }, [layerRef]);

    React.useLayoutEffect(() => {
        const column = layerRef.current?.parentElement;
        if (!column) return;
        const composer = draft ? composerBox(column) : null;
        const frame = stagePresent ? column.closest('.oc-chat-frame') : null;
        const rtl = direction === 'rtl';
        let shown = '';
        const measure = () => {
            const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            const next = mascotRoom({
                width: column.clientWidth,
                height: column.clientHeight,
                column: COLUMN_REM[chatWidth] * rem,
                composerColumn: Math.min(COLUMN_REM[chatWidth], MOST_COMPOSER_REM) * rem,
                rtl,
                draft,
                expanded,
                panel,
                stage: stagePresent ? { scene: sceneWidth(column, frame, rtl), board: stageBoard, list: stageList } : null,
                composerTop: composer ? composer.getBoundingClientRect().top - column.getBoundingClientRect().top : null,
            });
            const key = JSON.stringify(next);
            if (key === shown) return;
            shown = key;
            column.style.setProperty(SIDE_ROOM, `${next.sideRoom}px`);
            column.dataset.mascotRoom = next.kind;
            frame?.toggleAttribute('data-mascot-stage', next.kind === 'stage');
            setRoom(next);
        };
        measure();
        const observer = globalThis.ResizeObserver ? new ResizeObserver(() => flushSync(measure)) : null;
        observer?.observe(column);
        if (frame) observer?.observe(frame);
        if (composer) observer?.observe(composer);
        return () => {
            observer?.disconnect();
            frame?.removeAttribute('data-mascot-stage');
        };
    }, [layerRef, draft, expanded, chatWidth, direction, panel, stagePresent, stageBoard, stageList]);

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