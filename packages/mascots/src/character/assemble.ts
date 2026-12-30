import * as THREE from 'three';
import type { MascotId } from '../../index';
import { releaseMascot, type LoadedMascot } from '../baked/load';
import { createPhysics } from '../physics/index.js';
import { createCharacter } from './character';
import type { PlaceLight } from './materials';

const breath = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

export interface Stage {
  renderer: THREE.WebGLRenderer;
  camera: THREE.Camera;
  place: PlaceLight;
}

export async function assembleMascot(id: MascotId, loaded: LoadedMascot, { renderer, camera, place }: Stage) {
  const { data, bitmaps } = loaded;
  const textures = data.maps.map(({ anisotropy }, i) => {
    const texture = new THREE.Texture(bitmaps[i]);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
    return texture;
  });
  const character = createCharacter(data, textures, place);
  const dispose = () => {
    character.dispose();
    for (const texture of textures) texture.dispose();
    releaseMascot(loaded);
  };
  try {
    await breath();
    const physics = createPhysics({ character, spec: character.rig, solids: data.solids });
    for (const texture of textures) {
      await breath();
      renderer.initTexture(texture);
    }
    const scene = new THREE.Scene();
    scene.add(character.root);
    await renderer.compileAsync(scene, camera);
    scene.remove(character.root);
    return { id, character, physics, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

export type Mascot = Awaited<ReturnType<typeof assembleMascot>>;
