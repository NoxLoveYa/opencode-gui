import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { MascotId } from '../../index';
import { decodeMascot } from '../baked/format';
import type { BakedPart, Vec3 } from '../baked/types';
import { createLayers } from './layers';

type Where = (x: number, y: number, z: number) => boolean;

const anywhere: Where = () => true;

function load(id: MascotId) {
  const file = gunzipSync(readFileSync(join(import.meta.dir, '../../assets', `${id}.bin`)));
  const data = decodeMascot(new Uint8Array(file).buffer, id);
  const layer = createLayers(data);
  const pushes = new Map(data.parts.map((part) => [part.name, layer(part)]));
  return (name: string, seed: Vec3, where: Where = anywhere) => {
    const part = data.parts.find((other) => other.name === name);
    if (!part) throw new Error(`no part ${name} on ${id}`);
    const push = pushes.get(name);
    const found = [1, -1].flatMap((side) => pieceAt(part, [seed[0] * side, seed[1], seed[2]]))
      .filter((i) => where(Math.abs(part.position[i * 3]), part.position[i * 3 + 1], part.position[i * 3 + 2]));
    if (found.length === 0) throw new Error(`nothing of ${name} on ${id} is there`);
    const range = (offset: number) => {
      const own = found.map((i) => Math.round((push?.[i * 2 + offset] ?? 0) * 1e4) / 10 + 0);
      return [Math.min(...own), Math.max(...own)];
    };
    return { surface: range(0), line: range(1) };
  };
}

function pieceAt({ position, index }: BakedPart, seed: Vec3) {
  const count = position.length / 3;
  const place = Array.from({ length: count }, (_, i) => position.subarray(i * 3, i * 3 + 3).join());
  const far = Array.from({ length: count }, (_, i) => Math.hypot(...seed.map((v, axis) => v - position[i * 3 + axis])));
  const nearest = far.indexOf(Math.min(...far));
  expect(far[nearest]).toBeLessThan(0.002);
  const piece = new Set([place[nearest]]);
  for (let size = 0; size !== piece.size;) {
    size = piece.size;
    for (let t = 0; t < index.length; t += 3) {
      const corners = [place[index[t]], place[index[t + 1]], place[index[t + 2]]];
      if (corners.some((corner) => piece.has(corner))) for (const corner of corners) piece.add(corner);
    }
  }
  return place.flatMap((own, i) => (piece.has(own) ? [i] : []));
}

const both = (from: number, to: number) => ({ surface: [from, to], line: [from, to] });
const STAYS = both(0, 0);

test('Claude keeps the blouse under her capelet and the capelet under her bow', () => {
  const at = load('claude');
  const capelet: Vec3 = [0.016, 1.297, 0.081];
  expect(at('body:cream', capelet, (x, y, z) => x < 0.1 && y > 1.19 && y < 1.25 && z > 0.07)).toEqual(both(27, 27));
  expect(at('body:cream', capelet, (x, y, z) => x < 0.105 && y < 1.17 && z > 0.07)).toEqual(both(22.2, 22.3));
  expect(at('body:cream', capelet, (x) => x > 0.145)).toEqual(STAYS);
  expect(at('body:cream', capelet, (_, y) => y > 1.27)).toEqual(STAYS);
  const blouse: Vec3 = [0, 1.312, 0.062];
  expect(at('body:cream', blouse, (x, y, z) => x < 0.075 && y < 1.25 && y > 1.14 && z > 0.07)).toEqual(both(54, 54));
  expect(at('body:cream', blouse, (_, y, z) => y < 1.11 && z > 0.07)).toEqual(both(44, 44));
  expect(at('body:cream', blouse, (_, y) => y > 1.28)).toEqual(STAYS);
  const lock: Vec3 = [0.088, 1.302, 0.094];
  expect(at('hair', lock, (_, y) => y > 1.299 && y < 1.303)).toEqual(both(-14, -14));
  expect(at('hair', lock, (_, y) => y < 1.26)).toEqual(STAYS);
  expect(at('hair', [0.0934, 1.0886, 0.1296], (_, y) => y < 1.26 || y > 1.36)).toEqual(STAYS);
  expect(at('body:sash', [0.0288, 1.2592, 0.1422])).toEqual(STAYS);
  expect(at('body:sash', [0.0317, 1.2327, 0.1431])).toEqual(STAYS);
});

test('the whale keeps her locks over the apron and her blouse under the bow tails', () => {
  const at = load('whale');
  const lock: Vec3 = [0.0975, 1.2542, 0.0997];
  expect(at('hair', lock, (_, y) => y > 1.285 && y < 1.3)).toEqual(both(-20, -20));
  expect(at('hair', lock, (_, y) => y < 1.25)).toEqual(both(-11, -11));
  expect(at('hair', lock, (_, y) => y > 1.36)).toEqual(STAYS);
  const loop: Vec3 = [0.0655, 1.2698, 0.1149];
  expect(at('body:ribbon', loop, (x, y) => x > 0.066 && y > 1.26)).toEqual(both(-18, -18));
  expect(at('body:ribbon', loop, (x) => x < 0.045)).toEqual(STAYS);
  const tail: Vec3 = [0.0398, 1.211, 0.1351];
  expect(at('body:ribbon', tail, (x, y) => x > 0.03 && y < 1.22)).toEqual(both(-6, -6));
  expect(at('body:ribbon', tail, (_, y) => y > 1.245)).toEqual(STAYS);
  const blouse: Vec3 = [0.0239, 1.2512, 0.1113];
  const bodice: Vec3 = [0, 1.15, 0.135];
  const front: Where = (x, y, z) => x < 0.045 && y > 1.235 && y < 1.27 && z > 0.06;
  expect(at('body:white', blouse, front)).toEqual(both(14, 14));
  expect(at('body:navy', bodice, front)).toEqual(both(14, 14));
  expect(at('body:navy', [0, 1.2518, 0.115])).toEqual(both(14, 14));
  expect(at('body:navy', bodice, (_, y) => y < 1.201)).toEqual(STAYS);
  expect(at('body:navy', [0, 1.1473, 0.1374])).toEqual(STAYS);
  expect(at('body:navy', [0, 1.1028, 0.1247])).toEqual(STAYS);
  expect(at('body:white', [0.0861, 1.2347, 0.0836])).toEqual(STAYS);
  expect(at('body:white', [0.1021, 1.2277, 0.0868])).toEqual({ surface: [0, 0], line: [12, 12] });
});

test('only the outline of the shoulder ruffles goes back on Astra', () => {
  expect(load('astra')('body:white', [0.1009, 1.2202, 0.0721])).toEqual({ surface: [0, 0], line: [4, 4] });
});

test.each(['claude', 'astra', 'whale'] as const)('only the outline at the fold of the thumb goes back on %s', (id) => {
  const at = load(id);
  const thumb: Vec3 = [0.628, 1.249, 0.042];
  const fold: Where = (x, y, z) => Math.hypot(x - thumb[0], y - thumb[1], z - thumb[2]) < 0.006;
  expect(at('body:skin', thumb, fold)).toEqual({ surface: [0, 0], line: [4, 4] });
  expect(at('body:skin', thumb, (x, y, z) => Math.hypot(x - thumb[0], y - thumb[1], z - thumb[2]) > 0.016)).toEqual(STAYS);
});