import type { MascotBoardItem } from './types';

interface BoardChoice {
    turn: string;
    picked: string | null;
    // The asking card the person has touched, focused or chosen. A new request does not take the board from it.
    engaged: string | null;
    // The same while it holds the turn: once it settles, the next one waiting is shown.
    answering: string | null;
    followed: string | null;
    closed: string | null;
    met: readonly string[];
    revealed: number;
}

interface BoardInput {
    items: readonly MascotBoardItem[];
    talking: boolean;
    working: boolean;
}

interface BoardShown {
    item: MascotBoardItem | null;
    closed: boolean;
}

export const newBoardChoice = (turn: string): BoardChoice =>
    ({ turn, picked: null, engaged: null, answering: null, followed: null, closed: null, met: [], revealed: 0 });

const NOTHING_ASKED = '-';

const waitingItem = (items: readonly MascotBoardItem[]) => items.find((item) => item.waits);

const askingItem = (items: readonly MascotBoardItem[]) => waitingItem(items) ?? items.find((item) => item.asks);

export const meetWaiting = (choice: BoardChoice, items: readonly MascotBoardItem[]): BoardChoice => {
    const fresh = items.filter((item) => item.waits && !choice.met.includes(item.id));
    if (fresh.length === 0) return choice;
    const busy = choice.closed === null && items.some((item) => item.id === choice.engaged && (item.waits || item.asks));
    return { ...choice, met: [...choice.met, ...fresh.map((item) => item.id)], picked: busy ? choice.engaged : null, closed: null };
};

export const engageOnBoard = (choice: BoardChoice, items: readonly MascotBoardItem[], id: string): BoardChoice => {
    const item = items.find((entry) => entry.id === id);
    if (!item?.waits && !item?.asks) return choice;
    const answering = item.waits ? id : null;
    if (choice.picked === id && choice.engaged === id && choice.answering === answering) return choice;
    return { ...choice, picked: id, engaged: id, answering };
};

export const pickOnBoard = (choice: BoardChoice, items: readonly MascotBoardItem[], id: string): BoardChoice =>
    engageOnBoard({ ...choice, picked: id, engaged: null, answering: null, closed: null }, items, id);

export const leaveSettled = (choice: BoardChoice, items: readonly MascotBoardItem[]): BoardChoice => {
    if (choice.answering === null || items.some((item) => item.id === choice.answering && item.waits)) return choice;
    return waitingItem(items) ? { ...choice, picked: null, engaged: null, answering: null } : choice;
};

export const revealOnBoard = (
    choice: BoardChoice,
    items: readonly MascotBoardItem[],
    { pageID, serial }: { pageID: string | null; serial: number },
): BoardChoice => {
    if (serial <= choice.revealed) return choice;
    const wanted = pageID === null ? waitingItem(items) : items.find((item) => item.id === `page:${pageID}`);
    return wanted ? { ...choice, revealed: serial, picked: wanted.id, closed: null } : choice;
};

export const closeBoard = (choice: BoardChoice, items: readonly MascotBoardItem[]): BoardChoice =>
    ({ ...choice, closed: askingItem(items)?.id ?? NOTHING_ASKED });

export const boardShown = (
    choice: BoardChoice,
    { items, talking, working }: BoardInput,
): BoardShown => {
    const asking = askingItem(items);
    const named = (id: string | null) => items.find((item) => item.id === id);
    const item = named(choice.picked)
        ?? waitingItem(items)
        ?? (working ? undefined : asking)
        ?? named(choice.followed)
        ?? (talking ? undefined : items[0])
        ?? null;
    const closed = choice.closed !== null && (!asking || choice.closed === asking.id);
    return { item, closed: closed && item !== null };
};