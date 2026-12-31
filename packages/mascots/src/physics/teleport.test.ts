import { expect, test } from 'bun:test';
import { createSolver } from './core/solver.js';

const strand = {
  chains: [{ name: 'strand', group: 'hair', parent: 'head', points: [[0, 1, 0], [0, 0.6, 0]], bones: ['base', 'tip'] }],
  colliders: [],
  abreast: [],
  floor: { y: 0, group: 'floor' },
  layers: {},
  skirtAt: () => ({ cz: 0 }),
  position: (name: string) => (name === 'head' ? [0, 1, 0] : [0, 0, 0]),
  spec: { physics: { hair: { mass: 1, radius: 0.02, stiffness: 0.3, drag: 0.1, gravity: 1 } } },
};

test('the first frame after a jump does not draw the old pose on the new anchor', () => {
  const solver = createSolver(strand);
  const { now, out } = solver.state;
  now.pos.set([0, 0, 0, 0, 1, 0]);
  now.quat.set([0, 0, 0, 1, 0, 0, 0, 1]);
  solver.reset();

  now.pos[0] = 1;
  now.pos[3] = 1.2;
  solver.step(1 / 240);

  expect(out[3]).toBeCloseTo(1, 6);
});
