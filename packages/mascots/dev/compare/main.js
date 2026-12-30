import * as THREE from 'three';
import { createCharacter } from '@source/character.js';
import { createPhysics } from '@source/physics/index.js';
import { FACES, MOUTHS } from '../../src/actor/acts';
import { createStock } from '../../src/baked/load';
import { assembleMascot } from '../../src/character/assemble';
import { createPlaceLight } from '../../src/character/materials';
import { copy, IDS, main, post, sheet } from '../shared/page';
import { difference } from './diff';

const SIZE = 460;
const STEP = 1 / 60;
const SHOTS = [
  { name: 'front', eye: 0.9, turn: 0, span: 1.9 },
  { name: 'half turned', eye: 0.9, turn: 0.6, span: 1.9 },
  { name: 'back', eye: 0.9, turn: Math.PI, span: 1.9 },
  { name: 'face', eye: 1.47, turn: 0, span: 0.42 },
  { name: 'face half turned', eye: 1.47, turn: 0.6, span: 0.42 },
];
const TIMES = [30, 90, 150, 240];

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(SIZE, SIZE, false);
renderer.setClearColor('#dddcdc', 1);
const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 40);

function picture(character, { eye, turn, span }) {
  const far = span / 2 / Math.tan(THREE.MathUtils.degToRad(10));
  const x = character.root.position.x;
  camera.position.set(x + Math.sin(turn) * far, eye, Math.cos(turn) * far);
  camera.lookAt(x, eye, 0);
  const scene = new THREE.Scene();
  scene.add(character.root);
  character.root.updateMatrixWorld(true);
  renderer.render(scene, camera);
  return copy(renderer.domElement);
}

function move(character, k) {
  const t = k * STEP;
  const { bones } = character;
  character.root.position.set(0.25 * Math.sin(t * 1.7), 0, 0);
  character.root.rotation.y = 0.7 * Math.sin(t * 2.3);
  bones.leftUpperArm.rotation.z = -1.1 + 0.25 * Math.sin(t * 2.1);
  bones.rightUpperArm.rotation.z = 1.1 + 0.25 * Math.sin(t * 1.6);
  bones.head.rotation.set(0.12 * Math.sin(t * 2.7), 0.3 * Math.sin(t * 1.9), 0);
  character.root.updateMatrixWorld(true);
}

const at = new THREE.Vector3();
const other = new THREE.Vector3();
function apart(source, mine, names) {
  let most = 0;
  let where = '';
  for (const name of names) {
    const d = source.bones[name].getWorldPosition(at).distanceTo(mine.bones[name].getWorldPosition(other));
    if (d <= most) continue;
    most = d;
    where = name;
  }
  return `${(most * 1000).toFixed(1)} mm apart at most (${where})`;
}

async function pair(id, stock) {
  const source = createCharacter({ character: id, faceParts: true });
  const mascot = await assembleMascot(id, await stock.take(id), { renderer, camera, place: createPlaceLight() });
  return {
    source,
    sourcePhysics: createPhysics({ character: source, spec: source.rig }),
    mine: mascot.character,
    physics: mascot.physics,
    hanging: source.rig.chains.flatMap((chain) => chain.bones),
    dispose() {
      source.dispose();
      mascot.dispose();
    },
  };
}

main(async () => {
  const report = [];
  const stock = createStock();
  for (const id of IDS) {
    const both = await pair(id, stock);
    const { source, mine } = both;
    const row = async (label, shot) => {
      const theirs = picture(source, shot);
      const ours = picture(mine, shot);
      const { picture: marks, mean, off } = difference(theirs, ours);
      report.push(`${id} ${label}: mean difference ${mean.toFixed(3)} of 255, ${off.toFixed(3)} % off by more than 16`);
      return [{ label: `${id} ${label}: source`, picture: theirs }, { label: 'package', picture: ours }, { label: 'difference x8', picture: marks }];
    };
    const still = [];
    for (const shot of SHOTS) still.push(await row(shot.name, shot));
    await sheet(`model-${id}.png`, still);

    const faces = [];
    for (const name of [...FACES, ...MOUTHS, 'blink']) {
      for (const character of [source, mine]) character.setExpression(name, 1);
      faces.push(await row(name, SHOTS[3]));
      for (const character of [source, mine]) character.setExpression(name, 0);
    }
    await sheet(`faces-${id}.png`, Array.from({ length: Math.ceil(faces.length / 2) }, (_, i) => faces.slice(i * 2, i * 2 + 2).flat()));

    const motion = [];
    for (const character of [source, mine]) move(character, 0);
    both.sourcePhysics.reset();
    both.physics.reset();
    for (let k = 1; k <= TIMES.at(-1); k++) {
      for (const character of [source, mine]) move(character, k);
      both.sourcePhysics.step(STEP);
      both.physics.step(STEP);
      if (!TIMES.includes(k)) continue;
      const label = `moving ${(k * STEP).toFixed(1)} s`;
      motion.push(await row(`${label} front`, SHOTS[0]), await row(`${label} back`, SHOTS[2]));
      report.push(`${id} ${label}: hair and cloth ${apart(source, mine, both.hanging)}`);
    }
    await sheet(`moving-${id}.png`, motion);
    both.dispose();
    await post('log', report.filter((line) => line.startsWith(id)).join('\n'));
  }
  stock.dispose();
  await post('report.txt', `${report.join('\n')}\n`);
}, renderer);