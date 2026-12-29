import type { Character } from '../character/character';
import { CLOSES, FACES, MOUTHS, type Act, type Face, type Look, type Visemes } from './acts';

const SEEN = 0.004;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Moment {
  act: string;
  since: number;
  pose: Act;
  look: Look;
  mouth: Visemes;
  talking: boolean;
}

export function createFace(character: Character) {
  let lids = -1.5;
  let lidsBefore = lids;
  const face: Partial<Record<Face, number>> = {};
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
    update(dt: number, { act, since, pose, look, mouth: heard, talking }: Moment): boolean {
      const shut = blink(dt);
      let moved = lids > 0 || lids < lidsBefore;
      lidsBefore = lids;
      const speakOver = talking ? 0.45 : 1;
      let closes = 1;
      for (const name of FACES) {
        let to = pose.face?.[name] ?? 0;
        if (act === 'happy' && since > 1.5) {
          if (name === 'happy') to = 0;
          if (name === 'smile') to = 1;
          if (name === 'bright') to = 0.4;
        }
        if (name === 'smile' || name === 'relaxed') to *= speakOver;
        const before = face[name] ?? to;
        const weight = before + (to - before) * (1 - Math.exp(-dt * 9));
        face[name] = weight;
        moved ||= Math.abs(to - weight) > SEEN;
        closes += weight * (CLOSES[name] - 1);
        character.setExpression(name, weight);
      }
      const lid = (face.happy ?? 0) > 0.6 ? 0 : shut * Math.max(0, closes);
      character.setExpression('blink', Math.max(lid, look === 'book' ? 0.44 : look === 'down' ? 0.55 : 0));
      for (const viseme of MOUTHS) {
        const gap = (heard[viseme] ?? 0) - mouth[viseme];
        moved ||= Math.abs(gap) > SEEN;
        mouth[viseme] += gap * (1 - Math.exp(-dt * 24));
        character.setExpression(viseme, mouth[viseme]);
      }
      return moved;
    },
  };
}
