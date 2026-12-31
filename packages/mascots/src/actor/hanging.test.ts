import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import type { MascotAct, MascotId } from '../../index';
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

// A 165 Hz display draws her every third frame, a little over two ticks of the solver apart, so that no two frames in
// a row fall alike on its ticks.
const FRAME = 3 / 165;
const TICK = 1 / 120;

function stand(id: MascotId) {
  const file = gunzipSync(readFileSync(join(import.meta.dir, '../../assets', `${id}.bin`)));
  const data = decodeMascot(new Uint8Array(file).buffer, id);
  const place = createPlaceLight();
  const character = createCharacter(data, data.maps.map(() => new THREE.Texture()), place);
  const physics = createPhysics({ character, spec: character.rig, solids: data.solids });
  return { data, place, character, physics };
}

// How her hair, ribbons and cloth go to and fro while she does one act after another, each for `seconds`. Each frame
// is held against the straight line through the frames before and after it: a swing bends that line the same way from
// one frame to the next, a shake turns it round. `share` is how often the worst of her parts shakes by more than 2 mm,
// `jerks` how many times anything on her is thrown by more than 16 mm.
function shaking(id: MascotId, acts: MascotAct[], seconds = 3) {
  const { data, place, character, physics } = stand(id);
  const actor = createActor({ id, character, physics, dispose: () => character.dispose() }, place);
  const chained = new Set(data.rig.chains.flatMap((chain) => chain.bones));
  const parents = new Map(data.rig.bones.map((bone) => [bone.name, bone.parent]));
  const hanging = data.rig.chains.flatMap((chain) => {
    let anchor = chain.bones[0];
    while (chained.has(anchor)) anchor = parents.get(anchor) ?? 'hips';
    return chain.bones.slice(1).map((name) => ({ group: chain.group, bone: character.bones[name], anchor: character.bones[anchor] }));
  });

  const point = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const targets = { reader: point(0, 1.45, 2.6), board: point(0.9, 1.35, 0.75), list: point(-0.95, 1, 0.95), book: point(0.02, 1.04, 0.36), up: point(-0.62, 1.86, 1.1), down: point(0, 0.9, 0.8) };
  const inverse = new THREE.Matrix4();
  const paths = hanging.map((): THREE.Vector3[] => []);
  for (let time = 0; time < acts.length * seconds; time += FRAME) {
    actor.play(acts[Math.floor(time / seconds)] ?? acts[acts.length - 1]);
    actor.update(FRAME, { x: 0, spin: 0, targets, mouth: {}, talking: false, moves: true, near: true, bust: false });
    character.root.updateMatrixWorld(true);
    hanging.forEach(({ bone, anchor }, i) => {
      paths[i].push(new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld).applyMatrix4(inverse.copy(anchor.matrixWorld).invert()));
    });
  }
  actor.dispose();
  expect(paths.flat().every((at) => Number.isFinite(at.x + at.y + at.z))).toBe(true);

  const bend = (path: THREE.Vector3[], n: number) => path[n - 1].clone().add(path[n + 1]).multiplyScalar(-0.5).add(path[n]);
  const groups = new Map<string, { shaken: number; all: number }>();
  let jerks = 0;
  paths.forEach((path, i) => {
    const group = groups.get(hanging[i].group) ?? { shaken: 0, all: 0 };
    groups.set(hanging[i].group, group);
    // The first half second is her settling into the first act.
    for (let n = Math.ceil(0.5 / FRAME); n < path.length - 2; n++, group.all++) {
      const turn = bend(path, n).distanceTo(bend(path, n + 1)) / 2;
      if (turn > 0.001) group.shaken++;
      if (turn > 0.008) jerks++;
    }
  });
  return { share: Math.max(...[...groups.values()].map(({ shaken, all }) => shaken / all)), jerks };
}

// Contacts that throw cloth to and fro: Astra's bell cuffs rest against her skirt, and Claude's ribbons and hair are
// knocked about when she bounces. Before the fix these read 55% and 34%.
test('hanging parts do not shake from frame to frame at uneven frame times', () => {
  expect(shaking('astra', ['wait']).share).toBeLessThan(0.15);
  expect(shaking('claude', ['happy']).share).toBeLessThan(0.06);
}, 30_000);

// Astra presents with her hair held between the limit of its pose and her wings. A limit that gave a particle speed
// threw it from one to the other: 20% of the frames.
test('a part held past the limit of its pose is not thrown to and fro', () => {
  expect(shaking('astra', ['present']).share).toBeLessThan(0.12);
}, 30_000);

// Her hands pass through cloth on the way from one pose to the next. One push of 15 mm from them threw it: 160 jerks.
test('cloth is not flung when her hands change pose', () => {
  const poses: MascotAct[] = ['idle', 'talk', 'explain', 'ask', 'think', 'work', 'heart', 'worry', 'talkBoth', 'wait'];
  expect(shaking('claude', poses, 1.5).jerks).toBeLessThan(120);
}, 30_000);

test('a frame between two ticks of the solver is drawn between them', () => {
  const { data, character, physics } = stand('claude');
  const links = data.rig.chains.flatMap((chain) => chain.bones.slice(1)).map((name) => character.bones[name]);
  const step = (dt: number) => {
    character.root.updateMatrixWorld(true);
    physics.step(dt);
    character.root.updateMatrixWorld(true);
    return links.map((bone) => new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld));
  };
  for (let i = 0; i < 120; i++) {
    character.bones.hips.rotation.y = 0.5 * Math.sin(i * TICK * 9);
    step(TICK);
  }

  // She stops turning and everything on her swings on.
  let off = 0;
  let moved = 0;
  let before = step(TICK);
  for (let i = 0; i < 60; i++) {
    const middle = step(TICK / 2);
    const after = step(TICK / 2);
    middle.forEach((at, k) => {
      off += at.distanceTo(before[k].clone().add(after[k]).multiplyScalar(0.5));
      moved += before[k].distanceTo(after[k]);
    });
    before = after;
  }
  character.dispose();
  // Drawn past the last tick it was off by 6% of the way moved.
  expect(off / moved).toBeLessThan(0.01);
});
