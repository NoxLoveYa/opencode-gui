import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import type { MascotAct, MascotId } from '../../index';
import { decodeMascot } from '../baked/format';
import { createCharacter, type Character } from '../character/character';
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
const HANDS = /Hand|Thumb|Index|Middle|Ring|Little/;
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

function handSkin({ root }: Character) {
  const skin = root.children.find((mesh) => mesh.name === 'body:skin');
  if (!(skin instanceof THREE.SkinnedMesh)) throw new Error('she has no skin');
  const { skinIndex, skinWeight } = skin.geometry.attributes;
  const ofHands: number[] = [];
  for (let i = 0; i < skinIndex.count; i++) {
    const most = [0, 1, 2, 3].reduce((a, b) => (skinWeight.getComponent(i, b) > skinWeight.getComponent(i, a) ? b : a));
    if (HANDS.test(skin.skeleton.bones[skinIndex.getComponent(i, most)].name)) ofHands.push(i);
  }
  return () => {
    skin.skeleton.update();
    return ofHands.map((i) => skin.getVertexPosition(i, point(0, 0, 0)).applyMatrix4(skin.matrixWorld));
  };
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
  const props = [leftHand, rightHand].map(propIn);
  const solids = props.map(boxes);
  const skinOfHands = handSkin(character);
  actor.play('work');

  return {
    actor,
    sunk() {
      const skin = props.some(({ visible }) => visible) ? skinOfHands() : [];
      const [inBook, inPen] = solids.map((parts, n) => (props[n].visible ? parts : []).flatMap(({ mesh, box }) => {
        const size = mesh.getWorldScale(point(0, 0, 0)).x;
        const round = mesh.geometry instanceof THREE.CylinderGeometry ? mesh.geometry.parameters : null;
        return skin.map((at) => {
          const { x, y, z } = mesh.worldToLocal(at.clone());
          const fromEnds = Math.min(y - box.min.y, box.max.y - y);
          if (!round) return size * Math.min(fromEnds, x - box.min.x, box.max.x - x, z - box.min.z, box.max.z - z);
          const up = (y - box.min.y) / (box.max.y - box.min.y);
          return size * Math.min(fromEnds, THREE.MathUtils.lerp(round.radiusBottom, round.radiusTop, up) - Math.hypot(x, z));
        });
      }));
      return { book: Math.max(0, ...inBook), pen: Math.max(0, ...inPen) };
    },
    step({ moves = true, dt = FRAME, bust = false } = {}) {
      const motion = actor.update(dt, { x: 0, spin: 0, targets, mouth: {}, talking: false, moves, near: true, bust });
      character.root.updateMatrixWorld(true);
      return motion;
    },
    hand: () => rightHand.getWorldPosition(point(0, 0, 0)),
    turn: () => rightHand.getWorldQuaternion(new THREE.Quaternion()),
    shown: () => props.map(({ visible }) => visible),
    sound: () => Object.values(character.bones).every((bone) => bone.matrixWorld.elements.every(Number.isFinite)),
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
  for (let i = 0; i < 20; i++) step({ moves: false });
  const { gap, inside } = nib();
  expect(inside).toBe(true);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(0.0004);
  actor.dispose();
});

test.each(['claude', 'astra', 'whale'] as const)('no finger of %s is in the book or the pen while they come and go', (id) => {
  const { actor, step, sunk } = writer(id);
  const deepest = { book: 0, pen: 0 };
  const play = (act: MascotAct, seconds: number) => {
    actor.play(act);
    for (let time = 0; time < seconds; time += FRAME) {
      step();
      const { book, pen } = sunk();
      deepest.book = Math.max(deepest.book, book);
      deepest.pen = Math.max(deepest.pen, pen);
    }
  };
  for (const act of ['wait', 'talk', 'think', 'happy'] as const) {
    play(act, 1.2);
    play('work', 1.5);
  }
  for (const seconds of [0.1, 0.25, 0.45]) {
    play('wait', seconds);
    play('work', seconds);
    play('worry', seconds);
    play('work', 1.5);
  }

  expect(deepest.book).toBeLessThan(0.0005);
  expect(deepest.pen).toBeLessThan(0.0005);
  actor.dispose();
}, 60_000);

function largestStep(frames: number, hand: () => THREE.Vector3, step: () => void) {
  let before = hand();
  let largest = 0;
  for (let i = 0; i < frames; i++) {
    step();
    const at = hand();
    largest = Math.max(largest, at.distanceTo(before));
    before = at;
  }
  return largest;
}

test('a redraw that takes no time while she writes leaves her pose sound', () => {
  const { actor, step, sound } = writer('claude');
  for (let i = 0; i < 90; i++) step();
  step({ dt: 0 });
  actor.play('wait');
  for (let i = 0; i < 60; i++) {
    step();
    expect(sound()).toBe(true);
  }
  actor.dispose();
});

test('leaving work after one frame does not fling her hand', () => {
  const { actor, step, hand } = writer('claude');
  actor.play('wait');
  for (let i = 0; i < 90; i++) step();
  actor.play('work');
  step();
  actor.play('wait');
  expect(largestStep(30, hand, step)).toBeLessThan(0.03);
  actor.dispose();
});

test.each(['claude', 'astra', 'whale'] as const)('the pen hand of %s does not jump when close-up comes and goes', (id) => {
  const { actor, step, hand } = writer(id);
  for (let i = 0; i < 180; i++) step();
  let largest = 0;
  for (const [bust, frames] of [[true, 120], [false, 180], [true, 6], [false, 60]] as const) {
    actor.settle();
    largest = Math.max(largest, largestStep(frames, hand, () => step({ bust })));
  }
  expect(largest).toBeLessThan(0.022);
  actor.dispose();
}, 30_000);

test('she is in her new pose at once when she comes back from hiding', () => {
  const { actor, step, hand } = writer('claude');
  actor.play('wait');
  for (let i = 0; i < 90; i++) step();
  actor.play('idle');
  actor.settle(true);
  step();
  expect(largestStep(6, hand, step)).toBeLessThan(0.01);
  actor.dispose();
});

test('the full frame rate holds while anything of her writing moves', () => {
  const { actor, step, nib } = writer('claude');
  const run = (seconds: number, bust = false) => {
    let before = nib();
    return Array.from({ length: Math.round(seconds / FRAME) }, () => {
      const motion = step({ bust });
      const at = nib();
      const moved = Math.hypot(at.along - before.along, at.gap - before.gap);
      before = at;
      return { motion, moved };
    });
  };
  run(3);
  const writing = run(12);
  const closing = run(3, true);
  const opening = run(1.2);

  expect(writing.filter(({ motion, moved }) => moved > 0.0002 && motion !== 'lively')).toEqual([]);
  expect(writing.filter(({ motion }) => motion === 'calm').length).toBeGreaterThan(30);
  expect(closing.slice(0, 20).filter(({ motion }) => motion !== 'lively')).toEqual([]);
  expect(closing.slice(-60).filter(({ motion }) => motion !== 'calm')).toEqual([]);
  expect(opening.filter(({ motion }) => motion !== 'lively')).toEqual([]);
  for (let i = 0; i < 60; i++) step({ moves: false });
  expect(step({ moves: false })).toBe('resting');
  actor.dispose();
}, 30_000);

test('back at work before her hand is released, it does not jolt and her pauses are calm again', () => {
  const { actor, step, turn } = writer('claude');
  for (let i = 0; i < 180; i++) step();
  actor.play('wait');
  for (let i = 0; i < 6; i++) step();
  const before = turn();
  actor.play('work');
  step();
  expect(THREE.MathUtils.radToDeg(before.angleTo(turn()))).toBeLessThan(0.1);
  let calm = 0;
  for (let i = 0; i < 1200; i++) if (step() === 'calm') calm++;
  expect(calm).toBeGreaterThan(60);
  actor.dispose();
}, 30_000);

test.each([[2, 1], [13, 30]])('the pen is never out without the book, closed %i frames into opening for %i', (frames, away) => {
  const { actor, step, shown } = writer('claude');
  actor.play('wait');
  for (let i = 0; i < 90; i++) step();
  actor.play('work');
  const seen: boolean[][] = [];
  let open = 0;
  for (let i = 0; i < 180 && open < frames; i++) {
    step();
    seen.push(shown());
    if (shown()[0]) open++;
  }
  expect(open).toBe(frames);
  actor.play('wait');
  for (let i = 0; i < away; i++) {
    step();
    seen.push(shown());
  }
  actor.play('work');
  for (let i = 0; i < 60; i++) {
    step();
    seen.push(shown());
  }
  actor.play('wait');
  for (let i = 0; i < 30; i++) {
    step();
    seen.push(shown());
  }
  expect([seen.some(([book]) => book), seen.some(([, pen]) => pen)]).toEqual([true, true]);
  expect(seen.filter(([book, pen]) => pen && !book)).toEqual([]);
  expect(seen.at(-1)).toEqual([false, false]);
  actor.dispose();
});
