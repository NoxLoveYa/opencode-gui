import type { MascotAct, MascotId, MascotViewOptions } from '../../index';
import type { HoldName } from './holds';

export type Look = 'reader' | 'board' | 'list' | 'book' | 'up' | 'down';
export type Face = 'happy' | 'relaxed' | 'smile' | 'bright' | 'concern';
export type Visemes = ReturnType<MascotViewOptions['mouth']>['visemes'];

export interface Act {
  left: HoldName;
  right: HoldName;
  lean?: [number, number, number];
  tilt?: [number, number];
  face?: Partial<Record<Face, number>>;
  look?: Look;
  pace?: number;
  turn?: number;
  book?: boolean;
}

export const ACTS = {
  idle: { left: 'down', right: 'down', face: { smile: 0.8, bright: 0.25 } },
  wait: { left: 'foldedOver', right: 'foldedUnder', face: { smile: 0.85, bright: 0.25 }, tilt: [0, 0.03] },
  hello: { left: 'down', right: 'wave', face: { relaxed: 0.5, bright: 0.9 }, tilt: [0, -0.09], lean: [0.01, 0, -0.03] },
  listen: { left: 'foldedOver', right: 'foldedUnder', face: { smile: 0.4, bright: 0.6 }, tilt: [0.05, 0.07], lean: [0.05, 0, 0] },
  think: { left: 'across', right: 'chin', face: { bright: 0.2 }, look: 'up', tilt: [0, -0.07], lean: [-0.02, -0.06, 0.02] },
  work: { left: 'book', right: 'pen', face: { smile: 0.5, bright: 0.5 }, look: 'book', tilt: [0.04, 0.02], lean: [0.05, 0, 0], book: true },
  talk: { left: 'talkLow', right: 'down', face: { smile: 0.8, bright: 0.45 }, tilt: [0, 0.03] },
  talkBoth: { left: 'talkLow', right: 'talkLow', face: { smile: 0.8, bright: 0.5 }, lean: [0.03, 0, 0] },
  explain: { left: 'talkHigh', right: 'across', face: { smile: 0.6, bright: 0.5 }, tilt: [0, -0.04], lean: [0.01, 0.05, 0] },
  heart: { left: 'down', right: 'heart', face: { smile: 1, relaxed: 0.12 }, tilt: [0.03, 0.06] },
  present: { left: 'present', right: 'foldedUnder', face: { smile: 0.9, bright: 0.4 }, look: 'board', lean: [0, 0.1, -0.03], turn: 0.24, pace: 7 },
  ask: { left: 'present', right: 'heart', face: { smile: 0.5, bright: 0.7 }, look: 'board', tilt: [0.02, 0.11], lean: [0.04, 0.05, 0.02], turn: 0.16 },
  worry: { left: 'across', right: 'cheek', face: { concern: 1 }, tilt: [0.06, -0.07], lean: [-0.03, 0, 0.02], pace: 11 },
  happy: { left: 'heartOver', right: 'heart', face: { happy: 0.85 }, tilt: [0, 0.1], lean: [-0.02, 0, 0], pace: 11 },
} satisfies Record<MascotAct, Act>;

export const NEAR_ACTS = new Map<MascotAct, Act>([
  ['present', { left: 'talkLow', right: 'foldedUnder', face: { smile: 0.9, bright: 0.4 }, look: 'board', lean: [0, 0.08, -0.02], turn: 0.16 }],
  ['ask', { left: 'talkLow', right: 'heart', face: { smile: 0.5, bright: 0.7 }, look: 'board', tilt: [0.02, 0.11], lean: [0.04, 0.05, 0.02], turn: 0.12 }],
]);

export const CLOSES = { happy: 0, relaxed: 0.7, smile: 1, bright: 1.1, concern: 1.04 } satisfies Record<Face, number>;
export const FACES: Face[] = ['happy', 'relaxed', 'smile', 'bright', 'concern'];
export const MOUTHS = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;

export const AIR = {
  claude: { down: [0.03, 0.004, 0.014], fold: [0, 0.012, 0.026] },
  astra: { down: [0.055, 0.012, 0.02], fold: [0, 0.018, 0.03] },
  whale: { down: [0.01, 0, 0.008], fold: [0, 0.01, 0.018] },
} satisfies Record<MascotId, { down: [number, number, number]; fold: [number, number, number] }>;
