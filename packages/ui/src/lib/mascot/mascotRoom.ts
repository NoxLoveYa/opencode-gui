import type { MascotLayout } from '@openchamber/mascots';

import { stageFits, stageRoom, type StageInput, type StageRoom } from './stageRoom';

export interface TextBox {
    start: number;
    end: number;
    top: number;
    bottom: number;
}

export interface RoomInput {
    width: number;
    height: number;
    column: number;
    composerColumn: number;
    rtl: boolean;
    draft: boolean;
    expanded: boolean;
    composerTop: number | null;
    draftText: readonly TextBox[];
    panel: number;
    row: number;
    stage: Pick<StageInput, 'scene' | 'board' | 'list'> | null;
}

export interface MascotFigure {
    start: number;
    width: number;
    height: number;
    bottom: number | 'composer';
    layout: MascotLayout;
}

export interface MascotCaptionBox {
    start: number;
    width: number;
    bottom: number | 'composer';
    lift: number;
    maxHeight: number;
}

export interface MascotRoom {
    kind: 'stage' | 'stand' | 'bust' | 'portrait' | 'caption' | 'none';
    sideRoom: number;
    figure: MascotFigure | null;
    caption: MascotCaptionBox | null;
    shelf: { start: number; width: number } | null;
    aside?: true;
    stage?: StageRoom;
}

export const NO_ROOM: MascotRoom = { kind: 'none', sideRoom: 0, figure: null, caption: null, shelf: null };

const COLUMN_GAP = 24;
const STAND_LEFT = 248;
const STAND_LEFT_TARGET = 520;
const STAND_HEIGHT = 520;
const HANDS_CLEAR = 8;
const COLUMN_PADDING_USED = 20;
const ARM_SPAN = 0.86;
const BODY_SHOWN = 1.16;
const CAPTION_START = 22;
const CAPTION_TOP = 44;

const BUST = { width: 176, height: 168, scale: 292, crown: 34 };
const SMALL_BUST = { width: 122, height: 126, scale: 214, crown: 27 };
const BUST_COLUMN = 620;
const SMALL_BUST_COLUMN = 400;
const BUST_HEIGHT = 560;
const DRAFT_BUST_COLUMN = 720;
const DRAFT_ROOM_ABOVE = 22;
const DRAFT_TEXT_GAP = 10;
const PORTRAIT_GAP = 4;
const CAPTION_COLUMN = 300;
const CAPTION_HEIGHT = 360;
const DOCK_CAPTION_HEIGHT = 118;
const LINE_CAPTION_HEIGHT = 78;
const CAPTION_FOOT = 6;
const BUST_OVERLAP = 18;
const DOCK_GAP = 14;
const CHAT_LEFT_OVER_PANEL = 420;

const stand = ({ width, height, column, rtl }: RoomInput, start: number): MascotRoom => {
    const slot = Math.round(start - HANDS_CLEAR);
    const scale = Math.min(slot / ARM_SPAN, (height - 190) / 1.1);
    const crown = Math.max(236 + scale * 0.1, height - scale * BODY_SHOWN);
    const bottom = Math.round(height - crown + scale * 0.13);
    const x = slot * 0.505;
    const canvas = Math.round(start + COLUMN_PADDING_USED);
    const board = { x: slot + 260, y: height * 0.45 };
    return {
        kind: 'stand',
        sideRoom: Math.max(0, Math.round(2 * start - (width - column))),
        figure: {
            start: 0,
            width: canvas,
            height,
            bottom: 0,
            layout: {
                kind: 'companion',
                width: canvas,
                height,
                scale,
                x: rtl ? canvas - x : x,
                crown,
                board: rtl ? { ...board, x: canvas - board.x } : board,
            },
        },
        caption: {
            start: CAPTION_START,
            width: Math.round(start - CAPTION_START - HANDS_CLEAR),
            bottom,
            lift: 0,
            maxHeight: Math.max(0, height - bottom - CAPTION_TOP),
        },
        shelf: null,
    };
};

const composerStart = (width: number, column: number) =>
    Math.round((width - column) / 2) + (column >= BUST_COLUMN ? COLUMN_GAP : 12);

const bustFigure = (size: typeof BUST, start: number, bottom: MascotFigure['bottom'], rtl: boolean): MascotFigure => {
    const board = { x: size.width * 1.5, y: 20 };
    return {
        start,
        width: size.width,
        height: size.height,
        bottom,
        layout: {
            kind: 'bust',
            width: size.width,
            height: size.height,
            scale: size.scale,
            x: size.width / 2,
            crown: size.crown,
            board: rtl ? { ...board, x: size.width - board.x } : board,
        },
    };
};

const draftRoom = ({ width, height, column, rtl, composerTop, draftText }: RoomInput): MascotRoom => {
    if (composerTop === null) return NO_ROOM;
    const start = composerStart(width, column);
    const sizes = column >= DRAFT_BUST_COLUMN ? [BUST, SMALL_BUST] : [SMALL_BUST];
    const onComposer = sizes.find((size) => {
        const top = composerTop - size.height;
        return column >= SMALL_BUST_COLUMN && top >= DRAFT_ROOM_ABOVE
            && draftText.every((text) => text.start >= start + size.width + DRAFT_TEXT_GAP || text.end <= start || text.bottom <= top || text.top >= composerTop);
    });
    if (onComposer) {
        return { ...NO_ROOM, kind: 'bust', figure: bustFigure(onComposer, start, Math.round(height - composerTop), rtl) };
    }
    const titleTop = Math.min(...draftText.map((text) => text.top)) - PORTRAIT_GAP;
    const aboveTitle = draftText.length > 0 && column >= CAPTION_COLUMN && sizes.find((size) => titleTop - size.height >= DRAFT_ROOM_ABOVE);
    if (!aboveTitle) return NO_ROOM;
    return { ...NO_ROOM, kind: 'portrait', figure: bustFigure(aboveTitle, Math.round((width - aboveTitle.width) / 2), Math.round(height - titleTop), rtl) };
};

const liftOver = (row: number) => Math.max(0, row - CAPTION_FOOT);

const bust = ({ width, column, rtl, row }: RoomInput): MascotRoom => {
    const size = column >= BUST_COLUMN ? BUST : SMALL_BUST;
    const inner = composerStart(width, column);
    const captionStart = inner + size.width + DOCK_GAP;
    return {
        kind: 'bust',
        sideRoom: 0,
        figure: bustFigure(size, inner, 'composer', rtl),
        caption: {
            start: captionStart,
            width: Math.round((width + column) / 2) - captionStart - COLUMN_GAP,
            bottom: 'composer',
            lift: liftOver(row),
            maxHeight: Math.min(DOCK_CAPTION_HEIGHT, size.height - size.crown, size.height - BUST_OVERLAP - liftOver(row)),
        },
        shelf: { start: inner, width: width - 2 * inner },
    };
};

const onStage = (input: RoomInput, stage: NonNullable<RoomInput['stage']>): MascotRoom => {
    const { width, height } = input;
    const room = stageRoom({ ...input, ...stage, textStart: composerStart(width, input.column) });
    return {
        kind: 'stage',
        sideRoom: 0,
        figure: { start: 0, width: stage.scene, height, bottom: 0, layout: room.layout },
        caption: null,
        shelf: null,
        stage: room,
    };
};

export const mascotRoom = (input: RoomInput): MascotRoom => {
    const { width, height, draft, expanded } = input;
    if (expanded || width <= 0 || height <= 0) return NO_ROOM;
    const column = Math.min(width, input.column);
    const fitted = { ...input, column };
    const docked = { ...input, column: Math.min(width, input.composerColumn) };
    if (input.stage && stageFits(input)) return onStage(docked, input.stage);
    const start = Math.max((width - column) / 2, Math.min(width - column - COLUMN_GAP, STAND_LEFT_TARGET));
    if (start >= STAND_LEFT && height >= STAND_HEIGHT) return stand(fitted, start);
    if (draft) return draftRoom(docked);
    if (docked.column < CAPTION_COLUMN || height < CAPTION_HEIGHT) return NO_ROOM;
    if (input.panel > 0 && height - input.panel - BUST.height < CHAT_LEFT_OVER_PANEL) return { ...NO_ROOM, aside: true };
    if (docked.column >= SMALL_BUST_COLUMN && height >= BUST_HEIGHT) return bust(docked);
    const inner = Math.round((width - docked.column) / 2) + 16;
    return {
        kind: 'caption',
        sideRoom: 0,
        figure: null,
        caption: { start: inner, width: docked.column - 32, bottom: 'composer', lift: liftOver(input.row), maxHeight: LINE_CAPTION_HEIGHT },
        shelf: { start: composerStart(width, docked.column), width: width - 2 * composerStart(width, docked.column) },
    };
};

export const dockedHeight = (room: MascotRoom, speaking: boolean): number => {
    if (room.kind === 'bust' && room.figure?.bottom === 'composer') return room.figure.height - BUST_OVERLAP;
    return room.kind === 'caption' && speaking ? LINE_CAPTION_HEIGHT + 8 + (room.caption?.lift ?? 0) : 0;
};