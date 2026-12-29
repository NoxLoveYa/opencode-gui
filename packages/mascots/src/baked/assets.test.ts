import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import { FACES, MOUTHS } from '../actor/acts';
import { createCharacter } from '../character/character';
import { createPlaceLight } from '../character/materials';
import { createPhysics } from '../physics/index.js';
import { decodeMascot } from './format';

const load = (id: 'claude' | 'astra' | 'whale') => {
  const file = gunzipSync(readFileSync(join(import.meta.dir, '../../assets', `${id}.bin`)));
  return decodeMascot(new Uint8Array(file).buffer, id);
};

describe.each(['claude', 'astra', 'whale'] as const)('the baked files of %s', (id) => {
  const data = load(id);
  const bones = new Set(data.rig.bones.map((bone) => bone.name));

  test('hold meshes the runtime can draw', () => {
    expect(data.parts.length).toBeGreaterThan(0);
    for (const part of data.parts) {
      const vertices = part.position.length / 3;
      expect(Number.isInteger(vertices) && vertices > 0).toBe(true);
      expect([part.normal.length, part.uv.length, part.skinIndex.length, part.skinWeight.length])
        .toEqual([vertices * 3, vertices * 2, vertices * 4, vertices * 4]);
      expect(part.index.length % 3).toBe(0);
      expect(part.index.reduce((most, i) => Math.max(most, i), 0)).toBeLessThan(vertices);
      expect(part.skinIndex.reduce((most, i) => Math.max(most, i), 0)).toBeLessThan(bones.size);
      expect(part.position.every(Number.isFinite) && part.uv.every(Number.isFinite)).toBe(true);
      expect(data.materials[part.material]).toBeDefined();
      expect(part.map).toBeLessThan(data.maps.length);
      for (const morph of part.morphs) {
        expect(morph.deltas.length).toBe(vertices * 3);
        expect(morph.deltas.every(Number.isFinite)).toBe(true);
      }
    }
    for (const { webp } of data.maps) expect(Buffer.from(webp.subarray(8, 12)).toString()).toBe('WEBP');
  });

  test('carry the faces and the bones the actor moves', () => {
    const faces = new Set(data.parts.flatMap((part) => part.morphs.map((morph) => morph.name)));
    for (const name of [...FACES, ...MOUTHS, 'blink']) expect(faces).toContain(name);
    const moved = ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'leftEye', 'rightEye', 'leftUpperLeg', 'rightUpperLeg'];
    const arm = ['Shoulder', 'UpperArm', 'LowerArm', 'Hand', 'ThumbProximal', 'ThumbDistal']
      .concat(['Index', 'Middle', 'Ring', 'Little'].flatMap((finger) => ['Proximal', 'Intermediate', 'Distal'].map((joint) => finger + joint)));
    for (const name of [...moved, ...arm.flatMap((part) => [`left${part}`, `right${part}`])]) expect(bones).toContain(name);
    for (const chain of data.rig.chains) for (const name of chain.bones) expect(bones).toContain(name);
  });

  test('drive the physics they were baked for', () => {
    const textures = data.maps.map(() => new THREE.Texture());
    const character = createCharacter(data, textures, createPlaceLight());
    const physics = createPhysics({ character, spec: character.rig, solids: data.solids });
    const hips = character.bones.hips;
    for (let i = 0; i < 30; i++) {
      hips.rotation.y = i / 20;
      character.root.updateMatrixWorld(true);
      physics.step(1 / 60);
    }
    for (const bone of Object.values(character.bones)) expect(bone.quaternion.toArray().every(Number.isFinite)).toBe(true);
    const hanging = data.rig.chains.flatMap((chain) => chain.bones).map((name) => character.bones[name]);
    expect(hanging.some((bone) => Math.abs(bone.quaternion.w) < 0.9999)).toBe(true);
    character.dispose();
  });
});
