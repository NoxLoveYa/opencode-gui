import { describe, expect, test } from 'bun:test';

import { mascotRoom } from './mascotRoom';
import { stageRoom, type StageInput, type StageRoom } from './stageRoom';

const chat = (over: Partial<StageInput> = {}): StageInput => ({
    width: 1364, height: 1160, scene: 1660, textStart: 322, rtl: false, draft: false, panel: 0, board: false, list: 'none', ...over,
});
const eyes = ({ layout }: StageRoom) => layout.crown + 0.38 * layout.scale;
const face = ({ layout }: StageRoom) => ({ start: layout.x - 0.22 * layout.scale, end: layout.x + 0.22 * layout.scale });
const SIZES = [[2000, 1160], [1364, 1160], [1100, 850], [900, 800], [700, 850], [560, 600]] as const;

describe('the room on Stage', () => {
    test('nothing on the board side covers her face, at any size', () => {
        for (const [width, height] of SIZES) {
            const room = stageRoom(chat({ width, height, scene: width, textStart: Math.max(24, (width - 768) / 2 + 24), board: true }));
            const beside = room.board.start >= face(room).end;
            const under = room.board.top > eyes(room) + 0.12 * room.layout.scale;
            expect({ width, clear: beside || under }).toEqual({ width, clear: true });
            expect(room.board.start + room.board.width).toBeLessThanOrEqual(width);
        }
    });

    test('she steps aside for the live list, and the list folds first when both do not fit', () => {
        const rest = stageRoom(chat({ width: 1000, height: 850, textStart: 140 }));
        const busy = stageRoom(chat({ width: 1000, height: 850, textStart: 140, list: 'auto' }));
        expect(busy.list.open).toBe(true);
        expect(busy.layout.x).toBeGreaterThan(rest.layout.x);
        expect(busy.layout.x - 0.36 * busy.layout.scale).toBeGreaterThanOrEqual(busy.list.start + busy.list.width);

        expect(stageRoom(chat({ list: 'auto', board: true })).list.open).toBe(false);
        expect(stageRoom(chat({ list: 'open', board: true })).list.open).toBe(true);
    });

    test('an open question leaves her face free', () => {
        for (const [width, height] of SIZES.slice(0, 5)) {
            const room = stageRoom(chat({ width, height, panel: 260 }));
            expect(eyes(room) + 0.12 * room.layout.scale).toBeLessThan(height - 300 - 260);
        }
    });

    test('right to left the places mirror in the whole scene', () => {
        const ltr = stageRoom(chat({ board: true }));
        const rtl = stageRoom(chat({ board: true, rtl: true }));
        const raisedHand = rtl.layout.x + 0.48 * rtl.layout.scale;
        expect(raisedHand).toBeLessThan(1660);
        expect(rtl.layout.x - 0.4 * rtl.layout.scale).toBeGreaterThan(1660 - rtl.board.start);
        expect(rtl.layout.board?.x).toBeCloseTo(1660 - (ltr.layout.board?.x ?? 0));
        expect(rtl.board).toEqual(ltr.board);
    });

    test('a chat too small for a scene falls back to the companion places', () => {
        const input = {
            height: 850, column: 768, composerColumn: 768, rtl: false, draft: false, expanded: false, composerTop: null, draftText: [], panel: 0, row: 0,
            stage: { scene: 804, board: false, list: 'none' as const },
        };
        expect(mascotRoom({ ...input, width: 804 }).kind).toBe('stage');
        expect(mascotRoom({ ...input, width: 540 }).kind).toBe('bust');
        expect(mascotRoom({ ...input, width: 804, expanded: true }).kind).toBe('none');
    });
});
