import type { MascotId } from '../../index';
import type { BakedRig, Vec3 } from '../baked/types';

const HANGING = new Map([['whale', new Map([['hairSide', { front: 0.06, radius: 0.028 }]])]]);

const settings = (id: MascotId, baked: BakedRig['physics']) =>
  Object.fromEntries(Object.entries(baked).map(([group, own]) => [group, { ...own, ...HANGING.get(id)?.get(group) }]));

export function createRig(baked: BakedRig, id: MascotId) {
  const index = Object.fromEntries(baked.bones.map((bone, i) => [bone.name, i]));
  const levels = baked.skirtLevels;
  return {
    ...baked,
    index,
    spec: { physics: settings(id, baked.physics), layers: baked.layers, behind: baked.behind, finger: baked.finger },
    position(name: string): Vec3 {
      const bone = baked.bones[index[name]];
      if (!bone) throw new Error(`unknown bone: ${name}`);
      return bone.position;
    },
    skirtAt(y: number) {
      if (y >= levels[0].y) return { ...levels[0], y };
      for (let i = 1; i < levels.length; i++) {
        const hi = levels[i - 1];
        const lo = levels[i];
        if (y >= lo.y) {
          const t = (hi.y - y) / (hi.y - lo.y);
          const mix = (a: number, b: number) => a + (b - a) * t;
          return { y, rx: mix(hi.rx, lo.rx), rz: mix(hi.rz, lo.rz), cz: mix(hi.cz, lo.cz) };
        }
      }
      return { ...levels[levels.length - 1], y };
    },
  };
}

export type Rig = ReturnType<typeof createRig>;
