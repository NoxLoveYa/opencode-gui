import React from 'react';
import { flushSync } from 'react-dom';

import { registerComposerInsetReader } from '@/components/chat/composer/state/composerInsetReaders';
import { holdDockClearance, watchPanelClearance } from '@/components/chat/composer/state/floatingPanelStack';
import { useI18n } from '@/lib/i18n';
import { dockedHeight, mascotRoom, NO_ROOM, type MascotRoom, type TextBox } from '@/lib/mascot/mascotRoom';
import type { StageList } from '@/lib/mascot/stageRoom';
import { useUIStore } from '@/stores/useUIStore';

const COLUMN_REM = { default: 48, wider: 64, full: Number.POSITIVE_INFINITY } as const;
const MOST_COMPOSER_REM = 64;
const SIDE_ROOM = '--chat-side-room';

const composerBox = (column: HTMLElement) =>
    column.querySelector<HTMLElement>('[data-composer-slot] [data-chat-input="true"]');

const textBoxes = (column: HTMLElement, title: Element | null, rtl: boolean): TextBox[] => {
    if (!title) return [];
    const own = column.getBoundingClientRect();
    const boxes: TextBox[] = [];
    const nodes = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (nodes.nextNode()) {
        if (nodes.currentNode.parentElement?.closest('.sr-only')) continue;
        range.selectNodeContents(nodes.currentNode);
        for (const { left, right, top, bottom, width } of range.getClientRects()) {
            if (width < 1) continue;
            boxes.push({
                start: Math.round(rtl ? own.right - right : left - own.left),
                end: Math.round(rtl ? own.right - left : right - own.left),
                top: Math.round(top - own.top),
                bottom: Math.round(bottom - own.top),
            });
        }
    }
    return boxes;
};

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
    const [row, setRow] = React.useState(0);
    const stagePresent = stage !== null;
    const stageBoard = stage?.board ?? false;
    const stageList = stage?.list ?? 'none';

    React.useLayoutEffect(() => {
        const column = layerRef.current?.parentElement;
        return column ? watchPanelClearance(column, (height, rowHeight) => {
            setPanel(height);
            setRow(rowHeight);
        }) : undefined;
    }, [layerRef]);

    React.useLayoutEffect(() => {
        const column = layerRef.current?.parentElement;
        if (!column) return;
        const composer = draft ? composerBox(column) : null;
        const title = draft ? column.querySelector('[data-draft-title]') : null;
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
                row,
                stage: stagePresent ? { scene: sceneWidth(column, frame, rtl), board: stageBoard, list: stageList } : null,
                draftText: textBoxes(column, title, rtl),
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
        const retitled = title ? new MutationObserver(measure) : null;
        if (title) retitled?.observe(title, { subtree: true, childList: true, characterData: true });
        return () => {
            observer?.disconnect();
            retitled?.disconnect();
            frame?.removeAttribute('data-mascot-stage');
        };
    }, [layerRef, draft, expanded, chatWidth, direction, panel, row, stagePresent, stageBoard, stageList]);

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
        if (!column || (docked === 0 && !room.aside)) return;
        column.dataset.mascotDocked = '';
        const release = holdDockClearance(column, docked);
        return () => {
            column.removeAttribute('data-mascot-docked');
            release();
        };
    }, [layerRef, docked, room.aside]);

    return { room, panel };
};