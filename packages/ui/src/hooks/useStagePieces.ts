import React from 'react';

import { boardShown, closeBoard, engageOnBoard, leaveSettled, meetWaiting, newBoardChoice, pickOnBoard, revealOnBoard } from '@/lib/mascot/boardChoice';
import type { SpeechSnapshot } from '@/lib/mascot/speechPlayer';
import type { StageList } from '@/lib/mascot/stageRoom';
import { listState, workParts } from '@/lib/mascot/stageWork';
import type { Turn } from '@/lib/mascot/turn';
import type { MascotBoardItem, MascotScene } from '@/lib/mascot/types';
import type { ToolPart } from '@/lib/opencode/model';
import { useAskedPageReveal } from '@/sync/request-reveal';

export interface StageBoardState {
    item: MascotBoardItem | null;
    items: readonly MascotBoardItem[];
    closed: boolean;
    pick: (id: string) => void;
    engage: (id: string) => void;
    close: () => void;
    reopen: () => void;
}

export interface StageWorkState {
    parts: readonly ToolPart[];
    list: StageList;
    expanded: ReadonlySet<string>;
    fold: (open: boolean) => void;
    toggle: (partId: string) => void;
}

const NONE: ReadonlySet<string> = new Set();

export const useStageBoard = (
    scene: MascotScene, turn: Turn, speech: SpeechSnapshot, working: boolean, sessionId: string | null,
): StageBoardState => {
    const asked = useAskedPageReveal();
    const [kept, setChoice] = React.useState(() => newBoardChoice(turn.key));
    const items = scene.board;
    const talking = speech.playing;
    const said = talking ? speech.beat?.boardId ?? null : null;
    let choice = leaveSettled(meetWaiting(kept.turn === turn.key ? kept : newBoardChoice(turn.key), items), items);
    if (asked && asked.sessionID === sessionId) choice = revealOnBoard(choice, items, asked);
    if (said && said !== choice.followed && items.some((item) => item.id === said)) choice = { ...choice, followed: said };
    if (choice !== kept) setChoice(choice);

    const { item, closed } = boardShown(choice, { items, talking, working });
    return {
        item,
        items,
        closed,
        pick: (id) => setChoice((current) => pickOnBoard(current, items, id)),
        engage: (id) => setChoice((current) => engageOnBoard(current, items, id)),
        close: () => setChoice((current) => closeBoard(current, items)),
        reopen: () => setChoice((current) => ({ ...current, closed: null })),
    };
};

export const useStageWork = (turn: Turn, working: boolean): StageWorkState => {
    const parts = React.useMemo(() => workParts(turn), [turn]);
    const phase = `${turn.key}:${working}`;
    const [asked, setAsked] = React.useState<{ phase: string; open: boolean } | null>(null);
    const [reading, setReading] = React.useState({ turn: turn.key, expanded: NONE });
    const expanded = reading.turn === turn.key ? reading.expanded : NONE;
    const toggle = React.useCallback((partId: string) => setReading((current) => {
        const next = new Set(current.turn === turn.key ? current.expanded : NONE);
        if (!next.delete(partId)) next.add(partId);
        return { turn: turn.key, expanded: next };
    }), [turn.key]);
    const fold = React.useCallback((open: boolean) => setAsked({ phase, open }), [phase]);
    return {
        parts,
        list: listState({
            rows: parts.length,
            working,
            asked: asked?.phase === phase ? asked.open : null,
            reading: expanded.size > 0,
        }),
        expanded,
        fold,
        toggle,
    };
};
