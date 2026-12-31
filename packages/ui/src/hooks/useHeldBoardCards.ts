import React from 'react';

import type { MascotBoardItem } from '@/lib/mascot/types';
import type { ToolPart } from '@/lib/opencode/model';
import { useGlobalBlockingRequestsStore } from '@/sync/global-blocking-requests';

export interface HeldCard {
    key: string;
    sessionId: string;
    item: MascotBoardItem;
    part: ToolPart;
}

interface HeldCardsInput {
    shown: MascotBoardItem | null;
    items: readonly MascotBoardItem[];
    sessionId: string | null;
}

const NONE: readonly HeldCard[] = [];

const stillAsks = (item: MascotBoardItem, part: ToolPart): boolean =>
    Boolean(item.waits || item.asks) || part.state.status === 'running' || part.state.status === 'pending';

export const useHeldBoardCards = ({ shown, items, sessionId }: HeldCardsInput): readonly HeldCard[] => {
    const [held, setHeld] = React.useState(NONE);
    const listed = useGlobalBlockingRequestsStore((state) => held.map((card) => (
        state.bySession.get(card.sessionId)?.pages.some((page) => page.id === card.part.callID) ? '1' : '0'
    )).join(''));
    let changed = false;
    const next = held.flatMap((card, index): HeldCard[] => {
        const item = card.sessionId === sessionId ? items.find((entry) => entry.id === card.item.id) : undefined;
        const part = item?.part;
        if (item && part) {
            if (!stillAsks(item, part) && shown?.id !== item.id) {
                changed = true;
                return [];
            }
            if (part === card.part && item.waits === card.item.waits && item.asks === card.item.asks) return [card];
            changed = true;
            return [{ ...card, item, part }];
        }
        if (card.item.waits ? listed[index] === '1' : card.item.asks) return [card];
        changed = true;
        return [];
    });

    const key = shown?.kind === 'page' && sessionId ? `${sessionId}:${shown.id}` : null;
    if (key && sessionId && shown && !next.some((card) => card.key === key)) {
        const { part } = shown;
        if (part && stillAsks(shown, part)) {
            next.push({ key, sessionId, item: shown, part });
            changed = true;
        }
    }
    if (changed) setHeld(next);
    return changed ? next : held;
};
