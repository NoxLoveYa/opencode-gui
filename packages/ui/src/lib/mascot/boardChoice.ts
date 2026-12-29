import type { MascotBoardItem } from './types';

interface BoardChoice {
    turn: string;
    picked: string | null;
    followed: string | null;
    closed: string | null;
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

export const newBoardChoice = (turn: string): BoardChoice => ({ turn, picked: null, followed: null, closed: null });

const NOTHING_ASKED = '-';

const askingItem = (items: readonly MascotBoardItem[]) => items.find((item) => item.asks);

export const closeBoard = (choice: BoardChoice, items: readonly MascotBoardItem[]): BoardChoice =>
    ({ ...choice, closed: askingItem(items)?.id ?? NOTHING_ASKED });

export const boardShown = (
    choice: BoardChoice,
    { items, talking, working }: BoardInput,
): BoardShown => {
    const asking = askingItem(items);
    const named = (id: string | null) => items.find((item) => item.id === id);
    const item = named(choice.picked)
        ?? (working ? undefined : asking)
        ?? named(choice.followed)
        ?? (talking ? undefined : items[0])
        ?? null;
    const closed = choice.closed !== null && (!asking || choice.closed === asking.id);
    return { item, closed: closed && item !== null };
};