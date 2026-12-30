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

test("Astra's hair stays behind her wings when she turns her head", () => {
  const data = load('astra');
  const character = createCharacter(data, data.maps.map(() => new THREE.Texture()), createPlaceLight());
  const physics = createPhysics({ character, spec: character.rig, solids: data.solids });
  const { head, neck, upperChest } = character.bones;
  for (let i = 1; i <= 180; i++) {
    const k = Math.min(1, i / 40);
    head.rotation.y = 0.5 * k;
    neck.rotation.y = 0.3 * k;
    character.root.updateMatrixWorld(true);
    physics.step(1 / 60);
  }
  character.root.updateMatrixWorld(true);

  // The vertices as drawn, seen from her chest, which carries the wings: +z is forward.
  const meshes = character.root.children.filter((child): child is THREE.SkinnedMesh => child instanceof THREE.SkinnedMesh);
  const drawn = [...new Map(meshes.map((mesh) => [mesh.geometry, mesh])).values()];
  const toChest = upperChest.matrixWorld.clone().invert();
  const at = (mesh: THREE.SkinnedMesh, i: number) => mesh.getVertexPosition(i, new THREE.Vector3())
    .applyMatrix4(mesh.matrixWorld).applyMatrix4(toChest);
  const follows = (mesh: THREE.SkinnedMesh, i: number, chain: string) => {
    const weights = mesh.geometry.getAttribute('skinWeight');
    const joints = mesh.geometry.getAttribute('skinIndex');
    const most = [0, 1, 2, 3].reduce((best, k) => weights.getComponent(i, k) > weights.getComponent(i, best) ? k : best, 0);
    return data.rig.bones[joints.getComponent(i, most)].name.startsWith(chain);
  };
  const hair: THREE.Vector3[] = [];
  const wings: THREE.Triangle[] = [];
  for (const mesh of drawn) {
    for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) if (follows(mesh, i, 'hairBack')) hair.push(at(mesh, i));
    const index = mesh.geometry.getIndex()?.array ?? [];
    for (let t = 0; t < index.length; t += 3) {
      const corners = [index[t], index[t + 1], index[t + 2]];
      if (!corners.every((i) => follows(mesh, i, 'wing'))) continue;
      const [a, b, c] = corners.map((i) => at(mesh, i));
      wings.push(new THREE.Triangle(a, b, c));
    }
  }
  expect([hair.length > 1000, wings.length > 100]).toEqual([true, true]);

  // How far a hair vertex is in front of the rearmost wing surface straight behind or before it.
  const share = new THREE.Vector3();
  const through = hair.map(({ x, y, z }) => {
    let back = Infinity;
    for (const { a, b, c } of wings) {
      const flat = new THREE.Triangle(a.clone().setZ(0), b.clone().setZ(0), c.clone().setZ(0));
      if (!flat.getBarycoord(new THREE.Vector3(x, y, 0), share) || share.x < 0 || share.y < 0 || share.z < 0) continue;
      back = Math.min(back, share.x * a.z + share.y * b.z + share.z * c.z);
    }
    return back === Infinity ? 0 : Math.max(0, z - back);
  });
  // With the guard 48 vertices are more than 1 cm through, by 6 cm at most; without it 459, by 34 cm.
  expect(through.filter((depth) => depth > 0.01).length).toBeLessThan(150);
  expect(Math.max(...through)).toBeLessThan(0.12);
  character.dispose();
});
