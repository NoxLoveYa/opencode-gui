import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeMascot } from '../baked/format';
import { createLayers } from './layers';

const RUFFLES = ['left shoulderRuffle', 'right shoulderRuffle'];
const LOCKS = ['left hairSide', 'right hairSide'];
const HANDS = ['left hand', 'right hand'];

test.each([
  ['claude', [...LOCKS, ...HANDS, 'left capelet', 'right capelet', 'left chest', 'right chest']],
  ['astra', [...RUFFLES, ...HANDS]],
  ['whale', [...RUFFLES, ...LOCKS, ...HANDS, 'left neckBow', 'right neckBow', 'left chest', 'right chest']],
] as const)('every layer of %s is found in her baked file', (id, expected) => {
  const file = gunzipSync(readFileSync(join(import.meta.dir, '../../assets', `${id}.bin`)));
  const data = decodeMascot(new Uint8Array(file).buffer, id);
  const groups = new Map(data.rig.chains.flatMap(({ bones, group }) => bones.map((bone) => [bone, group])));
  const layer = createLayers(data);
  const found = new Set<string>();
  const thumbs = { left: 0, right: 0 };
  for (const part of data.parts) {
    const behind = layer(part);
    if (!behind) continue;
    for (let i = 0; i < behind.length / 2; i++) {
      const surface = behind[i * 2];
      const line = behind[i * 2 + 1];
      if (surface === 0 && line === 0) continue;
      const weights = part.skinWeight.subarray(i * 4, i * 4 + 4);
      const bone = data.rig.bones[part.skinIndex[i * 4 + weights.indexOf(Math.max(...weights))]].name;
      const side = part.position[i * 3] > 0 ? 'left' : 'right';
      const hand = /^(left|right)(Hand|Thumb|Index|Middle|Ring|Little)/.test(bone);
      found.add(`${side} ${groups.get(bone) ?? (hand ? 'hand' : bone)}`);
      if (!hand) continue;
      expect(surface).toBe(0);
      if (line > 0.003) thumbs[side]++;
    }
  }
  expect([...found]).toEqual(expect.arrayContaining([...expected]));
  expect([thumbs.left > 0, thumbs.right > 0]).toEqual([true, true]);
});
