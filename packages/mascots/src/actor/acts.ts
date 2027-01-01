import type { MascotAct, MascotId, MascotViewOptions } from '../../index';
import type { Vec3 } from '../baked/types';
import { HOLDS, type HoldName } from './holds';

export type Look = 'reader' | 'board' | 'list' | 'book' | 'up' | 'down';
type Feeling = 'happy' | 'laugh' | 'relaxed' | 'surprised' | 'smug' | 'pout' | 'sad' | 'embarrassed';
type Face = `${Feeling}:${'brows' | 'eyes' | 'mouth'}` | 'embarrassed:blush';
export type Expression = Partial<Record<Face, number>>;
export type Visemes = ReturnType<MascotViewOptions['mouth']>['visemes'];

export interface Act {
  left: HoldName;
  right: HoldName;
  lean?: [number, number, number];
  tilt?: [number, number];
  face?: Expression;
  look?: Look;
  pace?: number;
  turn?: number;
  book?: boolean;
}

const CONTENT = { 'relaxed:mouth': 0.8, 'happy:eyes': 0.2 } satisfies Expression;
const SPEAKING = { 'relaxed:mouth': 0.9, 'happy:eyes': 0.3, 'surprised:brows': 0.25 } satisfies Expression;
const EXPLAINING = { 'relaxed:mouth': 0.8, 'happy:eyes': 0.15, 'surprised:brows': 0.6 } satisfies Expression;
const SHOWING = { 'happy:mouth': 0.7, 'happy:eyes': 0.35, 'surprised:brows': 0.3 } satisfies Expression;
const ASKING = { 'relaxed:mouth': 0.85, 'surprised:eyes': 0.4, 'surprised:brows': 0.8 } satisfies Expression;
const GLAD = { 'happy:mouth': 1, 'happy:eyes': 0.7, 'surprised:brows': 0.3 } satisfies Expression;
export const CHEER = { 'laugh:eyes': 1, 'laugh:brows': 1, 'happy:mouth': 1, 'embarrassed:blush': 1 } satisfies Expression;

export const ACTS = {
  idle: { left: 'down', right: 'down', face: CONTENT },
  wait: { left: 'foldedOver', right: 'foldedUnder', face: CONTENT, tilt: [0, 0.03] },
  hello: { left: 'down', right: 'wave', face: GLAD, tilt: [0, -0.09], lean: [0.01, 0, -0.03] },
  listen: { left: 'foldedOver', right: 'foldedUnder', face: { 'relaxed:mouth': 0.8, 'surprised:eyes': 0.25, 'surprised:brows': 0.5 }, tilt: [0.05, 0.07], lean: [0.05, 0, 0] },
  think: { left: 'across', right: 'chin', face: { 'pout:mouth': 0.45, 'smug:brows': 0.7 }, look: 'up', tilt: [0, -0.07], lean: [-0.02, -0.06, 0.02] },
  work: { left: 'book', right: 'pen', face: { 'pout:brows': 0.3, 'relaxed:mouth': 0.7 }, look: 'book', tilt: [0.04, 0.02], lean: [0.05, 0, 0], pace: 11, book: true },
  talk: { left: 'talkLow', right: 'down', face: SPEAKING, tilt: [0, 0.03] },
  talkBoth: { left: 'talkLow', right: 'talkLow', face: SPEAKING, lean: [0.03, 0, 0] },
  explain: { left: 'talkHigh', right: 'across', face: EXPLAINING, tilt: [0, -0.04], lean: [0.01, 0.05, 0] },
  heart: { left: 'down', right: 'heart', face: { 'happy:mouth': 0.8, 'relaxed:eyes': 0.4 }, tilt: [0.03, 0.06] },
  present: { left: 'present', right: 'foldedUnder', face: SHOWING, look: 'board', lean: [0, 0.1, -0.03], turn: 0.24, pace: 7 },
  ask: { left: 'present', right: 'heart', face: ASKING, look: 'board', tilt: [0.02, 0.11], lean: [0.04, 0.05, 0.02], turn: 0.16 },
  worry: { left: 'across', right: 'cheek', face: { 'sad:brows': 1, 'sad:mouth': 1, 'relaxed:eyes': 0.2 }, tilt: [0.06, -0.07], lean: [-0.03, 0, 0.02], pace: 11 },
  happy: { left: 'heartOver', right: 'heart', face: GLAD, tilt: [0, 0.1], lean: [-0.02, 0, 0], pace: 11 },
} satisfies Record<MascotAct, Act>;

export const NEAR_ACTS = new Map<MascotAct, Act>([
  ['present', { left: 'talkLow', right: 'foldedUnder', face: SHOWING, look: 'board', lean: [0, 0.08, -0.02], turn: 0.16 }],
  ['ask', { left: 'talkLow', right: 'heart', face: ASKING, look: 'board', tilt: [0.02, 0.11], lean: [0.04, 0.05, 0.02], turn: 0.12 }],
]);

export const FACES: Face[] = [
  'happy:eyes', 'happy:mouth', 'laugh:eyes', 'laugh:brows', 'relaxed:eyes', 'relaxed:mouth', 'surprised:eyes', 'surprised:brows',
  'smug:brows', 'pout:brows', 'pout:mouth', 'sad:brows', 'sad:mouth', 'embarrassed:blush',
];
export const MOUTHS = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;

export const AIR = {
  claude: { down: [0.03, 0.004, 0.014], fold: [0, 0.012, 0.026], book: 0, elbow: HOLDS.book.pole },
  astra: { down: [0.055, 0.012, 0.02], fold: [0, 0.018, 0.03], book: 0.04, elbow: [1, -0.4, 0] },
  whale: { down: [0.01, 0, 0.008], fold: [0, 0.01, 0.04], book: 0, elbow: HOLDS.book.pole },
} satisfies Record<MascotId, { down: Vec3; fold: Vec3; book: number; elbow: Vec3 }>;
