import type { Vec3 } from '../baked/types';

export interface Hold {
  wrist: Vec3;
  pole: Vec3;
  palm: Vec3;
  reach: Vec3;
  curl: number[];
  grasp?: number;
  fingers?: { [joint: string]: Vec3 };
}

export const RELAXED = [0.8, 0.8, 1, 1.1, 1.2];
const OPEN = [0.2, 0.15, 0.3, 0.45, 0.6];
const SOFT = [0.5, 0.45, 0.65, 0.8, 0.95];

const PEN_GRIP: Hold['fingers'] = {
  IndexProximal: [0, -0.099, 0.835],
  IndexIntermediate: [0, 0, 0.728],
  IndexDistal: [0, 0, 0.429],
  MiddleProximal: [0, 0, 0.904],
  MiddleIntermediate: [0, 0, 0.803],
  MiddleDistal: [0, 0, 0.47],
  RingProximal: [0, -0.02, 1.2],
  RingIntermediate: [0, 0, 1.25],
  RingDistal: [0, 0, 0.7],
  LittleProximal: [0, -0.05, 1.3],
  LittleIntermediate: [0, 0, 1.35],
  LittleDistal: [0, 0, 0.75],
  ThumbMetacarpal: [0.289, -0.393, 0.275],
  ThumbProximal: [0, -0.196, 0.235],
  ThumbDistal: [0, 0.119, 0.33],
};

export const HOLDS = {
  down: { wrist: [0.292, 0.852, 0.06], pole: [0.6, 0, -0.8], palm: [-0.85, 0, -0.3], reach: [0.2, -1, 0.12], curl: RELAXED },
  foldedOver: { wrist: [0.088, 0.985, 0.212], pole: [1, -0.1, -0.35], palm: [-0.15, -0.5, -0.85], reach: [-0.86, -0.42, 0.1], curl: SOFT },
  foldedUnder: { wrist: [0.105, 0.99, 0.182], pole: [1, -0.1, -0.35], palm: [-0.1, -0.45, -0.9], reach: [-0.86, -0.45, 0.1], curl: SOFT },
  talkLow: { wrist: [0.262, 1.075, 0.235], pole: [0.7, -0.6, -0.4], palm: [-0.25, 0.75, 0.45], reach: [0.32, 0.12, 0.9], curl: OPEN },
  talkHigh: { wrist: [0.29, 1.18, 0.225], pole: [0.6, -0.8, -0.2], palm: [-0.3, 0.35, 0.85], reach: [0.35, 0.75, 0.4], curl: OPEN },
  present: { wrist: [0.462, 1.16, 0.17], pole: [0.1, -1, -0.35], palm: [-0.05, 0.72, 0.62], reach: [0.92, 0.22, 0.2], curl: [0.1, 0.05, 0.15, 0.3, 0.45] },
  chin: { wrist: [0.072, 1.235, 0.2], pole: [0.8, -0.8, 0.1], palm: [-0.35, 0.1, -0.9], reach: [-0.38, 0.95, -0.14], curl: [0.4, 0.35, 1.7, 2, 2.1] },
  across: { wrist: [-0.03, 1.09, 0.2], pole: [1, -0.5, -0.1], palm: [0, -0.35, -0.95], reach: [-0.97, 0.1, 0.1], curl: SOFT },
  heart: { wrist: [0.075, 1.15, 0.2], pole: [1, -0.6, 0], palm: [0, -0.1, -1], reach: [-0.9, 0.45, 0], curl: SOFT },
  heartOver: { wrist: [0.095, 1.125, 0.238], pole: [1, -0.6, 0], palm: [0, -0.1, -1], reach: [-0.88, 0.48, -0.04], curl: SOFT },
  book: { wrist: [0.059, 1.083, 0.227], pole: [0.9, -0.7, -0.1], palm: [0.025, 0.995, 0.097], reach: [-0.734, -0.048, 0.678], curl: [0.1, 0.25, 0.3, 0.35, 0.385], grasp: 12 },
  pen: { wrist: [0.133, 1.164, 0.242], pole: [1, -0.45, 0], palm: [-0.409, -0.908, -0.093], reach: [-0.685, 0.237, 0.689], curl: [1.6, 1.5, 1.8, 2, 2.1], grasp: 12, fingers: PEN_GRIP },
  cheek: { wrist: [0.085, 1.222, 0.205], pole: [0.8, -0.8, 0], palm: [-0.5, 0.1, -0.85], reach: [-0.32, 0.94, -0.12], curl: [0.8, 1.5, 1.6, 1.7, 1.8] },
  wave: { wrist: [0.352, 1.3, 0.16], pole: [0.5, -1, -0.1], palm: [-0.12, 0.05, 1], reach: [0.22, 1, 0.05], curl: [0.15, 0.1, 0.12, 0.2, 0.3] },
} satisfies { [name: string]: Hold };

export type HoldName = keyof typeof HOLDS;
