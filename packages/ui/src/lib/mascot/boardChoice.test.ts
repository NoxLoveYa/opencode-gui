import { expect, test } from 'bun:test';

import { boardShown, closeBoard, meetWaiting, newBoardChoice, revealOnBoard } from './boardChoice';
import type { MascotBoardItem } from './types';

const item = (id: string, asks = false): MascotBoardItem =>
    ({ id, messageId: 'msg_1', kind: 'code', title: id, markdown: id, asks });
const items = [item('a'), item('b')];
const talking = { items, talking: true, working: true };

test('the board waits for her words, follows them, and stays where the reader put it', () => {
    const start = newBoardChoice('turn_1');
    expect(boardShown(start, talking).item).toBeNull();
    expect(boardShown({ ...start, followed: 'b' }, talking).item?.id).toBe('b');
    expect(boardShown({ ...start, picked: 'a', followed: 'b' }, talking).item?.id).toBe('a');
});

test('a silent reply shows its first item', () => {
    expect(boardShown(newBoardChoice('turn_1'), { items, talking: false, working: false }).item?.id).toBe('a');
});

test('a question that waits for an answer goes first once the turn has ended', () => {
    const asked = [...items, item('q', true)];
    const choice = { ...newBoardChoice('turn_1'), followed: 'a' };
    expect(boardShown(choice, { items: asked, talking: true, working: true }).item?.id).toBe('a');
    expect(boardShown(choice, { items: asked, talking: true, working: false }).item?.id).toBe('q');
});

test('a closed board stays closed for more of the same, and opens for a new question', () => {
    const closed = closeBoard({ ...newBoardChoice('turn_1'), followed: 'a' }, items);
    expect(boardShown(closed, { ...talking, items: [...items, item('c')] }).closed).toBe(true);
    const asked = { items: [...items, item('q', true)], talking: false, working: false };
    expect(boardShown(closed, asked)).toMatchObject({ closed: false, item: { id: 'q' } });
    expect(boardShown(closeBoard(closed, asked.items), asked).closed).toBe(true);
});

test('a card the turn is held on takes the board at once, over a pick and a closed board', () => {
    const held = [...items, { ...item('page:call_1', true), waits: true }];
    const picked = closeBoard({ ...newBoardChoice('turn_1'), picked: 'a' }, items);
    const met = meetWaiting(picked, held);
    expect(boardShown(met, { items: held, talking: true, working: true })).toMatchObject({ item: { id: 'page:call_1' }, closed: false });

    // Afterwards the reader may look elsewhere or close it, until they ask to see what waits.
    const away = meetWaiting({ ...met, picked: 'b' }, held);
    expect(boardShown(away, { items: held, talking: false, working: true }).item?.id).toBe('b');
    const closed = meetWaiting(closeBoard(away, held), held);
    expect(boardShown(closed, { items: held, talking: false, working: true }).closed).toBe(true);
    const revealed = revealOnBoard(closed, held, { pageID: null, serial: 1 });
    expect(boardShown(revealed, { items: held, talking: false, working: true })).toMatchObject({ item: { id: 'page:call_1' }, closed: false });
    expect(revealOnBoard({ ...revealed, picked: 'a' }, held, { pageID: null, serial: 1 }).picked).toBe('a');
});
