import type { Character } from '../character/character';
import { CHEER, FACES, MOUTHS, type Act, type Expression, type Look, type Visemes } from './acts';

const SEEN = 0.004;
const CHEERS = 1.5;
const LOWERED = new Map<Look, number>([['book', 0.44], ['down', 0.55]]);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Moment {
  act: string;
  since: number;
  pose: Act;
  look: Look;
  mouth: Visemes;
}

export function createFace(character: Pick<Character, 'blinks' | 'setExpression'>) {
  let lids = -1.5;
  let lidsBefore = lids;
  const face: Expression = {};
  const mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };

  function blink(dt: number) {
    lids += dt;
    if (lids > 0.27) lids = Math.random() < 0.16 ? -0.09 : -(1.7 + Math.random() * 3.4);
    if (lids <= 0) return 0;
    return lids < 0.07 ? lids / 0.07 : clamp(1 - (lids - 0.12) / 0.15, 0, 1);
  }

  return {
    coverChange() {
      if (lids < -0.4) lids = -0.05;
    },
    update(dt: number, { act, since, pose, look, mouth: heard }: Moment): boolean {
      const shut = blink(dt);
      let moved = lids > 0 || lids < lidsBefore;
      lidsBefore = lids;
      let spoken = 0;
      for (const viseme of MOUTHS) {
        const gap = (heard[viseme] ?? 0) - mouth[viseme];
        moved ||= Math.abs(gap) > SEEN;
        mouth[viseme] += gap * (1 - Math.exp(-dt * 24));
        spoken += mouth[viseme];
        character.setExpression(viseme, mouth[viseme]);
      }
      const worn: Expression = act === 'happy' && since < CHEERS ? CHEER : pose.face ?? {};
      const quiet = 1 - clamp(spoken, 0, 1);
      let closes = 1;
      for (const name of FACES) {
        const to = worn[name] ?? 0;
        const before = face[name] ?? to;
        const weight = before + (to - before) * (1 - Math.exp(-dt * 9));
        face[name] = weight;
        moved ||= Math.abs(to - weight) > SEEN;
        closes += weight * (character.blinks[name] - 1);
        character.setExpression(name, name.endsWith(':mouth') ? weight * quiet : weight);
      }
      character.setExpression('blink', Math.max(shut, LOWERED.get(look) ?? 0) * Math.max(0, closes));
      return moved;
    },
  };
}