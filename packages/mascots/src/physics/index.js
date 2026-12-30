import { createBoneWriter } from './core/bone-rotations.js';
import { quatFromMatrix } from './core/math.js';
import { createSolver } from './core/solver.js';

export function createPhysics({ character, spec, solids }) {
  const solver = createSolver(spec, solids);
  const writer = createBoneWriter(solver.model);
  const anchors = solver.model.anchorNames.map((name) => character.bones[name]);
  const bones = writer.names.map((name) => character.bones[name]);

  function read() {
    const { pos, quat } = solver.state.now;
    for (let a = 0; a < anchors.length; a++) {
      const e = anchors[a].matrixWorld.elements;
      pos[a * 3] = e[12];
      pos[a * 3 + 1] = e[13];
      pos[a * 3 + 2] = e[14];
      quatFromMatrix(quat, a * 4, e);
    }
  }

  function write() {
    writer.write(solver.state);
    const q = writer.local;
    for (let n = 0; n < bones.length; n++) bones[n].quaternion.set(q[n * 4], q[n * 4 + 1], q[n * 4 + 2], q[n * 4 + 3]);
  }

  function reset() {
    read();
    solver.reset();
    write();
  }
  reset();

  return {
    step(dt) {
      read();
      solver.step(dt);
      write();
    },
    reset,
  };
}
