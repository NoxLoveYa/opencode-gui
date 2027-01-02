import { describe, expect, test } from 'bun:test';

import { dockedHeight, mascotRoom, type RoomInput } from './mascotRoom';

const REM = 16;
const chat = (over: Partial<RoomInput> = {}): RoomInput => ({
    width: 1364, height: 1160, column: 48 * REM, composerColumn: 48 * REM, rtl: false, draft: false, expanded: false, composerTop: null, draftText: [], panel: 0, row: 0, stage: null, ...over,
});

describe('the room a mascot gets in the chat', () => {
    test('standing, she and her caption end before the text begins, and the text keeps its width', () => {
        for (const width of [1080, 1200, 1364, 1800, 2600]) {
            const room = mascotRoom(chat({ width }));
            const textStart = (room.sideRoom + width - 48 * REM) / 2;
            expect(room.kind).toBe('stand');
            expect(width - room.sideRoom).toBeGreaterThanOrEqual(48 * REM);
            expect(room.figure?.width).toBeLessThanOrEqual(textStart + 24);
            expect((room.caption?.start ?? 0) + (room.caption?.width ?? 0)).toBeLessThan(textStart);
        }
    });

    test('a chat with too little space beside the text docks her on the message box and moves nothing', () => {
        const room = mascotRoom(chat({ width: 804, height: 850 }));
        expect(room).toMatchObject({ kind: 'bust', sideRoom: 0 });
        expect(dockedHeight(room, false)).toBe(dockedHeight(room, true));
        expect(dockedHeight(room, false)).toBeGreaterThan(0);
    });

    test('with full width text she docks where the message box begins, not where the text does', () => {
        const room = mascotRoom(chat({ column: Number.POSITIVE_INFINITY, composerColumn: 64 * REM }));
        expect(room.kind).toBe('bust');
        expect(room.figure?.start).toBe((1364 - 64 * REM) / 2 + 24);
    });

    test('a low chat keeps the words only, and takes room for them only while she speaks', () => {
        const room = mascotRoom(chat({ width: 700, height: 420 }));
        expect(room).toMatchObject({ kind: 'caption', figure: null });
        expect(dockedHeight(room, false)).toBe(0);
        expect(dockedHeight(room, true)).toBeGreaterThan(0);
    });

    test('over a question she stays only while enough of the chat is left to read', () => {
        const asked = chat({ width: 804, height: 850, panel: 250 });
        expect(mascotRoom(asked).kind).toBe('bust');
        expect(mascotRoom({ ...asked, height: 750 })).toMatchObject({ kind: 'none', aside: true });
        expect(mascotRoom(chat({ height: 750, panel: 400 })).kind).toBe('stand');
    });

    test('the closed activity pill lifts her words above it, and only words on their own take more room', () => {
        for (const width of [804, 560]) {
            const free = mascotRoom(chat({ width, height: 850 }));
            const beside = mascotRoom(chat({ width, height: 850, row: 36 }));
            expect(beside.figure).toEqual(free.figure);
            expect(dockedHeight(beside, true)).toBe(dockedHeight(free, true));
            expect((beside.caption?.lift ?? 0) + (beside.caption?.maxHeight ?? 0)).toBeLessThanOrEqual(dockedHeight(beside, true));
        }
        const words = chat({ width: 374, height: 850 });
        expect(dockedHeight(mascotRoom({ ...words, row: 36 }), true)).toBe(dockedHeight(mascotRoom(words), true) + 30);
    });

    test('she steps out when the editor is expanded, the chat is tiny or not laid out yet', () => {
        for (const over of [{ expanded: true }, { width: 280 }, { height: 300 }, { width: 0, height: 0 }]) {
            expect(mascotRoom(chat(over)).kind).toBe('none');
        }
    });

    test('in an empty chat she says nothing, and needs free space above the message box', () => {
        const draft = chat({ width: 804, height: 850, draft: true });
        expect(mascotRoom({ ...draft, composerTop: 376 })).toMatchObject({ kind: 'bust', caption: null, shelf: null });
        expect(mascotRoom({ ...draft, composerTop: 120 }).kind).toBe('none');
        expect(mascotRoom({ ...draft, composerTop: null }).kind).toBe('none');
    });

    test('in an empty chat she never covers the title: beside a short one, above a long one, gone where neither fits', () => {
        const titled = (width: number, half: number, top: number) => mascotRoom(chat({
            width, height: 764, draft: true, composerTop: top + 120,
            draftText: [{ start: width / 2 - half, end: width / 2 + half, top, bottom: top + 40 }],
        }));
        expect(titled(654, 160, 213)).toMatchObject({ kind: 'bust', figure: { start: 24, width: 122 } });
        for (const [width, half] of [[654, 260], [434, 130], [804, 245]]) {
            const { kind, figure } = titled(width, half, 257);
            expect(kind).toBe('portrait');
            expect((figure?.start ?? 0) + (figure?.width ?? 0) / 2).toBe(width / 2);
            expect(764 - Number(figure?.bottom)).toBeLessThanOrEqual(257);
        }
        expect(titled(654, 260, 130).kind).toBe('none');
    });

    test('right to left she stands at the same distance from her own edge', () => {
        const ltr = mascotRoom(chat()).figure?.layout;
        const rtl = mascotRoom(chat({ rtl: true })).figure?.layout;
        expect(rtl?.x).toBeCloseTo((ltr?.width ?? 0) - (ltr?.x ?? 0));
        expect(rtl?.scale).toBe(ltr?.scale ?? 0);
    });
});
