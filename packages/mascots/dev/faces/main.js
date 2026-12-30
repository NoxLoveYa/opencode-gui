import { steady } from '../shared/clock';
import * as THREE from 'three';
import { ACTS, MOUTHS } from '../../src/actor/acts';
import { createActor } from '../../src/actor/actor';
import { createStock } from '../../src/baked/load';
import { assembleMascot } from '../../src/character/assemble';
import { createPlaceLight } from '../../src/character/materials';
import { LIGHT, lightPlace } from '../../src/world/moods';
import { copy, IDS, main, post, sheet } from '../shared/page';

const SIZE = 330;
const SPAN = 0.46;
const STEP = 1 / 60;
const SPOKEN = ['idle', 'talk', 'explain', 'present', 'ask', 'worry'];
const GAZES = { ahead: [0, 1.45], left: [-2.5, 1.45], right: [2.5, 1.45], up: [0, 3], down: [0, -0.4], aside: [-0.5, 1.45] };
const SERIES = [['wait', 'hello'], ['work', 'happy'], ['happy', 'wait'], ['think', 'talk'], ['talk', 'worry']];

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(SIZE, SIZE, false);
const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 40);

function createBench(mascot, place, near) {
  const actor = createActor(mascot, place);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(LIGHT[mascot.id].veil).multiplyScalar(0.45);
  scene.add(actor.root);
  const reader = new THREE.Vector3(0, 1.45, 2.6);
  const targets = {
    reader,
    board: new THREE.Vector3(0.9, 1.35, 0.75),
    list: new THREE.Vector3(-0.95, 1, 0.95),
    book: new THREE.Vector3(0.02, 1.04, 0.36),
    up: new THREE.Vector3(-0.62, 1.86, 1.1),
    down: new THREE.Vector3(0, 0.9, 0.8),
  };
  const head = new THREE.Vector3();
  let mouth = {};
  return {
    actor,
    look: (x, y) => reader.set(x, y, 2.6),
    say(visemes) {
      mouth = visemes;
    },
    run(frames) {
      for (let i = 0; i < frames; i++) actor.update(STEP, { x: 0, spin: 0, targets, mouth, talking: Object.keys(mouth).length > 0, moves: true, near, bust: false });
    },
    draw(turn = 0) {
      mascot.character.bones.head.getWorldPosition(head);
      const far = SPAN / 2 / Math.tan(THREE.MathUtils.degToRad(10));
      camera.position.set(head.x + Math.sin(turn) * far, head.y + 0.1, head.z + Math.cos(turn) * far);
      camera.lookAt(head.x, head.y + 0.1, head.z);
      renderer.render(scene, camera);
      return copy(renderer.domElement);
    },
  };
}

const lines = (cells, most) => Array.from({ length: Math.ceil(cells.length / most) }, (_, i) => cells.slice(i * most, i * most + most));

main(async () => {
  const stock = createStock();
  steady(true);
  for (const id of IDS) {
    const place = createPlaceLight();
    const mascot = await assembleMascot(id, await stock.take(id), { renderer, camera, place });
    lightPlace(place, id, true);
    const bench = createBench(mascot, place, false);
    const cells = [];
    for (const name of Object.keys(ACTS)) {
      bench.actor.play(name);
      bench.run(name === 'happy' ? 60 : 96);
      cells.push({ label: name, picture: bench.draw() }, { label: 'half turned', picture: bench.draw(0.6) });
      if (name !== 'happy') continue;
      bench.run(60);
      cells.push({ label: 'happy, later', picture: bench.draw() }, { label: 'half turned', picture: bench.draw(0.6) });
    }
    await sheet(`acts-${id}.png`, lines(cells, 6));

    bench.actor.play('wait');
    const gazes = [];
    for (const [name, [x, y]] of Object.entries(GAZES)) {
      bench.look(x, y);
      bench.run(60);
      gazes.push({ label: name, picture: bench.draw() });
    }
    bench.look(0, 1.45);
    await sheet(`gaze-${id}.png`, [gazes]);

    const speech = [];
    for (const name of SPOKEN) {
      bench.actor.play(name);
      const row = [];
      for (const [viseme, open] of [...MOUTHS.map((mouth) => [mouth, 0.75]), ['aa', 0.3]]) {
        bench.say({ [viseme]: open });
        bench.run(80);
        row.push({ label: `${name}: ${viseme} ${open}`, picture: bench.draw() });
      }
      bench.say({});
      speech.push(row);
    }
    await sheet(`speech-${id}.png`, speech);

    const series = [];
    for (const [from, to] of SERIES) {
      bench.actor.play(from);
      bench.run(from === 'happy' ? 150 : 96);
      bench.actor.play(to);
      const row = [];
      for (let i = 0; i < 9; i++) {
        bench.run(3);
        row.push({ label: `${from} to ${to}: ${(i + 1) * 50} ms`, picture: bench.draw() });
      }
      series.push(row);
    }
    await sheet(`changes-${id}.png`, series);
    bench.actor.dispose();
    await post('log', `faces of ${id} drawn`);
  }
  stock.dispose();
}, renderer);