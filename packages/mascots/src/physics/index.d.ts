import type { Bone } from 'three';
import type { Rig } from '../character/rig';
import type { BakedSolids } from '../baked/types';

export function createPhysics(options: {
  character: { bones: { [name: string]: Bone } };
  spec: Rig;
  solids: BakedSolids;
}): {
  step(dt: number): void;
  reset(): void;
};
