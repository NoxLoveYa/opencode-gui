import * as THREE from 'three';
import type { BakedMascot, BakedPart } from '../baked/types';
import { createLayers } from './layers';
import { createMaterial, createOutlineMaterial, gradientColors, type PlaceLight } from './materials';
import { createRig } from './rig';

const WITHOUT_RIM = new Set(['features', 'blush']);

function buildGeometry(part: BakedPart, gradient: { y: number; color: string }[] | undefined) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(part.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(part.normal, 3, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(part.uv, 2, part.uv instanceof Uint16Array));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(part.skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(part.skinWeight, 4, true));
  if (gradient) geometry.setAttribute('color', new THREE.BufferAttribute(gradientColors(part.position, gradient), 3));
  geometry.setIndex(new THREE.BufferAttribute(part.index, 1));
  if (part.morphs.length > 0) {
    geometry.morphTargetsRelative = true;
    geometry.morphAttributes.position = part.morphs.map(({ name, deltas }) => {
      const attribute = new THREE.BufferAttribute(deltas, 3);
      attribute.name = name;
      return attribute;
    });
  }
  return geometry;
}

function buildSkeleton(data: BakedMascot) {
  const byName: { [name: string]: THREE.Bone } = {};
  const rest = new Map<THREE.Bone, THREE.Vector3>();
  const positions = new Map(data.rig.bones.map((bone) => [bone.name, bone.position]));
  const bones = data.rig.bones.map(({ name, parent, position }) => {
    const bone = new THREE.Bone();
    bone.name = name;
    const origin = (parent !== null && positions.get(parent)) || [0, 0, 0];
    bone.position.set(position[0] - origin[0], position[1] - origin[1], position[2] - origin[2]);
    rest.set(bone, bone.position.clone());
    if (parent !== null) byName[parent].add(bone);
    byName[name] = bone;
    return bone;
  });
  bones[0].updateMatrixWorld(true);
  return { skeleton: new THREE.Skeleton(bones), byName, rest, hips: bones[0] };
}

export function createCharacter(data: BakedMascot, textures: THREE.Texture[], place: PlaceLight) {
  const { skeleton, byName, rest, hips } = buildSkeleton(data);
  const root = new THREE.Group();
  root.add(hips);
  root.updateMatrixWorld(true);

  const layersOf = createLayers(data);
  const meshes: THREE.SkinnedMesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const attach = (mesh: THREE.SkinnedMesh) => {
    mesh.frustumCulled = false;
    root.add(mesh);
    mesh.bind(skeleton, new THREE.Matrix4());
  };

  for (const part of data.parts) {
    const geometry = buildGeometry(part, data.materials[part.material].gradient);
    geometries.push(geometry);
    const behind = layersOf(part);
    if (behind) geometry.setAttribute('behind', new THREE.BufferAttribute(behind, 2));
    const colour = createMaterial(place, data.materials, part.material, {
      map: part.map < 0 ? null : textures[part.map],
      doubleSide: part.doubleSide,
      lined: part.lined,
      covered: behind !== null,
      rim: !WITHOUT_RIM.has(part.name),
    });
    materials.push(colour);
    const mesh = new THREE.SkinnedMesh(geometry, colour);
    mesh.name = part.name;
    attach(mesh);
    meshes.push(mesh);

    if (part.outline <= 0) continue;
    const line = createOutlineMaterial(data.materials, part.material, part.outline, behind !== null);
    materials.push(line);
    const outline = new THREE.SkinnedMesh(geometry, line);
    outline.morphTargetInfluences = mesh.morphTargetInfluences;
    outline.morphTargetDictionary = mesh.morphTargetDictionary;
    attach(outline);
  }

  return {
    root,
    bones: byName,
    rest,
    humanoidNames: data.rig.humanoidNames,
    rig: createRig(data.rig, data.id),
    blinks: data.blinks,
    setExpression(name: string, weight: number) {
      for (const mesh of meshes) {
        const i = mesh.morphTargetDictionary?.[name];
        if (i !== undefined && mesh.morphTargetInfluences) mesh.morphTargetInfluences[i] = weight;
      }
    },
    dispose() {
      root.removeFromParent();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      skeleton.dispose();
    },
  };
}

export type Character = ReturnType<typeof createCharacter>;
