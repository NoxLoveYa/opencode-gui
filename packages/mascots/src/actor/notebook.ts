import * as THREE from 'three';
import type { MascotId } from '../../index';
import { createMaterial, type PlaceLight } from '../character/materials';
import type { BakedMaterials } from '../baked/types';

const TONES = {
  claude: { cover: ['#7a4a3a', '#573026'], page: ['#fff3e4', '#e8cdbb'], line: '#4a241a', pen: ['#e9743f', '#bf5026'] },
  astra: { cover: ['#6d5a94', '#4d3e70'], page: ['#fbf7ff', '#d9cdea'], line: '#40325f', pen: ['#d9b45c', '#a9803a'] },
  whale: { cover: ['#46539a', '#303a75'], page: ['#fafaff', '#cfd3ec'], line: '#1f2550', pen: ['#7fb0ff', '#4a72d0'] },
} satisfies Record<MascotId, { cover: [string, string]; page: [string, string]; line: string; pen: [string, string] }>;

function outlined(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, line: THREE.Material, width = 0.0016) {
  group.add(new THREE.Mesh(geometry, material));
  const hull = geometry.clone();
  const p = hull.getAttribute('position');
  const centre = new THREE.Vector3();
  const size = new THREE.Vector3();
  hull.computeBoundingBox();
  hull.boundingBox?.getCenter(centre);
  hull.boundingBox?.getSize(size);
  const grow = [size.x, size.y, size.z].map((s) => 1 + (2 * width) / Math.max(s, 1e-3));
  const middle = [centre.x, centre.y, centre.z];
  for (let i = 0; i < p.count; i++) {
    const at = (n: number) => middle[n] + (p.getComponent(i, n) - middle[n]) * grow[n];
    p.setXYZ(i, at(0), at(1), at(2));
  }
  group.add(new THREE.Mesh(hull, line));
}

export function createNotebook(id: MascotId, place: PlaceLight, chest: THREE.Object3D) {
  const tone = TONES[id];
  const table: BakedMaterials = {
    cover: { lit: tone.cover[0], shade: tone.cover[1], outline: tone.line },
    page: { lit: tone.page[0], shade: tone.page[1], outline: tone.line, turn: -0.3, soft: 0.2 },
    pen: { lit: tone.pen[0], shade: tone.pen[1], outline: tone.line },
  };
  const cover = createMaterial(place, table, 'cover');
  const page = createMaterial(place, table, 'page');
  const ink = createMaterial(place, table, 'pen');
  const line = new THREE.MeshBasicMaterial({ color: tone.line, side: THREE.BackSide });

  const book = new THREE.Group();
  const inner = new THREE.Group();
  for (const side of [-1, 1]) {
    const half = new THREE.Group();
    outlined(half, new THREE.BoxGeometry(0.082, 0.004, 0.118).translate(side * 0.041, 0, 0), cover, line);
    outlined(half, new THREE.BoxGeometry(0.076, 0.007, 0.11).translate(side * 0.0385, 0.0052, 0), page, line, 0.0008);
    half.rotation.z = side * 0.16;
    inner.add(half);
  }
  book.add(inner);
  const pen = new THREE.Group();
  const nib = new THREE.Group();
  outlined(nib, new THREE.CylinderGeometry(0.0036, 0.003, 0.105, 8).translate(0, 0.052, 0), ink, line, 0.001);
  outlined(nib, new THREE.CylinderGeometry(0.003, 0.0004, 0.014, 8).translate(0, -0.007, 0), page, line, 0.0008);
  pen.add(nib);

  const world = new THREE.Quaternion();
  const want = new THREE.Quaternion();
  const turn = new THREE.Euler();

  const facing = (object: THREE.Object3D, x: number, z: number) => {
    chest.getWorldQuaternion(world);
    want.copy(world).multiply(new THREE.Quaternion().setFromEuler(turn.set(x, 0, z)));
    object.parent?.getWorldQuaternion(world);
    object.quaternion.copy(world.invert().multiply(want));
  };

  return {
    book,
    pen,
    show(k: number) {
      const on = k > 0.02;
      book.visible = pen.visible = on;
      if (!on) return;
      const grow = Math.min(1, k * 1.05);
      inner.scale.setScalar(grow);
      nib.scale.setScalar(grow);
      book.updateWorldMatrix(true, false);
      facing(book, 0.5, 0);
      book.position.set(0.082, -0.052, 0.012);
      pen.position.set(-0.098, -0.03, 0.03);
      facing(pen, -0.45, 0.5);
    },
    dispose() {
      for (const group of [book, pen]) {
        group.removeFromParent();
        group.traverse((object) => {
          if (object instanceof THREE.Mesh) object.geometry.dispose();
        });
      }
      for (const material of [cover, page, ink, line]) material.dispose();
    },
  };
}
