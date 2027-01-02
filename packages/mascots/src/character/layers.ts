import type { MascotId } from '../../index';
import type { BakedMascot, BakedPart } from '../baked/types';

interface Push {
  surface: number;
  line: number;
}
type Layer = (x: number, y: number, z: number) => Push;

const slope = (v: number, from: number, to: number) => Math.min(1, Math.max(0, (v - from) / (to - from)));
const ramp = (v: number, from: number, to: number) => {
  const k = slope(v, from, to);
  return k * k * (3 - 2 * k);
};
const both = (push: number): Push => ({ surface: push, line: push });
const outline = (push: number): Layer => () => ({ surface: 0, line: push });

const TORSO = 'torso';
const HAND = 'hand';
const THUMB_FOLD = [0.628, 1.249, 0.042] as const;
const hand: Layer = (x, y, z) => {
  const away = Math.hypot(Math.abs(x) - THUMB_FOLD[0], y - THUMB_FOLD[1], z - THUMB_FOLD[2]);
  return { surface: 0, line: 0.004 * ramp(-away, -0.016, -0.006) };
};

const claudeCapelet: Layer = (x, y, z) => {
  const depth = 0.022 + 0.005 * ramp(y, 1.165, 1.185);
  return both(depth * ramp(-Math.abs(x), -0.145, -0.11) * ramp(-y, -1.27, -1.25) * ramp(z, 0.04, 0.07));
};
const claudeBlouse: Layer = (x, y, z) => {
  const depth = 0.044 + 0.01 * ramp(y, 1.11, 1.14) * ramp(-Math.abs(x), -0.095, -0.075);
  return both(depth * ramp(-y, -1.28, -1.25) * ramp(z, 0.03, 0.07));
};
const whaleBlouse: Layer = (x, y, z) =>
  both(0.014 * ramp(-Math.abs(x), -0.065, -0.045) * ramp(-y, -1.3, -1.27) * slope(y, 1.2, 1.231) * ramp(z, 0.03, 0.06));
const whaleBow: Layer = (x, y) => {
  const loop = 0.018 * ramp(Math.abs(x), 0.045, 0.066) * ramp(y, 1.246, 1.26);
  const tail = 0.006 * ramp(Math.abs(x), 0.01, 0.03) * ramp(-y, -1.245, -1.22);
  return both(-loop - tail);
};

const LAYERS = {
  claude: new Map([
    ['capelet', claudeCapelet],
    ['hairSide', (_, y) => both(-0.014 * ramp(-y, -1.36, -1.3) * ramp(y, 1.26, 1.3))],
    [TORSO, claudeBlouse],
    [HAND, hand],
  ]),
  astra: new Map([['shoulderRuffle', outline(0.004)], [HAND, hand]]),
  whale: new Map([
    ['shoulderRuffle', outline(0.012)],
    ['hairSide', (_, y) => both(-(0.011 + 0.009 * ramp(y, 1.25, 1.285)) * ramp(-y, -1.36, -1.3))],
    ['neckBow', whaleBow],
    [TORSO, whaleBlouse],
    [HAND, hand],
  ]),
} satisfies Record<MascotId, Map<string, Layer>>;

const BODY = new Map([['chest', TORSO], ['leftHand', HAND], ['rightHand', HAND]]);

function findPieces({ position, index }: BakedPart) {
  const count = position.length / 3;
  const places = new Map<string, number>();
  const up = Int32Array.from({ length: count }, (_, i) => {
    const place = `${position[i * 3]},${position[i * 3 + 1]},${position[i * 3 + 2]}`;
    const first = places.get(place) ?? i;
    places.set(place, first);
    return first;
  });
  const top = (i: number) => {
    let at = i;
    while (up[at] !== at) at = up[at] = up[up[at]];
    return at;
  };
  for (let t = 0; t < index.length; t += 3) {
    up[top(index[t + 1])] = top(index[t]);
    up[top(index[t + 2])] = top(index[t]);
  }
  return Int32Array.from({ length: count }, (_, i) => top(i));
}

export function createLayers({ id, rig }: BakedMascot) {
  const layers = LAYERS[id];
  const groups = new Map(rig.chains.flatMap(({ bones, group }) => bones.map((bone) => [bone, group])));
  const named = rig.bones.map(({ name }) => groups.get(name) ?? BODY.get(name) ?? null);

  return (part: BakedPart): Float32Array | null => {
    if (part.name !== 'hair' && !part.name.startsWith('body:')) return null;
    const { position, skinIndex, skinWeight } = part;
    const pieces = findPieces(part);
    const kinds = new Map<number, string>();
    skinIndex.forEach((bone, n) => {
      const kind = skinWeight[n] > 0 ? named[bone] : null;
      const piece = pieces[Math.floor(n / 4)];
      if (kind && (groups.has(rig.bones[bone].name) || !kinds.has(piece))) kinds.set(piece, kind);
    });
    if (![...kinds.values()].some((kind) => layers.has(kind))) return null;
    const behind = new Float32Array(pieces.length * 2);
    pieces.forEach((piece, i) => {
      const layer = layers.get(kinds.get(piece) ?? '');
      if (!layer) return;
      const { surface, line } = layer(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]);
      behind.set([surface, line], i * 2);
    });
    return behind;
  };
}
