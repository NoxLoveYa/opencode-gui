import * as THREE from 'three';
import type { MascotId } from '../../index';
import { createMaterial, type PlaceLight } from '../character/materials';
import type { BakedMaterials } from '../baked/types';
import type { Guide } from './arms';
import { createWriting } from './writing';

const TONES = {
  claude: { cover: ['#7a4a3a', '#573026'], page: ['#fff3e4', '#e8cdbb'], line: '#4a241a', pen: ['#e9743f', '#bf5026'] },
  astra: { cover: ['#6d5a94', '#4d3e70'], page: ['#fbf7ff', '#d9cdea'], line: '#40325f', pen: ['#d9b45c', '#a9803a'] },
  whale: { cover: ['#46539a', '#303a75'], page: ['#fafaff', '#cfd3ec'], line: '#1f2550', pen: ['#7fb0ff', '#4a72d0'] },
} satisfies Record<MascotId, { cover: [string, string]; page: [string, string]; line: string; pen: [string, string] }>;

const COVER_IN_HAND = new THREE.Vector3(0.0905, -0.0218, 0.0038);
const COVER_TURN = new THREE.Quaternion(-0.2464, 0.0023, -0.9692, 0.0006).normalize();
const PEN_LINE = new THREE.Vector3(0.2, 0.845, 0.496).normalize();
const NIB_IN_HAND = new THREE.Vector3(-0.0894, -0.0508, 0.0167).addScaledVector(PEN_LINE, -0.034);
const NIB_LENGTH = 0.014;
const HAND_ON_PAGE = new THREE.Quaternion(-0.091, -0.45, -0.282, 0.842).normalize();
const TOUCH = 0.0003;
const CLEARANCE = 0.07;
const RAISE = 0.8;
const LOWER = 0.35;
const PAGE = { width: 0.076, depth: 0.11, thick: 0.007, x: 0.0385, y: 0.0052 };
const UP = new THREE.Vector3(0, 1, 0);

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

export function createNotebook(id: MascotId, place: PlaceLight, leftHand: THREE.Object3D, rightHand: THREE.Object3D) {
  const tone = TONES[id];
  const table: BakedMaterials = {
    cover: { lit: tone.cover[0], shade: tone.cover[1], outline: tone.line },
    page: { lit: tone.page[0], shade: tone.page[1], outline: tone.line, turn: -0.3, soft: 0.2 },
    pen: { lit: tone.pen[0], shade: tone.pen[1], outline: tone.line },
  };
  const cover = createMaterial(place, table, 'cover');
  const paper = createMaterial(place, table, 'page');
  const ink = createMaterial(place, table, 'pen');
  const line = new THREE.MeshBasicMaterial({ color: tone.line, side: THREE.BackSide });

  const book = new THREE.Group();
  const inner = new THREE.Group();
  const page = new THREE.Group();
  for (const side of [-1, 1]) {
    const half = new THREE.Group();
    outlined(half, new THREE.BoxGeometry(0.082, 0.004, 0.118).translate(side * 0.041, 0, 0), cover, line);
    outlined(half, new THREE.BoxGeometry(PAGE.width, PAGE.thick, PAGE.depth).translate(side * PAGE.x, PAGE.y, 0), paper, line, 0.0008);
    half.rotation.z = side * 0.16;
    if (side < 0) half.add(page);
    inner.add(half);
  }
  page.position.set(-PAGE.x, PAGE.y + PAGE.thick / 2, 0);
  page.rotation.y = Math.PI;
  book.add(inner);
  book.position.copy(COVER_IN_HAND);
  book.quaternion.copy(COVER_TURN);
  leftHand.add(book);
  const pen = new THREE.Group();
  const nib = new THREE.Group();
  outlined(nib, new THREE.CylinderGeometry(0.0036, 0.003, 0.105, 8).translate(0, 0.052, 0), ink, line, 0.001);
  outlined(nib, new THREE.CylinderGeometry(0.003, 0.0004, 0.014, 8).translate(0, -0.007, 0), paper, line, 0.0008);
  nib.position.y = NIB_LENGTH;
  pen.add(nib);
  pen.position.copy(NIB_IN_HAND);
  pen.quaternion.setFromUnitVectors(UP, PEN_LINE);
  rightHand.add(pen);

  const writing = createWriting();
  const guide: Guide = { wrist: new THREE.Vector3(), hand: new THREE.Quaternion(), weight: 0 };
  const swing = new THREE.Vector3();
  const swung = new THREE.Quaternion();
  const toWrist = NIB_IN_HAND.clone().negate().applyQuaternion(HAND_ON_PAGE);
  const scratch = new THREE.Vector3();
  let held = 0;
  let size = 0;

  return {
    gaze(target: THREE.Vector3) {
      return page.localToWorld(target.set(writing.at.x * 0.5, 0, writing.at.z * 0.5));
    },
    show(k: number) {
      size = Math.min(1, k * 1.05);
      book.visible = pen.visible = k > 0.02;
      for (const group of [inner, pen]) group.scale.setScalar(Math.max(size, 0.02));
    },
    write(dt: number, open: boolean, looking: boolean, still: boolean): Guide {
      held = still ? Number(open) : Math.min(1, Math.max(0, held + (open ? dt / RAISE : -dt / LOWER)));
      guide.weight = held * held * (3 - 2 * held);
      if (still) writing.still();
      else writing.update(dt, open && held === 1 && size === 1, looking);
      const { at } = writing;
      swing.set(at.swingX, 0, at.swingZ);
      swung.setFromAxisAngle(scratch.copy(swing).cross(toWrist).normalize(), swing.length() / toWrist.length());
      page.updateWorldMatrix(true, false);
      page.getWorldQuaternion(guide.hand).multiply(swung).multiply(HAND_ON_PAGE);
      page.localToWorld(guide.wrist.set(at.x + at.swingX, at.y + TOUCH + (1 - guide.weight) * CLEARANCE, at.z + at.swingZ));
      guide.wrist.sub(scratch.copy(NIB_IN_HAND).applyQuaternion(guide.hand));
      return guide;
    },
    dispose() {
      for (const group of [book, pen]) {
        group.removeFromParent();
        group.traverse((object) => {
          if (object instanceof THREE.Mesh) object.geometry.dispose();
        });
      }
      for (const material of [cover, paper, ink, line]) material.dispose();
    },
  };
}
