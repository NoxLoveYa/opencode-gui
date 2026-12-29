import { expect, test } from 'bun:test';

import { boardShown, closeBoard, newBoardChoice } from './boardChoice';
import type { MascotBoardItem } from './types';

const item = (id: string, asks = false): MascotBoardItem =>
    ({ id, messageId: 'msg_1', kind: 'code', title: id, markdown: id, ...(asks ? { asks: true } : {}) });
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
