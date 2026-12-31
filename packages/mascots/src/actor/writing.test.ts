import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import type { MascotId } from '../../index';
import { decodeMascot } from '../baked/format';
import { createCharacter } from '../character/character';
import { createPlaceLight } from '../character/materials';
import { createPhysics } from '../physics/index.js';
import { createActor } from './actor';

const random = Math.random;
beforeAll(() => {
  Math.random = () => 0.5;
});
afterAll(() => {
  Math.random = random;
});

const FRAME = 1 / 60;
const point = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function boxes(held: THREE.Object3D) {
  const found: { mesh: THREE.Mesh; box: THREE.Box3 }[] = [];
  held.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshToonMaterial)) return;
    mesh.geometry.computeBoundingBox();
    found.push({ mesh, box: mesh.geometry.boundingBox });
  });
  return found;
}

function writer(id: MascotId) {
  const file = gunzipSync(readFileSync(join(import.meta.dir, '../../assets', `${id}.bin`)));
  const data = decodeMascot(new Uint8Array(file).buffer, id);
  const place = createPlaceLight();
  const character = createCharacter(data, data.maps.map(() => new THREE.Texture()), place);
  const physics = createPhysics({ character, spec: character.rig, solids: data.solids });
  const actor = createActor({ id, character, physics, dispose: () => character.dispose() }, place);
  const { leftHand, rightHand, head } = character.bones;
  const propIn = (hand: THREE.Object3D) => {
    const prop = hand.children.find((child) => child instanceof THREE.Group);
    if (!prop) throw new Error('her hand is empty');
    return prop;
  };
  const top = Math.max(...boxes(propIn(leftHand)).map(({ box }) => box.max.y));
  const pages = boxes(propIn(leftHand)).filter(({ box }) => box.max.y === top);
  const [tip] = boxes(propIn(rightHand)).sort((a, b) => a.box.min.y - b.box.min.y);
  const targets = { reader: point(0, 1.36, 3.1), board: point(0.9, 1.35, 0.75), list: point(-0.95, 1, 0.95), book: point(0.02, 1.04, 0.36), up: point(-0.62, 1.86, 1.1), down: point(0, 0.9, 0.8) };
  actor.play('work');

  return {
    actor,
    step(moves = true) {
      actor.update(FRAME, { x: 0, spin: 0, targets, mouth: {}, talking: false, moves, near: true, bust: false });
      character.root.updateMatrixWorld(true);
    },
    nib() {
      const nib = tip.mesh.localToWorld(point(0, tip.box.min.y, 0));
      const over = pages.map(({ mesh, box }) => {
        const at = mesh.worldToLocal(nib.clone());
        const inside = at.x > box.min.x && at.x < box.max.x && at.z > box.min.z && at.z < box.max.z;
        return { gap: at.y - box.max.y, inside, along: -at.x };
      });
      return over.find(({ inside }) => inside) ?? over[0];
    },
    awayFromHer() {
      const eyes = head.getWorldPosition(point(0, 0, 0)).add(point(0, 0.075, 0.08));
      return Math.max(...pages.map(({ mesh }) => {
        const normal = point(0, 1, 0).transformDirection(mesh.matrixWorld);
        return THREE.MathUtils.radToDeg(normal.angleTo(eyes.clone().sub(mesh.getWorldPosition(point(0, 0, 0)))));
      }));
    },
  };
}

test.each(['claude', 'astra', 'whale'] as const)('%s writes on the page of a book that is open towards her', (id) => {
  const { actor, step, nib, awayFromHer } = writer(id);
  for (let time = 0; time < 1.5; time += FRAME) step();

  const seen: ReturnType<typeof nib>[] = [];
  let away = 0;
  for (let time = 0; time < 12; time += FRAME) {
    step();
    seen.push(nib());
    away = Math.max(away, awayFromHer());
  }
  const strokes = seen.filter(({ gap }) => Math.abs(gap) < 0.0004);
  const written = seen.slice(1).reduce((sum, at, i) => (strokes.includes(at) && strokes.includes(seen[i]) ? sum + at.along - seen[i].along : sum), 0);

  expect(away).toBeLessThan(50);
  expect(Math.min(...seen.map(({ gap }) => gap))).toBeGreaterThan(0);
  expect(Math.max(...seen.map(({ gap }) => gap))).toBeGreaterThan(0.01);
  expect(strokes.length / seen.length).toBeGreaterThan(0.5);
  expect(strokes.every(({ inside }) => inside)).toBe(true);
  expect(written).toBeGreaterThan(0.1);
  actor.dispose();
}, 30_000);

test('without motion she stands with the nib on the page', () => {
  const { actor, step, nib } = writer('claude');
  for (let i = 0; i < 20; i++) step(false);
  const { gap, inside } = nib();
  expect(inside).toBe(true);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(0.0004);
  actor.dispose();
});
