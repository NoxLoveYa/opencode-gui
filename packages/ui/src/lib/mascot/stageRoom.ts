import type { MascotLayout } from '@openchamber/mascots';

export type StageList = 'none' | 'folded' | 'auto' | 'open' | 'reading';

export interface StageInput {
    width: number;
    height: number;
    scene: number;
    textStart: number;
    rtl: boolean;
    draft: boolean;
    panel: number;
    board: boolean;
    list: StageList;
}

export interface StageRoom {
    layout: MascotLayout;
    text: { start: number; width: number };
    board: { start: number; width: number; top: number; sheet: boolean; clear: boolean };
    list: { start: number; width: number; corner: boolean; open: boolean };
}

const LEAST_WIDTH = 560;
const LEAST_HEIGHT = 600;
const SIDE = 20;
const SHEET_SIDE = 12;
const GAP = 8;
const DOCK = 300;
const HALF_FIGURE = 0.36;
const OPEN_HAND = 0.66;
const RESTING_ARM = 0.44;
const RAISED_HAND = 0.5;
const SHOWN_ARM = 0.81;
const CHIN = 0.55;
const COLLAR = 0.62;
const LEAST_BESIDE = 0.78;
const LEAST_SCALE = 230;
const CLOSE_CROWN = 44;
const CORNER_LIST = 360;
const CORNER_LINE = 200;

const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

export const stageFits = ({ width, height }: Pick<StageInput, 'width' | 'height'>): boolean =>
    width >= LEAST_WIDTH && height >= LEAST_HEIGHT;

export const stageRoom = ({ width, height, scene, textStart, rtl, draft, panel, board, list }: StageInput): StageRoom => {
    const middle = width / 2;
    const restingCrown = clamp(height * 0.124, 70, 150);
    const restingScale = (height - DOCK - restingCrown) / clamp(0.7 + (height - 780) / 2700, 0.7, 0.86);

    const boardWidth = Math.round(clamp(width * 0.32, 380, 640));
    const boardStart = width - SIDE - boardWidth;
    const besideScale = boardStart / SHOWN_ARM;
    const sheet = besideScale < LEAST_BESIDE * restingScale;
    const fullScale = board && !sheet ? Math.min(restingScale, besideScale) : restingScale;
    const clear = !sheet && boardStart > width - textStart + GAP;
    const boardTop = Math.round(sheet ? Math.max(height * 0.34, 200) : clear ? Math.max(64, height * 0.17) : 60);

    const free = Math.min(height - DOCK - panel, board && sheet ? boardTop : height) - GAP;
    const shown = board && sheet ? COLLAR : CHIN;
    const crown = clamp(free - shown * fullScale, Math.min(restingCrown, CLOSE_CROWN), restingCrown);
    const scale = clamp((free - crown) / shown, LEAST_SCALE, fullScale);

    const half = HALF_FIGURE * scale;
    const mirroredBoard = rtl && board && !sheet;
    const outer = mirroredBoard ? RAISED_HAND * scale : half;
    const boardSide = (rtl ? RESTING_ARM : OPEN_HAND) * scale;
    const beside = textStart - 2 * SIDE;
    const corner = beside >= CORNER_LIST;
    const reading = list === 'reading';
    const listWidth = Math.round(corner
        ? Math.min(reading ? 560 : 450, beside)
        : reading ? clamp(width * 0.42, 320, 560) : clamp(width * 0.24, 260, 340));
    const rightmost = board && !sheet ? Math.min(middle, boardStart - boardSide) : width - half;
    const besideList = SIDE + listWidth + GAP + half;
    const listFits = besideList <= rightmost;
    const open = list === 'open' || reading || (list === 'auto' && listFits);
    const x = Math.max(open && listFits ? besideList : outer, Math.min(mirroredBoard ? outer : middle, rightmost));

    const mirrored = (at: number) => rtl ? scene - at : at;
    const target = sheet
        ? { x: mirrored(width * 0.8), y: height * 0.5 }
        : { x: mirrored(boardStart + boardWidth / 2), y: height * 0.36 };
    return {
        layout: {
            kind: 'stage',
            width: scene,
            height,
            scale,
            x: mirrored(x),
            home: mirrored(middle),
            crown,
            board: board && !draft ? target : null,
        },
        text: { start: textStart, width: width - 2 * textStart },
        board: sheet
            ? { start: SHEET_SIDE, width: width - 2 * SHEET_SIDE, top: boardTop, sheet, clear }
            : { start: boardStart, width: boardWidth, top: boardTop, sheet, clear },
        list: open || beside < CORNER_LINE
            ? { start: SIDE, width: listWidth, corner, open }
            : { start: SIDE, width: Math.min(listWidth, beside), corner: true, open },
    };
};