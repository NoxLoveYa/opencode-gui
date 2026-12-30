import React from 'react';

import { shownCards, type Turn } from '@/lib/mascot/turn';
import type { MascotBoardItem } from '@/lib/mascot/types';
import type { ToolPart } from '@/lib/opencode/model';
import { useGlobalBlockingRequestsStore } from '@/sync/global-blocking-requests';

/** A card kept mounted so that what is typed in it survives. Nothing typed is read from it or kept here. */
export interface HeldCard {
    key: string;
    sessionId: string;
    item: MascotBoardItem;
    part: ToolPart;
}

interface HeldCardsInput {
    /** The card on screen now, or null while the board is not shown. */
    shown: MascotBoardItem | null;
    items: readonly MascotBoardItem[];
    turn: Turn;
    sessionId: string | null;
}

const NONE: readonly HeldCard[] = [];

const stillAsks = (item: MascotBoardItem, part: ToolPart): boolean =>
    Boolean(item.waits || item.asks) || part.state.status === 'running' || part.state.status === 'pending';

/**
 * Every card that was on the board and still asks. The order only ever grows at the end: a frame that moves in the
 * document loads again and loses its fields.
 */
export const useHeldBoardCards = ({ shown, items, turn, sessionId }: HeldCardsInput): readonly HeldCard[] => {
    const [held, setHeld] = React.useState(NONE);
    const cards = React.useMemo(() => shownCards(turn), [turn]);
    // Which held cards the host still lists, as one value so that other sessions' requests redraw nothing.
    const listed = useGlobalBlockingRequestsStore((state) => held.map((card) => (
        state.bySession.get(card.sessionId)?.pages.some((page) => page.id === card.part.callID) ? '1' : '0'
    )).join(''));
    const partOf = (id: string) => cards.find((card) => `page:${card.part.callID}` === id)?.part;

    let changed = false;
    const next = held.flatMap((card, index): HeldCard[] => {
        const item = card.sessionId === sessionId ? items.find((entry) => entry.id === card.item.id) : undefined;
        const part = item ? partOf(item.id) : undefined;
        if (item && part) {
            if (!stillAsks(item, part) && shown?.id !== item.id) {
                changed = true;
                return [];
            }
            if (part === card.part && item.waits === card.item.waits && item.asks === card.item.asks) return [card];
            changed = true;
            return [{ ...card, item, part }];
        }
        // Out of sight: kept for as long as its request is open.
        if (card.item.waits ? listed[index] === '1' : card.item.asks) return [card];
        changed = true;
        return [];
    });

    const key = shown?.kind === 'page' && sessionId ? `${sessionId}:${shown.id}` : null;
    if (key && sessionId && shown && !next.some((card) => card.key === key)) {
        const part = partOf(shown.id);
        if (part && stillAsks(shown, part)) {
            next.push({ key, sessionId, item: shown, part });
            changed = true;
        }
    }
    if (changed) setHeld(next);
    return changed ? next : held;
};
